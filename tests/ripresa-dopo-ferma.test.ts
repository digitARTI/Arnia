// @vitest-environment node
// Decisione 11: "Riprendi" dopo Ferma usa il diario degli effetti come dopo un arresto, se la copia del progetto è
// la stessa. Un effetto fatto non si ripete (il passo esce rigiocato); un effetto fermato mentre lavorava diventa
// sconosciuto e si chiede alla persona. Dopo un errore, o con il progetto cambiato, il modulo si rifà come prima.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { agentProject, archiveFile, FakeClock, never, Rig, settle, workFolder, writer, writeThenAnswer, type Message, type Script, type ToolHandler } from './fixtures/motore-r'

/** Il primo giro a mano: risponde all'Ingresso e aspetta che `ready` sia vero. */
async function startManual(rig: Rig, runId: string, project: Record<string, unknown>): Promise<void> {
  await rig.request({ type: 'run.start', runId, project, kind: 'manual', mode: { step: false, resume: false } })
  const ask = await rig.until((m) => m.type === 'run.ask' && m.runId === runId)
  rig.send({ type: 'run.answer', runId, askId: ask.askId, answer: 'Scrivi il file' })
}

const resume = (rig: Rig, runId: string, project: Record<string, unknown>) =>
  rig.request({ type: 'run.start', runId, project, kind: 'manual', mode: { step: false, resume: true } }) as Promise<{ ok: boolean; kept?: string[] }>

const statusOf = async (rig: Rig, runId: string) => ((await rig.request({ type: 'history.run', runId })) as { run: { status: string } }).run.status

const agentSteps = (rig: Rig, runId: string) =>
  rig.received
    .filter((m) => m.type === 'run.event' && m.runId === runId)
    .map((m) => m.event as Message)
    .filter((e) => e.type === 'step' && e.moduleId === 'agente')

/**
 * Un finto principale che, al primo `write_file`, aspetta il segnale di Ferma (tool.abort) e poi fa `onAbort`:
 * scrive davvero o no, risponde con l'esito o con "fermato". Dalla seconda volta scrive e risponde subito.
 */
function stoppable(folder: string, counts: Map<string, number>, onAbort: 'nothing' | 'write-then-stopped' | 'write-then-ok'): { tool: ToolHandler; attach(rig: Rig): void } {
  let rig: Rig | null = null
  let first = true
  const normal = writer(folder, counts)
  return {
    attach: (r) => {
      rig = r
    },
    tool: (request, reply) => {
      if (!first || request.name !== 'write_file') return normal(request, reply)
      first = false
      void rig!.until((m) => m.type === 'tool.abort').then(() => {
        const args = request.args as { path: string; content: string }
        if (onAbort !== 'nothing') {
          writeFileSync(join(folder, args.path), args.content)
          counts.set(args.path, (counts.get(args.path) ?? 0) + 1)
        }
        reply(onAbort === 'write-then-ok' ? { ok: true, text: `Written ${args.path}` } : { ok: false, code: 'stopped', message: 'Stopped.' })
      })
    },
  }
}

