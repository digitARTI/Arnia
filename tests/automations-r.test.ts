// @vitest-environment node
// Il distributore delle automazioni, la coda delle approvazioni, la concorrenza, i limiti di spesa,
// Ferma tutto e la conservazione dell'archivio (docs/tappa-3.md, 3.4, 4.4, 4.5, 4.6; decisioni 11.5-11.7).
import { canStart, globalLimit, limitOf, MAX_QUEUED, onArrival } from '../src/engine/concurrency'
import { pruneArchive, retentionDays } from '../src/engine/retention'
import { capReached, dayKey, firstNotice, spendGuard } from '../src/engine/spend'
import { openStore } from '../src/engine/store'
import { agentProject, archiveFile, FakeClock, fire, never, Rig, saveAutomation, settle, workFolder, writer, writeThenAnswer, type Message } from './fixtures/motore-r'

const HOUR = 3_600_000

async function rig(script = writeThenAnswer(), settings: Record<string, unknown> = {}) {
  const folder = workFolder()
  const counts = new Map<string, number>()
  const r = new Rig(archiveFile(), new FakeClock(), script, writer(folder, counts))
  await r.hello(undefined, { webhookPort: 0, ...settings })
  return { r, folder, counts }
}

const notices = (r: Rig, kind: string) => r.received.filter((m) => m.type === 'notify' && m.kind === kind)

describe('concorrenza: decisioni', () => {
  it('una alla volta, salta, in parallelo fino a 3, limite globale 1-5', () => {
    expect(onArrival('queue', 1, 1, 0)).toBe('queue')
    expect(onArrival('queue', 1, 1, MAX_QUEUED)).toBe('queue-full')
    expect(onArrival('skip', 1, 1, 0)).toBe('skip')
    expect(onArrival('skip', 1, 0, 0)).toBe('queue')
    expect(limitOf('parallel', 9)).toBe(3)
    expect(limitOf('queue', 3)).toBe(1)
    expect(globalLimit(undefined)).toBe(2)
    expect(globalLimit(9)).toBe(5)
    expect(globalLimit(0)).toBe(1)
    expect(canStart('parallel', 3, 2, 1, 2)).toBe(true)
    expect(canStart('parallel', 3, 2, 2, 2)).toBe(false)
  })
})

