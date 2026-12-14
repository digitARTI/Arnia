// @vitest-environment node
// La sezione Memoria nel principale: ogni canale gira la richiesta giusta al motore e rimanda il risultato.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createMemoryHandlers, MEMORY_PAGE } from '../src/main/handlers/memory'
import { texts } from '../src/main/texts'
import type { Project } from '../src/shared/project'
import { cartellaTemporanea } from './fixtures/cartelle'

const row = (n: number, projectId = 'prog-a') => ({ id: `m${String(n).padStart(4, '0')}`, projectId, notebook: 'principale', text: `ricordo ${n}`, createdAt: 1000 + n })

function setup(options: { engine?: (type: string, body: Record<string, unknown>) => unknown } = {}) {
  const userData = cartellaTemporanea('arnia-mem-handlers-')
  const calls: { type: string; body: Record<string, unknown> }[] = []
  const dropped: string[] = []
  const handlers = createMemoryHandlers({
    userData,
    t: () => texts.it,
    projects: { read: async (file) => (file === 'a.arnia.json' ? ({ id: 'prog-a' } as Project) : file === 'b.arnia.json' ? ({ id: 'prog-b' } as Project) : null) },
    engine: {
      request: async (type, body) => {
        calls.push({ type, body })
        if (options.engine) return options.engine(type, body)
        throw { code: 'engine-stopped' }
      },
    },
    documents: { memoryDrop: async (id) => void dropped.push(id) },
    now: () => 5000,
  })
  return { handlers, calls, userData, dropped }
}

