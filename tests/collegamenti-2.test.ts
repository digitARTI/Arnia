// @vitest-environment node
// Il terzo giro dei collegamenti della tappa 3 nel motore (docs/tappa-3-collegamenti-2.md): webhook (W), cartella (C)
// ed email (E) dentro il distributore di R, più i messaggi nuovi del pannello (U): scelte, "Esegui di nuovo",
// "Chiedi prima" mostrato, dettaglio con la copia del progetto, filtro delle esecuzioni a mano.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MailError, type MailSession, type MailSource } from '../src/engine/mail/source'
import type { MailFolder, MailLogin } from '../src/shared/mail'
import { agentProject, archiveFile, FakeClock, Rig, saveAutomation, settle, sha, WEBHOOK_KEY, webhookPath, workFolder, writer, writeThenAnswer, type Message } from './fixtures/motore-r'

type HistoryRow = { id: string; status: string; detail: string | null; trigger_json: string; automation_id: string | null }
const history = async (r: Rig, filter: Record<string, unknown>) => ((await r.request({ type: 'history.query', filter })) as { rows: HistoryRow[] }).rows
const list = async (r: Rig) => ((await r.request({ type: 'automations.list' })) as { items: Record<string, unknown>[] }).items
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Il motore dell'ultima imbracatura: il server del webhook è suo (voce 11), non più del modulo. */
let current: Rig | null = null
const webhookHub = () => current!.engine.webhookHub()!

/** Aspetta che il percorso sia registrato nel server del webhook (rekey con la stessa impronta non cambia niente). */
async function registered(path: string): Promise<void> {
  const digest = new Uint8Array(Buffer.from(sha(WEBHOOK_KEY), 'hex'))
  for (let i = 0; i < 200; i++) {
    if (webhookHub().rekey(path, digest)) return
    await wait(10)
  }
  throw new Error('webhook non registrato')
}

async function rig(options: { clock?: FakeClock; archive?: string; extra?: ConstructorParameters<typeof Rig>[4] } = {}) {
  const folder = workFolder()
  const counts = new Map<string, number>()
  const r = new Rig(options.archive ?? archiveFile(), options.clock ?? new FakeClock(), writeThenAnswer(), writer(folder, counts), options.extra)
  current = r
  return { r, folder, counts }
}