describe('Riprendi dopo Ferma (decisione 11)', () => {
  it('Ferma dopo un effetto fatto: la ripresa non lo ripete e il passo esce rigiocato', async () => {
    const folder = workFolder()
    const counts = new Map<string, number>()
    const project = agentProject(folder)
    // La seconda chiamata al modello non risponde: si ferma lì, con la scrittura già registrata.
    const script: Script = (req, n) => (n === 2 ? never() : writeThenAnswer()(req, n))
    const rig = new Rig(archiveFile(), new FakeClock(), script, writer(folder, counts))
    await rig.hello()
    await startManual(rig, 'm1', project)
    await rig.until((m) => m.type === 'run.event' && m.runId === 'm1' && (m.event as Message).type === 'tool')
    await settle()
    rig.send({ type: 'run.stop', runId: 'm1' })
    expect(await rig.ended('m1')).toMatchObject({ outcome: 'stopped' })
    expect(await statusOf(rig, 'm1')).toBe('stopped')
    expect(counts.get('uscita.txt')).toBe(1)

    expect(await resume(rig, 'm2', project)).toEqual({ ok: true, kept: ['domanda'] })
    expect(await rig.ended('m2')).toMatchObject({ outcome: 'done' })
    expect(counts.get('uscita.txt')).toBe(1)
    // La prima chiamata viene dal registro: solo quella fermata si rifà.
    expect(rig.modelCalls).toBe(3)
    expect(agentSteps(rig, 'm2').map((e) => e.replayed)).toEqual([true])
    expect(rig.received.some((m) => m.type === 'run.ask' && m.runId === 'm2')).toBe(false)
  })

  it('Ferma mentre l’effetto lavora, esito ignoto: la ripresa chiede (sconosciuto), mai rifatto da solo', async () => {
    const folder = workFolder()
    const counts = new Map<string, number>()
    const project = agentProject(folder)
    const fake = stoppable(folder, counts, 'nothing')
    const rig = new Rig(archiveFile(), new FakeClock(), writeThenAnswer(), fake.tool)
    fake.attach(rig)
    await rig.hello()
    await startManual(rig, 'm1', project)
    await rig.until((m) => m.type === 'tool.run')
    await settle()
    rig.send({ type: 'run.stop', runId: 'm1' })
    expect(await rig.ended('m1')).toMatchObject({ outcome: 'stopped' })

    await resume(rig, 'm2', project)
    const unknown = await rig.until((m) => m.type === 'run.ask' && m.runId === 'm2')
    expect(unknown).toMatchObject({ kind: 'unknown-effect', payload: { moduleId: 'agente', tool: 'write_file', server: null } })
    await settle()
    // Finché la persona non decide, lo strumento non riparte.
    expect(rig.received.filter((m) => m.type === 'tool.run')).toHaveLength(1)
    // Ferma (nella finestra, "rifiuta").
    rig.send({ type: 'run.answer', runId: 'm2', askId: unknown.askId, answer: 'stop' })
    expect(await rig.ended('m2')).toMatchObject({ outcome: 'stopped' })
    expect(counts.get('uscita.txt')).toBeUndefined()

    // Un'altra ripresa chiede ancora; Rifalla ("approva") fa l'azione una volta.
    await resume(rig, 'm3', project)
    const again = await rig.until((m) => m.type === 'run.ask' && m.runId === 'm3')
    expect(again).toMatchObject({ kind: 'unknown-effect' })
    rig.send({ type: 'run.answer', runId: 'm3', askId: again.askId, answer: 'redo' })
    expect(await rig.ended('m3')).toMatchObject({ outcome: 'done' })
    expect(counts.get('uscita.txt')).toBe(1)
  })

  it('Ferma mentre l’effetto lavora, ma il file è scritto: la verifica lo trova fatto e non si chiede', async () => {
    const folder = workFolder()
    const counts = new Map<string, number>()
    const project = agentProject(folder)
    const fake = stoppable(folder, counts, 'write-then-stopped')
    const rig = new Rig(archiveFile(), new FakeClock(), writeThenAnswer(), fake.tool)
    fake.attach(rig)
    await rig.hello()
    await startManual(rig, 'm1', project)
    await rig.until((m) => m.type === 'tool.run')
    await settle()
    rig.send({ type: 'run.stop', runId: 'm1' })
    expect(await rig.ended('m1')).toMatchObject({ outcome: 'stopped' })

    await resume(rig, 'm2', project)
    expect(await rig.ended('m2')).toMatchObject({ outcome: 'done' })
    expect(counts.get('uscita.txt')).toBe(1)
    expect(rig.received.some((m) => m.type === 'run.ask' && m.runId === 'm2')).toBe(false)
  })

  it('un effetto finito dopo il segnale di Ferma, con l’esito scritto, vale fatto: la ripresa non lo ripete', async () => {
    const folder = workFolder()
    const counts = new Map<string, number>()
    const project = agentProject(folder)
    const fake = stoppable(folder, counts, 'write-then-ok')
    const rig = new Rig(archiveFile(), new FakeClock(), writeThenAnswer(), fake.tool)
    fake.attach(rig)
    await rig.hello()
    await startManual(rig, 'm1', project)
    await rig.until((m) => m.type === 'tool.run')
    await settle()
    rig.send({ type: 'run.stop', runId: 'm1' })
    expect(await rig.ended('m1')).toMatchObject({ outcome: 'stopped' })
    expect(counts.get('uscita.txt')).toBe(1)

    await resume(rig, 'm2', project)
    expect(await rig.ended('m2')).toMatchObject({ outcome: 'done' })
    expect(counts.get('uscita.txt')).toBe(1)
    expect(rig.received.filter((m) => m.type === 'tool.run')).toHaveLength(1)
    expect(agentSteps(rig, 'm2').map((e) => e.replayed)).toEqual([true])
  })

  it('un’esecuzione finita in errore: riprendere vuol dire ritentare, il modulo si rifà', async () => {
    const folder = workFolder()
    const counts = new Map<string, number>()
    const project = agentProject(folder)
    // Dopo la scrittura il servizio dà un errore: l'esecuzione finisce in errore.
    const script: Script = (req, n) => (n === 2 ? Promise.reject(new Error('servizio guasto')) : writeThenAnswer()(req, n))
    const rig = new Rig(archiveFile(), new FakeClock(), script, writer(folder, counts))
    await rig.hello()
    await startManual(rig, 'm1', project)
    expect(await rig.ended('m1')).toMatchObject({ outcome: 'error' })
    expect(counts.get('uscita.txt')).toBe(1)

    await resume(rig, 'm2', project)
    expect(await rig.ended('m2')).toMatchObject({ outcome: 'done' })
    expect(counts.get('uscita.txt')).toBe(2)
  })

  it('Ferma, poi il progetto cambia: il diario non passa e il modulo si rifà', async () => {
    const folder = workFolder()
    const counts = new Map<string, number>()
    const project = agentProject(folder)
    const script: Script = (req, n) => (n === 2 ? never() : writeThenAnswer()(req, n))
    const rig = new Rig(archiveFile(), new FakeClock(), script, writer(folder, counts))
    await rig.hello()
    await startManual(rig, 'm1', project)
    await rig.until((m) => m.type === 'run.event' && m.runId === 'm1' && (m.event as Message).type === 'tool')
    await settle()
    rig.send({ type: 'run.stop', runId: 'm1' })
    expect(await rig.ended('m1')).toMatchObject({ outcome: 'stopped' })

    const changed = { ...project, description: 'Cambiato dopo Ferma' }
    expect(await resume(rig, 'm2', changed)).toEqual({ ok: true, kept: ['domanda'] })
    expect(await rig.ended('m2')).toMatchObject({ outcome: 'done' })
    expect(counts.get('uscita.txt')).toBe(2)
    expect(agentSteps(rig, 'm2').map((e) => e.replayed)).toEqual([undefined])
  })
})