describe('il distributore', () => {
  it('un’automazione parte da un innesco, lavora e finisce; la cronologia la mostra', async () => {
    const { r, counts, folder } = await rig()
    const id = await saveAutomation(r, agentProject(folder))
    const list = (await r.request({ type: 'automations.list' })) as { items: { id: string; enabled: boolean; triggerKind: string }[]; paused: boolean }
    expect(list).toMatchObject({ paused: false, items: [{ id, enabled: true, triggerKind: 'webhook' }] })
    const started = fire(r, id, { testo: 'Scrivi' }, 'chiave-1')
    expect(started.ok).toBe(true)
    expect(await r.ended(started.runId!)).toMatchObject({ outcome: 'done' })
    expect(counts.get('uscita.txt')).toBe(1)
    // Nessuna finestra: per un'automazione non arrivano domande alla finestra.
    expect(r.received.some((m) => m.type === 'run.ask')).toBe(false)
    // Il principale ha registrato l'esecuzione nel cancello e la chiude alla fine.
    expect(r.received.find((m) => m.type === 'gate.begin')).toMatchObject({ runId: started.runId, automationId: id })
    expect(r.received.some((m) => m.type === 'gate.end' && m.runId === started.runId)).toBe(true)
    // La stessa chiave dell'innesco non fa partire una seconda esecuzione.
    expect(fire(r, id, { testo: 'Scrivi' }, 'chiave-1')).toEqual({ ok: false, code: 'duplicate' })
    const page = (await r.request({ type: 'history.query', filter: { automationId: id } })) as { rows: { id: string; status: string; kind: string }[]; next: string | null }
    expect(page.rows).toEqual([expect.objectContaining({ id: started.runId, status: 'done', kind: 'automation' })])
  })

  it('il cancello rifiuta: l’esecuzione è registrata rifiutata e non lavora', async () => {
    const { r, folder } = await rig()
    r.gate = () => ({ ok: false, code: 'not-allowed' })
    const id = await saveAutomation(r, agentProject(folder))
    const { runId } = fire(r, id)
    await settle()
    const history = (await r.request({ type: 'history.run', runId })) as { run: { status: string; detail: string } }
    expect(history.run).toMatchObject({ status: 'refused', detail: 'not-allowed' })
    expect(r.modelCalls).toBe(0)
  })

  it('spenta o in pausa non parte da un innesco; "Esegui ora" sì', async () => {
    const { r, folder } = await rig()
    const id = await saveAutomation(r, agentProject(folder), { enabled: false })
    expect(fire(r, id)).toEqual({ ok: false, code: 'disabled' })
    await r.request({ type: 'automation.setEnabled', automationId: id, enabled: true })
    r.send({ type: 'automations.pause', paused: true })
    expect(fire(r, id)).toEqual({ ok: false, code: 'paused' })
    const now = (await r.request({ type: 'automation.runNow', automationId: id })) as { ok: boolean; runId: string }
    expect(now.ok).toBe(true)
    expect(((await r.request({ type: 'automations.list' })) as { paused: boolean }).paused).toBe(true)
  })

  it('una alla volta: le altre aspettano in fila e partono dopo; con "salta" si registrano saltate', async () => {
    let release: (() => void) | null = null
    const { r, folder } = await rig((req, n) => (n === 1 ? new Promise((resolve) => (release = () => resolve({ text: 'Fatto' }))) : writeThenAnswer()(req, n)))
    const id = await saveAutomation(r, agentProject(folder))
    const a = fire(r, id)
    const b = fire(r, id)
    await r.until((m) => m.type === 'secret.get' && m.kind === 'profile')
    await settle()
    expect(((await r.request({ type: 'history.run', runId: b.runId })) as { run: { status: string } }).run.status).toBe('queued')
    release!()
    expect(await r.ended(a.runId!)).toMatchObject({ outcome: 'done' })
    expect(await r.ended(b.runId!)).toMatchObject({ outcome: 'done' })

    const skip = await saveAutomation(r, agentProject(folder), { name: 'Salta', concurrency: 'skip' })
    r.script = () => never()
    const first = fire(r, skip)
    const second = fire(r, skip)
    expect(first.ok).toBe(true)
    expect(second).toMatchObject({ ok: false, code: 'busy' })
    expect(((await r.request({ type: 'history.run', runId: second.runId })) as { run: { status: string } }).run.status).toBe('skipped')
  })

  it('limite globale: due automazioni insieme, la terza aspetta', async () => {
    const { r, folder } = await rig(() => never())
    const ids = [await saveAutomation(r, agentProject(folder), { name: 'A' }), await saveAutomation(r, agentProject(folder), { name: 'B' }), await saveAutomation(r, agentProject(folder), { name: 'C' })]
    const runs = ids.map((id) => fire(r, id).runId!)
    await settle()
    const status = async (runId: string) => ((await r.request({ type: 'history.run', runId })) as { run: { status: string } }).run.status
    expect([await status(runs[0]), await status(runs[1]), await status(runs[2])]).toEqual(['running', 'running', 'queued'])
    // In fila al massimo 10 per automazione: oltre si scartano e la cronologia lo dice.
    for (let i = 0; i < 10; i++) fire(r, ids[2])
    expect(fire(r, ids[2])).toMatchObject({ ok: false, code: 'queue-full' })
  })

  it('valvola: oltre le esecuzioni al giorno l’automazione va in errore con notifica', async () => {
    const { r, folder } = await rig()
    const id = await saveAutomation(r, agentProject(folder), { maxRunsDay: 2 })
    for (let i = 0; i < 2; i++) expect(await r.ended(fire(r, id).runId!)).toMatchObject({ outcome: 'done' })
    expect(fire(r, id)).toEqual({ ok: false, code: 'too-many-runs' })
    expect(notices(r, 'error')).toHaveLength(1)
    const list = (await r.request({ type: 'automations.list' })) as { items: { state: string; stateDetail: string }[] }
    expect(list.items[0]).toMatchObject({ state: 'error', stateDetail: 'too-many-runs' })
    // In errore non parte più finché la persona non la riattiva.
    expect(fire(r, id)).toEqual({ ok: false, code: 'disabled' })
  })
})

