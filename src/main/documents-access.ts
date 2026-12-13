// I Documenti di un progetto visti dagli strumenti dei file dell'agente (read_file, search_files) e dall'automazione
// su cartella. Le fonti sono quelle della sezione Documenti: le cartelle del progetto autorizzate su questo computer,
// più i caricati. Niente Electron qui.
//
// Percorsi: gli strumenti lavorano con i percorsi veri (realpath: sul Mac /private/var/…), l'archivio con quelli dati
// in project.open (le cartelle come le ha scelte la persona). Qui si traduce nei due sensi, fonte per fonte.
// Un errore del processo dei documenti non ferma lo strumento: il file si tratta come fuori dai Documenti. Il suo
// messaggio non si annota mai (potrebbe contenere il testo di una domanda).
import { realpath } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { cutText, documentKind } from '../shared/documents'
import { isAbsolutePath, isInsideFolder } from '../shared/paths'
import { DOCUMENT_TEXT_OCR_PAGES } from '../shared/protocol'
import type { Project } from '../shared/project'
import { uploadsDir } from './documents-files'
import type { DocumentSource } from './documents-host'
import { READ_OCR_PAGES, type DocumentsTools } from './tools'

export interface DocumentsAccessDeps {
  userData: string
  grants: { hasFolder(project: string, folder: string): boolean }
  host: {
    documentText(projectId: string, path: string, signal?: AbortSignal): Promise<string | null>
    keywordIn(
      projectId: string,
      req: { query: string; pathPrefix: string; limit: number },
      signal?: AbortSignal,
    ): Promise<{ path: string; page: number | null; text: string }[]>
    extractPages(path: string, maxOcrPages: number, signal?: AbortSignal): Promise<{ text: string | null; unread: number }>
  }
}

/** Sul Mac il disco di solito non distingue le maiuscole (come la regola dei problemi, graph.ts). */
const IGNORE_CASE = process.platform === 'darwin'

/**
 * Le fonti dei Documenti di un progetto: le sue cartelle autorizzate su questo computer e dentro i limiti del progetto
 * (`permissions.folders`, se non è vuoto), più i caricati. Una cartella fuori dai limiti non si legge né si cerca:
 * l'interfaccia la segnala come problema, ma la regola vale qui, per qualsiasi esecuzione.
 */
export function sourcesOf(project: Project, grants: DocumentsAccessDeps['grants']): DocumentSource[] {
  const limits = project.permissions.folders
  const allowed = (project.documents?.folders ?? [])
    .filter((f) => isAbsolutePath(f.path) && grants.hasFolder(project.id, f.path))
    .filter((f) => limits.length === 0 || limits.some((limit) => isInsideFolder(limit, f.path, IGNORE_CASE)))
  return [...withoutNested(allowed), { kind: 'uploads' }]
}

/**
 * Le cartelle senza doppioni: la stessa cartella una volta sola (con le sottocartelle se una delle due le voleva), e
 * niente cartelle che stanno dentro un'altra letta con le sottocartelle (si leggerebbero due volte, e la Conoscenza
 * darebbe due volte lo stesso brano).
 */
function withoutNested(folders: { path: string; recursive: boolean }[]): DocumentSource[] {
  const same = (a: string, b: string) => isInsideFolder(a, b, IGNORE_CASE) && isInsideFolder(b, a, IGNORE_CASE)
  const merged: { path: string; recursive: boolean }[] = []
  for (const f of folders) {
    const twin = merged.find((m) => same(m.path, f.path))
    if (twin) twin.recursive ||= f.recursive
    else merged.push({ path: f.path, recursive: f.recursive })
  }
  return merged
    .filter((f) => !merged.some((g) => g !== f && g.recursive && isInsideFolder(g.path, f.path, IGNORE_CASE)))
    .map((f): DocumentSource => ({ kind: 'folder', path: f.path, recursive: f.recursive }))
}

/**
 * Le radici in cui la Conoscenza di un'esecuzione può cercare: le fonti della copia del progetto registrata per
 * l'esecuzione (per un'automazione, quella approvata), con la cartella dei caricati. Una cartella collegata dopo
 * l'approvazione sta nell'archivio, ma non qui.
 */
export function searchRoots(project: Project, grants: DocumentsAccessDeps['grants'], userData: string): string[] {
  return sourcesOf(project, grants).map((s) => (s.kind === 'uploads' ? uploadsDir(userData, project.id) : s.path))
}

/** `inner` sta dentro `outer` (percorsi veri, quindi le maiuscole come sul disco). */
const within = (outer: string, inner: string) => isInsideFolder(outer, inner)
/** Il percorso `path`, che sta sotto `from`, riportato sotto `to`. */
const moved = (from: string, to: string, path: string) => {
  const rel = relative(from, path)
  return rel ? join(to, rel) : to
}

