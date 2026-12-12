// Le forme dei dati di un'esecuzione: la sessione in corso, le domande alla persona, i passi.
import type { ReviewRequest, ReviewVerdict } from '../../../shared/engine'

/**
 * Il lavoro in corso: un'esecuzione nel motore (con il suo runId) o una prova del modello nell'interfaccia.
 * Si ferma con `stop` (o il controller), e le domande aperte aspettano qui la risposta della persona.
 */
export interface RunSession {
  controller: AbortController
  /** L'esecuzione nel motore, appena partita. */
  runId?: string | null
  /** Ferma l'esecuzione: nel motore, oltre al controller. */
  stop?: () => void
  resolveInput: ((value: string | null) => void) | null
  resolveReview?: ((verdict: ReviewVerdict | null) => void) | null
  /** true: prosegui; 'all': prosegui fino alla fine senza fermarti; false: fermati. */
  resolveStep?: ((go: boolean | 'all') => void) | null
  /** Un effetto di cui non si sa l'esito, alla ripresa: rifalla, considerala fatta o ferma. */
  resolveUnknown?: ((choice: 'redo' | 'done' | 'stop') => void) | null
}

/** Un passo mostrato nel Registro. */
export type RunStep = {
  name: string
  /** Il tipo del modulo del passo, per l'icona della famiglia; manca per note, strumenti e moduli di un progetto incluso. */
  type?: string
  received: string[]
  produced: string
  note?: string
  /** Lo stato del passo, scritto a parole accanto al nome. */
  state?: 'done' | 'failed' | 'skipped' | 'note'
}
export type InputRequest = { moduleId: string; question: string }
/** Un modulo Approvazione umana chiede di controllare un testo: l'esecuzione aspetta la risposta. */
export type ReviewAsk = ReviewRequest & { moduleId: string; name: string; turn: number }
export type StepAsk = { moduleId: string; received: string[]; turn: number }
export type UnknownAsk = { moduleId: string; tool: string; server: string | null; args: unknown; turn: number }

/** Com'è finita un'esecuzione, e che cosa ha prodotto: serve ai casi di prova. */
export type RunReport = { outcome: 'done' | 'stopped' | 'error' | 'none'; outputs: string[]; reason?: string }