describe('limiti di spesa del giorno e del mese', () => {
  it('superato il limite del giorno: le esecuzioni seguenti sono rifiutate senza partire, notifica una volta sola', async () => {
    const { r, folder } = await rig()
    // 1000 + 1000 token a 1 dollaro per milione: 0,002 dollari per chiamata, due chiamate per esecuzione.
    r.script = (req, n) => ({ ...(writeThenAnswer()(req, n) as object), usage: { inputTokens: 1000, outputTokens: 1000 } }) as never
    const id = await saveAutomation(r, agentProject(folder, { profile: 'rete', priceIn: 1 }), { dayCapUsd: 0.003 })
    expect(await r.ended(fire(r, id).runId!)).toMatchObject({ outcome: 'done' })
    const refused = fire(r, id)
    expect(refused).toMatchObject({ ok: false, code: 'day-cap' })
    fire(r, id)
    expect(((await r.request({ type: 'history.run', runId: refused.runId })) as { run: { status: string; detail: string } }).run).toMatchObject({ status: 'refused', detail: 'day-cap' })
    expect(notices(r, 'error')).toHaveLength(1)
    // Il giorno dopo si riparte.
    r.clock.advance(24 * HOUR)
    expect(fire(r, id).ok).toBe(true)
  })

  it('il limite si controlla prima di ogni chiamata: a metà esecuzione si ferma con max-cost', async () => {
    const { r, folder } = await rig()
    r.script = (req, n) => ({ ...(writeThenAnswer()(req, n) as object), usage: { inputTokens: 1000, outputTokens: 1000 } }) as never
    const id = await saveAutomation(r, agentProject(folder, { profile: 'rete', priceIn: 1 }), { dayCapUsd: 0.001 })
    const { runId } = fire(r, id)
    expect(await r.ended(runId!)).toMatchObject({ outcome: 'error' })
    expect(r.modelCalls).toBe(1)
    const error = r.received.find((m) => m.type === 'run.event' && (m.event as Message).type === 'error')!.event
    expect(error).toMatchObject({ code: 'max-cost', cause: 'day-cap' })
  })

  it('con un limite, un servizio in rete senza prezzo non si interroga', async () => {
    const { r, folder } = await rig()
    const id = await saveAutomation(r, agentProject(folder, { profile: 'rete' }), { monthCapUsd: 5 })
    const { runId } = fire(r, id)
    expect(await r.ended(runId!)).toMatchObject({ outcome: 'error' })
    expect(r.modelCalls).toBe(0)
  })

  it('totali per giorno e per mese, dall’archivio', () => {
    const store = openStore(':memory:').store!
    const at = new Date(2026, 11, 11, 12).getTime()
    store.addSpend(dayKey(at), 'a', 0.5)
    store.addSpend(dayKey(new Date(2026, 11, 1).getTime()), 'a', 1)
    expect(capReached(store, { id: 'a', day_cap_usd: 0.5, month_cap_usd: null }, at)).toBe('day-cap')
    expect(capReached(store, { id: 'a', day_cap_usd: 1, month_cap_usd: 1.5 }, at)).toBe('month-cap')
    expect(capReached(store, { id: 'a', day_cap_usd: null, month_cap_usd: null }, at)).toBeNull()
    expect(capReached(store, { id: 'a', day_cap_usd: 1, month_cap_usd: 2 }, at)).toBeNull()
    const guard = spendGuard(store, { id: 'a', day_cap_usd: 1, month_cap_usd: null }, () => at)
    expect(guard({ profile: 'p', model: 'm', messages: [] })).toBe('no-price')
    expect(firstNotice(store, 'a', 'day-cap', at)).toBe(true)
    expect(firstNotice(store, 'a', 'day-cap', at)).toBe(false)
    store.close()
  })
})

