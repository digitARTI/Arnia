// Le forme dei dati di un'esecuzione: la sessione in corso, le domande alla persona, i passi.
import type { ReviewRequest, ReviewVerdict } from '../../../shared/engine'

/** L'esecuzione in corso: si ferma con il controller, e le domande aperte aspettano qui la risposta. */
export interface RunSession {
  controller: AbortController
  resolveInput: ((value: string | null) => void) | null
  resolveApproval?: ((allowed: boolean) => void) | null
  resolveReview?: ((verdict: ReviewVerdict | null) => void) | null
  resolveStep?: ((go: boolean) => void) | null
  stepping?: boolean
}

/** Un passo mostrato nel Registro. */
export type RunStep = {
  name: string
  received: string[]
  produced: string
  note?: string
  /** Solo per il disegno: il timbro accanto al passo. Il testo del passo dice già com'è andato. */
  state?: 'done' | 'failed' | 'skipped' | 'note'
}
export type InputRequest = { moduleId: string; question: string }
/** Un agente chiede di scrivere un file: l'esecuzione aspetta la risposta. */
export type ReviewAsk = ReviewRequest & { name: string; turn: number }
export type StepAsk = { moduleId: string; received: string[]; turn: number }
export type Approval = { moduleId: string; path: string; content: string; tool?: { server: string; name: string } }

/** Com'è finita un'esecuzione, e che cosa ha prodotto: serve ai casi di prova. */
export type RunReport = { outcome: 'done' | 'stopped' | 'error' | 'none'; outputs: string[]; reason?: string }