describe('i canali della memoria', () => {
  it('quaderni: gira la richiesta con il progetto del file', async () => {
    const { handlers, calls } = setup({ engine: () => ({ items: [{ notebook: 'principale', count: 2, tests: 1 }] }) })
    expect(await handlers['memory:notebooks']('a.arnia.json')).toEqual({ ok: true, items: [{ notebook: 'principale', count: 2, tests: 1 }] })
    expect(calls).toEqual([{ type: 'memory.notebooks', body: { projectId: 'prog-a' } }])
  })

  it('un file che non si legge: nessuna richiesta al motore', async () => {
    const { handlers, calls } = setup()
    expect(await handlers['memory:notebooks']('manca.arnia.json')).toMatchObject({ ok: false, code: 'no-project' })
    expect(await handlers['memory:add'](42, 'x', 'y')).toMatchObject({ ok: false, code: 'no-project' })
    expect(calls).toEqual([])
  })

  it("l'elenco va a pagine da 100 con il segno per la successiva", async () => {
    const { handlers, calls } = setup({
      engine: (_type, body) => ({ items: Array.from({ length: body.limit as number }, (_, i) => row(i)) }),
    })
    const first = (await handlers['memory:list']('a.arnia.json', '  Principale ', null)) as { items: unknown[]; next: unknown }
    expect(calls[0].body).toEqual({ projectId: 'prog-a', notebook: 'principale', before: null, limit: MEMORY_PAGE + 1 })
    expect(first.items).toHaveLength(MEMORY_PAGE)
    expect(first.next).toEqual({ at: 1099, id: 'm0099' })
    await handlers['memory:list']('a.arnia.json', 'principale', first.next)
    expect(calls[1].body.before).toEqual({ at: 1099, id: 'm0099' })
    // L'ultima pagina non ha seguito.
    const short = setup({ engine: () => ({ items: [row(1)] }) })
    expect(await short.handlers['memory:list']('a.arnia.json', 'principale')).toMatchObject({ ok: true, next: null })
  })

  it('add: scritto a mano, mai di prova; il testo lungo si taglia', async () => {
    const { handlers, calls } = setup({ engine: (_t, body) => ({ ...row(1), ...body }) })
    const reply = (await handlers['memory:add']('a.arnia.json', 'Clienti ', 'Rossi vuole lo sconto')) as { ok: boolean; memory: unknown }
    expect(reply.ok).toBe(true)
    expect(calls[0]).toEqual({
      type: 'memory.add',
      body: { projectId: 'prog-a', notebook: 'clienti', text: 'Rossi vuole lo sconto', origin: 'manual', originName: null, runId: null, test: false, at: 5000 },
    })
    await handlers['memory:add']('a.arnia.json', 'principale', 'a'.repeat(9000))
    expect([...(calls[1].body.text as string)]).toHaveLength(8000)
    expect(await handlers['memory:add']('a.arnia.json', 'principale', '   ')).toEqual({ ok: false, code: 'memory-bad-text' })
    expect(calls).toHaveLength(2)
  })

  it('un nome di quaderno non valido è rifiutato, senza toccare il motore', async () => {
    const { handlers, calls } = setup({ engine: () => ({}) })
    const bad = 'x'.repeat(65)
    const refused = { ok: false, code: 'memory-bad-notebook' }
    expect(await handlers['memory:add']('a.arnia.json', bad, 'ciao')).toEqual(refused)
    expect(await handlers['memory:list']('a.arnia.json', bad)).toEqual(refused)
    expect(await handlers['memory:search']('a.arnia.json', 'a\u0000b', 'ciao')).toEqual(refused)
    expect(await handlers['memory:createNotebook']('a.arnia.json', bad)).toEqual(refused)
    expect(await handlers['memory:deleteTests']('a.arnia.json', bad)).toEqual(refused)
    expect(await handlers['memory:renameNotebook']('a.arnia.json', 'principale', bad)).toEqual(refused)
    expect(await handlers['memory:renameNotebook']('a.arnia.json', bad, 'principale')).toEqual(refused)
    expect(await handlers['memory:deleteNotebook']('a.arnia.json', bad)).toEqual(refused)
    expect(calls).toEqual([])
  })

  it('update, get e delete di un ricordo che non c\'è, o di un altro progetto: memory-not-found', async () => {
    const mine = row(1)
    const other = row(2, 'prog-b')
    const { handlers, calls } = setup({
      engine: (type, body) => {
        if (type === 'memory.get') return body.memoryId === mine.id ? mine : body.memoryId === other.id ? other : null
        if (type === 'memory.update') return { ...mine, text: body.text }
        if (type === 'memory.delete') return { ok: true }
        throw new Error(type)
      },
    })
    expect(await handlers['memory:update']('a.arnia.json', 'sparito', 'nuovo')).toEqual({ ok: false, code: 'memory-not-found' })
    expect(await handlers['memory:update']('a.arnia.json', other.id, 'nuovo')).toEqual({ ok: false, code: 'memory-not-found' })
    expect(await handlers['memory:delete']('a.arnia.json', other.id)).toEqual({ ok: false, code: 'memory-not-found' })
    expect(await handlers['memory:get']('a.arnia.json', other.id)).toEqual({ ok: false, code: 'memory-not-found' })
    expect(calls.every((c) => c.type === 'memory.get')).toBe(true)
    expect(await handlers['memory:update']('a.arnia.json', mine.id, 'nuovo')).toMatchObject({ ok: true, memory: { text: 'nuovo' } })
    expect(calls.at(-1)).toEqual({ type: 'memory.update', body: { memoryId: mine.id, text: 'nuovo', at: 5000 } })
    expect(await handlers['memory:delete']('a.arnia.json', mine.id)).toEqual({ ok: true })
    // Il motore dice che l'ha già tolto (corsa): non c'è più.
    const raced = setup({ engine: (type) => (type === 'memory.get' ? mine : type === 'memory.update' ? null : { ok: false }) })
    expect(await raced.handlers['memory:update']('a.arnia.json', mine.id, 'x')).toEqual({ ok: false, code: 'memory-not-found' })
    expect(await raced.handlers['memory:delete']('a.arnia.json', mine.id)).toEqual({ ok: false, code: 'memory-not-found' })
  })

  it('la ricerca dà le righe intere nell\'ordine della classifica, con le prove incluse', async () => {
    const a = row(1)
    const b = row(2)
    const { handlers, calls } = setup({
      engine: (type) => (type === 'memory.search' ? { ids: [b.id, a.id] } : { items: [b, a] }),
    })
    expect(await handlers['memory:search']('a.arnia.json', 'principale', 'Rossi', 8)).toEqual({ ok: true, items: [b, a] })
    expect(calls).toEqual([
      { type: 'memory.search', body: { projectId: 'prog-a', notebook: 'principale', question: 'Rossi', limit: 8, excludeRun: null, includeTests: true } },
      { type: 'memory.texts', body: { ids: [b.id, a.id] } },
    ])
    const none = setup({ engine: () => ({ ids: [] }) })
    expect(await none.handlers['memory:search']('a.arnia.json', 'principale', 'niente')).toEqual({ ok: true, items: [] })
    expect(none.calls).toHaveLength(1)
  })

  it('quaderni: crea, cancella le prove, rinomina, cancella', async () => {
    const { handlers, calls } = setup({
      engine: (type) => ({ 'memory.createNotebook': { created: true }, 'memory.deleteTests': { removed: 3 }, 'memory.renameNotebook': { moved: 4 }, 'memory.deleteNotebook': { removed: 5 } })[type],
    })
    expect(await handlers['memory:createNotebook']('a.arnia.json', 'Nuovo')).toEqual({ ok: true, created: true })
    expect(await handlers['memory:deleteTests']('a.arnia.json', 'principale')).toEqual({ ok: true, removed: 3 })
    expect(await handlers['memory:renameNotebook']('a.arnia.json', 'Vecchio', 'Nuovo')).toEqual({ ok: true, moved: 4 })
    expect(await handlers['memory:deleteNotebook']('a.arnia.json', 'nuovo')).toEqual({ ok: true, removed: 5 })
    expect(calls).toEqual([
      { type: 'memory.createNotebook', body: { projectId: 'prog-a', notebook: 'nuovo', at: 5000 } },
      { type: 'memory.deleteTests', body: { projectId: 'prog-a', notebook: 'principale' } },
      { type: 'memory.renameNotebook', body: { projectId: 'prog-a', from: 'vecchio', to: 'nuovo' } },
      { type: 'memory.deleteNotebook', body: { projectId: 'prog-a', notebook: 'nuovo' } },
    ])
  })

  it('motore fermo: engine-unavailable su ogni canale', async () => {
    const { handlers } = setup()
    const down = { ok: false, code: 'engine-unavailable' }
    expect(await handlers['memory:notebooks']('a.arnia.json')).toEqual(down)
    expect(await handlers['memory:list']('a.arnia.json', 'principale')).toEqual(down)
    expect(await handlers['memory:get']('a.arnia.json', 'm1')).toEqual(down)
    expect(await handlers['memory:add']('a.arnia.json', 'principale', 'ciao')).toEqual(down)
    expect(await handlers['memory:update']('a.arnia.json', 'm1', 'ciao')).toEqual(down)
    expect(await handlers['memory:delete']('a.arnia.json', 'm1')).toEqual(down)
    expect(await handlers['memory:search']('a.arnia.json', 'principale', 'ciao')).toEqual(down)
    expect(await handlers['memory:createNotebook']('a.arnia.json', 'x')).toEqual(down)
    expect(await handlers['memory:deleteTests']('a.arnia.json', 'x')).toEqual(down)
    expect(await handlers['memory:renameNotebook']('a.arnia.json', 'x', 'y')).toEqual(down)
    expect(await handlers['memory:deleteNotebook']('a.arnia.json', 'x')).toEqual(down)
  })
})

