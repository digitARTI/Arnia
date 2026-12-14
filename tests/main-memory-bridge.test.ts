// @vitest-environment node
// Il ponte della memoria nel principale: memory.nearest e memory.changed dal motore al processo dei Documenti, e
// l'allineamento dei vettori al primo uso di un progetto (src/main/memory-bridge.ts, src/main/handlers/runs.ts).
import { createRunHandlers, type RunHandlerDeps } from '../src/main/handlers/runs'
import { createMemoryBridge, SYNC_BLOCK, TEXT_BLOCK } from '../src/main/memory-bridge'

const fp = (n: number) => n.toString(16).padStart(64, '0')
const id = (n: number) => `r${String(n).padStart(5, '0')}`

/** Un finto processo dei Documenti che annota tutto, e un finto motore con `count` ricordi nel progetto. */
function setup(count = 0, missing: (ids: string[]) => string[] = () => []) {
  const calls: { type: string; body: Record<string, unknown> }[] = []
  let generation = 0
  const documents = {
    generation: () => generation,
    restart: () => void generation++,
    memoryUpsert: async (projectId: string, items: unknown[]) => void calls.push({ type: 'upsert', body: { projectId, items } }),
    memoryDelete: async (projectId: string, ids: string[]) => void calls.push({ type: 'delete', body: { projectId, ids } }),
    memorySync: async (projectId: string, items: { id: string }[], start: boolean, end: boolean) => {
      if (generation === 0) generation = 1
      calls.push({ type: 'sync', body: { projectId, count: items.length, start, end } })
      return { missing: missing(items.map((i) => i.id)) }
    },
    memoryNearest: async (projectId: string, req: { question: string; limit: number; candidates: string[] | null }) => {
      calls.push({ type: 'nearest', body: { projectId, ...req } })
      return { items: (req.candidates?.slice(0, 1) ?? []).map((x) => ({ id: x, fingerprint: fp(1) })), vectors: 'memoria' as const }
    },
  }
  const all = Array.from({ length: count }, (_, i) => ({ id: id(i), fingerprint: fp(i) }))
  const engine = {
    request: async (type: string, body: Record<string, unknown>) => {
      calls.push({ type, body })
      if (type === 'memory.fingerprints') {
        const after = body.after as string | null
        return { items: all.filter((r) => after === null || r.id > after).slice(0, body.limit as number) }
      }
      if (type === 'memory.texts') return { items: (body.ids as string[]).map((x) => ({ id: x, text: `testo ${x}`, fingerprint: fp(0), projectId: 'p', notebook: 'principale' })) }
      throw new Error(`richiesta inattesa ${type}`)
    },
  }
  const bridge = createMemoryBridge({ documents, engine, log: () => {} })
  return { bridge, calls, documents }
}

