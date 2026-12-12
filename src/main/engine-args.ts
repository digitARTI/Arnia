// Come il principale avvia il motore.
// - `--title=arnia-motore` va tra gli argomenti dell'eseguibile (execArgv): è un'opzione di Node, quindi il motore
//   parte come sempre, e compare nella riga di comando del processo (ps su Mac, la colonna "Riga di comando" di
//   Gestione attività su Windows). Gli `args` di utilityProcess.fork invece non compaiono: Electron li passa per un
//   altro canale. Serve alla prova di una settimana (tools/prova-settimana) per trovare il motore e misurarne la memoria.
// - L'orologio spostabile solo in sviluppo (ARNIA_OROLOGIO=manuale), per le prove e2e: negli `args`, che il motore
//   legge in process.argv. Lo stesso testo di src/engine/dev-clock.ts (MANUAL_CLOCK_ARG).

export const ENGINE_TITLE = 'arnia-motore'
export const ENGINE_EXEC_ARGV: readonly string[] = [`--title=${ENGINE_TITLE}`]
export const MANUAL_CLOCK_ARG = '--arnia-orologio-manuale'
/** Il pid del principale, perché il motore si chiuda se il principale sparisce. Lo stesso testo di src/engine/parent-watch.ts. */
export const PARENT_ARG = '--arnia-principale='

export function engineArgs(manualClock: boolean, parentPid: number = process.pid): string[] {
  return [`${PARENT_ARG}${parentPid}`, ...(manualClock ? [MANUAL_CLOCK_ARG] : [])]
}
