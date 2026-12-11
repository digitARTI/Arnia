// @vitest-environment node
// La ripresa dopo un arresto (docs/tappa-3.md, 4.3 e 9.1): un arresto simulato in ogni punto del diario
// degli effetti, poi un motore nuovo sullo stesso archivio. Mai un effetto doppio; un effetto di cui non
// si sa l'esito diventa una domanda, mai un nuovo tentativo da solo.
import { openStore } from '../src/engine/store'
import { parseFromEngine, PROTOCOL_VERSION } from '../src/shared/protocol'
import {
  agentProject,
  archiveFile,
  FakeClock,
  fileText,
  fire,
  never,
  Rig,
  saveAutomation,
  settle,
  workFolder,
  writer,
  writeThenAnswer,
  type Message,
  type Script,
  type ToolHandler,
} from './fixtures/motore-r'

type Point = 'before-intent' | 'after-intent' | 'after-effect' | 'after-outcome'

/** Il copione e il finto principale della prima vita del motore, per fermarsi in quel punto. */
function firstLife(point: Point, folder: string, counts: Map<string, number>): { script: Script; tool: ToolHandler } {
  const base = writeThenAnswer()
  return {
    // Prima dell'intento: il modello non ha ancora risposto con la richiesta di scrivere.
    // Dopo l'esito: lo strumento è registrato, il modello non risponde alla seconda chiamata.
    script: (req, n) => (point === 'before-intent' ? never() : point === 'after-outcome' && n === 2 ? never() : base(req, n)),
    // Dopo l'intento: il principale riceve la richiesta ma non fa nulla. Dopo l'effetto: scrive il file e non risponde.
    tool: writer(folder, counts, point === 'after-intent' ? 'silent-before' : point === 'after-effect' ? 'silent-after' : 'reply'),
  }
}

async function crash(point: Point) {
  const folder = workFolder()
  const archive = archiveFile()
  const clock = new FakeClock()
  const counts = new Map<string, number>()
  const life = firstLife(point, folder, counts)
  const first = new Rig(archive, clock, life.script, life.tool)
  await first.hello()
  const automationId = await saveAutomation(first, agentProject(folder))
  const started = fire(first, automationId)
  expect(started.ok).toBe(true)
  const runId = started.runId!
  if (point === 'before-intent') await first.until((m) => m.type === 'secret.get' && m.kind === 'profile')
  else if (point === 'after-outcome') await first.until((m) => m.type === 'run.event' && (m.event as Message).type === 'tool')
  else await first.until((m) => m.type === 'tool.run')
  await settle()
  const modelBefore = first.modelCalls
  first.engine.abandon()

  // Seconda vita: il modello risponde sempre, il principale scrive e risponde.
  const second = new Rig(archive, clock, writeThenAnswer(), writer(folder, counts))
  return { folder, archive, clock, counts, runId, automationId, second, modelBefore }
}