/** Gli strumenti dei Documenti per un'esecuzione del progetto (quello esterno). */
export function documentsTools(deps: DocumentsAccessDeps, project: Project): DocumentsTools {
  const projectId = project.id
  /** Le radici delle fonti: com'è salvata nell'archivio e com'è sul disco. Quelle che non si risolvono si saltano. */
  const roots = async (): Promise<{ stored: string; real: string }[]> => {
    const stored = sourcesOf(project, deps.grants).map((s) => (s.kind === 'uploads' ? uploadsDir(deps.userData, projectId) : s.path))
    const found = await Promise.all(stored.map(async (path) => ({ stored: path, real: await realpath(path).catch(() => null) })))
    return found.filter((r): r is { stored: string; real: string } => r.real !== null)
  }

  return {
    async text(path, signal) {
      for (const root of await roots()) {
        if (!within(root.real, path) || root.real === path) continue
        try {
          return await deps.host.documentText(projectId, moved(root.real, root.stored, path), signal)
        } catch {
          return null
        }
      }
      return null
    },

    async extract(path, signal) {
      try {
        return await deps.host.extractPages(path, READ_OCR_PAGES, signal)
      } catch {
        return { text: null, unread: 0 }
      }
    },

    async keyword(root, query, limit, signal) {
      const found: { path: string; page: number | null; text: string }[] = []
      for (const source of await roots()) {
        if (found.length >= limit) break
        // La cartella di lavoro dentro la fonte: solo la sua parte. La fonte dentro la cartella di lavoro: tutta.
        const pathPrefix = within(source.real, root) ? moved(source.real, source.stored, root) : within(root, source.real) ? source.stored : null
        if (pathPrefix === null) continue
        try {
          const rows = await deps.host.keywordIn(projectId, { query, pathPrefix, limit: limit - found.length }, signal)
          for (const row of rows) if (within(source.stored, row.path)) found.push({ ...row, path: moved(source.stored, source.real, row.path) })
        } catch {
          // Il processo dei documenti non risponde: questa fonte resta senza risultati.
        }
      }
      return found.slice(0, limit)
    },
  }
}

/**
 * Vero se `path` sta nella cartella di un'automazione su cartella consentita e accesa (e nelle sottocartelle solo se
 * le osserva): solo questi file il motore può chiedere di leggere con document.text.
 */
export function fileWatched(triggers: [string, Record<string, unknown>][], path: string): boolean {
  if (!isAbsolutePath(path)) return false
  return triggers.some(([, trigger]) => {
    if (trigger.kind !== 'file' || typeof trigger.folder !== 'string' || !isAbsolutePath(trigger.folder)) return false
    const folder = trigger.folder
    if (!isInsideFolder(folder, path) || isInsideFolder(path, folder)) return false
    if (trigger.recursive === true) return true
    // Senza sottocartelle: il file sta proprio nella cartella.
    const parent = path.replace(/[\\/]+[^\\/]*$/, '')
    return isInsideFolder(parent, folder) && isInsideFolder(folder, parent)
  })
}

/** Quanto testo di un documento arriva al motore per l'automazione su cartella: lo stesso limite del campo `testo`. */
export const TEXT_LIMIT = 1024 * 1024

export interface DocumentTextDeps {
  /** Gli inneschi delle automazioni consentite e accese (grants.activeTriggers), riletti a ogni controllo. */
  triggers(): [string, Record<string, unknown>][]
  extract(path: string, maxOcrPages: number, signal?: AbortSignal): Promise<string | null>
  /** Ogni quanto ricontrollare che l'automazione sia ancora accesa (ms). Predefinito: 2 s. */
  checkEvery?: number
}

/**
 * La risposta a document.text: il testo di un PDF o Word in una cartella osservata da un'automazione su cartella
 * consentita e accesa; null per gli altri file, o se non si legge. Spenta l'automazione durante l'estrazione, questa
 * si ferma. Il testo si taglia a TEXT_LIMIT (senza spezzare un carattere) e `more` dice quanto ne resta.
 */
export async function documentTextFor(deps: DocumentTextDeps, path: string): Promise<{ text: string; more: number } | null> {
  const kind = documentKind(path)
  if ((kind !== 'pdf' && kind !== 'docx') || !fileWatched(deps.triggers(), path)) return null
  const controller = new AbortController()
  const timer = setInterval(() => {
    if (!fileWatched(deps.triggers(), path)) controller.abort()
  }, deps.checkEvery ?? 2_000)
  ;(timer as unknown as { unref?: () => void }).unref?.()
  try {
    const text = await deps.extract(path, DOCUMENT_TEXT_OCR_PAGES, controller.signal)
    if (text === null || controller.signal.aborted) return null
    const kept = cutText(text, TEXT_LIMIT)
    return { text: kept, more: text.length - kept.length }
  } catch {
    return null
  } finally {
    clearInterval(timer)
  }
}
