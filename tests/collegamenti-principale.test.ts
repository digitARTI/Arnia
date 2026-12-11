// @vitest-environment node
// Il percorso intero di un'automazione con il principale vero (cancello, registro delle automazioni, gestori) e il
// motore vero nello stesso processo, collegati come nell'app (docs/tappa-3-collegamenti.md). Solo le finestre di
// sistema, il modello e il disco degli strumenti sono finti.
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Engine } from '../src/engine/engine'
import { Broker } from '../src/main/broker'
import { ToolGate, type Confirmation } from '../src/main/gate'
import { Grants } from '../src/main/grants'
import { createAutomationHandlers } from '../src/main/handlers/automations'
import { createRunHandlers, setEngineNotices } from '../src/main/handlers/runs'
import { createToolHandlers } from '../src/main/handlers/tools'
import { createTriggerHandlers } from '../src/main/handlers/triggers'
import { CredentialStore } from '../src/main/credentials'
import { WebhookKeys } from '../src/main/webhook-keys'
import { McpStore } from '../src/main/mcp'
import { parseFromEngine, PROTOCOL_VERSION } from '../src/shared/protocol'
import { activateProva, CARTELLA, ORARIO } from '../src/main/prova-settimana'
import { readFileSync } from 'node:fs'
import { agentProject, FakeClock, settle, writeThenAnswer } from './fixtures/motore-r'

const crypto = { available: () => true, encrypt: (t: string) => t, decrypt: (t: string) => t }
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'arnia-collegamenti-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function app(options: { answer?: (q: Confirmation) => boolean } = {}) {
  const folder = mkdtempSync(join(dir, 'lavoro-'))
  const grants = new Grants(join(dir, 'autorizzazioni.json'))
  const mcp = new McpStore(join(dir, 'mcp.json'), crypto)
  const asked: Confirmation[] = []
  const confirm = async (q: Confirmation) => (asked.push(q), options.answer ? options.answer(q) : true)
  // Nessuna finestra di Arnia aperta: le conferme vanno in coda.
  const gate = new ToolGate({ grants, mcp, confirm, windowOpen: () => false })
  const written: string[] = []
  const tools = createToolHandlers({
    gate,
    grants,
    mcp,
    hub: { callTool: async () => '', discover: async () => mcp.list()[0], close: () => {} },
    runTool: async (name, args) => {
      if (name === 'write_file') {
        writeFileSync(join(folder, String(args.path)), String(args.content))
        written.push(String(args.path))
      }
      return 'Fatto.'
    },
    knowledge: async () => ({ text: '', files: 0, used: [], passages: 0, cut: false, tooLarge: [], tooLargeCount: 0, notText: [], notTextCount: 0, truncated: false }),
    confirm,
    chooseFolder: async () => folder,
    origins: { of: () => 'this-computer', trust: () => {} },
    running: new Map(),
    lang: () => 'it',
  })

  // Il trasporto: principale → motore con receive, motore → principale con i gestori veri.
  const clock = new FakeClock()
  const waiting = new Map<number, (body: unknown) => void>()
  let nextId = 1
  const toEngine = (type: string, body: Record<string, unknown> = {}) => engine.receive({ v: PROTOCOL_VERSION, type, ...body })
  const calls = {
    request: (type: string, body: Record<string, unknown>) =>
      new Promise<unknown>((resolve) => {
        const id = nextId++
        waiting.set(id, resolve)
        toEngine(type, { ...body, id })
      }),
    send: (type: string, body?: Record<string, unknown>) => toEngine(type, body),
  }
  const keys = new WebhookKeys(join(dir, 'webhook-chiavi.json'), crypto)
  const credentials = new CredentialStore(join(dir, 'credenziali.json'), crypto)
  const triggers = createTriggerHandlers({ grants, keys, credentials, engine: calls, runAutomation: (runId) => gate.automationOf(runId) })
  const automations = createAutomationHandlers({
    gate,
    grants,
    confirm,
    lang: () => 'it',
    engine: calls,
    queueChanged: () => runs.queueChanged(),
    triggers: { ensureWebhookKey: (id) => keys.ensure(id) !== null, accountAddress: triggers.accountAddress, forget: triggers.forget },
  })
  const runs = createRunHandlers({
    tools,
    gate,
    broker: new Broker(),
    running: new Map(),
    engine: { alive: true, ...calls, reply: (re, body) => toEngine('reply', { re, body }) },
    secrets: { profile: () => '', trigger: triggers.secret },
    serverName: (id) => id,
    automations,
  })
  const fromEngine: Record<string, unknown>[] = []
  const engine = new Engine({
    send: (raw) => {
      const parsed = parseFromEngine(raw)
      if (!parsed.ok) throw new Error(`messaggio non valido dal motore: ${parsed.error}`)
      const message = parsed.message
      fromEngine.push(message as Record<string, unknown>)
      if (message.type === 'reply') return void queueMicrotask(() => waiting.get(message.re)?.(message.body))
      queueMicrotask(() => void runs.engineMessage(message))
    },
    clock,
    archive: join(dir, 'archivio.db'),
    streamChat: (async (req: { messages: { role: string }[]; model: string }, onDelta: (t: string) => void) => {
      const result = await writeThenAnswer('Buongiorno')(req as never, 1)
      if (result.text) onDelta(result.text)
      return result
    }) as never,
  })
  return { folder, grants, gate, asked, written, clock, automations, runs, engine, fromEngine, calls, keys, credentials, triggers }
}