describe('coda delle approvazioni', () => {
  it('un’Approvazione umana in un’automazione va in coda con una notifica, sopravvive a un arresto e si risponde dalla coda', async () => {
    const folder = workFolder()
    const counts = new Map<string, number>()
    const archive = archiveFile()
    const clock = new FakeClock()
    let r = new Rig(archive, clock, writeThenAnswer(), writer(folder, counts))
    await r.hello()
    const id = await saveAutomation(r, agentProject(folder, { approval: true }))
    const { runId } = fire(r, id)
    await r.until((m) => m.type === 'notify' && m.kind === 'approval')
    expect(r.received.some((m) => m.type === 'run.ask')).toBe(false)
    expect(r.received.find((m) => m.type === 'pending.changed')).toMatchObject({ count: 1 })
    r.engine.abandon()

    r = new Rig(archive, clock, writeThenAnswer(), writer(folder, counts))
    await r.hello()
    await settle()
    const list = (await r.request({ type: 'pending.list' })) as { items: { id: string; kind: string; automationId: string; expiresAt: number }[] }
    expect(list.items).toHaveLength(1)
    expect(list.items[0]).toMatchObject({ kind: 'review', automationId: id, expiresAt: clock.at + 72 * HOUR })
    // Una conferma (confirm.answer) non vale per una domanda di contenuto, e pending.answer non vale per le conferme.
    expect(await r.request({ type: 'pending.answer', pendingId: list.items[0].id, answer: 'sì' })).toEqual({ ok: false })
    expect(await r.request({ type: 'pending.answer', pendingId: list.items[0].id, answer: { approved: true, text: 'Fatto!' } })).toEqual({ ok: true })
    expect(await r.ended(runId!)).toMatchObject({ outcome: 'done' })
    // Lo strumento non si è ripetuto e il modello non è stato richiamato.
    expect(counts.get('uscita.txt')).toBe(1)
    expect(r.modelCalls).toBe(0)
    const output = r.received.find((m) => m.type === 'run.event' && (m.event as Message).type === 'output')!.event as { text: string }
    expect(output.text).toBe('Fatto!')
  })

  it('una domanda senza risposta per 72 ore scade: l’esecuzione si ferma, mai un sì', async () => {
    const { r, folder } = await rig()
    const id = await saveAutomation(r, agentProject(folder, { approval: true }))
    const { runId } = fire(r, id)
    await r.until((m) => m.type === 'notify' && m.kind === 'approval')
    r.clock.advance(72 * HOUR + 60_000)
    expect(await r.ended(runId!)).toMatchObject({ outcome: 'stopped', summary: 'expired' })
    const history = (await r.request({ type: 'history.run', runId })) as { run: { status: string; detail: string } }
    expect(history.run).toMatchObject({ status: 'stopped', detail: 'expired' })
    expect(((await r.request({ type: 'pending.list' })) as { items: unknown[] }).items).toEqual([])
  })

  it('la conferma di un effetto (pacchetto S) va in coda e si risponde solo con confirm.answer', async () => {
    const folder = workFolder()
    const counts = new Map<string, number>()
    let confirmed = false
    const r = new Rig(archiveFile(), new FakeClock(), writeThenAnswer(), (request, reply) => {
      // `message` è il codice della voce nella coda del principale (docs/tappa-3-S.md).
      if (!confirmed) return reply({ ok: false, code: 'needs-confirm', message: 'voce-1' })
      writer(folder, counts)(request, reply)
    })
    await r.hello()
    const id = await saveAutomation(r, agentProject(folder))
    const { runId } = fire(r, id)
    await r.until((m) => m.type === 'notify' && m.kind === 'approval')
    // La conferma la elenca il principale (confirms:list), non pending.list; e pending.answer non vale per lei.
    expect(((await r.request({ type: 'pending.list' })) as { items: unknown[] }).items).toEqual([])
    expect(await r.request({ type: 'pending.answer', pendingId: 'voce-1', answer: true })).toEqual({ ok: false })
    confirmed = true
    r.send({ type: 'confirm.answer', pendingId: 'voce-1', allowed: true })
    expect(await r.ended(runId!)).toMatchObject({ outcome: 'done' })
    expect(counts.get('uscita.txt')).toBe(1)
  })
})

