// Ciò che il telaino e il Registro mostrano di un'esecuzione: a che punto è e come sta ogni modulo.
// Serve solo al disegno; gli annunci e il Registro scritto restano la fonte per tutti.

export type CellState = 'running' | 'done' | 'failed' | 'skipped'

export interface RunView {
  status: 'idle' | 'running' | 'done' | 'stopped' | 'failed'
  /** Lo stato di ogni modulo toccato dall'esecuzione. */
  cells: Record<string, CellState>
  /** Il modulo che sta lavorando adesso. */
  current?: string
  /** Il modulo dove l'esecuzione si è fermata per un errore. */
  failedAt?: string
  /** L'esecuzione aspetta una risposta della persona. */
  waiting?: boolean
}

export const IDLE: RunView = { status: 'idle', cells: {} }

export type RunSignal =
  | { type: 'start' }
  | { type: 'module'; id: string }
  /** Un passo non riuscito: il modulo prende una strada di riserva o l'esecuzione si ferma. */
  | { type: 'failed'; id: string }
  | { type: 'moduleEnd'; id: string }
  | { type: 'skipped'; id: string }
  | { type: 'waiting'; on: boolean }
  | { type: 'end'; outcome: 'done' | 'stopped' | 'failed'; at?: string }

export function nextView(view: RunView, signal: RunSignal): RunView {
  switch (signal.type) {
    case 'start':
      return { status: 'running', cells: {} }
    case 'module':
      return { ...view, current: signal.id, cells: { ...view.cells, [signal.id]: 'running' } }
    case 'failed':
      return { ...view, cells: { ...view.cells, [signal.id]: 'failed' } }
    case 'moduleEnd':
      return {
        ...view,
        current: view.current === signal.id ? undefined : view.current,
        cells: { ...view.cells, [signal.id]: view.cells[signal.id] === 'failed' ? 'failed' : 'done' },
      }
    case 'skipped':
      return { ...view, cells: { ...view.cells, [signal.id]: 'skipped' } }
    case 'waiting':
      return { ...view, waiting: signal.on }
    case 'end': {
      // Un modulo rimasto a metà quando l'esecuzione si chiude non è finito: resta aperto.
      const cells = Object.fromEntries(
        Object.entries(view.cells).map(([id, state]) => [id, state === 'running' ? (signal.outcome === 'done' ? 'done' : 'failed') : state]),
      ) as Record<string, CellState>
      return { status: signal.outcome, cells, failedAt: signal.at ?? view.current, waiting: false }
    }
  }
}