describe('la pulizia con il Cestino', () => {
  const vectorsOf = (userData: string, id: string) => {
    const folder = join(userData, 'memoria-vettori')
    mkdirSync(folder, { recursive: true })
    for (const suffix of ['', '-wal', '-shm']) writeFileSync(join(folder, `${id}.sqlite${suffix}`), 'x')
    return join(folder, `${id}.sqlite`)
  }

  it('purge: ricordi dal motore, archivio chiuso e file dei vettori cancellato, solo di quel progetto', async () => {
    const { handlers, calls, userData, dropped } = setup({ engine: () => ({ removed: 2 }) })
    const gone = vectorsOf(userData, 'prog-a')
    const kept = vectorsOf(userData, 'prog-b')
    await handlers.purge('prog-a')
    expect(calls).toEqual([{ type: 'memory.purge', body: { projectId: 'prog-a' } }])
    expect(dropped).toEqual(['prog-a'])
    expect(existsSync(gone)).toBe(false)
    expect(existsSync(`${gone}-wal`)).toBe(false)
    expect(existsSync(kept)).toBe(true)
  })

  it('purge: il motore fermo non impedisce di togliere i vettori; un codice strano non tocca nulla', async () => {
    const { handlers, userData, calls } = setup()
    const file = vectorsOf(userData, 'prog-a')
    await expect(handlers.purge('prog-a')).resolves.toBeUndefined()
    expect(existsSync(file)).toBe(false)
    calls.length = 0
    await handlers.purge('../x')
    expect(calls).toEqual([])
  })
})

