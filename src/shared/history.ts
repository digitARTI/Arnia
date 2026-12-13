// Annulla e Ripeti. Ogni passo ricorda lo stato precedente e il nome dell'azione,
// così l'annuncio può dire che cosa è stato annullato.
interface Step<T> {
  state: T
  label: string
  mergeKey?: string
}

export interface History<T> {
  past: Step<T>[]
  present: T
  future: Step<T>[]
}

const LIMIT = 200

export function createHistory<T>(present: T): History<T> {
  return { past: [], present, future: [] }
}

// mergeKey unisce azioni consecutive dello stesso tipo, per esempio la scrittura
// in un campo: si annulla l'intera modifica e non una lettera alla volta.
export function record<T>(history: History<T>, next: T, label: string, mergeKey?: string): History<T> {
  if (next === history.present) return history
  const last = history.past[history.past.length - 1]
  if (mergeKey && last?.mergeKey === mergeKey) return { ...history, present: next, future: [] }
  return {
    past: [...history.past, { state: history.present, label, mergeKey }].slice(-LIMIT),
    present: next,
    future: [],
  }
}

/** Dopo Annulla o Ripeti la modifica seguente è sempre nuova: non si unisce al passo precedente. */
const sealed = <T>(past: Step<T>[]): Step<T>[] => {
  const last = past[past.length - 1]
  return last?.mergeKey ? [...past.slice(0, -1), { state: last.state, label: last.label }] : past
}

export function undo<T>(history: History<T>): { history: History<T>; label: string } | null {
  const step = history.past[history.past.length - 1]
  if (!step) return null
  return {
    label: step.label,
    history: {
      past: sealed(history.past.slice(0, -1)),
      present: step.state,
      future: [{ state: history.present, label: step.label }, ...history.future],
    },
  }
}

export function redo<T>(history: History<T>): { history: History<T>; label: string } | null {
  const step = history.future[0]
  if (!step) return null
  return {
    label: step.label,
    history: {
      past: [...history.past, { state: history.present, label: step.label }],
      present: step.state,
      future: history.future.slice(1),
    },
  }
}

/**
 * Cambia ogni stato ricordato, senza aggiungere un passo: per ciò che non si annulla, come le cartelle dei Documenti
 * già scritte nel file del progetto. Annulla e Ripeti non le toccano più.
 */
export function mapHistory<T>(history: History<T>, change: (state: T) => T): History<T> {
  const step = (s: Step<T>): Step<T> => ({ ...s, state: change(s.state) })
  return { past: history.past.map(step), present: change(history.present), future: history.future.map(step) }
}
