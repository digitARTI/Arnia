// La sezione Documenti nel principale (documents:*): cartelle collegate, file caricati, stato, pausa, rilettura.
// L'interfaccia indica il progetto con il nome del suo file nella cartella dei progetti, mai con un percorso; le
// cartelle si scelgono con la finestra di sistema e i file pure. Niente Electron qui: le finestre, il processo dei
// documenti e la cartella dei progetti arrivano da fuori (services.ts).
//
// Il processo dei documenti si apre (o si riallinea) con `open(projectId, sources)` quando l'interfaccia chiede lo
// stato e dopo ogni cambio di cartelle o di caricati. Le fonti: le cartelle del progetto autorizzate su questo
// computer, più i caricati. Le altre restano fuori e le dice validate ('documents-not-authorized').
//
// Le cartelle stanno nel file del progetto, quindi l'impronta di un'automazione consentita le comprende (collegarne
// una chiede di nuovo il consenso); i caricati no.
import { realpathSync } from 'node:fs'
import type { IndexStatus } from '../../documents/indexer'
import { isAbsolutePath } from '../../shared/paths'
import type { Project } from '../../shared/project'
import type { DocumentSource } from '../documents-host'
import { sourcesOf } from '../documents-access'
import { addUploads, listUploads, recordProjectFile, removeUpload, type UploadRefusal } from '../documents-files'
import type { Texts } from '../texts'

/** I testi delle risposte all'interfaccia, nella lingua dell'app (texts.ts). */
export type DocumentsTexts = Pick<
  Texts,
  | 'documentsNoProject'
  | 'documentsUnavailable'
  | 'documentsRestarting'
  | 'documentsTimeout'
  | 'documentsNoAnswer'
  | 'documentsNotAbsolute'
  | 'documentsFolderUnreadable'
  | 'documentsBadFolder'
  | 'documentsCopyFailed'
  | 'documentsUploadMissing'
  | 'documentsOtherFolder'
  | 'documentsNotLinked'
  | 'uploadBadName'
  | 'uploadNotAFile'
  | 'uploadUnreadable'
  | 'uploadCopyFailed'
  | 'uploadNameTaken'
>

/** `Owner`: la finestra che ha chiesto, sopra cui si aprono le finestre di sistema (services.ts: BrowserWindow). */
export interface DocumentsHandlerDeps<Owner = unknown> {
  userData: string
  /** I testi nella lingua dell'app, letti a ogni risposta (la lingua può cambiare). */
  t: () => DocumentsTexts
  projects: {
    /** Il percorso del file del progetto nella cartella dei progetti. */
    path(file: string): string
    read(file: string): Promise<Project | null>
    update(file: string, change: (project: Project) => Project): Promise<Project | null>
  }
  grants: { hasFolder(project: string, folder: string): boolean; addFolder(project: string, folder: string): void }
  host: {
    open(projectId: string, sources: DocumentSource[]): Promise<void>
    status(projectId: string): Promise<IndexStatus>
    skipped(projectId: string): Promise<{ name: string; reason: string; folder?: string | null; partial?: true }[]>
    pause(projectId: string): Promise<void>
    resume(projectId: string): Promise<void>
    rebuild(projectId: string): Promise<void>
  }
  /** La finestra di sistema per una cartella, aperta su `defaultPath` se c'è; null se la persona annulla. */
  chooseFolder(owner: Owner | undefined, defaultPath?: string): Promise<string | null>
  /** La finestra di sistema per uno o più file; vuoto se la persona annulla. */
  chooseFiles(owner: Owner | undefined): Promise<string[]>
  /** Letta subito dopo la scelta: macOS chiede il permesso adesso, con la persona davanti. */
  probeFolder?(folder: string): void
  /** Un evento di stato del processo, per la finestra: con il file del progetto. */
  sendStatus(projectFile: string, status: IndexStatus): void
}

type Failure = { ok: false; message: string }

const isString = (value: unknown): value is string => typeof value === 'string'

/** Il percorso vero (senza collegamenti simbolici), o null se non si risolve. */
function realOf(path: string): string | null {
  try {
    return realpathSync.native(path)
  } catch {
    return null
  }
}

/** Due percorsi indicano la stessa cartella: uguali, o con lo stesso percorso vero. */
function samePlace(a: string, b: string): boolean {
  if (a === b) return true
  const ra = realOf(a)
  return ra !== null && ra === realOf(b)
}

