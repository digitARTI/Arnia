// La sezione Memoria nel principale (memory:*): quaderni e ricordi di un progetto, scritti e cercati a mano.
// Come documents:*, l'interfaccia indica il progetto con il nome del suo file nella cartella dei progetti; il
// codice del progetto si legge dal file. I ricordi stanno nell'archivio del motore: ogni canale gira la richiesta
// al motore e rimanda il risultato. I vettori seguono da soli: è il motore a mandare `memory.changed` dopo ogni
// scrittura (un'unica strada, la stessa dei moduli: memory-bridge.ts). Niente Electron qui.
//
// Le risposte sono `{ ok: true, … }` oppure `{ ok: false, code }`; i codici: `no-project` (il file non si legge, con
// `message`), `memory-bad-notebook`, `memory-bad-text`, `memory-not-found`, `engine-unavailable`.
import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { clampMemory, normalizeNotebook, RECALL_MAX } from '../../shared/memory'
import type { Project } from '../../shared/project'
import type { Texts } from '../texts'

export type MemoryTexts = Pick<Texts, 'documentsNoProject'>

/** Quanti ricordi per pagina nell'elenco. */
export const MEMORY_PAGE = 100

export interface MemoryHandlerDeps {
  userData: string
  t: () => MemoryTexts
  projects: { read(file: string): Promise<Project | null> }
  engine: { request(type: string, body: Record<string, unknown>, timeout?: number): Promise<unknown> }
  /** Il processo dei Documenti chiude l'archivio dei vettori di un progetto (DocumentsHost.memoryDrop). */
  documents: { memoryDrop(projectId: string): Promise<void> }
  now?: () => number
}

type Row = { id: string; projectId: string; createdAt: number }
const isString = (value: unknown): value is string => typeof value === 'string'
const PROJECT_ID = /^[a-z0-9][a-z0-9-]{0,63}$/