const until = async (test: () => boolean, rounds = 200): Promise<void> => {
  for (let i = 0; i < rounds && !test(); i++) await settle(1)
  if (!test()) throw new Error('condizione non raggiunta')
}

describe('un’automazione a orario, dal consenso alla fine (R, S, O, Y insieme)', () => {
  it('attivata con la finestra di sistema, parte all’ora, la conferma va in coda, la persona consente, finisce in archivio', async () => {
    const a = app()
    const counts: number[] = []
    const notices: { kind: string; title: string }[] = []
    setEngineNotices({ pendingChanged: (n) => counts.push(n), notify: (n) => notices.push(n) })
    await a.calls.request('hello', { userData: dir, lang: 'it', settings: {}, profiles: [{ id: 'ollama', baseUrl: 'http://127.0.0.1:1', local: true }], mcpServers: [] })
    const project = agentProject(a.folder)
    const first = a.clock.at + 60_000
    const activated = await a.automations['automation:activate']({
      id: 'mattino',
      name: 'Riepilogo del mattino',
      trigger: { kind: 'schedule', repeat: 'minutes', every: 5, anchor: first },
      project,
      options: { inputs: { domanda: 'quando' } },
    })
    expect(activated).toMatchObject({ ok: true })
    // La finestra di sistema dice l'orario in parole, calcolato dall'innesco vero.
    expect(a.asked[0]).toMatchObject({ kind: 'automation', name: 'Riepilogo del mattino', trigger: ['A orario', 'Ogni 5 minuti'] })
    a.grants.addFolder(project.id as string, a.folder)
    const list = (await a.calls.request('automations.list', {})) as { items: { id: string; enabled: boolean; nextDue: number }[] }
    expect(list.items).toEqual([expect.objectContaining({ id: 'mattino', enabled: true, nextDue: first })])

    // L'ora arriva: il motore registra l'esecuzione nel cancello con la copia congelata, che il principale riconosce.
    a.clock.advance(60_000)
    await until(() => a.automations['confirms:list']().length === 1)
    const [item] = a.automations['confirms:list']()
    expect(item).toMatchObject({ automationId: 'mattino', kind: 'write', target: 'uscita.txt' })
    expect(a.written).toEqual([])
    expect(counts.at(-1)).toBe(1)
    expect(notices).toEqual([expect.objectContaining({ kind: 'approval', title: 'Riepilogo del mattino' })])

    // La persona sceglie la voce: finestra di sistema, poi il motore ripete la richiesta identica e scrive.
    expect(await a.automations['confirms:ask'](item.id)).toEqual({ ok: true, allowed: true })
    await until(() => a.fromEngine.some((m) => m.type === 'run.ended'))
    expect(a.fromEngine.find((m) => m.type === 'run.ended')).toMatchObject({ outcome: 'done' })
    expect(a.written).toEqual(['uscita.txt'])
    expect(counts.at(-1)).toBe(0)
    const page = (await a.calls.request('history.query', { filter: { automationId: 'mattino' } })) as { rows: { status: string; id: string }[] }
    expect(page.rows).toEqual([expect.objectContaining({ status: 'done' })])
    // Finita: il cancello l'ha tolta.
    expect(a.gate.projectFor(page.rows[0].id)).toBeNull()
    a.engine.shutdown()
  })

  it('una copia cambiata nell’archivio del motore non parte: il principale la rifiuta e la cronologia lo dice', async () => {
    const a = app()
    await a.calls.request('hello', { userData: dir, lang: 'it', settings: {}, profiles: [{ id: 'ollama', baseUrl: 'http://127.0.0.1:1', local: true }], mcpServers: [] })
    const project = agentProject(a.folder)
    await a.automations['automation:activate']({ id: 'a1', name: 'Uno', trigger: { kind: 'schedule', repeat: 'minutes', every: 5, anchor: a.clock.at + 60_000 }, project })
    // Qualcuno salva nel motore una copia diversa, senza passare dalla finestra di sistema.
    const changed = { ...project, permissions: { ...(project.permissions as object), maxMinutes: 60 } }
    await a.calls.request('automation.save', {
      definition: { id: 'a1', name: 'Uno', trigger: { kind: 'schedule', config: { repeat: 'minutes', every: 5, anchor: a.clock.at + 60_000 } }, enabled: true },
      snapshot: changed,
      ledger: 'falsa',
    })
    await settle()
    a.clock.advance(60_000)
    await until(() => a.fromEngine.some((m) => m.type === 'gate.begin'))
    await settle()
    const page = (await a.calls.request('history.query', { filter: { automationId: 'a1' } })) as { rows: { status: string; detail: string }[] }
    expect(page.rows).toEqual([expect.objectContaining({ status: 'refused', detail: 'not-allowed' })])
    expect(a.written).toEqual([])
    a.engine.shutdown()
  })

  it('un innesco cambiato a mano nell’archivio del motore non parte: gate.begin confronta anche l’innesco salvato', async () => {
    const a = app()
    await a.calls.request('hello', { userData: dir, lang: 'it', settings: {}, profiles: [{ id: 'ollama', baseUrl: 'http://127.0.0.1:1', local: true }], mcpServers: [] })
    const project = agentProject(a.folder)
    a.grants.addFolder(project.id as string, a.folder)
    const anchor = a.clock.at + 60_000
    await a.automations['automation:activate']({ id: 'a2', name: 'Due', trigger: { kind: 'schedule', repeat: 'minutes', every: 5, anchor }, project })
    // Qualcuno cambia l'innesco direttamente nell'archivio (la copia del progetto resta quella consentita).
    const db = new DatabaseSync(join(dir, 'archivio.db'))
    db.prepare('UPDATE automations SET trigger_json = ? WHERE id = ?').run(JSON.stringify({ repeat: 'minutes', every: 10, anchor }), 'a2')
    db.close()
    // L'innesco riparte leggendo la riga cambiata.
    await a.calls.request('automation.setEnabled', { automationId: 'a2', enabled: false })
    await a.calls.request('automation.setEnabled', { automationId: 'a2', enabled: true })
    a.clock.advance(60_000)
    await until(() => a.fromEngine.some((m) => m.type === 'gate.begin'))
    await settle()
    const page = (await a.calls.request('history.query', { filter: { automationId: 'a2' } })) as { rows: { status: string; detail: string }[] }
    expect(page.rows).toEqual([expect.objectContaining({ status: 'refused', detail: 'not-allowed' })])
    expect(a.written).toEqual([])
    a.engine.shutdown()
  })
})

