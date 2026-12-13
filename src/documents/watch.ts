// La sorveglianza delle fonti: `fs.watch` ricorsivo su ogni cartella; dopo 500 ms senza altri cambiamenti chiama
// `onChange` (cioè `indexer.sync()`, che confronta tutto con l'archivio: un evento dice solo «guarda di nuovo»).
// Dove il watch ricorsivo non c'è (fs.watch lancia, per esempio su piattaforme senza supporto o con la cartella
// sparita) o si rompe dopo ('error'), si ripiega su un controllo ogni 60 s. Il sync all'apertura del progetto e al
// risveglio del computer lo fa chi apre il progetto, non questo file.
import { watch as fsWatch } from 'node:fs'
import { ignoredName } from './indexer'

export const DEBOUNCE_MS = 500
export const POLL_MS = 60_000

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

export function watchSources(opts: { roots: string[]; onChange(): void; watch?: WatchFn }): SourceWatcher {
  const watch: WatchFn = opts.watch ?? ((root, options, listener) => fsWatch(root, options, listener))
  const handles: WatchHandle[] = []
  let debounce: ReturnType<typeof setTimeout> | null = null
  let poll: ReturnType<typeof setInterval> | null = null
  let closed = false

  const changed = () => {
    if (closed) return
    if (debounce) clearTimeout(debounce)
    debounce = setTimeout(() => {
      debounce = null
      if (!closed) opts.onChange()
    }, DEBOUNCE_MS)
  }

  const startPolling = () => {
    if (poll || closed) return
    poll = setInterval(() => {
      if (!closed) opts.onChange()
    }, POLL_MS)
    poll.unref?.()
  }

  for (const root of opts.roots) {
    try {
      const handle = watch(root, { recursive: true }, (_event, filename) => {
        if (!ignored(filename)) changed()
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