/**
 * L'errore del processo in una frase per la persona. Si legge solo il codice: il messaggio del processo non va mai
 * all'interfaccia né al registro (potrebbe contenere il testo di una domanda).
 */
function failure(t: DocumentsTexts, error: unknown): Failure {
  const code = (error as { code?: unknown } | null)?.code
  if (code === 'documents-unavailable') return { ok: false, message: t.documentsUnavailable }
  if (code === 'documents-stopped') return { ok: false, message: t.documentsRestarting }
  if (code === 'timeout') return { ok: false, message: t.documentsTimeout }
  return { ok: false, message: t.documentsNoAnswer }
}

const UPLOAD_REASONS: Record<UploadRefusal['reason'], keyof DocumentsTexts> = {
  name: 'uploadBadName',
  'not-a-file': 'uploadNotAFile',
  unreadable: 'uploadUnreadable',
  'copy-failed': 'uploadCopyFailed',
  'name-taken': 'uploadNameTaken',
}

export function createDocumentsHandlers<Owner = unknown>(deps: DocumentsHandlerDeps<Owner>) {
  /** I progetti aperti nel processo: codice → file, per mandare gli eventi di stato alla finestra giusta. */
  const opened = new Map<string, string>()
  const t = () => deps.t()
  const noProject = (): Failure => ({ ok: false, message: t().documentsNoProject })
  const fail = (error: unknown) => failure(t(), error)

  /** Apre o riallinea il progetto nel processo dei documenti. */
  const sync = async (file: string, project: Project): Promise<void> => {
    opened.set(project.id, file)
    // Dove sta il file del progetto, accanto all'archivio: per riconoscere gli archivi orfani (documents-files.ts).
    await recordProjectFile(deps.userData, project.id, deps.projects.path(file), true).catch(() => undefined)
    await deps.host.open(project.id, sourcesOf(project, deps.grants))
  }

  /** Dopo un cambio: il processo si riallinea; se non risponde, lo dirà la prossima richiesta di stato. */
  const resync = (file: string, project: Project) => sync(file, project).catch(() => undefined)

  /** Il progetto del file chiesto dall'interfaccia, o null. */
  const projectOf = async (file: unknown): Promise<Project | null> => (isString(file) ? deps.projects.read(file) : null)

  /** Una richiesta semplice al processo per il codice del progetto. */
  const simple = (action: (projectId: string) => Promise<void>) => async (file: unknown) => {
    const project = await projectOf(file)
    if (!project) return noProject()
    try {
      await action(project.id)
      return { ok: true as const }
    } catch (error) {
      return fail(error)
    }
  }

  return {
    'documents:status': async (file: unknown) => {
      const project = await projectOf(file)
      if (!project) return noProject()
      const folders = (project.documents?.folders ?? []).map((f) => ({ ...f, authorized: deps.grants.hasFolder(project.id, f.path) }))
      const uploads = await listUploads(deps.userData, project.id)
      try {
        await sync(file as string, project)
        return { ok: true as const, status: await deps.host.status(project.id), folders, uploads }
      } catch (error) {
        return { ...fail(error), folders, uploads }
      }
    },

    'documents:skipped': async (file: unknown) => {
      const project = await projectOf(file)
      if (!project) return noProject()
      try {
        return { ok: true as const, skipped: await deps.host.skipped(project.id) }
      } catch (error) {
        return fail(error)
      }
    },

    /** La finestra di sistema, poi l'autorizzazione solo per questo progetto e la cartella scritta nel file. */
    'documents:addFolder': async (file: unknown, owner?: Owner) => {
      const project = await projectOf(file)
      if (!project) return noProject()
      const folder = await deps.chooseFolder(owner)
      if (!folder) return { ok: true as const, added: null }
      if (!isAbsolutePath(folder)) return { ok: false as const, message: t().documentsNotAbsolute }
      try {
        deps.probeFolder?.(folder)
      } catch {
        return { ok: false as const, message: t().documentsFolderUnreadable }
      }
      const updated = await deps.projects
        .update(file as string, (current) => {
          const folders = current.documents?.folders ?? []
          if (folders.some((f) => f.path === folder)) return current
          return { ...current, documents: { folders: [...folders, { path: folder, recursive: true }] } }
        })
        .catch(() => null)
      if (!updated) return noProject()
      // Scelta con la finestra di sistema e scritta nel file: autorizzata, solo per questo progetto.
      deps.grants.addFolder(project.id, folder)
      await resync(file as string, updated)
      return { ok: true as const, added: folder }
    },

    /**
     * Autorizza su questo computer una cartella già collegata (per esempio un progetto arrivato da un altro computer).
     * Solo con la finestra di sistema, aperta su quella cartella: se la persona sceglie proprio lei (stesso percorso
     * vero) vale per questo progetto; un'altra cartella non cambia nulla, e lo si dice. Il file del progetto non cambia.
     */
    'documents:authorize': async (file: unknown, path: unknown, owner?: Owner) => {
      if (!isString(path)) return { ok: false as const, message: t().documentsBadFolder }
      const project = await projectOf(file)
      if (!project) return noProject()
      if (!(project.documents?.folders ?? []).some((f) => f.path === path)) return { ok: false as const, message: t().documentsNotLinked }
      const chosen = await deps.chooseFolder(owner, path)
      if (!chosen) return { ok: true as const, authorized: false }
      if (!samePlace(chosen, path)) return { ok: false as const, message: t().documentsOtherFolder }
      try {
        deps.probeFolder?.(path)
      } catch {
        return { ok: false as const, message: t().documentsFolderUnreadable }
      }
      deps.grants.addFolder(project.id, path)
      await resync(file as string, project)
      return { ok: true as const, authorized: true }
    },

    /** Toglie la cartella dal progetto. L'autorizzazione resta: può servire ad altri moduli dello stesso progetto. */
    'documents:removeFolder': async (file: unknown, path: unknown) => {
      if (!isString(path)) return { ok: false as const, message: t().documentsBadFolder }
      const project = await projectOf(file)
      if (!project) return noProject()
      // Una cartella che non è collegata: nulla da scrivere né da riallineare.
      if (!(project.documents?.folders ?? []).some((f) => f.path === path)) return { ok: true as const }
      const updated = await deps.projects
        .update(file as string, (current) => {
          const folders = (current.documents?.folders ?? []).filter((f) => f.path !== path)
          // L'ultima cartella tolta toglie anche `documents`: il file (e l'impronta delle automazioni) torna com'era.
          const next: Project = { ...current, documents: { folders } }
          if (folders.length === 0) delete next.documents
          return next
        })
        .catch(() => null)
      if (!updated) return noProject()
      await resync(file as string, updated)
      return { ok: true as const }
    },

    /** Copia (mai sposta) i file scelti nei caricati del progetto; più file insieme, nomi senza doppioni. */
    'documents:upload': async (file: unknown, owner?: Owner) => {
      const project = await projectOf(file)
      if (!project) return noProject()
      const chosen = await deps.chooseFiles(owner)
      if (chosen.length === 0) return { ok: true as const, added: [], refused: [] }
      let result: Awaited<ReturnType<typeof addUploads>>
      try {
        result = await addUploads(deps.userData, project.id, chosen)
      } catch {
        return { ok: false as const, message: t().documentsCopyFailed }
      }
      if (result.added.length > 0) await resync(file as string, project)
      return { ok: true as const, added: result.added, refused: result.refused.map((r) => ({ name: r.name, reason: t()[UPLOAD_REASONS[r.reason]] })) }
    },

    'documents:removeUpload': async (file: unknown, name: unknown) => {
      const project = await projectOf(file)
      if (!project) return noProject()
      if (!isString(name) || !(await removeUpload(deps.userData, project.id, name))) {
        return { ok: false as const, message: t().documentsUploadMissing }
      }
      await resync(file as string, project)
      return { ok: true as const }
    },

    'documents:pause': simple((id) => deps.host.pause(id)),
    'documents:resume': simple((id) => deps.host.resume(id)),
    'documents:rebuild': simple((id) => deps.host.rebuild(id)),

    /** Un evento di stato del processo: alla finestra, con il file del progetto. Di un progetto mai aperto, nulla. */
    onStatus(projectId: string, status: IndexStatus): void {
      const file = opened.get(projectId)
      if (file) deps.sendStatus(file, status)
    },

    /** I progetti aperti nel processo in questa sessione: per gli archivi orfani valgono vivi. */
    openIds(): string[] {
      return [...opened.keys()]
    },

    /** Un archivio orfano da cancellare: prima si dimentica qui (la chiusura nel processo la fa chi chiama). */
    forget(projectId: string): void {
      opened.delete(projectId)
    },
  }
}

export type DocumentsHandlers = ReturnType<typeof createDocumentsHandlers>