describe('Ferma tutto e tempo massimo', () => {
  it('ferma anche le esecuzioni a mano, svuota le file e mette in pausa le automazioni', async () => {
    const { r, folder } = await rig(() => never())
    const a = await saveAutomation(r, agentProject(folder), { name: 'A' })
    const running = fire(r, a).runId!
    const queued = fire(r, a).runId!
    await r.request({ type: 'run.start', runId: 'm1', project: agentProject(folder), kind: 'manual', mode: { step: false, resume: false } })
    await r.until((m) => m.type === 'run.ask' && m.runId === 'm1')
    await settle()
    const stopped = (await r.request({ type: 'runs.stopAll' })) as { stopped: number }
    expect(stopped.stopped).toBe(3)
    expect(await r.ended('m1')).toMatchObject({ outcome: 'stopped' })
    expect(await r.ended(running)).toMatchObject({ outcome: 'stopped' })
    expect(((await r.request({ type: 'history.run', runId: queued })) as { run: { status: string; detail: string } }).run).toMatchObject({ status: 'stopped', detail: 'stop-all' })
    expect(((await r.request({ type: 'automations.list' })) as { paused: boolean }).paused).toBe(true)
    expect(fire(r, a)).toEqual({ ok: false, code: 'paused' })
    // Riprendere le automazioni è un comando a parte.
    r.send({ type: 'automations.pause', paused: false })
    expect(fire(r, a).ok).toBe(true)
  })

  it('il tempo rimasto si salva ogni 30 secondi di lavoro e riparte da lì', async () => {
    const { r, folder } = await rig(() => never())
    const id = await saveAutomation(r, agentProject(folder))
    const { runId } = fire(r, id)
    await r.until((m) => m.type === 'secret.get' && m.kind === 'profile')
    await settle()
    r.clock.advance(90_000)
    const store = openStore(r.archive).store!
    expect(store.runOf(runId!)?.budget_left_ms).toBe(10 * 60_000 - 90_000)
    store.close()
  })
})

describe('conservazione dell’archivio', () => {
  it('toglie le esecuzioni finite oltre il periodo, mai quelle interrotte o con effetti sconosciuti', () => {
    const store = openStore(':memory:').store!
    const hash = store.saveSnapshot({ id: 'p', name: 'P' })
    const DAY = 86_400_000
    const now = 100 * DAY
    const run = (id: string, status: 'done' | 'interrupted' | 'error', endedDaysAgo: number) => {
      store.insertRun({ id, kind: 'manual', snapshotHash: hash, projectName: 'P', at: now - endedDaysAgo * DAY })
      store.setRunStatus(id, status, null, now - endedDaysAgo * DAY)
      store.appendEvent(id, 0, { type: 'done' }, now)
    }
    run('vecchia', 'done', 40)
    run('recente', 'done', 5)
    run('interrotta', 'interrupted', 40)
    run('sconosciuta', 'error', 40)
    store.effectIntent({ runId: 'sconosciuta', site: 'a#1', tool: 'write_file', server: null, argsHash: 'h', args: {}, verify: null, at: 1 })
    store.effectDecide('sconosciuta', 'a#1', 'unknown', 'engine', 2)
    expect(pruneArchive(store, now, 30)).toEqual({ removed: 1, overCap: false })
    expect(store.runOf('vecchia')).toBeNull()
    expect(store.eventsOf('vecchia')).toEqual([])
    for (const id of ['recente', 'interrotta', 'sconosciuta']) expect(store.runOf(id)).not.toBeNull()
    // "Sempre": non si toglie nulla per età. Oltre il tetto di dimensione sì, dalla più vecchia.
    expect(pruneArchive(store, now, null).removed).toBe(0)
    expect(pruneArchive(store, now, null, 1)).toEqual({ removed: 1, overCap: true })
    expect(store.runOf('recente')).toBeNull()
    expect(retentionDays(undefined)).toBe(30)
    expect(retentionDays(7)).toBe(7)
    expect(retentionDays('always')).toBeNull()
    expect(retentionDays(12)).toBe(30)
    store.close()
  })

  it('i ricordi non contano nel tetto: tanti ricordi non tolgono la cronologia, le esecuzioni sì', () => {
    const store = openStore(':memory:').store!
    const hash = store.saveSnapshot({ id: 'p', name: 'P' })
    const now = 100 * 86_400_000
    store.insertRun({ id: 'recente', kind: 'manual', snapshotHash: hash, projectName: 'P', at: now - 1000 })
    store.setRunStatus('recente', 'done', null, now - 1000)
    store.appendEvent('recente', 0, { type: 'done' }, now)
    store.vacuum()
    const runsOnly = store.sizeBytes()
    const words = 'mela pera fico uva kiwi '.repeat(160)
    for (let i = 0; i < 300; i++) {
      store.addMemory({ projectId: 'p', notebook: 'principale', text: `${i} ${words}`, origin: 'manual', originName: null, runId: null, test: false, at: i })
    }
    expect(store.sizeBytes()).toBeGreaterThan(runsOnly + 1024 * 1024)
    expect(store.memoryBytes()).toBeGreaterThan(1024 * 1024)
    // Il tetto poco sopra la sola cronologia: i ricordi da soli lo superano, ma non contano.
    expect(pruneArchive(store, now, null, runsOnly + 64 * 1024)).toEqual({ removed: 0, overCap: false })
    expect(store.runOf('recente')).not.toBeNull()
    // Le esecuzioni oltre il tetto si tolgono ancora; i ricordi restano tutti.
    expect(pruneArchive(store, now, null, 1)).toEqual({ removed: 1, overCap: true })
    expect(store.runOf('recente')).toBeNull()
    expect(store.notebooksOf('p')).toEqual([{ notebook: 'principale', count: 300, tests: 0 }])
    store.close()
  })
})

