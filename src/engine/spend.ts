// Limiti di spesa del giorno e del mese per automazione (docs/tappa-3.md, 4.6). I totali vengono dalla
// tabella `spend`, per giorno in ora locale. Il controllo è prima di ogni chiamata a un modello in rete.
import type { ModelCall } from '../shared/engine'
import type { Store } from './store'

export type CapCause = 'day-cap' | 'month-cap' | 'no-price'

/** Restituisce perché la chiamata non deve partire, oppure null. */
export type SpendGuard = (call: ModelCall) => CapCause | null

export interface Caps {
  id: string
  day_cap_usd: number | null
  month_cap_usd: number | null
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** Il giorno in ora locale del motore, AAAA-MM-GG. */
export function dayKey(at: number): string {
  const d = new Date(at)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Il mese in ora locale, AAAA-MM. */
export function monthKey(at: number): string {
  return dayKey(at).slice(0, 7)
}

/** L'inizio del giorno locale, in millisecondi. */
export function startOfDay(at: number): number {
  const d = new Date(at)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

const capped = (cap: number | null): cap is number => typeof cap === 'number' && cap >= 0

/** Quale limite è già raggiunto nel periodo di `at`, se uno lo è. */
export function capReached(store: Store, automation: Caps, at: number): 'day-cap' | 'month-cap' | null {
  if (capped(automation.day_cap_usd)) {
    const day = dayKey(at)
    if (store.spendBetween(automation.id, day, day).cost >= automation.day_cap_usd) return 'day-cap'
  }
  if (capped(automation.month_cap_usd)) {
    const month = monthKey(at)
    if (store.spendBetween(automation.id, `${month}-01`, `${month}-31`).cost >= automation.month_cap_usd) return 'month-cap'
  }
  return null
}

/**
 * Il controllo per un'esecuzione di un'automazione. Con un limite impostato un servizio in rete senza prezzo
 * non si interroga: la sua spesa non si potrebbe contare (come per il limite del progetto).
 */
export function spendGuard(store: Store, automation: Caps, now: () => number): SpendGuard {
  return (call) => {
    if (!capped(automation.day_cap_usd) && !capped(automation.month_cap_usd)) return null
    if (call.priceIn === undefined && call.priceOut === undefined) return 'no-price'
    return capReached(store, automation, now())
  }
}

/**
 * Vero la prima volta che si deve avvisare per quel limite in quel periodo: la notifica arriva una volta sola.
 * Il ricordo sta nell'archivio, così vale anche dopo un riavvio.
 */
export function firstNotice(store: Store, automationId: string, cause: 'day-cap' | 'month-cap', at: number): boolean {
  const key = `spend-notice:${automationId}:${cause === 'day-cap' ? dayKey(at) : monthKey(at)}`
  if (store.meta(key) !== null) return false
  store.setMeta(key, String(at))
  return true
}
