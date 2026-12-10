// Le automazioni nel motore. Fondazione: solo l'elenco e il distributore vuoto; il pacchetto R
// (affidabilità) riempie il distributore (pausa, limiti, concorrenza) e ogni pacchetto di innesco
// registra il suo tipo in TRIGGER_FACTORIES.
import type { AutomationDef, TriggerFactory, TriggerKind, TriggerPayload } from './triggers/types'

/** Gli inneschi disponibili, per tipo. Vuoto finché i pacchetti O, C, W, E non aggiungono il loro. */
export const TRIGGER_FACTORIES: Partial<Record<TriggerKind, TriggerFactory>> = {}

/** Le automazioni conosciute dal motore. Fondazione: nessuna. */
export function listAutomations(): AutomationDef[] {
  return []
}

/** Il distributore: riceve ogni `fire` di un innesco. Fondazione: non fa partire nulla. */
export function dispatch(_automation: AutomationDef, _payload: TriggerPayload, _dedupKey: string | null): { ok: false; code: 'not-implemented' } {
  return { ok: false, code: 'not-implemented' }
}
