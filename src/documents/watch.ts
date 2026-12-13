// La sorveglianza delle fonti: `fs.watch` ricorsivo su ogni cartella; dopo 500 ms senza altri cambiamenti chiama
// `onChange` (cioè `indexer.sync()`, che confronta tutto con l'archivio: un evento dice solo «guarda di nuovo»).
// Dove il watch ricorsivo non c'è (fs.watch lancia, per esempio su piattaforme senza supporto o con la cartella
// sparita) o si rompe dopo ('error'), si ripiega su un controllo ogni 60 s. Il sync all'apertura del progetto e al
// risveglio del computer lo fa chi apre il progetto, non questo file.
import { watch as fsWatch } from 'node:fs'
import { posix, win32 } from 'node:path'
import { isInsideFolder } from '../shared/paths'
import { ignoredName } from './indexer'

export const DEBOUNCE_MS = 500
export const POLL_MS = 60_000
/** Tra due ricontrolli dovuti a cambiamenti, almeno questo: una cartella che cambia di continuo non si rilegge sempre. */
export const MIN_GAP_MS = 30_000

type Listener = (event: string, filename: string | Buffer | null) => void
interface WatchHandle {
  close(): void
  on(event: 'error', listener: (error: unknown) => void): unknown
}
export type WatchFn = (root: string, options: { recursive: true }, listener: Listener) => WatchHandle

export interface SourceWatcher {
  /** Vero se si ricontrolla a tempo invece di sorvegliare. */
  readonly polling: boolean
  close(): void
}

/** Un cambiamento dentro una cartella nascosta o in node_modules non conta (per esempio .git). */
function ignored(filename: string | Buffer | null): boolean {
  if (filename === null) return false
  return String(filename)
    .split(/[\\/]/)
    .some((part) => part !== '' && ignoredName(part))
}

/**
 * `exclude`: cartelle i cui cambiamenti non contano (la cartella dei dati di Arnia: se sta dentro una fonte, ogni
 * scrittura dell'archivio farebbe ripartire la lettura, che scrive nell'archivio…).
 */
/** Il percorso di `name` dentro `root`, con le regole dei percorsi di `root` (del Mac o di Windows) su ogni sistema. */
const under = (root: string, name: string) => (root.startsWith('/') ? posix.join(root, name) : win32.join(root, name))

export function watchSources(opts: { roots: string[]; onChange(): void; watch?: WatchFn; exclude?: string[] }): SourceWatcher {
  const watch: WatchFn = opts.watch ?? ((root, options, listener) => fsWatch(root, options, listener))
  const exclude = opts.exclude ?? []
  const handles: WatchHandle[] = []
  let debounce: ReturnType<typeof setTimeout> | null = null
  let poll: ReturnType<typeof setInterval> | null = null
  let closed = false
  /** Quando è partito l'ultimo ricontrollo dovuto a un cambiamento. */
  let lastRun = Number.NEGATIVE_INFINITY

  const fire = () => {
    debounce = null
    if (closed) return
    // Troppo presto dall'ultimo: si rimanda, e i cambiamenti di questo intervallo si guardano tutti insieme.
    const wait = lastRun + MIN_GAP_MS - Date.now()
    if (wait > 0) {
      debounce = setTimeout(fire, wait)
      return
    }
    lastRun = Date.now()
    opts.onChange()
  }

  const changed = () => {
    if (closed) return
    // Un ricontrollo già rimandato per l'intervallo minimo resta com'è; altrimenti si aspettano 500 ms di calma.
    if (debounce && lastRun + MIN_GAP_MS > Date.now()) return
    if (debounce) clearTimeout(debounce)
    debounce = setTimeout(fire, DEBOUNCE_MS)
  }

  const startPolling = () => {
    if (poll || closed) return
    poll = setInterval(() => {
      if (!closed) opts.onChange()
    }, POLL_MS)
    poll.unref?.()
  }

  for (const root of opts.roots) {
    // Una fonte che sta già dentro la cartella esclusa (i caricati) si sorveglia tutta.
    const skip = exclude.filter((folder) => !isInsideFolder(folder, root))
    try {
      const handle = watch(root, { recursive: true }, (_event, filename) => {
        if (ignored(filename)) return
        if (filename !== null && skip.some((folder) => isInsideFolder(folder, under(root, String(filename))))) return
        changed()
      })
      handle.on('error', () => {
        try {
          handle.close()
        } catch {
          /* già chiusa */
        }
        const at = handles.indexOf(handle)
        if (at >= 0) handles.splice(at, 1)
        startPolling()
      })
      handles.push(handle)
    } catch {
      startPolling()
    }
  }

  return {
    get polling() {
      return poll !== null
    },
    close() {
      if (closed) return
      closed = true
      if (debounce) clearTimeout(debounce)
      if (poll) clearInterval(poll)
      debounce = null
      for (const handle of handles.splice(0)) {
        try {
          handle.close()
        } catch {
          /* già chiusa */
        }
      }
    },
  }
}