const hello = (a: ReturnType<typeof app>) =>
  a.calls.request('hello', { userData: dir, lang: 'it', settings: { webhookPort: 0 }, profiles: [{ id: 'ollama', baseUrl: 'http://127.0.0.1:1', local: true }], mcpServers: [] })
const hookPath = () => randomBytes(32).toString('base64url')

describe('webhook: dal consenso alla richiesta, con il custode della chiave nel principale (W)', () => {
  it('l’attivazione crea la chiave cifrata; il motore riceve solo l’impronta; una POST con la chiave fa partire l’esecuzione', async () => {
    const a = app()
    await hello(a)
    const project = agentProject(a.folder)
    a.grants.addFolder(project.id as string, a.folder)
    const path = hookPath()
    expect(await a.automations['automation:activate']({ id: 'ordini', name: 'Ordini', trigger: { kind: 'webhook', path }, project, options: { inputs: { domanda: 'corpo' } } })).toMatchObject({ ok: true })
    const key = a.triggers['webhook:secret']('ordini')
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/)
    // Il motore ha chiesto l'impronta, mai la chiave.
    await until(() => a.fromEngine.some((m) => m.type === 'secret.get' && m.kind === 'webhook-digest'))
    const digestReply = a.fromEngine.find((m) => m.type === 'secret.get' && m.kind === 'webhook-digest')
    expect(digestReply).toMatchObject({ of: 'ordini' })
    expect(JSON.stringify(a.fromEngine)).not.toContain(key!)
    let status = 0
    for (let i = 0; i < 100 && status !== 202; i++) {
      await settle(2)
      const port = a.engine.webhookHub()!.port()
      status = await fetch(`http://127.0.0.1:${port}/a/${path}`, { method: 'POST', headers: { 'content-type': 'text/plain', 'x-arnia-chiave': key! }, body: 'Ordine 7' })
        .then((r) => r.status)
        .catch(() => 0)
    }
    expect(status).toBe(202)
    await until(() => a.automations['confirms:list']().length === 1, 2_000)
    expect(a.automations['confirms:list']()[0]).toMatchObject({ automationId: 'ordini', kind: 'write' })
    a.engine.shutdown()
  })

  it('l’impronta solo per un’automazione webhook consentita; la chiave all’interfaccia solo per quella; rinnovarla la cambia nel motore', async () => {
    const a = app()
    await hello(a)
    const project = agentProject(a.folder)
    await a.automations['automation:activate']({ id: 'w', name: 'W', trigger: { kind: 'webhook', path: hookPath() }, project })
    await a.automations['automation:activate']({ id: 'o', name: 'O', trigger: { kind: 'schedule', repeat: 'minutes', every: 5, anchor: a.clock.at + 600_000 }, project })
    expect(a.triggers.secret('webhook-digest', 'w')).toMatch(/^[0-9a-f]{64}$/)
    expect(a.triggers.secret('webhook-digest', 'o')).toBeNull()
    expect(a.triggers.secret('webhook-digest', 'nessuna')).toBeNull()
    expect(a.triggers['webhook:secret']('o')).toBeNull()
    expect(a.triggers['webhook:secret'](3)).toBeNull()
    const old = a.triggers['webhook:secret']('w')
    const fresh = a.triggers['webhook:renew']('w')
    expect(fresh).not.toBe(old)
    expect(a.triggers['webhook:secret']('w')).toBe(fresh)
    expect(a.triggers['webhook:renew']('o')).toBeNull()
    // Tolta l'automazione, sparisce anche la chiave.
    await a.automations['automation:forget']('w')
    expect(a.keys.get('w')).toBeNull()
    a.engine.shutdown()
  })
})

