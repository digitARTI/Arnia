// Il rischio di ciclo di un'automazione su cartella (docs/tappa-3-C.md, "Rischio di ciclo"): il progetto scrive o
// sposta file in una cartella che si sovrappone a quella osservata, e ogni file nuovo può farla ripartire. Non decide
// nulla: lo dicono la finestra di sistema dell'attivazione (principale) e i Problemi del pannello (dal motore, con
// automations.list). Restano le difese vere: i file scritti da Arnia ignorati e la valvola delle esecuzioni al giorno.
// Usa node:path: solo il principale e il motore lo importano, mai l'interfaccia.
import { isAbsolute, relative, resolve } from 'node:path'
import { powersOf } from './powers'
import type { Project } from './project'

/** Le cartelle in cui il progetto scrive o sposta file, anche nei progetti inclusi, senza doppioni. */
export function writeFolders(project: Project): string[] {
  const folders = powersOf(project).flatMap((p) => ((p.kind === 'write' || p.kind === 'move') && p.folder ? [p.folder] : []))
  return [...new Set(folders)]
}

/** Vero se `inner` è `outer` o sta dentro `outer` (su Windows senza badare a maiuscole e minuscole, come path.relative). */
function within(outer: string, inner: string): { same: boolean; inside: boolean } {
  const rel = relative(resolve(outer), resolve(inner))
  if (rel === '') return { same: true, inside: true }
  return { same: false, inside: !rel.startsWith('..') && !isAbsolute(rel) }
}

/**
 * Le cartelle di scrittura che toccano la cartella osservata: la stessa; una sottocartella, se l'innesco guarda anche
 * nelle sottocartelle; una cartella che la contiene, perché il modulo può scrivere o spostare file fin lì dentro.
 */
export function cycleRisk(watch: { folder: string; recursive: boolean }, folders: readonly string[]): string[] {
  return folders.filter((folder) => {
    const down = within(watch.folder, folder)
    if (down.same) return true
    if (down.inside) return watch.recursive
    return within(folder, watch.folder).inside
  })
}

/** Il rischio di un innesco salvato o proposto: solo per la cartella; per gli altri inneschi null. */
export function cycleRiskOf(kind: string, config: unknown, project: Project): string[] | null {
  if (kind !== 'file') return null
  const c = config as { folder?: unknown; recursive?: unknown } | null
  if (!c || typeof c.folder !== 'string' || !isAbsolute(c.folder)) return []
  return cycleRisk({ folder: c.folder, recursive: c.recursive === true }, writeFolders(project))
}
