// Le automazioni nel motore. Fondazione: solo l'elenco e il distributore vuoto; il pacchetto R
// (affidabilità) riempie il distributore (pausa, limiti, concorrenza) e ogni pacchetto di innesco
// riempie il suo file in triggers/ (il registro è triggers/index.ts).
import type { AutomationDef, TriggerPayload } from './triggers/types'

export { TRIGGER_FACTORIES } from './triggers'

/** Le automazioni conosciute dal motore. Fondazione: nessuna. */
export function listAutomations(): AutomationDef[] {
  return []
}

/** Il distributore: riceve ogni `fire` di un innesco. Fondazione: non fa partire nulla. */
export function dispatch(_automation: AutomationDef, _payload: TriggerPayload, _dedupKey: string | null): { ok: false; code: 'not-implemented' } {
  return { ok: false, code: 'not-implemented' }
}