describe('cartella: solo una cartella autorizzata per il progetto (C)', () => {
  it('una cartella non scelta con la finestra di sistema non si osserva, e la finestra dell’attivazione non si apre', async () => {
    const a = app()
    await hello(a)
    const project = agentProject(a.folder)
    const trigger = { kind: 'file', folder: a.folder, recursive: false, when: 'new', types: 'all', extensions: [], existing: 'ignore' }
    expect(await a.automations['automation:activate']({ id: 'f', name: 'F', trigger, project })).toEqual({ ok: false, code: 'folder-not-allowed' })
    expect(a.asked).toEqual([])
    a.grants.addFolder(project.id as string, a.folder)
    expect(await a.automations['automation:activate']({ id: 'f', name: 'F', trigger, project })).toMatchObject({ ok: true })
    // Una cartella autorizzata per un altro progetto non vale.
    const other = { ...project, id: 'altro' }
    expect(await a.automations['automation:activate']({ id: 'g', name: 'G', trigger, project: other })).toEqual({ ok: false, code: 'folder-not-allowed' })
    a.engine.shutdown()
  })
})

describe('cartella: il rischio di ciclo nella finestra dell’attivazione (rifiniture, voce 2)', () => {
  const fileTrigger = (folder: string, recursive = false) => ({ kind: 'file', folder, recursive, when: 'new', types: 'all', extensions: [], existing: 'ignore' })

  it('un Agente che scrive nella cartella osservata: la finestra di sistema lo dice con la cartella', async () => {
    const a = app()
    await hello(a)
    const project = agentProject(a.folder)
    a.grants.addFolder(project.id as string, a.folder)
    expect(await a.automations['automation:activate']({ id: 'f', name: 'F', trigger: fileTrigger(a.folder), project })).toMatchObject({ ok: true })
    expect(a.asked[0]).toMatchObject({ kind: 'automation', cycle: [a.folder] })
    a.engine.shutdown()
  })

  it('una cartella di lavoro dentro quella osservata conta solo con "anche nelle sottocartelle"; una che la contiene conta sempre', async () => {
    const a = app()
    await hello(a)
    const inner = join(a.folder, 'uscita')
    const watched = join(a.folder, 'in arrivo')
    const intoInner = agentProject(inner)
    a.grants.addFolder(intoInner.id as string, a.folder)
    a.grants.addFolder(intoInner.id as string, watched)
    await a.automations['automation:activate']({ id: 'f1', name: 'F1', trigger: fileTrigger(a.folder, false), project: intoInner })
    await a.automations['automation:activate']({ id: 'f2', name: 'F2', trigger: fileTrigger(a.folder, true), project: intoInner })
    // L'Agente lavora in tutta la cartella che contiene quella osservata: può scriverci dentro.
    await a.automations['automation:activate']({ id: 'f3', name: 'F3', trigger: fileTrigger(watched), project: agentProject(a.folder) })
    expect(a.asked.map((q) => (q as { cycle?: string[] }).cycle ?? [])).toEqual([[], [inner], [a.folder]])
    a.engine.shutdown()
  })

  it('un innesco che non è su cartella non ha rischio di ciclo', async () => {
    const a = app()
    await hello(a)
    await a.automations['automation:activate']({ id: 's', name: 'S', trigger: { kind: 'schedule', repeat: 'minutes', every: 5, anchor: a.clock.at + 600_000 }, project: agentProject(a.folder) })
    expect((a.asked[0] as { cycle?: string[] }).cycle ?? []).toEqual([])
    a.engine.shutdown()
  })
})