describe('arresto in ogni punto del diario, poi ripresa', () => {
  it('prima dell’intento: si rifà la chiamata e lo strumento parte una volta sola', async () => {
    const { second, runId, counts, folder } = await crash('before-intent')
    expect(await second.hello()).toMatchObject({ recovering: true })
    expect(await second.ended(runId)).toMatchObject({ outcome: 'done' })
    expect(counts.get('uscita.txt')).toBe(1)
    expect(fileText(folder, 'uscita.txt')).toBe('ciao')
    // Il Registro dice che è una ripresa.
    expect(second.received.some((m) => m.type === 'run.event' && m.runId === runId && (m.event as Message).type === 'recovered')).toBe(true)
  })

  it('dopo l’intento, effetto non avvenuto: diventa sconosciuto e si chiede; "Rifalla" lo fa una volta', async () => {
    const { second, runId, counts, folder } = await crash('after-intent')
    expect(counts.get('uscita.txt')).toBeUndefined()
    await second.hello()
    // La domanda arriva in coda con una notifica, senza nessun nuovo tentativo da solo.
    await second.until((m) => m.type === 'notify' && m.kind === 'approval')
    await settle()
    const list = (await second.request({ type: 'pending.list' })) as { items: { id: string; kind: string; runId: string; question: { tool: string } }[] }
    expect(list.items).toHaveLength(1)
    expect(list.items[0]).toMatchObject({ kind: 'unknown-effect', runId, question: { tool: 'write_file' } })
    expect(counts.get('uscita.txt')).toBeUndefined()
    expect(await second.request({ type: 'pending.answer', pendingId: list.items[0].id, answer: 'redo' })).toEqual({ ok: true })
    expect(await second.ended(runId)).toMatchObject({ outcome: 'done' })
    expect(counts.get('uscita.txt')).toBe(1)
    expect(fileText(folder, 'uscita.txt')).toBe('ciao')
  })

  it('dopo l’intento: "Considerala fatta" non la rifà; "Ferma" ferma l’esecuzione', async () => {
    const done = await crash('after-intent')
    await done.second.hello()
    await done.second.until((m) => m.type === 'notify' && m.kind === 'approval')
    await settle()
    let list = (await done.second.request({ type: 'pending.list' })) as { items: { id: string }[] }
    await done.second.request({ type: 'pending.answer', pendingId: list.items[0].id, answer: 'done' })
    expect(await done.second.ended(done.runId)).toMatchObject({ outcome: 'done' })
    expect(done.counts.get('uscita.txt')).toBeUndefined()

    const stop = await crash('after-intent')
    await stop.second.hello()
    await stop.second.until((m) => m.type === 'notify' && m.kind === 'approval')
    await settle()
    list = (await stop.second.request({ type: 'pending.list' })) as { items: { id: string }[] }
    // Una risposta che non è tra quelle possibili non vale.
    expect(await stop.second.request({ type: 'pending.answer', pendingId: list.items[0].id, answer: 'forse' })).toEqual({ ok: false })
    await stop.second.request({ type: 'pending.answer', pendingId: list.items[0].id, answer: 'stop' })
    expect(await stop.second.ended(stop.runId)).toMatchObject({ outcome: 'stopped' })
    expect(stop.counts.get('uscita.txt')).toBeUndefined()
  })

  it('dopo l’effetto, prima dell’esito: la verifica del file lo trova fatto e non lo rifà', async () => {
    const { second, runId, counts, archive } = await crash('after-effect')
    expect(counts.get('uscita.txt')).toBe(1)
    await second.hello()
    expect(await second.ended(runId)).toMatchObject({ outcome: 'done' })
    expect(counts.get('uscita.txt')).toBe(1)
    expect(second.received.some((m) => m.type === 'notify' && m.kind === 'approval')).toBe(false)
    second.engine.shutdown()
    const store = openStore(archive).store!
    expect(store.effectsOf(runId)).toEqual([expect.objectContaining({ tool: 'write_file', status: 'done', decided_by: 'verify' })])
    store.close()
  })

  it('dopo l’esito: né lo strumento né la prima chiamata al modello si ripetono', async () => {
    const { second, runId, counts, modelBefore } = await crash('after-outcome')
    expect(modelBefore).toBe(2)
    await second.hello()
    expect(await second.ended(runId)).toMatchObject({ outcome: 'done' })
    expect(counts.get('uscita.txt')).toBe(1)
    // Solo la seconda chiamata, quella rimasta senza risposta, va in rete.
    expect(second.modelCalls).toBe(1)
    expect(second.received.some((m) => m.type === 'tool.run')).toBe(false)
  })

  it('uno strumento di un server non si può verificare: dopo l’effetto è sconosciuto e si chiede', async () => {
    const folder = workFolder()
    const archive = archiveFile()
    const clock = new FakeClock()
    const counts = new Map<string, number>()
    const serverCall: Script = writeThenAnswer('', 'srv__invia')
    const first = new Rig(archive, clock, serverCall, writer(folder, counts, 'silent-after'))
    // Il server offre uno strumento "invia".
    const project = agentProject(folder)
    ;((project.modules as Record<string, unknown>[])[1].config as Record<string, unknown>).servers = ['srv']
    const tools = [{ server: 'srv', serverName: 'Server', name: 'invia', description: 'Invia', parameters: { type: 'object', properties: {} } }]
    first.serverTools = tools
    await first.hello()
    const automationId = await saveAutomation(first, project)
    const { runId } = fire(first, automationId)
    await first.until((m) => m.type === 'tool.run')
    await settle()
    expect(counts.get('srv:invia')).toBe(1)
    first.engine.abandon()

    const second = new Rig(archive, clock, serverCall, writer(folder, counts))
    second.serverTools = tools
    await second.hello()
    await second.until((m) => m.type === 'notify' && m.kind === 'approval')
    await settle()
    const list = (await second.request({ type: 'pending.list' })) as { items: { id: string; kind: string; question: { tool: string; server: string } }[] }
    expect(list.items[0]).toMatchObject({ kind: 'unknown-effect', question: { tool: 'invia', server: 'srv' } })
    // Nessun nuovo tentativo finché la persona non decide.
    expect(counts.get('srv:invia')).toBe(1)
    await second.request({ type: 'pending.answer', pendingId: list.items[0].id, answer: 'done' })
    expect(await second.ended(runId!)).toMatchObject({ outcome: 'done' })
    expect(counts.get('srv:invia')).toBe(1)
  })
})