describe('la pulizia dei progetti cancellati', () => {
  const plant = (userData: string, id: string) => {
    const folder = join(userData, 'memoria-vettori')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, `${id}.sqlite`), 'x')
    return join(folder, `${id}.sqlite`)
  }

  it('un progetto cancellato che non ha mai usato i Documenti: ricordi e vettori vanno; uno vivo o nel cestino resta', async () => {
    const purged: string[] = []
    const { handlers, userData, dropped } = setup({
      engine: (type, body) => {
        if (type === 'memory.projects') return { ids: ['perso', 'vivo', 'cestino'] }
        purged.push(body.projectId as string)
        return { removed: 1 }
      },
    })
    const files = Object.fromEntries(['perso', 'vivo', 'cestino'].map((id) => [id, plant(userData, id)]))
    // `gone` è la regola del principale: il cestino tiene una cartella dei Documenti, quindi non è «cancellato».
    const cleaned = await handlers.sweep(async (id) => id === 'perso')
    expect(cleaned).toEqual(['perso'])
    expect(purged).toEqual(['perso'])
    expect(dropped).toEqual(['perso'])
    expect(existsSync(files.perso)).toBe(false)
    expect(existsSync(files.vivo)).toBe(true)
    expect(existsSync(files.cestino)).toBe(true)
  })

  it('motore non pronto: i ricordi si puliscono alla pulizia dopo', async () => {
    let up = false
    const purged: string[] = []
    const { handlers, userData } = setup({
      engine: (type, body) => {
        if (!up) throw { code: 'engine-stopped' }
        if (type === 'memory.projects') return { ids: ['perso'] }
        purged.push(body.projectId as string)
        return { removed: 2 }
      },
    })
    const file = plant(userData, 'perso')
    expect(await handlers.sweep(async () => true)).toEqual(['perso']) // i vettori, comunque
    expect(purged).toEqual([])
    expect(existsSync(file)).toBe(false)
    up = true
    expect(await handlers.sweep(async () => true)).toEqual(['perso'])
    expect(purged).toEqual(['perso'])
  })

  it('motore non pronto: ricordi di un progetto senza vettori restano, e al giro dopo vanno', async () => {
    let up = false
    const purged: string[] = []
    const { handlers } = setup({
      engine: (type, body) => {
        if (!up) throw { code: 'engine-stopped' }
        if (type === 'memory.projects') return { ids: ['perso'] }
        purged.push(body.projectId as string)
        return { removed: 2 }
      },
    })
    expect(await handlers.sweep(async () => true)).toEqual([])
    up = true
    expect(await handlers.sweep(async () => true)).toEqual(['perso'])
    expect(purged).toEqual(['perso'])
  })

  it('un archivio di vettori senza ricordi e senza progetto si cancella; uno con progetto resta', async () => {
    const { handlers, userData } = setup({ engine: () => ({ ids: [] }) })
    const orphan = plant(userData, 'orfano')
    const kept = plant(userData, 'presente')
    writeFileSync(join(userData, 'memoria-vettori', 'nota.txt'), 'x')
    expect(await handlers.sweep(async (id) => id === 'orfano')).toEqual(['orfano'])
    expect(existsSync(orphan)).toBe(false)
    expect(existsSync(kept)).toBe(true)
    expect(existsSync(join(userData, 'memoria-vettori', 'nota.txt'))).toBe(true)
  })
})