describe('email: account e segreti nel principale (E)', () => {
  it('la finestra di sistema mostra l’indirizzo; la password va al motore solo per l’account di un’automazione consentita o in prova', async () => {
    const a = app()
    await hello(a)
    const saved = a.triggers['mail:save']({ kind: 'gmail', address: 'anna@gmail.com', password: 'abcd efgh ijkl mnop' })
    if (!saved.ok) throw new Error('account non salvato')
    const accountId = saved.account.id
    expect(a.triggers['mail:accounts']()).toEqual([expect.objectContaining({ id: accountId, address: 'anna@gmail.com', hasPassword: true })])
    expect(JSON.stringify(a.triggers['mail:accounts']())).not.toContain('abcd')
    expect(a.triggers.secret('imap', accountId)).toBeNull()
    await a.automations['automation:activate']({ id: 'm', name: 'Posta', trigger: { kind: 'email', accountId, folder: 'INBOX', from: '', subject: '', check: 5 }, project: agentProject(a.folder) })
    expect(a.asked[0]).toMatchObject({ kind: 'automation', trigger: expect.arrayContaining(['Nuova email', 'accountId: anna@gmail.com']) })
    expect(JSON.parse(a.triggers.secret('imap', accountId)!)).toMatchObject({ user: 'anna@gmail.com', password: 'abcdefghijklmnop' })
    expect(a.triggers.secret('imap', 'altro')).toBeNull()
    expect(a.triggers['mail:save']({ kind: 'gmail', address: 'x', extra: 1 })).toEqual({ ok: false, code: 'bad-host' })
    a.engine.shutdown()
  })

  it('la password va al motore solo per un’automazione accesa: spenta non più, anche dopo un riavvio; riaccesa sì (rifiniture, voce 1)', async () => {
    const a = app()
    await hello(a)
    const saved = a.triggers['mail:save']({ kind: 'gmail', address: 'anna@gmail.com', password: 'abcdefghijklmnop' })
    if (!saved.ok) throw new Error('account non salvato')
    const accountId = saved.account.id
    const trigger = { kind: 'email', accountId, folder: 'INBOX', from: '', subject: '', check: 5 }
    expect(await a.automations['automation:activate']({ id: 'm', name: 'Posta', trigger, project: agentProject(a.folder) })).toMatchObject({ ok: true })
    expect(a.triggers.secret('imap', accountId)).not.toBeNull()
    expect(await a.automations['automation:enabled']({ id: 'm', on: false })).toMatchObject({ ok: true })
    expect(a.triggers.secret('imap', accountId)).toBeNull()
    // Il registro del principale lo ricorda: dopo un riavvio di Arnia resta spenta.
    expect(new Grants(join(dir, 'autorizzazioni.json')).automation('m')).toMatchObject({ enabled: false })
    // La prova del collegamento chiesta dalla persona vale lo stesso, solo per la sua durata.
    a.credentials.beginTest(accountId)
    expect(a.triggers.secret('imap', accountId)).not.toBeNull()
    a.credentials.endTest(accountId)
    expect(a.triggers.secret('imap', accountId)).toBeNull()
    expect(await a.automations['automation:enabled']({ id: 'm', on: true })).toMatchObject({ ok: true })
    expect(a.triggers.secret('imap', accountId)).not.toBeNull()
    a.engine.shutdown()
  })

  it('"Esegui ora" di un’automazione email spenta: la bozza ha la password solo per l’esecuzione registrata di quell’automazione', async () => {
    const a = app()
    await hello(a)
    const saved = a.triggers['mail:save']({ kind: 'gmail', address: 'anna@gmail.com', password: 'abcdefghijklmnop' })
    if (!saved.ok) throw new Error('account non salvato')
    const accountId = saved.account.id
    const project = agentProject(a.folder)
    const trigger = { kind: 'email', accountId, folder: 'INBOX', from: '', subject: '', check: 5 }
    await a.automations['automation:activate']({ id: 'm', name: 'Posta', trigger, project })
    await a.automations['automation:enabled']({ id: 'm', on: false })
    const { kind, ...config } = trigger
    expect(a.automations.gateBegin({ runId: 'r1', project, automationId: 'm', trigger: { kind, config } })).toEqual({ ok: true })
    expect(a.triggers.secret('imap', accountId, 'r1')).not.toBeNull()
    expect(a.triggers.secret('imap', accountId, 'altra')).toBeNull()
    expect(a.triggers.secret('imap', accountId)).toBeNull()
    a.gate.end('r1')
    expect(a.triggers.secret('imap', accountId, 'r1')).toBeNull()
    a.engine.shutdown()
  })

  it('mail:test apre la prova solo per la sua durata; senza account o con il motore fermo risponde senza aspettare', async () => {
    const a = app()
    await hello(a)
    const saved = a.triggers['mail:save']({ kind: 'icloud', address: 'anna@icloud.com', password: 'abcd-efgh-ijkl-mnop' })
    if (!saved.ok) throw new Error('account non salvato')
    expect(await a.triggers['mail:test']('nessuno')).toEqual({ ok: false, code: 'no-account' })
    const calls: string[] = []
    const stopped = createTriggerHandlers({
      grants: a.grants,
      keys: a.keys,
      credentials: a.credentials,
      engine: {
        request: async (type) => {
          calls.push(type)
          // Durante la prova il motore può avere la password.
          expect(a.credentials.secretFor(saved.account.id, () => false)).not.toBeNull()
          throw { code: 'engine-stopped' }
        },
        send: () => {},
      },
    })
    expect(await stopped['mail:test'](saved.account.id)).toEqual({ ok: false, code: 'other' })
    expect(calls).toEqual(['mail.test'])
    // Finita la prova, non più.
    expect(a.credentials.secretFor(saved.account.id, () => false)).toBeNull()
    expect(a.triggers['mail:remove'](saved.account.id)).toBe(true)
    expect(a.triggers['mail:accounts']()).toEqual([])
    a.engine.shutdown()
  })
})

