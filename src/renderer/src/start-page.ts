// Quale pagina mostrare all'avvio.
export type Page = 'welcome' | 'projects' | 'editor'

export function startPage(input: { onboarded: boolean; hasDraft: boolean; lastProjectOpens: boolean; forceEditor: boolean }): Page {
  if (input.forceEditor) return 'editor'
  // Una bozza da recuperare viene prima di tutto, anche della configurazione guidata: altrimenti andrebbe persa.
  if (input.hasDraft) return 'editor'
  if (!input.onboarded) return 'welcome'
  if (input.lastProjectOpens) return 'editor'
  return 'projects'
}