export function createMemoryHandlers(deps: MemoryHandlerDeps) {
  const now = deps.now ?? Date.now
  const unavailable = { ok: false as const, code: 'engine-unavailable' as const }
  const notFound = { ok: false as const, code: 'memory-not-found' as const }
  const badNotebook = { ok: false as const, code: 'memory-bad-notebook' as const }

  const call = (type: string, body: Record<string, unknown>) => deps.engine.request(type, body)

  /** Il progetto del file chiesto dall'interfaccia; null se il file non si legge. */
  const projectOf = async (file: unknown): Promise<Project | null> => (isString(file) ? deps.projects.read(file).catch(() => null) : null)

  /**
   * Il corpo comune: il progetto dal file, poi l'azione; il motore che non risponde (o risponde male) è `engine-unavailable`.
   */
  const withProject = async <T extends object>(file: unknown, action: (project: Project) => Promise<T>) => {
    const project = await projectOf(file)
    if (!project) return { ok: false as const, code: 'no-project' as const, message: deps.t().documentsNoProject }
    try {
      return await action(project)
    } catch {
      return unavailable
    }
  }

  /** Il ricordo di questo progetto con questo codice, o null (anche se è di un altro progetto). */
  const ownRow = async (project: Project, memoryId: unknown): Promise<Row | null> => {
    if (!isString(memoryId)) return null
    const row = (await call('memory.get', { memoryId })) as Row | null
    return row && row.projectId === project.id ? row : null
  }

  /** Il processo dei Documenti chiude l'archivio dei vettori del progetto, poi se ne cancella il file. */
  const dropVectors = async (projectId: string): Promise<void> => {
    await deps.documents.memoryDrop(projectId).catch(() => undefined)
    const base = join(deps.userData, 'memoria-vettori', `${projectId}.sqlite`)
    for (const path of [base, `${base}-wal`, `${base}-shm`, `${base}-journal`]) await rm(path, { force: true }).catch(() => undefined)
  }

  return {
    'memory:notebooks': (file: unknown) =>
      withProject(file, async (project) => ({ ok: true as const, ...((await call('memory.notebooks', { projectId: project.id })) as { items: unknown[] }) })),

    /** Una pagina da 100, dal più recente; `before` è `next` della pagina precedente. */
    'memory:list': (file: unknown, notebook: unknown, before?: unknown) =>
      withProject(file, async (project) => {
        const name = normalizeNotebook(notebook)
        if (name === null) return badNotebook
        const cursor = before as { at?: unknown; id?: unknown } | null | undefined
        const at = typeof cursor?.at === 'number' && Number.isInteger(cursor.at) && cursor.at >= 0 ? cursor.at : null
        const from = at !== null && isString(cursor?.id) ? { at, id: cursor.id as string } : null
        const { items } = (await call('memory.list', { projectId: project.id, notebook: name, before: from, limit: MEMORY_PAGE + 1 })) as { items: Row[] }
        const page = items.slice(0, MEMORY_PAGE)
        const last = page.at(-1)
        return { ok: true as const, items: page, next: items.length > MEMORY_PAGE && last ? { at: last.createdAt, id: last.id } : null }
      }),

    'memory:get': (file: unknown, memoryId: unknown) =>
      withProject(file, async (project) => {
        const row = await ownRow(project, memoryId)
        return row ? { ok: true as const, memory: row } : notFound
      }),

    /** Un ricordo scritto a mano: origine `manual`, mai di prova. Il testo oltre il limite si taglia (come nei moduli). */
    'memory:add': (file: unknown, notebook: unknown, text: unknown) =>
      withProject(file, async (project) => {
        const name = normalizeNotebook(notebook)
        if (name === null) return badNotebook
        if (!isString(text) || text.trim() === '') return { ok: false as const, code: 'memory-bad-text' as const }
        const reply = (await call('memory.add', {
          projectId: project.id,
          notebook: name,
          text: clampMemory(text).text,
          origin: 'manual',
          originName: null,
          runId: null,
          test: false,
          at: now(),
        })) as Row | { ok: false }
        return 'id' in reply ? { ok: true as const, memory: reply } : unavailable
      }),

    'memory:update': (file: unknown, memoryId: unknown, text: unknown) =>
      withProject(file, async (project) => {
        if (!isString(text) || text.trim() === '') return { ok: false as const, code: 'memory-bad-text' as const }
        if (!(await ownRow(project, memoryId))) return notFound
        const row = (await call('memory.update', { memoryId, text: clampMemory(text).text, at: now() })) as Row | null
        return row ? { ok: true as const, memory: row } : notFound
      }),

    'memory:delete': (file: unknown, memoryId: unknown) =>
      withProject(file, async (project) => {
        if (!(await ownRow(project, memoryId))) return notFound
        const { ok } = (await call('memory.delete', { memoryId })) as { ok: boolean }
        return ok ? { ok: true as const } : notFound
      }),

    /** Per parole e per significato, come il richiamo dei moduli; nella sezione anche i ricordi di prova. */
    'memory:search': (file: unknown, notebook: unknown, question: unknown, limit?: unknown) =>
      withProject(file, async (project) => {
        const name = normalizeNotebook(notebook)
        if (name === null) return badNotebook
        if (!isString(question)) return { ok: true as const, items: [] }
        const count = typeof limit === 'number' && Number.isInteger(limit) ? Math.min(Math.max(limit, 1), RECALL_MAX) : RECALL_MAX
        const { ids } = (await call('memory.search', {
          projectId: project.id,
          notebook: name,
          question: [...question].slice(0, 10_000).join(''),
          limit: count,
          excludeRun: null,
          includeTests: true,
        })) as { ids: string[] }
        if (ids.length === 0) return { ok: true as const, items: [] }
        // Le righe intere, nell'ordine della classifica.
        return { ok: true as const, ...((await call('memory.texts', { ids })) as { items: unknown[] }) }
      }),

    'memory:createNotebook': (file: unknown, notebook: unknown) =>
      withProject(file, async (project) => {
        const name = normalizeNotebook(notebook)
        if (name === null) return badNotebook
        const { created } = (await call('memory.createNotebook', { projectId: project.id, notebook: name, at: now() })) as { created: boolean }
        return { ok: true as const, created }
      }),

    'memory:deleteTests': (file: unknown, notebook: unknown) =>
      withProject(file, async (project) => {
        const name = normalizeNotebook(notebook)
        if (name === null) return badNotebook
        const { removed } = (await call('memory.deleteTests', { projectId: project.id, notebook: name })) as { removed: number }
        return { ok: true as const, removed }
      }),

    'memory:renameNotebook': (file: unknown, from: unknown, to: unknown) =>
      withProject(file, async (project) => {
        const a = normalizeNotebook(from)
        const b = normalizeNotebook(to)
        if (a === null || b === null) return badNotebook
        const { moved } = (await call('memory.renameNotebook', { projectId: project.id, from: a, to: b })) as { moved: number }
        return { ok: true as const, moved }
      }),

    'memory:deleteNotebook': (file: unknown, notebook: unknown) =>
      withProject(file, async (project) => {
        const name = normalizeNotebook(notebook)
        if (name === null) return badNotebook
        const { removed } = (await call('memory.deleteNotebook', { projectId: project.id, notebook: name })) as { removed: number }
        return { ok: true as const, removed }
      }),

    /**
     * Un progetto cancellato per sempre: via i suoi ricordi dal motore, e via il suo archivio dei vettori, che il
     * processo dei Documenti prima chiude. Ogni passo si prova anche se l'altro non riesce; non fallisce mai.
     */
    async purge(projectId: string): Promise<void> {
      if (!PROJECT_ID.test(projectId)) return
      await call('memory.purge', { projectId }).catch(() => undefined)
      await dropVectors(projectId)
    },

    /**
     * La pulizia dei progetti cancellati: quelli che hanno ricordi nel motore e quelli che hanno solo un archivio di
     * vettori. `isGone` dice se un progetto non c'è più (documents-files.ts, `projectGone`), e deve controllare
     * da sé che non sia tornato vivo. Si può ripetere: il motore che non risponde lascia i suoi ricordi a
     * dopo (la prossima pulizia), ma i vettori rimasti senza progetto si tolgono comunque. Dice quali ha pulito.
     */
    async sweep(isGone: (projectId: string) => Promise<boolean>): Promise<string[]> {
      const cleaned: string[] = []
      let withMemories: string[] | null = null
      try {
        withMemories = ((await call('memory.projects', {})) as { ids: string[] }).ids
      } catch {
        // Motore non pronto: i ricordi si guardano alla prossima pulizia.
      }
      for (const id of withMemories ?? []) {
        if (!PROJECT_ID.test(id) || !(await isGone(id).catch(() => false))) continue
        try {
          await call('memory.purge', { projectId: id })
        } catch {
          continue
        }
        await dropVectors(id)
        cleaned.push(id)
      }
      const files = await readdir(join(deps.userData, 'memoria-vettori')).catch(() => [] as string[])
      for (const name of files) {
        const id = name.endsWith('.sqlite') ? name.slice(0, -'.sqlite'.length) : null
        if (!id || !PROJECT_ID.test(id) || cleaned.includes(id) || !(await isGone(id).catch(() => false))) continue
        // Con il motore fermo non si sa se ha ancora ricordi di questo progetto: i vettori si rifanno, i ricordi no.
        await dropVectors(id)
        cleaned.push(id)
      }
      return cleaned
    },
  }
}

export type MemoryHandlers = ReturnType<typeof createMemoryHandlers>
