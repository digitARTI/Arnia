// @vitest-environment node
// I messaggi del motore per il sistema (pacchetto Y): notifiche, coda, automazioni cambiate, motore fermo.
// Arrivano al principale già convalidati e vanno all'aggancio che index.ts collega all'icona e alle notifiche.
import { createRunHandlers, engineGaveUp, setEngineNotices, type RunHandlerDeps } from '../src/main/handlers/runs'
import { parseFromEngine, PROTOCOL_VERSION, type FromEngine } from '../src/shared/protocol'

const v = PROTOCOL_VERSION
// Due conferme di sicurezza in coda nel principale: si sommano alle domande del motore.
const runs = createRunHandlers({ gate: { queued: () => [{}, {}] } } as unknown as RunHandlerDeps)
const deliver = async (raw: unknown) => {
  const parsed = parseFromEngine(raw)
  if (!parsed.ok) throw new Error(parsed.error)
  await runs.engineMessage(parsed.message as Exclude<FromEngine, { type: 'reply' }>)
}

describe('messaggi del motore per il sistema', () => {
  const got: unknown[] = []
  beforeEach(() => {
    got.length = 0
    setEngineNotices({
      notify: (n) => got.push(['notify', n]),
      pendingChanged: (n) => got.push(['pending', n]),
      automationsChanged: () => got.push(['automations']),
      gaveUp: () => got.push(['gaveUp']),
    })
  })

  it('una notifica arriva all’aggancio con i suoi campi', async () => {
    await deliver({ v, type: 'notify', kind: 'approval', automationId: 'a1', runId: 'r1', title: 'Riepilogo', body: 'x' })
    await deliver({ v, type: 'notify', kind: 'engine', title: 'Motore', body: '' })
    expect(got).toEqual([
      ['notify', { kind: 'approval', automationId: 'a1', runId: 'r1', title: 'Riepilogo', body: 'x' }],
      ['notify', { kind: 'engine', title: 'Motore', body: '' }],
    ])
  })

  it('il numero di domande in coda (motore più conferme del principale) e le automazioni cambiate arrivano all’icona', async () => {
    await deliver({ v, type: 'pending.changed', count: 3 })
    await deliver({ v, type: 'automations.changed' })
    // Lo stesso numero non si ripete.
    await deliver({ v, type: 'pending.changed', count: 3 })
    expect(got).toEqual([['pending', 5], ['automations']])
  })

  it('le automazioni cambiate arrivano anche ai Documenti (i progetti da seguire)', async () => {
    const seen: string[] = []
    const withDocuments = createRunHandlers({ gate: { queued: () => [] }, automationsChanged: () => seen.push('documenti') } as unknown as RunHandlerDeps)
    await withDocuments.engineMessage({ type: 'automations.changed' } as Exclude<FromEngine, { type: 'reply' }>)
    expect(seen).toEqual(['documenti'])
    expect(got).toEqual([['automations']])
  })

  it('la fine di un\'esecuzione (a mano o di un\'automazione) arriva ai Documenti', async () => {
    const ended: string[] = []
    const runs = createRunHandlers({
      gate: { queued: () => [], end: () => {} },
      broker: undefined,
      runEnded: (runId: string) => ended.push(runId),
    } as unknown as RunHandlerDeps)
    await runs.engineMessage({ type: 'gate.end', runId: 'r-auto' } as Exclude<FromEngine, { type: 'reply' }>)
    expect(ended).toEqual(['r-auto'])
  })

  it('il motore che lavora tiene sveglio il processo', async () => {
    const busy: boolean[] = []
    setEngineNotices({ busy: (on) => busy.push(on) })
    await deliver({ v, type: 'busy', busy: true })
    await deliver({ v, type: 'busy', busy: false })
    expect(busy).toEqual([true, false])
  })

  it('il motore che non si riavvia più', () => {
    engineGaveUp()
    expect(got).toEqual([['gaveUp']])
  })

  it('una notifica malformata non passa la convalida', () => {
    expect(parseFromEngine({ v, type: 'notify', kind: 'spam', title: 'x', body: '' }).ok).toBe(false)
    expect(parseFromEngine({ v, type: 'notify', kind: 'error', title: 'x'.repeat(201), body: '' }).ok).toBe(false)
    expect(parseFromEngine({ v, type: 'pending.changed', count: -1 }).ok).toBe(false)
  })
})

describe('una conferma in coda per un’esecuzione a mano senza finestra (rifiniture, voce 3)', () => {
  const got: unknown[] = []
  beforeEach(() => {
    got.length = 0
    setEngineNotices({ notify: (n) => got.push(n), pendingChanged: () => {} })
  })

  /** Il principale con un cancello finto: la conferma `c1` è in coda per l'esecuzione `r1`. */
  function setup(automationId: string | null) {
    const queued = [{ id: 'c1', runId: 'r1', question: { kind: 'write', module: 'Agente', path: 'nota.txt', content: 'x' }, at: 1, ...(automationId ? { automationId } : {}) }]
    const replies: unknown[] = []
    const handlers = createRunHandlers({
      gate: { queued: () => queued, projectFor: () => ({ name: 'Diario' }), automationOf: () => automationId },
      broker: { projectOf: () => null },
      tools: { 'tool:run': async () => ({ ok: false, code: 'needs-confirm', message: 'c1' }) },
      automations: { gateAuthorize: async () => ({ ok: false, code: 'needs-confirm', confirmId: 'c1' }), gateBegin: () => ({ ok: true }) },
      engine: { alive: true, reply: (_re: number, body: unknown) => replies.push(body), send: () => {}, request: async () => ({}) },
    } as unknown as RunHandlerDeps)
    const request = { name: 'write_file', args: { path: 'nota.txt', content: 'x' }, folder: '/dati', path: ['agente'] }
    return { handlers, replies, request }
  }

  it('dà una notifica di approvazione con il nome del progetto, una volta sola per voce', async () => {
    const { handlers, replies, request } = setup(null)
    await handlers.engineMessage({ v, type: 'tool.run', id: 1, runId: 'r1', requestId: 'q1', request })
    await handlers.engineMessage({ v, type: 'tool.run', id: 2, runId: 'r1', requestId: 'q2', request })
    expect(replies).toHaveLength(2)
    expect(got).toEqual([{ kind: 'approval', runId: 'r1', title: 'Diario', body: '' }])
  })

  it('anche per Sposta file e Salva bozza (gate.authorize)', async () => {
    const { handlers, request } = setup(null)
    await handlers.engineMessage({ v, type: 'gate.authorize', id: 1, runId: 'r1', requestId: 'q1', request })
    expect(got).toEqual([{ kind: 'approval', runId: 'r1', title: 'Diario', body: '' }])
  })

  it('per un’automazione no: la notifica la manda già il motore, con le caselle dell’automazione', async () => {
    const { handlers, request } = setup('a1')
    await handlers.engineMessage({ v, type: 'tool.run', id: 1, runId: 'r1', requestId: 'q1', request })
    expect(got).toEqual([])
  })
})
