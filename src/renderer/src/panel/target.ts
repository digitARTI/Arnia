// Dove apre il pannello: il principale carica la stessa pagina con l'indirizzo
// `?view=panel&tab=history&automation=<id>&run=<id>`. Tutto il resto apre la finestra del progetto.
import type { PanelTarget } from '../automations/api'

/** Il pannello da aprire, o null per la finestra del progetto. Valori sconosciuti: la prima scheda. */
export function panelTargetOf(search: string): PanelTarget | null {
  const query = new URLSearchParams(search)
  if (query.get('view') !== 'panel') return null
  const tab = query.get('tab')
  if (tab === 'pending') return { view: 'pending' }
  if (tab === 'new') return { view: 'new' }
  if (tab === 'history') {
    const automationId = query.get('automation') ?? undefined
    const runId = query.get('run') ?? undefined
    return { view: 'history', ...(automationId ? { automationId } : {}), ...(runId ? { runId } : {}) }
  }
  return { view: 'automations' }
}
