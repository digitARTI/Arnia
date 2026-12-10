// L'instradatore delle esecuzioni: ogni esecuzione appartiene alla finestra che l'ha avviata.
// Eventi e domande del motore vanno solo a lei; solo lei risponde, una volta, a una domanda aperta.
// Non dipende da Electron: una finestra è un `Sender` (webContents nell'app, un finto nelle prove).
import type { Project } from '../shared/project'
import { parseUiAnswer, type RunAsk, type UiAnswer } from '../shared/protocol'

export interface Sender {
  id: number
  send(channel: string, payload: unknown): void
  isDestroyed(): boolean
}

interface Route {
  sender: Sender
  project: Project
  /** Le domande aperte di questa esecuzione: una risposta vale solo per una di queste. */
  asks: Map<string, RunAsk['kind']>
}

export class Broker {
  private routes = new Map<string, Route>()

  register(runId: string, sender: Sender, project: Project): void {
    this.routes.set(runId, { sender, project, asks: new Map() })
  }

  forget(runId: string): void {
    this.routes.delete(runId)
  }

  owns(sender: Sender, runId: unknown): runId is string {
    return typeof runId === 'string' && this.routes.get(runId)?.sender.id === sender.id
  }

  /** Il progetto registrato (già ripulito) di un'esecuzione. */
  projectOf(runId: string | undefined): Project | null {
    return runId ? (this.routes.get(runId)?.project ?? null) : null
  }

  all(): string[] {
    return [...this.routes.keys()]
  }

  runsOf(sender: Sender): string[] {
    return [...this.routes].filter(([, route]) => route.sender.id === sender.id).map(([runId]) => runId)
  }

  private deliver(runId: string, channel: string, payload: unknown): void {
    const sender = this.routes.get(runId)?.sender
    if (sender && !sender.isDestroyed()) sender.send(channel, payload)
  }

  event(runId: string, event: unknown): void {
    this.deliver(runId, 'run:event', { runId, event })
  }

  ask(runId: string, askId: string, ask: RunAsk): void {
    const route = this.routes.get(runId)
    if (!route) return
    route.asks.set(askId, ask.kind)
    this.deliver(runId, 'run:ask', { runId, askId, ...ask })
  }

  /** Una risposta dell'interfaccia, se è della finestra giusta e per una domanda aperta; altrimenti null. */
  answer(sender: Sender, raw: unknown): UiAnswer | null {
    const parsed = parseUiAnswer(raw)
    if (!parsed.ok) return null
    const { runId, askId } = parsed.message
    const route = this.routes.get(runId)
    if (!route || route.sender.id !== sender.id || !route.asks.has(askId)) return null
    route.asks.delete(askId)
    return parsed.message
  }

  /** Fine dell'esecuzione: la finestra lo sa, e l'esecuzione si dimentica. */
  ended(runId: string, outcome: 'done' | 'stopped' | 'error', code?: string): boolean {
    if (!this.routes.has(runId)) return false
    this.deliver(runId, 'run:ended', code ? { runId, outcome, code } : { runId, outcome })
    this.routes.delete(runId)
    return true
  }
}