describe('casi della ripresa', () => {
  it('oltre tre riprese l’esecuzione diventa errore, con notifica', async () => {
    const folder = workFolder()
    const archive = archiveFile()
    const clock = new FakeClock()
    const counts = new Map<string, number>()
    let rig = new Rig(archive, clock, () => never(), writer(folder, counts))
    await rig.hello()
    const automationId = await saveAutomation(rig, agentProject(folder))
    const { runId } = fire(rig, automationId)
    await rig.until((m) => m.type === 'secret.get' && m.kind === 'profile')
    for (let i = 0; i < 3; i++) {
      rig.engine.abandon()
      rig = new Rig(archive, clock, () => never(), writer(folder, counts))
      expect(await rig.hello()).toMatchObject({ recovering: true })
      await rig.until((m) => m.type === 'secret.get' && m.kind === 'profile')
    }
    rig.engine.abandon()
    rig = new Rig(archive, clock, () => never(), writer(folder, counts))
    expect(await rig.hello()).toMatchObject({ recovering: false })
    await rig.until((m) => m.type === 'notify' && m.kind === 'error')
    const history = (await rig.request({ type: 'history.run', runId })) as { run: { status: string; detail: string; recoveries: number } }
    expect(history.run).toMatchObject({ status: 'error', detail: 'too-many-recoveries', recoveries: 4 })
  })

  it('una richiesta diversa da quella registrata ferma l’esecuzione: ripresa non possibile', async () => {
    const folder = workFolder()
    const archive = archiveFile()
    const clock = new FakeClock()
    const counts = new Map<string, number>()
    const first = new Rig(archive, clock, (req, n) => (n === 2 ? never() : writeThenAnswer()(req, n)), writer(folder, counts))
    await first.hello()
    const automationId = await saveAutomation(first, agentProject(folder))
    const { runId } = fire(first, automationId)
    await first.until((m) => m.type === 'run.event' && (m.event as Message).type === 'tool')
    await settle()
    first.engine.abandon()
    // L'archivio dice che la prima chiamata aveva un'altra impronta.
    const store = openStore(archive).store!
    store.recordLlm({ runId: runId!, site: 'agente#1', requestHash: 'diversa', status: 'ok', result: { text: 'x' }, profile: 'ollama', model: 'finto', local: true, at: 1 })
    store.close()

    const second = new Rig(archive, clock, writeThenAnswer(), writer(folder, counts))
    await second.hello()
    expect(await second.ended(runId!)).toMatchObject({ outcome: 'error' })
    const error = second.received.find((m) => m.type === 'run.event' && (m.event as Message).type === 'error')!.event as { code: string; cause: { code: string } }
    expect(error).toMatchObject({ code: 'module', cause: { code: 'replay-diverged' } })
    expect(second.modelCalls).toBe(0)
    expect(counts.get('uscita.txt')).toBe(1)
  })

  it('le esecuzioni a mano non riprendono da sole; "Riprendi" usa il diario e non ripete la scrittura', async () => {
    const folder = workFolder()
    const archive = archiveFile()
    const clock = new FakeClock()
    const counts = new Map<string, number>()
    const project = agentProject(folder)
    const first = new Rig(archive, clock, (req, n) => (n === 2 ? never() : writeThenAnswer()(req, n)), writer(folder, counts))
    await first.hello()
    await first.request({ type: 'run.start', runId: 'm1', project, kind: 'manual', mode: { step: false, resume: false } })
    const ask = await first.until((m) => m.type === 'run.ask')
    first.send({ type: 'run.answer', runId: 'm1', askId: ask.askId, answer: 'Scrivi il file' })
    await first.until((m) => m.type === 'run.event' && (m.event as Message).type === 'tool')
    await settle()
    first.engine.abandon()

    const second = new Rig(archive, clock, writeThenAnswer(), writer(folder, counts))
    expect(await second.hello()).toMatchObject({ recovering: false })
    await settle()
    expect(second.received.some((m) => m.type === 'run.ended' || m.type === 'tool.run')).toBe(false)
    expect(((await second.request({ type: 'history.run', runId: 'm1' })) as { run: { status: string } }).run.status).toBe('interrupted')
    // "Riprendi l'esecuzione": l'Ingresso è tenuto, l'Agente si rifà, ma la prima chiamata e la scrittura vengono dal diario.
    const started = (await second.request({ type: 'run.start', runId: 'm2', project, kind: 'manual', mode: { step: false, resume: true } })) as { ok: boolean; kept: string[] }
    expect(started).toEqual({ ok: true, kept: ['domanda'] })
    expect(await second.ended('m2')).toMatchObject({ outcome: 'done' })
    expect(counts.get('uscita.txt')).toBe(1)
    expect(second.modelCalls).toBe(1)
  })

  it('un’esecuzione a mano interrotta dopo l’intento: alla ripresa la finestra chiede, e "rifiuta" ferma', async () => {
    const folder = workFolder()
    const archive = archiveFile()
    const clock = new FakeClock()
    const counts = new Map<string, number>()
    const project = agentProject(folder)
    const first = new Rig(archive, clock, writeThenAnswer(), writer(folder, counts, 'silent-before'))
    await first.hello()
    await first.request({ type: 'run.start', runId: 'm1', project, kind: 'manual', mode: { step: false, resume: false } })
    const ask = await first.until((m) => m.type === 'run.ask')
    first.send({ type: 'run.answer', runId: 'm1', askId: ask.askId, answer: 'Scrivi' })
    await first.until((m) => m.type === 'tool.run')
    await settle()
    first.engine.abandon()

    const second = new Rig(archive, clock, writeThenAnswer(), writer(folder, counts))
    await second.hello()
    await second.request({ type: 'run.start', runId: 'm2', project, kind: 'manual', mode: { step: false, resume: true } })
    // Arriva con la sua domanda: Rifalla, Considerala fatta, Ferma. Una risposta di un'altra forma non vale.
    const unknown = await second.until((m) => m.type === 'run.ask' && m.runId === 'm2')
    expect(unknown).toMatchObject({ kind: 'unknown-effect', payload: { moduleId: 'agente', tool: 'write_file', server: null } })
    expect(parseFromEngine({ v: PROTOCOL_VERSION, ...unknown }).ok).toBe(true)
    second.send({ type: 'run.answer', runId: 'm2', askId: unknown.askId, answer: { approved: true, text: '' } })
    await settle()
    expect(second.received.some((m) => m.type === 'run.ended' && m.runId === 'm2')).toBe(false)
    second.send({ type: 'run.answer', runId: 'm2', askId: unknown.askId, answer: 'stop' })
    expect(await second.ended('m2')).toMatchObject({ outcome: 'stopped' })
    expect(counts.get('uscita.txt')).toBeUndefined()
  })
})