describe('il pannello con il principale vero (U)', () => {
  it('cambiare nome o innesco senza "Aggiorna" tiene la copia consentita; una copia cambiata nel motore non si riusa', async () => {
    const a = app()
    await hello(a)
    const project = agentProject(a.folder)
    const anchor = a.clock.at + 600_000
    await a.automations['automation:activate']({ id: 'k', name: 'Uno', trigger: { kind: 'schedule', repeat: 'minutes', every: 5, anchor }, project })
    expect(await a.automations['automation:activate']({ id: 'k', name: 'Due', trigger: { kind: 'schedule', repeat: 'minutes', every: 10, anchor }, project: null })).toMatchObject({ ok: true })
    expect(a.asked).toHaveLength(2)
    const list = (await a.calls.request('automations.list', {})) as { items: { name: string; trigger: { every: number } }[] }
    expect(list.items[0]).toMatchObject({ name: 'Due', trigger: { every: 10 } })
    // Qualcuno cambia la copia nell'archivio: "tieni la copia" non la riusa.
    const db = new DatabaseSync(join(dir, 'archivio.db'))
    const changed = { ...project, permissions: { ...(project.permissions as object), maxMinutes: 60 } }
    db.prepare("INSERT INTO snapshots (hash, project_id, name, json, created_at) VALUES ('falsa', 'p', 'P', ?, 0)").run(JSON.stringify(changed))
    db.prepare("UPDATE automations SET snapshot_hash = 'falsa' WHERE id = 'k'").run()
    db.close()
    expect(await a.automations['automation:activate']({ id: 'k', name: 'Tre', trigger: { kind: 'schedule', repeat: 'minutes', every: 10, anchor }, project: null })).toEqual({ ok: false, code: 'invalid' })
    // Una nuova automazione non ha una copia da tenere.
    expect(await a.automations['automation:activate']({ id: 'nuova', name: 'N', trigger: { kind: 'schedule', repeat: 'daily', times: ['08:00'] }, project: null })).toEqual({ ok: false, code: 'invalid' })
    a.engine.shutdown()
  })

  it('automation:options salva solo le scelte, senza finestra; automation:effects aggiorna anche il valore mostrato', async () => {
    const a = app()
    await hello(a)
    const project = agentProject(a.folder)
    await a.automations['automation:activate']({ id: 'p', name: 'P', trigger: { kind: 'schedule', repeat: 'daily', times: ['08:00'] }, project })
    const asked = a.asked.length
    expect(await a.automations['automation:options']({ id: 'p', concurrency: 'skip', dayCapUsd: 1, notify: { success: true } })).toEqual({ ok: true })
    expect(a.asked).toHaveLength(asked)
    expect(await a.automations['automation:options']({ id: 'p', name: 'altro' })).toEqual({ ok: false, code: 'invalid' })
    expect(await a.automations['automation:options']({ id: 'nessuna' })).toEqual({ ok: false, code: 'unknown' })
    expect(await a.automations['automation:effects']({ id: 'p', on: false })).toEqual({ ok: true })
    const list = (await a.calls.request('automations.list', {})) as { items: Record<string, unknown>[] }
    expect(list.items[0]).toMatchObject({ concurrency: 'skip', dayCapUsd: 1, askEffects: false })
    a.engine.shutdown()
  })
})

