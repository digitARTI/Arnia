// Quale pagina mostrare all'avvio.
export type Page = 'welcome' | 'projects' | 'editor'

export function startPage(input: { onboarded: boolean; hasDraft: boolean; lastProjectOpens: boolean; forceEditor: boolean }): Page {
  if (input.forceEditor) return 'editor'
  if (!input.onboarded) return 'welcome'
  if (input.hasDraft || input.lastProjectOpens) return 'editor'
  return 'projects'
}