describe('il ponte della memoria', () => {
  it('run.readLocal del motore arriva al cancello per quell’esecuzione', async () => {
    const marked: unknown[] = []
    const runs = createRunHandlers({ engine: { alive: true, request: async () => ({}), send: () => {}, reply: () => {} }, gate: { readLocal: (runId: unknown) => void marked.push(runId) } } as unknown as RunHandlerDeps)
    await runs.engineMessage({ v: 1, type: 'run.readLocal', runId: 'esecuzione-1' })
    expect(marked).toEqual(['esecuzione-1'])
  })

  it('memory.changed arriva al processo dei Documenti', async () => {
    const { bridge, calls } = setup()
    const replies: unknown[] = []
    // Dal gestore dei messaggi del motore, come nell'app.
    const runs = createRunHandlers({ engine: { alive: true, request: async () => ({}), send: () => {}, reply: (_re: number, body: unknown) => replies.push(body) }, memory: bridge } as unknown as RunHandlerDeps)
    const upserts = [{ id: 'a', text: 'Rossi vuole lo sconto', fingerprint: fp(1) }]
    await runs.engineMessage({ v: 1, type: 'memory.changed', projectId: 'p', upserts, deletes: ['b'] })
    await bridge.idle()
    expect(calls.filter((c) => c.type === 'upsert' || c.type === 'delete')).toEqual([
      { type: 'upsert', body: { projectId: 'p', items: upserts } },
      { type: 'delete', body: { projectId: 'p', ids: ['b'] } },
    ])
    // memory.nearest passa i candidati e risponde al motore.
    await runs.engineMessage({ v: 1, type: 'memory.nearest', id: 7, projectId: 'p', notebook: 'principale', question: 'Rossi', limit: 50, candidates: ['a', 'c'] })
    expect(calls.find((c) => c.type === 'nearest')?.body).toEqual({ projectId: 'p', question: 'Rossi', limit: 50, candidates: ['a', 'c'] })
    expect(replies).toEqual([{ items: [{ id: 'a', fingerprint: fp(1) }], vectors: 'memoria' }])
  })

  it('senza processo dei Documenti i vettori sono assenti', async () => {
    const { bridge, documents } = setup()
    documents.memoryNearest = async () => Promise.reject({ code: 'documents-unavailable' })
    expect(await bridge.nearest({ projectId: 'p', question: 'Rossi', limit: 5, candidates: ['a'] })).toEqual({ items: [], vectors: 'assenti' })
  })

  it('al primo uso di un progetto si allinea', async () => {
    // 1201 ricordi: tre blocchi di impronte; in ognuno mancano 150 vettori, quindi 450 testi in tre blocchi.
    const total = 2 * SYNC_BLOCK + 201
    const { bridge, calls, documents } = setup(total, (ids) => ids.slice(0, 150))
    await bridge.nearest({ projectId: 'p', question: 'Rossi', limit: 5, candidates: [] })
    await bridge.idle()
    expect(calls.filter((c) => c.type === 'memory.fingerprints').map((c) => c.body)).toEqual([
      { projectId: 'p', after: null, limit: SYNC_BLOCK },
      { projectId: 'p', after: id(SYNC_BLOCK - 1), limit: SYNC_BLOCK },
      { projectId: 'p', after: id(2 * SYNC_BLOCK - 1), limit: SYNC_BLOCK },
    ])
    expect(calls.filter((c) => c.type === 'sync').map((c) => c.body)).toEqual([
      { projectId: 'p', count: SYNC_BLOCK, start: true, end: false },
      { projectId: 'p', count: SYNC_BLOCK, start: false, end: false },
      { projectId: 'p', count: 201, start: false, end: true },
    ])
    const texts = calls.filter((c) => c.type === 'memory.texts').map((c) => (c.body.ids as string[]).length)
    expect(texts).toEqual([TEXT_BLOCK, TEXT_BLOCK, 50])
    const upserts = calls.filter((c) => c.type === 'upsert')
    expect(upserts.map((c) => (c.body.items as unknown[]).length)).toEqual([TEXT_BLOCK, TEXT_BLOCK, 50])
    // Solo id, testo e impronta vanno ai Documenti.
    expect((upserts[0].body.items as Record<string, unknown>[])[0]).toEqual({ id: id(0), text: `testo ${id(0)}`, fingerprint: fp(0) })

    // Già allineato con questo avvio: un altro uso non rifà niente; dopo un riavvio dei Documenti sì.
    const before = calls.length
    bridge.changed({ projectId: 'p', upserts: [], deletes: [] })
    await bridge.nearest({ projectId: 'p', question: 'Rossi', limit: 5, candidates: [] })
    await bridge.idle()
    expect(calls.slice(before).map((c) => c.type)).toEqual(['nearest'])
    documents.restart()
    bridge.changed({ projectId: 'p', upserts: [], deletes: [] })
    await bridge.idle()
    expect(calls.slice(before).filter((c) => c.type === 'sync')).toHaveLength(3)
  })

  it('un progetto piccolo si allinea in un solo blocco, con inizio e fine', async () => {
    const { bridge, calls } = setup(3)
    bridge.changed({ projectId: 'p', upserts: [], deletes: [] })
    await bridge.idle()
    expect(calls.filter((c) => c.type === 'sync').map((c) => c.body)).toEqual([{ projectId: 'p', count: 3, start: true, end: true }])
    expect(calls.some((c) => c.type === 'memory.texts')).toBe(false)
  })
})