describe('passi rigiocati dal registro (replayed)', () => {
  /** I passi dell'Agente nell'esecuzione, come li riceve l'interfaccia. */
  const agentSteps = (r: Rig, runId: string) =>
    r.received.filter((m) => m.type === 'run.event' && m.runId === runId && (m.event as Message).type === 'step' && (m.event as Message).moduleId === 'agente').map((m) => m.event as Message)

  it('dopo l’esito registrato: la scrittura non si rifà e il passo dell’Agente esce con replayed: true', async () => {
    const { second, runId, counts } = await crash('after-outcome')
    await second.hello()
    expect(await second.ended(runId)).toMatchObject({ outcome: 'done' })
    expect(counts.get('uscita.txt')).toBe(1)
    expect(agentSteps(second, runId).map((e) => e.replayed)).toEqual([true])
    // L'evento resta nell'archivio con il segno: anche la Cronologia lo mostra.
    const detail = (await second.request({ type: 'history.run', runId })) as { events: Message[] }
    expect(detail.events.find((e) => e.type === 'step' && e.moduleId === 'agente')).toMatchObject({ replayed: true })
  })

  it('"Considerala fatta" conta come non rifatta; "Rifalla" e una ripresa prima dell’intento no', async () => {
    const done = await crash('after-intent')
    await done.second.hello()
    await done.second.until((m) => m.type === 'notify' && m.kind === 'approval')
    await settle()
    let list = (await done.second.request({ type: 'pending.list' })) as { items: { id: string }[] }
    await done.second.request({ type: 'pending.answer', pendingId: list.items[0].id, answer: 'done' })
    expect(await done.second.ended(done.runId)).toMatchObject({ outcome: 'done' })
    expect(agentSteps(done.second, done.runId).map((e) => e.replayed)).toEqual([true])

    const redo = await crash('after-intent')
    await redo.second.hello()
    await redo.second.until((m) => m.type === 'notify' && m.kind === 'approval')
    await settle()
    list = (await redo.second.request({ type: 'pending.list' })) as { items: { id: string }[] }
    await redo.second.request({ type: 'pending.answer', pendingId: list.items[0].id, answer: 'redo' })
    expect(await redo.second.ended(redo.runId)).toMatchObject({ outcome: 'done' })
    expect(agentSteps(redo.second, redo.runId).map((e) => e.replayed)).toEqual([undefined])

    const before = await crash('before-intent')
    await before.second.hello()
    expect(await before.second.ended(before.runId)).toMatchObject({ outcome: 'done' })
    expect(agentSteps(before.second, before.runId).map((e) => e.replayed)).toEqual([undefined])
  })
})