describe('righe di sistema per la Cronologia (rifiniture, voce 15)', () => {
  it('history:system passa il filtro al motore e risponde con le righe; un filtro sbagliato no; motore fermo con un codice', async () => {
    const a = app()
    await hello(a)
    a.calls.send('system', { event: 'suspend' })
    await settle(2)
    const reply = (await a.automations['history:system']({ limit: 10 })) as { ok: true; items: { event: string }[] }
    expect(reply.ok).toBe(true)
    expect(reply.items.map((i) => i.event)).toEqual(['suspend', 'start'])
    expect(await a.automations['history:system']({ limit: 1000 })).toEqual({ ok: false, code: 'invalid' })
    expect(await a.automations['history:system']({ extra: 1 })).toEqual({ ok: false, code: 'invalid' })
    a.engine.shutdown()
    const stopped = createAutomationHandlers({
      gate: a.gate,
      grants: a.grants,
      confirm: async () => true,
      lang: () => 'it',
      engine: { request: async () => Promise.reject({ code: 'engine-stopped' }), send: () => {} },
    })
    expect(await stopped['history:system'](undefined)).toEqual({ ok: false, code: 'engine-stopped' })
  })
})

describe('voce 14: ARNIA_PROVA_SETTIMANA attiva le due automazioni della prova senza il pannello', () => {
  it('da stato.json, con la finestra di sistema e la cartella autorizzata; la seconda volta non rifà niente', async () => {
    const a = app()
    await a.calls.request('hello', { userData: dir, lang: 'it', settings: {}, profiles: [{ id: 'ollama', baseUrl: 'http://127.0.0.1:1', local: true }], mcpServers: [] })
    const base = mkdtempSync(join(dir, 'prova-'))
    const cartella = mkdtempSync(join(dir, 'in-arrivo-'))
    const progetto = (id: string, nome: string) => ({
      format: 'arnia.project',
      version: 1,
      id,
      name: nome,
      description: '',
      modules: [
        { id: 'ingresso', type: 'input', name: 'Ingresso', config: { question: '?' } },
        { id: 'risposta', type: 'output', name: 'Risposta', config: { format: 'plain' } },
      ],
      connections: [{ from: { module: 'ingresso', port: 'text' }, to: { module: 'risposta', port: 'text' } }],
      permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
    })
    const nomi = { orario: 'Prova settimana, orario', cartella: 'Prova settimana, cartella' }
    writeFileSync(join(base, 'stato.json'), JSON.stringify({ versione: 1, cartella, nomi }))
    writeFileSync(join(base, 'prova-orario.arnia.json'), JSON.stringify(progetto('prova-settimana-orario', nomi.orario)))
    writeFileSync(join(base, 'prova-cartella.arnia.json'), JSON.stringify(progetto('prova-settimana-cartella', nomi.cartella)))
    const deps = {
      readFile: (path: string) => readFileSync(path, 'utf8'),
      existing: async () => ((await a.calls.request('automations.list', {})) as { items: { id: string }[] }).items.map((i) => i.id),
      activate: (request: unknown) => a.automations['automation:activate'](request),
      allowFolder: (project: string, folder: string) => a.grants.addFolder(project, folder),
      now: () => a.clock.now(),
      timeZone: () => 'Europe/Rome',
      log: () => {},
    }
    expect(await activateProva(base, deps)).toEqual({ [ORARIO]: 'attivata', [CARTELLA]: 'attivata' })
    // Le finestre di sistema, una per automazione, come dal pannello.
    expect(a.asked.map((q) => q.kind === 'automation' && q.name)).toEqual([nomi.orario, nomi.cartella])
    expect(a.grants.hasFolder('prova-settimana-cartella', cartella)).toBe(true)
    const list = (await a.calls.request('automations.list', {})) as { items: { id: string; enabled: boolean; triggerKind: string; nextDue: number | null; triggerText: string | null }[] }
    const orario = list.items.find((i) => i.id === ORARIO)!
    expect(orario).toMatchObject({ enabled: true, triggerKind: 'schedule', triggerText: expect.stringMatching(/ogni ora/i) })
    // La prima occorrenza è all'ora piena dopo adesso.
    expect(orario.nextDue! % 3_600_000).toBe(0)
    expect(orario.nextDue! - a.clock.now()).toBeGreaterThan(0)
    expect(orario.nextDue! - a.clock.now()).toBeLessThanOrEqual(3_600_000)
    expect(list.items.find((i) => i.id === CARTELLA)).toMatchObject({ enabled: true, triggerKind: 'file' })
    // Al riavvio non si rifà niente.
    expect(await activateProva(base, deps)).toEqual({ [ORARIO]: 'già attiva', [CARTELLA]: 'già attiva' })
    expect(a.asked).toHaveLength(2)
    // Senza stato.json non succede niente.
    expect(await activateProva(join(dir, 'nessuna'), deps)).toEqual({ errore: 'stato' })
    a.engine.shutdown()
  })
})
