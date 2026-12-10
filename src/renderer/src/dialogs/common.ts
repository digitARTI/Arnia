// Ciò che le finestre dell'editor hanno in comune.
//
// Le finestre di questa cartella sono funzioni che restituiscono elementi, non componenti:
// così l'albero di React resta quello di sempre, e una finestra non viene ricreata,
// né perde il focus, quando cambia solo ciò che mostra.
import type { Project } from '../../../shared/project'

export type DialogKind = 'add' | 'connect' | 'disconnect' | 'goto' | 'rename' | 'palette' | 'template' | 'settings' | 'recent' | 'shortcuts' | 'capture' | 'help' | 'chat' | 'powers' | 'limits' | 'variables'

/** Le proprietà condivise dalle finestre a elenco: Annulla, chiusura e conteggio. */
export interface DialogCommon {
  cancelText: string
  onClose: () => void
  countText: (n: number) => string
}

export type Announce = (text: string, keep?: boolean) => void
export type Commit = (next: Project, label: string, mergeKey?: string) => void
