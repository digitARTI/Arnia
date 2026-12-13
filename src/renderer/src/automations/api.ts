// Ciò che il pannello Automazioni chiede al sistema e ciò che riceve (pacchetto U, docs/tappa-3.md 2.5 e 7.1).
// Le forme seguono le risposte del motore (resoconto del pacchetto R) e dei gestori del principale (pacchetto S);
// l'interfaccia le legge come dati non fidati: ogni campo ha un ripiego.
import type { AskAnswer } from '../../../shared/protocol'
import type { ProjectNeeds } from '../../../shared/powers'
import type { TriggerKind } from './types'

export type Concurrency = 'queue' | 'skip' | 'parallel'
export type Missed = 'catch-up' | 'skip'

/** Una riga della tabella delle automazioni (`automations.list` del motore). */
export interface AutomationItem {
  id: string
  name: string
  projectId: string
  projectName: string
  triggerKind: TriggerKind
  /** La configurazione dell'innesco, nel formato del suo tipo. */
  trigger: unknown
  inputs: Record<string, string>
  missed: Missed
  concurrency: Concurrency
  maxParallel: number
  askEffects: boolean
  dayCapUsd: number | null
  monthCapUsd: number | null
  maxRunsDay: number
  pendingHours: number
  enabled: boolean
  state: 'ok' | 'error'
  stateDetail: string | null
  nextDue: number | null
  lastFired: number | null
  running: number
  queued: number
  /** Le notifiche scelte per questa automazione, se il motore le dice. */
  notify?: Partial<Record<'success' | 'error' | 'approval', boolean>>
  /** Il file da cui è stata creata, per "Aggiorna alla versione attuale del progetto". */
  sourcePath?: string | null
  /** L'esito dell'ultima esecuzione, se il motore lo dice. */
  lastStatus?: RunStatus | null
  /**
   * Solo per le automazioni su cartella: le cartelle dove il progetto scrive o sposta file e che si sovrappongono a
   * quella osservata. Vuoto o assente: nessun rischio di ciclo.
   */
  cycleRisk?: string[]
  /** Che cosa può fare la copia congelata del progetto, se il motore lo sa. */
  needs?: ProjectNeeds
}

/** Una riga di sistema della cronologia (`history:system`): non è un'esecuzione. */
export interface SystemEvent {
  at: number
  event: 'suspend' | 'resume' | 'timezone' | 'start' | 'stop'
  /** Per `timezone` il fuso nuovo, per `stop` il motivo; altrimenti null. */
  detail: string | null
}

export interface AutomationList {
  items: AutomationItem[]
  paused: boolean
  /** Il motore non ha risposto (o il canale manca): il pannello dice "non rispondono", non "nessuna automazione". */
  unavailable?: true
}

export type RunStatus = 'queued' | 'running' | 'waiting' | 'done' | 'error' | 'stopped' | 'interrupted' | 'skipped' | 'refused'

/** Una riga della cronologia (`history.query`): i nomi delle colonne dell'archivio. */
export interface HistoryRow {
  id: string
  kind: string
  automation_id: string | null
  project_name: string
  status: RunStatus
  detail: string | null
  queued_at: number
  started_at: number | null
  ended_at: number | null
  trigger_json: string | null
  cost_usd: number | null
}

export interface HistoryFilter {
  automationId?: string
  /** Solo le esecuzioni a mano (senza automazione). */
  manual?: boolean
  status?: RunStatus
  from?: number
  to?: number
  text?: string
}

export interface HistoryPage {
  rows: HistoryRow[]
  next: string | null
  /** Quando la pulizia ha tolto esecuzioni perché l'archivio era oltre il tetto di spazio (solo la prima pagina). */
  prunedOverCap?: number
}

/** Un'esecuzione con i suoi eventi salvati (`history.run`). */
export type RunDetail =
  | { ok: true; run: HistoryRow; events: Record<string, unknown>[]; snapshot?: unknown }
  | { ok: false; code: string }

/** Una domanda di contenuto in coda, nel motore (`pending.list`). Le conferme di sicurezza sono a parte. */
export interface PendingItem {
  id: string
  runId: string
  automationId: string | null
  site: string
  kind: 'input' | 'review' | 'step' | 'confirm' | 'unknown-effect'
  question: unknown
  createdAt: number
  expiresAt: number | null
}