/** Una POST al webhook del motore, sulla porta che il server ha davvero. */
async function post(path: string, key: string | null, body = 'ciao', headers: Record<string, string> = {}): Promise<number> {
  const port = webhookHub().port()
  const response = await fetch(`http://127.0.0.1:${port}/a/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'text/plain; charset=utf-8', ...(key === null ? {} : { 'x-arnia-chiave': key }), ...headers },
    body,
  })
  return response.status
}

describe('webhook nel motore (W → R)', () => {
  it('l’innesco chiede al principale solo l’impronta; una POST con la chiave giusta fa partire l’esecuzione con il corpo nell’involucro', async () => {
    const { r, folder } = await rig()
    await r.hello()
    const path = webhookPath()
    const id = await saveAutomation(r, agentProject(folder), { trigger: { kind: 'webhook', config: { path } }, inputs: { domanda: 'corpo' } })
    const asked = await r.until((m) => m.type === 'secret.get' && m.kind === 'webhook-digest')
    expect(asked).toMatchObject({ of: id })
    await registered(path)
    // Solo su 127.0.0.1, su una porta libera (le prove passano webhookPort: 0).
    expect(webhookHub().serverInfo()).toMatchObject({ address: '127.0.0.1' })
    expect(await post(path, 'sbagliata')).toBe(404)
    expect(await post(path, null)).toBe(404)
    expect(await post(path, WEBHOOK_KEY, 'Fattura <b>123</b>')).toBe(202)
    const begun = await r.until((m) => m.type === 'gate.begin')
    expect(await r.ended(begun.runId as string)).toMatchObject({ outcome: 'done' })
    const [row] = await history(r, { automationId: id })
    const trigger = JSON.parse(row.trigger_json) as { fields: Record<string, string>; untrusted: boolean }
    expect(trigger.untrusted).toBe(true)
    expect(trigger.fields.corpo).toMatch(/^<webhook tipo="text">\nFattura <b>123<\/b>\n<\/webhook>$/)
    // La chiave non finisce mai nei messaggi del motore.
    expect(JSON.stringify(r.received)).not.toContain(WEBHOOK_KEY)
    r.engine.shutdown()
  })

  it('webhook.rekey: la chiave vecchia smette di valere subito, la nuova vale, senza fermare l’innesco', async () => {
    const { r, folder } = await rig()
    await r.hello()
    const path = webhookPath()
    const id = await saveAutomation(r, agentProject(folder), { trigger: { kind: 'webhook', config: { path } } })
    await registered(path)
    r.send({ type: 'webhook.rekey', automationId: id, digest: sha('chiave-nuova') })
    await settle()
    expect(await post(path, WEBHOOK_KEY)).toBe(404)
    expect(await post(path, 'chiave-nuova')).toBe(202)
    // Un'impronta storta o un'automazione che non è un webhook non cambiano niente.
    r.send({ type: 'webhook.rekey', automationId: 'nessuna', digest: sha('x') })
    await settle()
    expect(await post(path, 'chiave-nuova', 'due', { 'idempotency-key': 'b' })).toBe(202)
    r.engine.shutdown()
  })

  it('senza l’impronta dal principale l’automazione va in errore "manca la chiave"; lo spegnimento libera la porta', async () => {
    const { r, folder } = await rig()
    r.webhookDigest = () => ({ ok: false })
    await r.hello()
    const id = await saveAutomation(r, agentProject(folder), { trigger: { kind: 'webhook', config: { path: webhookPath() } } })
    await r.until((m) => m.type === 'notify' && m.kind === 'error')
    expect((await list(r)).find((a) => a.id === id)).toMatchObject({ state: 'error', stateDetail: 'webhook-no-secret' })
    r.engine.shutdown()
    await settle()
    expect(webhookHub().serverInfo()).toBeNull()
  })

  it('due motori nello stesso processo hanno ciascuno il suo server del webhook', async () => {
    const one = await rig()
    const a = one.r
    await a.hello()
    const two = await rig()
    const b = two.r
    await b.hello()
    expect(a.engine.webhookHub()).not.toBeNull()
    expect(a.engine.webhookHub()).not.toBe(b.engine.webhookHub())
    const path = webhookPath()
    await saveAutomation(a, agentProject(one.folder), { trigger: { kind: 'webhook', config: { path } } })
    current = a
    await registered(path)
    // Il percorso di un motore non esiste nell'altro.
    current = b
    expect(webhookHub().rekey(path, new Uint8Array(32))).toBe(false)
    a.engine.shutdown()
    b.engine.shutdown()
  })
})

/** Fa scorrere insieme il tempo vero (fs.watch) e quello finto (attese di stabilità dell'innesco). */
async function flow(clock: FakeClock, ms: number): Promise<void> {
  for (let t = 0; t < ms; t += 250) {
    await wait(25)
    clock.advance(250)
    await settle(2)
  }
}

describe('cartella nel motore (C → R)', () => {
  it('un file nuovo fa partire l’esecuzione; il file che l’Agente scrive nella stessa cartella non la fa ripartire (ownWrite)', async () => {
    const { r, folder } = await rig()
    await r.hello()
    // La cartella osservata è anche la cartella di lavoro dell'Agente: il caso del ciclo.
    const id = await saveAutomation(r, agentProject(folder), { trigger: { kind: 'file', config: { folder, recursive: false, when: 'new-or-changed', types: 'all', extensions: [], existing: 'ignore' } }, inputs: { domanda: 'nome' } })
    await flow(r.clock, 1_000)
    writeFileSync(join(folder, 'fattura.txt'), 'Fattura 123')
    const begun = await (async () => {
      for (let i = 0; i < 80; i++) {
        const found = r.received.find((m) => m.type === 'gate.begin')
        if (found) return found
        await flow(r.clock, 500)
      }
      throw new Error('nessuna esecuzione')
    })()
    expect(await r.ended(begun.runId as string)).toMatchObject({ outcome: 'done' })
    const [row] = await history(r, { automationId: id })
    const fields = (JSON.parse(row.trigger_json) as { fields: Record<string, string> }).fields
    expect(fields).toMatchObject({ evento: 'nuovo', recuperata: 'no' })
    expect(fields.nome).toContain('fattura.txt')
    // L'Agente ha scritto uscita.txt nella cartella osservata: è una scrittura di Arnia, non riparte niente.
    await flow(r.clock, 8_000)
    expect((await history(r, { automationId: id })).filter((h) => h.status !== 'skipped')).toHaveLength(1)
    r.engine.shutdown()
  }, 20_000)

  it('"Salta": i file arrivati con Arnia spenta diventano una riga "saltata" della cronologia, con il testo pronto', async () => {
    const archive = archiveFile()
    const clock = new FakeClock()
    const watched = mkdtempSync(join(tmpdir(), 'arnia-cartella-'))
    const first = await rig({ archive, clock })
    await first.r.hello()
    const id = await saveAutomation(first.r, agentProject(first.folder), {
      trigger: { kind: 'file', config: { folder: watched, recursive: false, when: 'new', types: 'all', extensions: [], existing: 'ignore' } },
      missed: 'skip',
    })
    await flow(clock, 1_500)
    first.r.engine.shutdown()
    writeFileSync(join(watched, 'a.txt'), 'uno')
    writeFileSync(join(watched, 'b.txt'), 'due')
    const second = await rig({ archive, clock })
    await second.r.hello()
    let rows: HistoryRow[] = []
    for (let i = 0; i < 40 && rows.length === 0; i++) {
      await flow(clock, 250)
      rows = await history(second.r, { automationId: id })
    }
    expect(rows).toEqual([expect.objectContaining({ status: 'skipped', detail: 'missed' })])
    expect((JSON.parse(rows[0].trigger_json) as { count: number; text: string }).text).toMatch(/Saltati 2 file/)
    expect(second.r.received.some((m) => m.type === 'gate.begin')).toBe(false)
    second.r.engine.shutdown()
  }, 20_000)

  it('al risveglio la cartella si confronta di nuovo con l’elenco di base (rescan)', async () => {
    const { r, folder } = await rig()
    await r.hello()
    await saveAutomation(r, agentProject(folder), { trigger: { kind: 'file', config: { folder, recursive: false, when: 'new', types: 'all', extensions: [], existing: 'ignore' } } })
    await flow(r.clock, 500)
    const triggers = (r.engine as unknown as { automations: { triggers: Map<string, { rescan(): Promise<void> }> } }).automations.triggers
    const [trigger] = [...triggers.values()]
    const rescan = vi.spyOn(trigger, 'rescan')
    r.send({ type: 'system', event: 'resume' })
    await settle()
    expect(rescan).toHaveBeenCalledTimes(1)
    r.engine.shutdown()
  })
})

/** Una casella finta: una cartella, UID crescenti; IDLE non c'è (si controlla a intervalli). */
class Mailbox implements MailSource {
  messages: { uid: number; raw: Buffer }[] = []
  uidNext = 1
  logins: MailLogin[] = []
  opened = 0
  closed = 0
  folders: MailFolder[] = [{ path: 'INBOX', name: 'INBOX' }, { path: 'Bozze', name: 'Bozze', specialUse: '\\Drafts' }]
  add(raw: string) {
    this.messages.push({ uid: this.uidNext++, raw: Buffer.from(raw) })
  }
  async open(login: MailLogin): Promise<MailSession> {
    this.logins.push(login)
    if (login.password !== 'giusta') throw new MailError('auth', 'no')
    this.opened++
    let closed = false
    return {
      canIdle: false,
      folders: async () => this.folders,
      examine: async () => {
        if (closed) throw new MailError('network', 'chiuso')
        return { uidValidity: '7', uidNext: this.uidNext }
      },
      newer: async (after) => this.messages.filter((m) => m.uid > after).map((m) => m.uid),
      read: async (uids) => this.messages.filter((m) => uids.includes(m.uid)).map((m) => ({ uid: m.uid, source: m.raw, size: m.raw.length })),
      waitForNews: async () => false,
      append: async () => {},
      close: async () => {
        if (!closed) this.closed++
        closed = true
      },
    }
  }
}

const LOGIN = { host: 'imap.gmail.com', port: 993, security: 'tls', user: 'anna@gmail.com', password: 'giusta' }
const email = (subject: string) =>
  ['From: Mario <mario@esempio.it>', 'To: anna@gmail.com', `Subject: ${subject}`, 'Date: Fri, 11 Dec 2026 10:30:00 +0100', 'Message-ID: <1@esempio.it>', 'Content-Type: text/plain; charset=utf-8', '', 'Ciao', ''].join('\r\n')

describe('email nel motore (E → R)', () => {
  function mailRig(password = 'giusta') {
    const box = new Mailbox()
    const made = rig({ extra: { mailSource: box } })
    return made.then((m) => {
      m.r.secret = (msg: Message) =>
        msg.kind === 'imap' ? (msg.of === 'acc1' ? { ok: true, value: JSON.stringify({ ...LOGIN, password }) } : { ok: false }) : { ok: true, value: '' }
      return { ...m, box }
    })
  }

  it('l’account arriva dal principale con secret.get imap; un’email nuova fa partire l’esecuzione con i campi nell’involucro', async () => {
    const { r, folder, box } = await mailRig()
    await r.hello()
    const id = await saveAutomation(r, agentProject(folder), { trigger: { kind: 'email', config: { accountId: 'acc1', folder: 'INBOX', from: '', subject: '', check: 2 } }, inputs: { domanda: 'oggetto' } })
    r.clock.advance(0)
    await r.until((m) => m.type === 'secret.get' && m.kind === 'imap' && m.of === 'acc1')
    await settle(20)
    box.add(email('Fattura di dicembre'))
    for (let i = 0; i < 20 && !r.received.some((m) => m.type === 'gate.begin'); i++) {
      r.clock.advance(60_000)
      await settle(20)
    }
    const begun = await r.until((m) => m.type === 'gate.begin')
    expect(await r.ended(begun.runId as string)).toMatchObject({ outcome: 'done' })
    const [row] = await history(r, { automationId: id })
    const trigger = JSON.parse(row.trigger_json) as { fields: Record<string, string>; untrusted: boolean }
    expect(trigger.untrusted).toBe(true)
    expect(trigger.fields.oggetto).toMatch(/^<email[^>]*>\nFattura di dicembre\n<\/email>$/)
    // La password non finisce nei messaggi verso il principale, a parte la risposta che il principale stesso ha dato.
    expect(JSON.stringify(r.received.filter((m) => m.type !== 'reply'))).not.toContain('giusta')
    r.engine.shutdown()
  })

  it('alla sospensione l’email chiude il collegamento; al risveglio controlla subito', async () => {
    const { r, folder, box } = await mailRig()
    await r.hello()
    await saveAutomation(r, agentProject(folder), { trigger: { kind: 'email', config: { accountId: 'acc1', folder: 'INBOX', from: '', subject: '', check: 60 } } })
    r.clock.advance(0)
    await r.until((m) => m.type === 'secret.get' && m.kind === 'imap')
    await settle(20)
    const opened = box.opened
    r.send({ type: 'system', event: 'suspend' })
    await settle(20)
    expect(box.closed).toBeGreaterThan(0)
    box.add(email('Durante il sonno'))
    r.send({ type: 'system', event: 'resume' })
    r.clock.advance(0)
    await settle(40)
    expect(box.opened).toBeGreaterThan(opened)
    expect(r.received.some((m) => m.type === 'gate.begin')).toBe(true)
    r.engine.shutdown()
  })

  it('mail.test chiede la password al principale e risponde con le cartelle; senza account risponde no-account', async () => {
    const { r } = await mailRig()
    await r.hello()
    expect(await r.request({ type: 'mail.test', accountId: 'acc1' })).toEqual({
      ok: true,
      folders: [{ path: 'INBOX', name: 'INBOX' }, { path: 'Bozze', name: 'Bozze', specialUse: '\\Drafts' }],
    })
    expect(await r.request({ type: 'mail.test', accountId: 'altro' })).toEqual({ ok: false, code: 'no-account' })
    r.engine.shutdown()
  })

  it('mail.test con la password rifiutata risponde auth', async () => {
    const { r } = await mailRig('sbagliata')
    await r.hello()
    expect(await r.request({ type: 'mail.test', accountId: 'acc1' })).toEqual({ ok: false, code: 'auth' })
    r.engine.shutdown()
  })
})

describe('i messaggi nuovi del pannello (U)', () => {
  it('automation.setOptions cambia solo le scelte; automation.setAskEffects cambia il valore mostrato', async () => {
    const { r, folder } = await rig()
    await r.hello()
    const id = await saveAutomation(r, agentProject(folder))
    expect(await r.request({ type: 'automation.setOptions', automationId: id, options: { inputs: { domanda: 'corpo' }, notify: { success: true }, dayCapUsd: 2.5, pendingHours: 24 } })).toEqual({ ok: true })
    expect((await list(r))[0]).toMatchObject({ inputs: { domanda: 'corpo' }, dayCapUsd: 2.5, pendingHours: 24 })
    expect(await r.request({ type: 'automation.setOptions', automationId: id, options: { pendingHours: 0 } })).toEqual({ ok: false, code: 'invalid' })
    expect(await r.request({ type: 'automation.setOptions', automationId: id, options: { name: 'altro' } })).toEqual({ ok: false, code: 'invalid' })
    expect(await r.request({ type: 'automation.setOptions', automationId: 'nessuna', options: {} })).toEqual({ ok: false, code: 'unknown-automation' })
    expect(await r.request({ type: 'automation.setAskEffects', automationId: id, askEffects: false })).toEqual({ ok: true })
    expect((await list(r))[0]).toMatchObject({ askEffects: false })
    r.engine.shutdown()
  })

  it('history.rerun rifà l’esecuzione con gli stessi dati; history.run dà la copia del progetto; il filtro "a mano" funziona', async () => {
    const { r, folder } = await rig()
    await r.hello()
    const project = agentProject(folder)
    const path = webhookPath()
    const id = await saveAutomation(r, project, { trigger: { kind: 'webhook', config: { path } }, inputs: { domanda: 'corpo' } })
    await registered(path)
    expect(await post(path, WEBHOOK_KEY, 'primo')).toBe(202)
    const first = await r.until((m) => m.type === 'gate.begin')
    await r.ended(first.runId as string)
    const again = (await r.request({ type: 'history.rerun', runId: first.runId })) as { ok: boolean; runId: string }
    expect(again).toMatchObject({ ok: true })
    await r.ended(again.runId)
    const rows = await history(r, { automationId: id })
    expect(rows).toHaveLength(2)
    expect(JSON.parse(rows[0].trigger_json)).toEqual(JSON.parse(rows[1].trigger_json))
    const detail = (await r.request({ type: 'history.run', runId: again.runId })) as { snapshot: { name: string } }
    expect(detail.snapshot).toMatchObject({ name: 'Prova R' })
    expect(await r.request({ type: 'history.rerun', runId: 'nessuna' })).toEqual({ ok: false, code: 'unknown-run' })
    // Nessuna esecuzione a mano: il filtro le esclude tutte.
    expect(await history(r, { manual: true })).toEqual([])
    r.engine.shutdown()
  })
})

describe('cartella: il rischio di ciclo con l’elenco delle automazioni (rifiniture, voce 2)', () => {
  it('automations.list dice le cartelle in cui il progetto scrive dentro quella osservata; vuoto se non ci sono, assente per gli altri inneschi', async () => {
    const { r, folder } = await rig()
    await r.hello()
    const watched = mkdtempSync(join(tmpdir(), 'arnia-osservata-'))
    const trigger = (dir: string) => ({ kind: 'file', config: { folder: dir, recursive: false, when: 'new', types: 'all', extensions: [], existing: 'ignore' } })
    const risky = await saveAutomation(r, agentProject(folder), { name: 'Ciclo', trigger: trigger(folder) })
    const safe = await saveAutomation(r, agentProject(folder), { name: 'Sicura', trigger: trigger(watched) })
    const hook = await saveAutomation(r, agentProject(folder), { name: 'Hook' })
    const items = await list(r)
    expect(items.find((i) => i.id === risky)).toMatchObject({ cycleRisk: [folder] })
    expect(items.find((i) => i.id === safe)).toMatchObject({ cycleRisk: [] })
    expect(items.find((i) => i.id === hook)?.cycleRisk).toBeUndefined()
    r.engine.shutdown()
  })
})

describe('cartella: il testo di un file lungo si taglia prima del modello (rifiniture, voce 8)', () => {
  it('oltre 30.000 caratteri l’Ingresso riceve il testo tagliato, ancora nell’involucro, e il Registro lo dice', async () => {
    const { r, folder } = await rig()
    await r.hello()
    const watched = mkdtempSync(join(tmpdir(), 'arnia-osservata-'))
    const id = await saveAutomation(r, agentProject(folder), {
      name: 'Lettura',
      trigger: { kind: 'file', config: { folder: watched, recursive: false, when: 'new', types: 'all', extensions: [], existing: 'ignore' } },
      inputs: { domanda: 'testo' },
    })
    const automations = (r.engine as unknown as { automations: { dispatch(a: string, p: unknown, k: null): { ok: boolean; runId: string } } }).automations
    const long = `<file name="lungo.txt">\n${'a'.repeat(45_000)}\n</file>`
    const short = `<file name="corto.txt">\nbreve\n</file>`
    const first = automations.dispatch(id, { fields: { testo: long }, untrusted: true }, null)
    const ended = await r.ended(first.runId)
    expect(ended.outcome).not.toBe('error')
    const events = r.received.filter((m) => m.type === 'run.event' && m.runId === first.runId).map((m) => m.event as Record<string, unknown>)
    expect(events).toContainEqual({ type: 'trimmed', moduleId: 'domanda', field: 'testo', kept: 30_000, total: 45_000 })
    const value = events.find((e) => e.type === 'values' && e.moduleId === 'domanda') as { values: Record<string, string> } | undefined
    const text = value!.values['domanda.text']
    expect(text.startsWith('<file name="lungo.txt">\n')).toBe(true)
    expect(text.endsWith('\n[Testo tagliato: altri 15000 caratteri non mostrati.]\n</file>')).toBe(true)
    expect(text.length).toBeLessThan(30_200)
    // Un testo corto non si tocca e non lascia righe.
    const second = automations.dispatch(id, { fields: { testo: short }, untrusted: true }, null)
    await r.ended(second.runId)
    expect(r.received.some((m) => m.type === 'run.event' && m.runId === second.runId && (m.event as { type: string }).type === 'trimmed')).toBe(false)
    r.engine.shutdown()
  })
})
