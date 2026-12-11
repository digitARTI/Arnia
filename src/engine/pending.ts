// La coda delle domande alla persona (docs/tappa-3.md, 4.5). Ogni domanda è una riga di `pending`, anche
// nelle esecuzioni a mano, con la chiave (esecuzione, punto, tipo): alla ripresa una domanda già fatta non
// si rifà. Una risposta registrata si restituisce; una aperta si aspetta; una nuova si crea e si consegna.
import { randomUUID } from 'node:crypto'
import type { PendingKind, PendingRow, Store } from './store'

/** Le risposte possibili a una domanda su un effetto di cui Arnia non sa l'esito (4.3, punto 6). */
export const UNKNOWN_EFFECT_ANSWERS = ['redo', 'done', 'stop'] as const
export type UnknownEffectAnswer = (typeof UNKNOWN_EFFECT_ANSWERS)[number]

export type Outcome = { status: 'answered'; answer: unknown } | { status: 'cancelled' | 'expired' }

/** Vero se la risposta ha la forma giusta per quel tipo di domanda. */
export function fits(kind: PendingKind, answer: unknown): boolean {
  switch (kind) {
    case 'input':
      return typeof answer === 'string' || answer === null
    case 'review':
      return (
        answer === null ||
        (typeof answer === 'object' && typeof (answer as { approved?: unknown }).approved === 'boolean' && typeof (answer as { text?: unknown }).text === 'string')
      )
    case 'step':
      return typeof answer === 'boolean' || answer === 'all'
    case 'confirm':
      return typeof answer === 'boolean'
    case 'unknown-effect':
      return (UNKNOWN_EFFECT_ANSWERS as readonly unknown[]).includes(answer)
  }
}

export interface PendingItem {
  id: string
  runId: string
  automationId: string | null
  site: string
  kind: PendingKind
  question: unknown
  createdAt: number
  expiresAt: number | null
}

const itemOf = (row: PendingRow): PendingItem => ({
  id: row.id,
  runId: row.run_id,
  automationId: row.automation_id,
  site: row.site,
  kind: row.kind,
  question: JSON.parse(row.question_json) as unknown,
  createdAt: row.created_at,
  expiresAt: row.expires_at,
})

export interface AskOptions {
  /** Il codice della domanda nuova; se manca, uno a caso. Per una conferma è il codice della voce del principale. */
  id?: string
  automationId?: string | null
  expiresAt?: number | null
  /** Consegna la domanda appena creata (run.ask alla finestra, oppure una notifica). */
  deliver(item: PendingItem): void
}

export class PendingQueue {
  private waiters = new Map<string, { runId: string; resolve: (outcome: Outcome) => void }>()

  constructor(
    private store: Store,
    private now: () => number,
    /** Il numero di domande aperte è cambiato. */
    private changed: (count: number) => void = () => {},
  ) {}

  /** Fa una domanda, o ritrova quella già fatta nello stesso punto. Con l'esecuzione fermata risponde `cancelled`. */
  ask(runId: string, site: string, kind: PendingKind, question: unknown, options: AskOptions, signal: AbortSignal): Promise<Outcome> {
    if (signal.aborted) return Promise.resolve({ status: 'cancelled' })
    const before = this.store.pendingAt(runId, site, kind)
    const row = before ?? this.store.askOnce({ id: options.id ?? randomUUID(), runId, site, kind, question, at: this.now(), automationId: options.automationId, expiresAt: options.expiresAt })
    if (row.status === 'answered') return Promise.resolve({ status: 'answered', answer: JSON.parse(row.answer_json ?? 'null') as unknown })
    if (row.status !== 'open') return Promise.resolve({ status: row.status })
    return new Promise((resolve) => {
      const done = (outcome: Outcome) => {
        signal.removeEventListener('abort', abort)
        this.waiters.delete(row.id)
        resolve(outcome)
      }
      const abort = () => done({ status: 'cancelled' })
      signal.addEventListener('abort', abort)
      this.waiters.set(row.id, { runId, resolve: done })
      // Una domanda già aperta prima di un riavvio si consegna di nuovo: la finestra o la coda la mostrano.
      options.deliver(itemOf(row))
      if (!before) this.changed(this.count())
    })
  }

  /**
   * Una risposta: vale solo per una domanda aperta e della forma giusta per il suo tipo (`fits`). È il controllo
   * che impedisce di aggirare la decisione 11.2: il principale chiede la finestra di sistema solo per un verdetto
   * "Approvato", quindi una risposta d'altra forma a un'Approvazione umana (true, un testo, 'redo') va rifiutata qui.
   */
  answer(id: string, answer: unknown, via: 'window' | 'native' | 'tray'): boolean {
    const row = this.store.pendingOf(id)
    if (!row || row.status !== 'open' || !fits(row.kind, answer)) return false
    if (!this.store.answerOpen(id, answer, via, this.now())) return false
    this.waiters.get(id)?.resolve({ status: 'answered', answer })
    this.changed(this.count())
    return true
  }

  /** "Ferma" e "Ferma tutto": le domande aperte dell'esecuzione non aspettano più. */
  cancelRun(runId: string): void {
    this.store.cancelPending(runId, this.now())
    for (const [, waiter] of [...this.waiters]) if (waiter.runId === runId) waiter.resolve({ status: 'cancelled' })
    this.changed(this.count())
  }

  /** Le domande scadute (pending_hours) diventano `expired`: l'esecuzione si ferma come se la persona avesse fermato. */
  expire(): PendingItem[] {
    const rows = this.store.expirePending(this.now())
    for (const row of rows) this.waiters.get(row.id)?.resolve({ status: 'expired' })
    if (rows.length > 0) this.changed(this.count())
    return rows.map(itemOf)
  }

  /**
   * Le domande di contenuto aperte. Le conferme di sicurezza (`confirm`) no: le elenca il principale (confirms:list),
   * che apre la finestra di sistema; qui si conterebbero due volte.
   */
  list(): PendingItem[] {
    return this.store.openPendings().filter((row) => row.kind !== 'confirm').map(itemOf)
  }

  count(): number {
    return this.list().length
  }

  /** Vero se qualcuno nel motore aspetta questa domanda. */
  waiting(id: string): boolean {
    return this.waiters.has(id)
  }

  /** Vero se l'esecuzione aspetta una risposta: il suo tempo non conta. */
  waitingFor(runId: string): boolean {
    for (const waiter of this.waiters.values()) if (waiter.runId === runId) return true
    return false
  }
}