describe('cronologia', () => {
  it('filtro per testo (anche con % e _) e pagine con il segnaposto', async () => {
    const { r } = await rig()
    const store = (r.engine as unknown as { store: ReturnType<typeof openStore>['store'] }).store!
    const hash = store.saveSnapshot({ id: 'p', name: 'P' })
    for (let i = 0; i < 5; i++) store.insertRun({ id: `r${i}`, kind: 'manual', snapshotHash: hash, projectName: i === 2 ? 'Sconto 50%_x' : `Progetto ${i}`, at: 1000 + i })
    const first = (await r.request({ type: 'history.query', filter: {}, limit: 2 })) as { rows: { id: string }[]; next: string }
    expect(first.rows.map((x) => x.id)).toEqual(['r4', 'r3'])
    const second = (await r.request({ type: 'history.query', filter: {}, limit: 2, cursor: first.next })) as { rows: { id: string }[]; next: string }
    expect(second.rows.map((x) => x.id)).toEqual(['r2', 'r1'])
    const last = (await r.request({ type: 'history.query', filter: {}, limit: 2, cursor: second.next })) as { rows: { id: string }[]; next: string | null }
    expect(last).toMatchObject({ rows: [{ id: 'r0' }], next: null })
    const found = (await r.request({ type: 'history.query', filter: { text: '50%_' } })) as { rows: { id: string }[] }
    expect(found.rows.map((x) => x.id)).toEqual(['r2'])
    expect(((await r.request({ type: 'history.query', filter: { text: '%' } })) as { rows: unknown[] }).rows).toHaveLength(1)
  })

  it('la prima pagina dice quando la pulizia ha tolto esecuzioni perché l’archivio era oltre il tetto', async () => {
    const { r } = await rig()
    const store = (r.engine as unknown as { store: ReturnType<typeof openStore>['store'] }).store!
    expect(await r.request({ type: 'history.query', filter: {} })).not.toHaveProperty('prunedOverCap')
    store.setMeta('pruned-over-cap', '1765480000000')
    expect(await r.request({ type: 'history.query', filter: {} })).toMatchObject({ prunedOverCap: 1765480000000 })
    expect(await r.request({ type: 'history.query', filter: {}, cursor: '5:x' })).not.toHaveProperty('prunedOverCap')
    store.setMeta('pruned-over-cap', 'rotto')
    expect(await r.request({ type: 'history.query', filter: {} })).not.toHaveProperty('prunedOverCap')
  })
})