/** Una conferma di sicurezza in coda, nel processo principale (`confirms:list`). */
export interface ConfirmItem {
  id: string
  runId: string
  automationId?: string
  kind: string
  module: string
  target: string
  at: number
}

export type Result = { ok: true } | { ok: false; code: string }

/** La definizione di un'automazione, oltre al progetto e all'innesco che servono per attivarla. */
export interface AutomationOptions {
  id: string
  sourcePath: string | null
  inputs: Record<string, string>
  missed: Missed
  concurrency: Concurrency
  maxParallel: number
  notify: Record<'success' | 'error' | 'approval', boolean>
  dayCapUsd: number | null
  monthCapUsd: number | null
  maxRunsDay: number
  pendingHours: number
}

export interface ActivateRequest {
  id: string
  name: string
  trigger: { kind: TriggerKind; config: unknown }
  /** La copia del progetto: il principale la ripulisce e ne registra l'impronta. Null: tieni quella già consentita. */
  project: unknown
  /** Le scelte oltre a nome e innesco (contratto dei collegamenti): vanno al motore con l'attivazione. */
  options?: Partial<Omit<AutomationOptions, 'id'>>
}

/** Dove aprire il pannello: una scheda, e per la cronologia un'automazione o un'esecuzione. */
export type PanelTarget =
  | { view: 'panel' | 'automations' | 'history' | 'pending' }
  | { view: 'history'; automationId?: string; runId?: string }
  | { view: 'new' }

export type LoginStatus = 'enabled' | 'off' | 'requires-approval' | 'disabled-by-system' | 'unavailable' | 'unsupported'

export type CleanupResult = { ok: false; code: string } | { ok: true; login?: unknown; disabled?: number; failed?: number; archive?: boolean }

/** I servizi delle automazioni. Opzionali in `Services`: le prove dell'editor non li danno. */
export interface AutomationServices {
  list(): Promise<AutomationList>
  /** Attiva o aggiorna: il principale chiede conferma con una finestra di sistema. */
  activate(request: ActivateRequest): Promise<{ ok: true } | { ok: false; code: string }>
  /** Le regole che non cambiano ciò che l'automazione può fare: niente finestra di sistema. */
  saveOptions(options: AutomationOptions): Promise<Result>
  /** Spegnere le domande sugli effetti chiede una seconda finestra di sistema. */
  setEffects(id: string, on: boolean): Promise<Result>
  setEnabled(id: string, enabled: boolean): Promise<Result>
  runNow(id: string): Promise<{ ok: true; runId?: string } | { ok: false; code: string }>
  remove(id: string): Promise<void>
  pause(paused: boolean): Promise<void>
  stopAll(): Promise<{ stopped: number }>
  queryHistory(filter: HistoryFilter, cursor?: string, limit?: number): Promise<HistoryPage>
  getRun(runId: string): Promise<RunDetail>
  rerun(runId: string): Promise<{ ok: true; runId?: string } | { ok: false; code: string }>
  listPending(): Promise<PendingItem[]>
  /** Le righe di sistema, dalla più recente. Vuoto se il motore non risponde. */
  systemEvents(filter: { from?: number; to?: number; limit?: number }): Promise<SystemEvent[]>
  listConfirms(): Promise<ConfirmItem[]>
  /** Il principale apre la finestra di sistema e dà la risposta al motore: l'interfaccia la sa solo dopo. */
  askConfirm(id: string): Promise<{ ok: true; allowed: boolean } | { ok: false }>
  answerPending(pendingId: string, answer: AskAnswer): Promise<Result>
  openPanel(target: PanelTarget): void
  /** Il pannello già aperto deve andare a un'altra scheda o voce (dall'icona, da una notifica). */
  onTarget(handler: (target: PanelTarget) => void): () => void
  onChanged(handler: () => void): () => void
  onPendingCount(handler: (count: number) => void): () => void
  getLogin(): Promise<{ on: boolean; status: LoginStatus }>
  setLogin(on: boolean): Promise<Result>
  cleanup(): Promise<CleanupResult>
  /** La cartella di un innesco "Su cartella": la finestra di sistema, che la autorizza per il progetto (C). */
  chooseFolder(projectId: string): Promise<string | null>
  /** La chiave di un webhook già consentito, solo quando la persona la vuole vedere o copiare (W). */
  webhookSecret(id: string): Promise<string | null>
  /** Una chiave nuova: la vecchia smette subito di valere. */
  renewWebhookSecret(id: string): Promise<string | null>
}
