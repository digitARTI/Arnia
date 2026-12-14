// La cartella dei progetti: elencare, creare, aprire, rinominare, duplicare, eliminare nel cestino, importare.
// Lavora solo con nomi di file della cartella (isProjectFile), mai con percorsi scelti dall'interfaccia.
// Niente Electron qui: la cartella, il cestino e l'autorizzazione a scrivere arrivano da fuori.
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { includedProjectIds } from '../shared/memory'
import { loadProject, serializeProject, type Project } from '../shared/project'
import { isProjectFile, newProjectId, projectEntry, uniqueFileName, uniqueName, type OpenedProject, type ProjectEntry, type ProjectList } from '../shared/project-files'
import type { Origins } from './origins'
import type { ProjectIdentity } from './project-identity'

const MAX_FILE_BYTES = 5 * 1024 * 1024

export function createProjectStore(opts: {
  dir: () => string
  /** Vero se la cartella è quella predefinita: allora si crea da sé quando manca. */
  isDefaultDir: () => boolean
  /** Sposta un file nel cestino del sistema. Se rifiuta, il file resta dov'è. */
  trash: (path: string) => Promise<void>
  origins: Origins
  /** Autorizza la scrittura di un percorso con il salvataggio di sempre. */
  approve: (path: string) => void
  /** Duplicare un progetto copia anche i suoi file caricati nei Documenti (documents-files.ts); importarlo no. */
  copyDocuments?: (fromId: string, toId: string) => Promise<void>
  /**
   * Il file di un progetto appena aperto, scritto o duplicato, con il suo testo: i Documenti ricordano dove sta
   * (documents-files.ts, recordProjectText) per riconoscere gli archivi orfani. Non deve fallire.
   */
  recorded?: (path: string, text: string) => void
  /** Un progetto appena spostato nel cestino, con il percorso da cui è partito: i Documenti tengono i suoi caricati. */
  trashed?: (projectId: string, path: string) => void | Promise<void>
  /**
   * Il codice dei progetti (project-identity.ts): un file aperto con il codice di un altro file vivo ne riceve uno
   * nuovo, e chi lo legge dopo lo vede con quello finché non si salva.
   */
  identity?: Pick<ProjectIdentity, 'claim' | 'apply' | 'saved' | 'moved' | 'copied'>
}) {
  const pathOf = (file: string) => join(opts.dir(), file)
  const exists = (path: string) =>
    stat(path).then(
      () => true,
      () => false,
    )
  const files = async (): Promise<string[]> => (await readdir(opts.dir())).filter(isProjectFile)
  const readProject = async (path: string): Promise<Project | null> => {
    try {
      if ((await stat(path)).size > MAX_FILE_BYTES) return null
      const raw: unknown = JSON.parse(await readFile(path, 'utf8'))
      const loaded = loadProject(opts.identity ? opts.identity.apply(path, raw) : raw)
      return loaded.ok ? loaded.project : null
    } catch {
      return null
    }
  }
  // Scrittura in due tempi: un arresto a metà non lascia un file troncato.
  const write = async (path: string, text: string) => {
    const temporary = `${path}.tmp`
    await writeFile(temporary, text, 'utf8')
    await rename(temporary, path)
  }
  const ensureDir = async (): Promise<boolean> => {
    if (await exists(opts.dir())) return true
    if (!opts.isDefaultDir()) return false
    await mkdir(opts.dir(), { recursive: true })
    return true
  }
  /** Scrive un progetto nuovo con un nome di file libero; `trusted` se Arnia lo considera di questo computer. */
  const add = async (project: Project, trusted: boolean): Promise<{ file: string; path: string; text: string }> => {
    await ensureDir()
    const file = uniqueFileName(project.name, await files())
    const path = pathOf(file)
    const text = serializeProject(project)
    await write(path, text)
    if (trusted) opts.origins.saved(path, text)
    return { file, path, text }
  }

  return {
    async list(): Promise<ProjectList> {
      try {
        if (!(await ensureDir())) return { ok: false, code: 'missing' }
        const found = await Promise.all(
          (await files()).map(async (file): Promise<ProjectEntry | null> => {
            const path = pathOf(file)
            // Un file tolto tra la lettura della cartella e questa riga non c'è più: si salta, senza far fallire l'elenco.
            const modified = await stat(path).then(
              (info) => info.mtimeMs,
              () => null,
            )
            if (modified === null) return null
            const project = await readProject(path)
            // Illeggibile perché è sparito proprio adesso: si salta anche questo, non è un file rovinato.
            if (!project && !(await exists(path))) return null
            return projectEntry(file, project, modified)
          }),
        )
        const entries = found.filter((entry): entry is ProjectEntry => entry !== null)
        return { ok: true, entries: entries.sort((a, b) => b.modified - a.modified) }
      } catch {
        return { ok: false, code: 'unreadable' }
      }
    },

    async create(project: Project): Promise<{ file: string; path: string }> {
      const { file, path, text } = await add(project, true)
      // Il progetto viene dall'editor: Arnia lo scrive, e i suoi inclusi sono approvati (project-identity.ts).
      opts.identity?.saved(path, text)
      opts.approve(path)
      opts.recorded?.(path, text)
      return { file, path }
    },

    async open(file: string): Promise<OpenedProject | null> {
      if (!isProjectFile(file)) return null
      const path = pathOf(file)
      try {
        if ((await stat(path)).size > MAX_FILE_BYTES) return null
        const read = await readFile(path, 'utf8')
        const { text, identity } = opts.identity ? await opts.identity.claim(path, read) : { text: read, identity: undefined }
        opts.approve(path)
        opts.recorded?.(path, text)
        return { file, path, text, origin: opts.origins.of(path), ...(identity ? { identity } : {}) }
      } catch {
        return null
      }
    },

    async rename(file: string, name: string): Promise<{ file: string } | null> {
      const clean = name.trim()
      if (!isProjectFile(file) || !clean) return null
      const from = pathOf(file)
      const project = await readProject(from)
      if (!project) return null
      const others = (await files()).filter((f) => f !== file)
      const next = uniqueFileName(clean, others)
      const to = pathOf(next)
      const text = serializeProject({ ...project, name: clean })
      // La provenienza resta quella di prima: un file ricevuto non diventa fidato perché si rinomina.
      const trusted = opts.origins.of(from) === 'this-computer'
      await write(to, text)
      if (trusted) opts.origins.saved(to, text)
      // I codici nuovi non ancora salvati e gli inclusi approvati seguono il file.
      opts.identity?.moved(from, to)
      if (to !== from) await rm(from, { force: true })
      opts.recorded?.(to, text)
      return { file: next }
    },

    async duplicate(file: string): Promise<{ file: string } | null> {
      if (!isProjectFile(file)) return null
      const project = await readProject(pathOf(file))
      if (!project) return null
      const names = (await Promise.all((await files()).map((f) => readProject(pathOf(f))))).flatMap((p) => (p ? [p.name] : []))
      const copy = { ...project, id: newProjectId(), name: uniqueName(`${project.name} (copia)`, names) }
      // La copia eredita la provenienza: un progetto ricevuto, duplicato, chiede ancora prima della prima esecuzione.
      const { file: created, path, text } = await add(copy, false)
      opts.origins.copy(pathOf(file), path)
      opts.identity?.copied(pathOf(file), path)
      // I caricati non stanno nel file: si copiano a parte. Se non riesce la copia del progetto resta, senza.
      if (opts.copyDocuments) {
        await opts.copyDocuments(project.id, copy.id).catch(() => console.error('[arnia] i documenti caricati non si sono copiati nel duplicato'))
      }
      // Dopo la copia dei caricati: la cartella dei Documenti della copia c'è solo adesso.
      opts.recorded?.(path, text)
      return { file: created }
    },

    /** Il percorso di un file della cartella. */
    path: (file: string): string => pathOf(file),

    /** Il progetto di un file della cartella, o null se non si legge. */
    async read(file: string): Promise<Project | null> {
      return isProjectFile(file) ? readProject(pathOf(file)) : null
    },

    /**
     * Cambia un progetto della cartella e lo riscrive (le cartelle dei Documenti). La provenienza resta quella di
     * prima: un file di questo computer lo resta, uno ricevuto non diventa fidato. Null se il file non si legge.
     */
    async update(file: string, change: (project: Project) => Project): Promise<Project | null> {
      if (!isProjectFile(file)) return null
      const path = pathOf(file)
      const project = await readProject(path)
      if (!project) return null
      const next = change(project)
      const text = serializeProject(next)
      const trusted = opts.origins.of(path) === 'this-computer'
      await write(path, text)
      if (trusted) opts.origins.saved(path, text)
      opts.recorded?.(path, text)
      return next
    },

    /**
     * I codici dei progetti della cartella e dei progetti che includono (Sotto-agente, ciclo, a ogni livello: i loro
     * ricordi servono a chi li include); `complete` è falso se un file non si legge (il suo codice non si sa).
     */
    async liveIds(): Promise<{ ids: Set<string>; complete: boolean }> {
      const projects = await Promise.all((await files()).map((f) => readProject(pathOf(f))))
      return { ids: new Set(projects.flatMap((p) => (p ? [p.id, ...includedProjectIds(p)] : []))), complete: projects.every((p) => p !== null) }
    },

    /** I file della cartella con il loro codice, per la semina del registro dei codici all'avvio (documents-files.ts). */
    async ids(): Promise<{ path: string; id: string }[]> {
      const found = await Promise.all((await files()).sort().map(async (f) => ({ path: pathOf(f), project: await readProject(pathOf(f)) })))
      return found.flatMap(({ path, project }) => (project ? [{ path, id: project.id }] : []))
    },

    async trash(file: string): Promise<{ ok: boolean }> {
      if (!isProjectFile(file)) return { ok: false }
      const path = pathOf(file)
      const project = opts.trashed ? await readProject(path) : null
      try {
        await opts.trash(path)
        if (project) await Promise.resolve(opts.trashed?.(project.id, path)).catch(() => undefined)
        return { ok: true }
      } catch {
        return { ok: false }
      }
    },

    /** Copia nella cartella un file scelto altrove, con un id nuovo e la provenienza dell'originale. */
    async importCopy(source: string): Promise<{ file: string } | { error: 'not-a-project' | 'too-big' }> {
      try {
        if ((await stat(source)).size > MAX_FILE_BYTES) return { error: 'too-big' }
      } catch {
        return { error: 'not-a-project' }
      }
      const project = await readProject(source)
      if (!project) return { error: 'not-a-project' }
      const { file, path } = await add({ ...project, id: newProjectId() }, false)
      opts.origins.copy(source, path)
      return { file }
    },

    /** Copia nella cartella, una volta, i recenti che stanno fuori: stesso id, gli originali restano. */
    async migrate(recent: readonly string[]): Promise<{ copied: number; failed: number; map: Record<string, string> }> {
      const map: Record<string, string> = {}
      let failed = 0
      await ensureDir()
      const dir = resolve(opts.dir())
      for (const source of recent) {
        if (resolve(source, '..') === dir) continue
        const project = await readProject(source)
        if (!project) continue
        const file = uniqueFileName(basename(source).replace(/\.arnia\.json$|\.json$/i, '') || project.name, await files())
        const path = pathOf(file)
        // Un file che non si copia non ferma gli altri: si conta, e la migrazione si riproverà.
        try {
          await copyFile(source, path)
        } catch {
          failed++
          continue
        }
        opts.origins.copy(source, path)
        opts.identity?.copied(source, path)
        opts.recorded?.(path, serializeProject(project))
        map[source] = path
      }
      return { copied: Object.keys(map).length, failed, map }
    },
  }
}

export type ProjectStore = ReturnType<typeof createProjectStore>
