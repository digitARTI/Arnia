// Il fuso orario del sistema, riletto mentre Arnia è accesa (docs/tappa-3-rifiniture-motore.md, voce 4).
// Node legge il fuso all'avvio e lo tiene: un cambio di fuso del sistema (un viaggio) non arriva a Intl né a Date.
// Assegnare o togliere process.env.TZ, invece, fa rileggere il fuso (Node lo documenta per l'assegnazione; togliere TZ
// fa rileggere quello del sistema, provato con Node 24 e con il Node di Electron). Così il principale se ne accorge
// e lo dice al motore con `system { event: 'timezone', zone }`; il motore lo applica allo stesso modo.
// Su Windows no: togliere TZ porta Node a UTC (provato con Node 24 su Windows 10), quindi lì il fuso si rilegge
// con `tzutil /g` e, quando cambia, con un processo nuovo (`windowsZoneReader`).
// Non importa Electron.

import { execFile } from 'node:child_process'

/** Il TZ dato da chi ha avviato Arnia (prove, sviluppo): allora il fuso è quello, e non si rilegge. */
const launchedWith = process.env.TZ

/** Il fuso che Intl usa adesso in questo processo. */
export const intlZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone

/**
 * Il fuso del sistema adesso: si fa rileggere togliendo TZ (prima lo si assegna, perché il solo togliere un valore
 * che non c'è non avvisa Node). Con un TZ dato all'avvio resta quello.
 */
export function systemZone(env: NodeJS.ProcessEnv = process.env, fixed = launchedWith): string {
  if (fixed !== undefined) return intlZone()
  env.TZ = 'UTC'
  delete env.TZ
  return intlZone()
}

/** Vero se `zone` è un fuso IANA che Intl conosce. */
export function validZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone })
    return zone.length > 0 && zone.length <= 100
  } catch {
    return false
  }
}

/** Esegue un programma e dà quello che scrive. */
export type RunFile = (file: string, args: string[], env?: NodeJS.ProcessEnv) => Promise<string>

const runFile: RunFile = (file, args, env) =>
  new Promise((done, fail) => {
    execFile(file, args, { env, encoding: 'utf8', timeout: 10_000, windowsHide: true }, (error, stdout) => (error ? fail(error) : done(stdout)))
  })

export interface WindowsZoneDeps {
  run?: RunFile
  /** Il programma che fa da Node per la lettura nuova: Electron con ELECTRON_RUN_AS_NODE. */
  execPath?: string
  env?: NodeJS.ProcessEnv
  /** Il fuso letto all'avvio, quando Intl vede ancora quello vero del sistema. */
  start?: string
  fixed?: string
}

/**
 * Il fuso del sistema su Windows. `tzutil /g` dice il fuso di Windows (per esempio "W. Europe Standard Time") ed è
 * leggero: si chiama a ogni controllo. Solo quando cambia, un processo nuovo senza TZ dice il nome IANA; poi anche
 * questo processo lo prende, assegnando TZ (l'assegnazione su Windows funziona).
 */
export function windowsZoneReader(deps: WindowsZoneDeps = {}): () => Promise<string> {
  const run = deps.run ?? runFile
  const env = deps.env ?? process.env
  const fixed = 'fixed' in deps ? deps.fixed : launchedWith
  let zone = deps.start ?? intlZone()
  if (fixed !== undefined) return async () => intlZone()
  const tzutil = `${env.SystemRoot ?? 'C:\\Windows'}\\System32\\tzutil.exe`
  let windowsId: string | null = null
  return async () => {
    const id = (await run(tzutil, ['/g'])).trim()
    if (windowsId === null) windowsId = id
    if (id === windowsId) return zone
    const fresh: NodeJS.ProcessEnv = { ...env, ELECTRON_RUN_AS_NODE: '1' }
    delete fresh.TZ
    const read = (await run(deps.execPath ?? process.execPath, ['-e', 'process.stdout.write(Intl.DateTimeFormat().resolvedOptions().timeZone)'], fresh)).trim()
    if (!validZone(read)) throw new Error(`fuso non valido: ${read}`)
    windowsId = id
    zone = read
    env.TZ = read
    return zone
  }
}

export interface ZoneWatchDeps {
  /** Il fuso del sistema adesso; su Windows arriva più tardi (`windowsZoneReader`). */
  read(): string | Promise<string>
  /** Il fuso di partenza, quando `read` non lo dà subito. */
  initial?: string
  changed(zone: string): void
  /** Ogni quanto rileggere: un minuto basta, perché un orario in ritardo di meno di 2 minuti parte lo stesso. */
  every?: number
  setInterval?(callback: () => void, ms: number): { unref?(): void } | unknown
}

/** Rilegge il fuso ogni minuto e quando glielo si chiede (risveglio, sblocco); dice solo i cambiamenti. */
export function watchZone(deps: ZoneWatchDeps): { check(): void; current(): string } {
  const first = deps.initial ?? deps.read()
  let last = typeof first === 'string' ? first : intlZone()
  if (typeof first !== 'string') void first.catch(() => {})
  const apply = (zone: string) => {
    if (zone === last || !validZone(zone)) return
    last = zone
    deps.changed(zone)
  }
  const check = () => {
    let zone: string | Promise<string>
    try {
      zone = deps.read()
    } catch {
      return
    }
    if (typeof zone === 'string') apply(zone)
    else zone.then(apply, () => {})
  }
  // Con un fuso di partenza dato, una prima lettura subito: su Windows fissa il fuso di Windows da confrontare.
  if (deps.initial !== undefined) check()
  const timer = (deps.setInterval ?? setInterval)(check, deps.every ?? 60_000) as { unref?(): void }
  timer?.unref?.()
  return { check, current: () => last }
}
