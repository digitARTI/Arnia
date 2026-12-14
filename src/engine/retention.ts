// Conservazione dell'archivio (docs/tappa-3.md, 3.4): una volta al giorno, quando nessuna esecuzione è in
// corso, si tolgono le esecuzioni finite più vecchie del periodo scelto (predefinito 30 giorni, decisione
// 11.6), le copie dei progetti non più usate e le chiavi viste da più di 30 giorni. Oltre il tetto di
// 500 MB si tolgono le esecuzioni finite più vecchie anche prima della scadenza. Mai quelle in attesa,
// interrotte, o con effetti sconosciuti. I ricordi della Memoria stanno nello stesso archivio ma non contano nel
// tetto: non si cancellano mai da soli (PIANO 2.20), e toglierebbero la cronologia per un motivo che non si vede.
import type { Store } from './store'

const DAY = 86_400_000
export const DEFAULT_DAYS = 30
export const CAP_BYTES = 500 * 1024 * 1024
/** Quante esecuzioni togliere per volta quando l'archivio è oltre il tetto. */
const BATCH = 200

/** "Conserva la cronologia per": 7, 30, 90, 365 giorni, oppure sempre (null o 'always'). */
export function retentionDays(setting: unknown): number | null {
  if (setting === null || setting === 'always') return null
  return typeof setting === 'number' && [7, 30, 90, 365].includes(setting) ? setting : DEFAULT_DAYS
}

export function pruneArchive(store: Store, now: number, days: number | null, cap = CAP_BYTES): { removed: number; overCap: boolean } {
  let removed = days === null ? 0 : store.pruneRuns(now - days * DAY)
  store.pruneLeftovers(now - DEFAULT_DAYS * DAY)
  store.vacuum()
  let overCap = false
  // Oltre il tetto: dalla più vecchia, finché si scende sotto o non resta niente da togliere.
  while (store.sizeBytes() - store.memoryBytes() > cap) {
    overCap = true
    const batch = store.pruneRuns(now + 1, BATCH)
    if (batch === 0) break
    removed += batch
    store.pruneLeftovers(now - DEFAULT_DAYS * DAY)
    store.vacuum()
  }
  return { removed, overCap }
}
