// Il motore controlla da sé che il processo principale ci sia ancora. Di solito Electron chiude il motore con il
// principale; ma se il principale cade male (visto su Windows, nella sessione 0, con il processo della GPU che non
// parte) il motore può restare acceso da solo, con le automazioni che girano senza nessuno che le veda o le confermi.
// Il principale passa il suo pid nell'argomento --arnia-principale=<pid>; il motore lo guarda ogni 5 secondi e,
// quando non c'è più, chiude l'archivio pulito ed esce. Lo stesso testo di src/main/engine-args.ts (PARENT_ARG).

export const PARENT_ARG = '--arnia-principale='

/** Il pid del principale negli argomenti, se c'è e si legge. */
export function parentPidOf(argv: readonly string[]): number | null {
  const arg = argv.find((a) => a.startsWith(PARENT_ARG))
  if (!arg) return null
  const pid = Number(arg.slice(PARENT_ARG.length))
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null
}

/** Vero se il processo c'è: il segnale 0 non fa niente, controlla solo. EPERM vuol dire che c'è ma è di un altro. */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export interface ParentWatchDeps {
  pid: number
  gone(): void
  alive?(pid: number): boolean
  every?: number
  setInterval?(callback: () => void, ms: number): unknown
  clearInterval?(timer: unknown): void
}

/** Guarda il principale ogni `every` millisecondi; `gone` arriva una volta sola. */
export function watchParent(deps: ParentWatchDeps): { stop(): void } {
  const alive = deps.alive ?? isAlive
  const set = deps.setInterval ?? ((cb: () => void, ms: number) => setInterval(cb, ms))
  const clear = deps.clearInterval ?? ((t: unknown) => clearInterval(t as ReturnType<typeof setInterval>))
  let done = false
  const timer = set(() => {
    if (done || alive(deps.pid)) return
    done = true
    clear(timer)
    deps.gone()
  }, deps.every ?? 5_000)
  ;(timer as { unref?(): void } | null)?.unref?.()
  return {
    stop: () => {
      done = true
      clear(timer)
    },
  }
}
