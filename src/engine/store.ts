// L'archivio del motore (docs/tappa-3.md, sezione 3). È l'unico file che importa node:sqlite, ancora
// sperimentale in Node 24: se l'API cambia, si cambia questo file. Fuori di qui niente SQL, solo funzioni
// con nomi del dominio. Una sola connessione, nel motore; il processo principale non apre l'archivio.
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, renameSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { MIGRATIONS, SCHEMA_VERSION } from './migrations'

export type RunKind = 'manual' | 'chat' | 'case' | 'automation' | 'rerun'
export type RunStatus = 'queued' | 'running' | 'waiting' | 'done' | 'error' | 'stopped' | 'interrupted' | 'skipped' | 'refused'
export type PendingKind = 'input' | 'review' | 'step' | 'confirm' | 'unknown-effect'

export interface RunRow {
  id: string
  kind: RunKind
  automation_id: string | null
  snapshot_hash: string | null
  project_name: string
  conversation_id: string | null
  status: RunStatus
  detail: string | null
  queued_at: number
  started_at: number | null
  ended_at: number | null
  budget_left_ms: number | null
  recoveries: number
  trigger_json: string | null
  dedup_key: string | null
  calls: number
  cost_usd: number | null
}

export interface StoredEvent {
  seq: number
  at: number
  type: string
  [key: string]: unknown
}

export interface PendingRow {
  id: string
  run_id: string
  site: string
  kind: PendingKind
  question_json: string
  status: 'open' | 'answered' | 'cancelled' | 'expired'
  answer_json: string | null
  automation_id: string | null
  created_at: number
  expires_at: number | null
}

export interface LlmRow {
  run_id: string
  site: string
  request_hash: string
  status: 'ok' | 'failed'
  result_json: string | null
  error_json: string | null
  cost_usd: number | null
}

export interface LlmRecord {
  runId: string
  site: string
  requestHash: string
  status: 'ok' | 'failed'
  result?: unknown
  error?: unknown
  profile: string
  model: string
  inputTokens?: number
  outputTokens?: number
  cost?: number | null
  local: boolean
  at: number
}

export type EffectStatus = 'intent' | 'done' | 'failed' | 'unknown' | 'skipped'

export interface EffectRow {
  run_id: string
  site: string
  tool: string
  server: string | null
  side_effect: number
  args_hash: string | null
  args_json: string | null
  status: EffectStatus
  result: string | null
  verify_json: string | null
  intent_at: number | null
  done_at: number | null
  decided_by: string | null
}

export interface AutomationRow {
  id: string
  name: string
  project_id: string
  snapshot_hash: string
  source_path: string | null
  trigger_kind: 'schedule' | 'file' | 'webhook' | 'email'
  trigger_json: string
  inputs_json: string
  missed: 'catch-up' | 'skip'
  concurrency: 'queue' | 'skip' | 'parallel'
  max_parallel: number
  ask_effects: number
  notify_json: string
  day_cap_usd: number | null
  month_cap_usd: number | null
  max_runs_day: number
  pending_hours: number
  enabled: number
  state: 'ok' | 'error'
  state_detail: string | null
  next_due: number | null
  last_fired: number | null
  ledger: string | null
  created_at: number
  updated_at: number
}

export interface OpenOptions {
  now?: () => number
}

/** `schema`: la versione aperta, oppure 'newer' se l'archivio viene da un Arnia più recente (allora non si apre). */
export interface Opened {
  schema: number | 'newer'
  store: Store | null
  /** 'broken': l'archivio era rovinato, messo da parte, e si riparte vuoti; 'from-copy': si riparte dalla copia del giorno. */
  recovered: 'broken' | 'from-copy' | null
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

/** Il file delle copie, accanto all'archivio. */
const sibling = (file: string, name: string): string => join(dirname(file), name)

/** Vero se il file è un archivio SQLite leggibile e integro. */
function healthy(file: string): boolean {
  let db: DatabaseSync | null = null
  try {
    db = new DatabaseSync(file)
    const row = db.prepare('PRAGMA quick_check').get() as { quick_check?: string } | undefined
    return row?.quick_check === 'ok'
  } catch {
    return false
  } finally {
    try {
      db?.close()
    } catch {
      // Già chiuso.
    }
  }
}

export function openStore(file: string, options: OpenOptions = {}): Opened {
  const now = options.now ?? Date.now
  let recovered: Opened['recovered'] = null
  const memory = file === ':memory:'
  if (!memory && existsSync(file) && !healthy(file)) {
    // Mai un avvio con un archivio rovinato senza dirlo: si mette da parte e si riparte dall'ultima copia.
    const day = new Date(now()).toISOString().slice(0, 10)
    renameSync(file, sibling(file, `${basename(file, '.db')}-rotto-${day}.db`))
    for (const extra of ['-wal', '-shm']) rmSync(`${file}${extra}`, { force: true })
    const copy = sibling(file, `${basename(file, '.db')}-copia.db`)
    if (existsSync(copy) && healthy(copy)) {
      copyFileSync(copy, file)
      recovered = 'from-copy'
    } else recovered = 'broken'
  }

  const db = new DatabaseSync(file)
  const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
  if (version > SCHEMA_VERSION) {
    db.close()
    return { schema: 'newer', store: null, recovered }
  }
  const tables = (db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get() as { n: number }).n
  // auto_vacuum vale solo se si imposta prima di creare le tabelle.
  if (tables === 0) db.exec('PRAGMA auto_vacuum = INCREMENTAL')
  if (!memory) db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000')

  if (version < SCHEMA_VERSION) {
    // Prima di cambiare un archivio che ha già dei dati, una copia.
    if (!memory && tables > 0) {
      const copy = sibling(file, `${basename(file, '.db')}-prima-v${SCHEMA_VERSION}.db`)
      rmSync(copy, { force: true })
      db.exec(`VACUUM INTO '${copy.replaceAll("'", "''")}'`)
    }
    for (let at = version; at < SCHEMA_VERSION; at++) {
      db.exec('BEGIN IMMEDIATE')
      try {
        MIGRATIONS[at]({ exec: (sql) => db.exec(sql) })
        db.exec(`PRAGMA user_version = ${at + 1}`)
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        db.close()
        throw error
      }
    }
  }
  return { schema: SCHEMA_VERSION, store: new Store(db, memory ? null : file, now), recovered }
}

export class Store {
  constructor(
    private db: DatabaseSync,
    private file: string | null,
    private now: () => number,
  ) {}

  tables(): string[] {
    return (this.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((r) => r.name)
  }

  pragmas(): Record<string, string | number> {
    const one = (name: string) => Object.values(this.db.prepare(`PRAGMA ${name}`).get() as Record<string, string | number>)[0]
    return { journal_mode: one('journal_mode'), foreign_keys: one('foreign_keys'), auto_vacuum: one('auto_vacuum'), synchronous: one('synchronous') }
  }

  /** Salva la copia congelata di un progetto e ne restituisce l'impronta. La stessa copia si salva una volta sola. */
  saveSnapshot(project: { id?: unknown; name?: unknown }): string {
    const json = JSON.stringify(project)
    const hash = sha256(json)
    this.db
      .prepare('INSERT OR IGNORE INTO snapshots (hash, project_id, name, json, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(hash, String(project.id ?? ''), String(project.name ?? ''), json, this.now())
    return hash
  }

  snapshotOf(hash: string): unknown {
    const row = this.db.prepare('SELECT json FROM snapshots WHERE hash = ?').get(hash) as { json: string } | undefined
    return row ? JSON.parse(row.json) : null
  }

  snapshotsCount(): number {
    return (this.db.prepare('SELECT count(*) AS n FROM snapshots').get() as { n: number }).n
  }

  insertRun(run: { id: string; kind: RunKind; snapshotHash: string; projectName: string; conversationId?: string; at: number }): void {
    this.db
      .prepare(
        "INSERT INTO runs (id, kind, snapshot_hash, project_name, conversation_id, status, queued_at, started_at) VALUES (?, ?, ?, ?, ?, 'running', ?, ?)",
      )
      .run(run.id, run.kind, run.snapshotHash, run.projectName, run.conversationId ?? null, run.at, run.at)
  }

  endRun(id: string, status: RunStatus, detail: string, at: number): void {
    this.db.prepare('UPDATE runs SET status = ?, detail = ?, ended_at = ? WHERE id = ?').run(status, detail, at, id)
  }

  runOf(id: string): RunRow | null {
    return (this.db.prepare('SELECT * FROM runs WHERE id = ?').get(id) as RunRow | undefined) ?? null
  }

  deleteRun(id: string): void {
    this.db.prepare('DELETE FROM runs WHERE id = ?').run(id)
  }

  /** L'ultima esecuzione di quel tipo per un progetto, dal più recente. */
  lastRun(projectId: string, kind: RunKind): { id: string; snapshotHash: string } | null {
    const row = this.db
      .prepare(
        'SELECT runs.id AS id, runs.snapshot_hash AS snapshotHash FROM runs JOIN snapshots ON snapshots.hash = runs.snapshot_hash WHERE snapshots.project_id = ? AND runs.kind = ? ORDER BY runs.queued_at DESC, runs.rowid DESC LIMIT 1',
      )
      .get(projectId, kind) as { id: string; snapshotHash: string } | undefined
    return row ? { id: row.id, snapshotHash: row.snapshotHash } : null
  }

  /** Le esecuzioni a mano rimaste a metà da un arresto: non riprendono da sole (decisione 11.5). */
  interruptManual(at: number): number {
    const result = this.db
      .prepare(
        "UPDATE runs SET status = 'interrupted', detail = 'engine-stopped', ended_at = ? WHERE kind IN ('manual', 'chat', 'case', 'rerun') AND status IN ('running', 'waiting', 'queued')",
      )
      .run(at)
    this.db.prepare("UPDATE pending SET status = 'cancelled' WHERE status = 'open' AND run_id IN (SELECT id FROM runs WHERE status = 'interrupted')").run()
    return Number(result.changes)
  }

  appendEvent(runId: string, seq: number, event: { type: string; [key: string]: unknown }, at: number): void {
    this.db.prepare('INSERT INTO events (run_id, seq, at, type, json) VALUES (?, ?, ?, ?, ?)').run(runId, seq, at, event.type, JSON.stringify(event))
  }

  eventsOf(runId: string): StoredEvent[] {
    const rows = this.db.prepare('SELECT seq, at, json FROM events WHERE run_id = ? ORDER BY seq').all(runId) as { seq: number; at: number; json: string }[]
    return rows.map((r) => ({ ...(JSON.parse(r.json) as { type: string }), seq: r.seq, at: r.at }))
  }

  openPending(ask: { id: string; runId: string; site: string; kind: PendingKind; question: unknown; at: number; automationId?: string }): void {
    // Una domanda già fatta nello stesso punto (un tentativo ripetuto) torna aperta con la domanda nuova.
    this.db
      .prepare(
        "INSERT INTO pending (id, run_id, automation_id, site, kind, question_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'open', ?) ON CONFLICT (run_id, site, kind) DO UPDATE SET id = excluded.id, question_json = excluded.question_json, status = 'open', answer_json = NULL, created_at = excluded.created_at",
      )
      .run(ask.id, ask.runId, ask.automationId ?? null, ask.site, ask.kind, JSON.stringify(ask.question), ask.at)
  }

  answerPending(id: string, answer: unknown, via: 'window' | 'native' | 'tray', at: number): void {
    this.db
      .prepare("UPDATE pending SET status = 'answered', answer_json = ?, answered_via = ?, answered_at = ? WHERE id = ? AND status = 'open'")
      .run(JSON.stringify(answer), via, at, id)
  }

  /** "Ferma" e "Ferma tutto": le domande aperte dell'esecuzione non aspettano più. */
  cancelPending(runId: string, at: number): void {
    this.db.prepare("UPDATE pending SET status = 'cancelled', answered_at = ? WHERE run_id = ? AND status = 'open'").run(at, runId)
  }

  pendingOf(id: string): PendingRow | null {
    return (this.db.prepare('SELECT * FROM pending WHERE id = ?').get(id) as PendingRow | undefined) ?? null
  }

  // ---------------------------------------------------------------------------------------------------
  // Pacchetto R (affidabilità, docs/tappa-3.md, sezione 4). Solo funzioni del dominio: la logica sta in
  // replay.ts, journal.ts, pending.ts, recovery.ts, spend.ts, concurrency.ts e automations.ts.
  // ---------------------------------------------------------------------------------------------------

  /** Esegue `work` in una transazione: tutto o niente. */
  transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  // Chiamate ai modelli (4.1).

  llmCall(runId: string, site: string): LlmRow | null {
    return (this.db.prepare('SELECT * FROM llm_calls WHERE run_id = ? AND site = ?').get(runId, site) as LlmRow | undefined) ?? null
  }

  recordLlm(call: LlmRecord): void {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO llm_calls (run_id, site, request_hash, status, result_json, error_json, profile, model, input_tokens, output_tokens, cost_usd, local, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        call.runId,
        call.site,
        call.requestHash,
        call.status,
        call.result === undefined ? null : JSON.stringify(call.result),
        call.error === undefined ? null : JSON.stringify(call.error),
        call.profile,
        call.model,
        call.inputTokens ?? null,
        call.outputTokens ?? null,
        call.cost ?? null,
        call.local ? 1 : 0,
        call.at,
      )
  }

  // Spesa (4.6): per giorno locale e per automazione ('' per le esecuzioni a mano).

  addSpend(day: string, automationId: string, cost: number | null): void {
    this.db
      .prepare(
        'INSERT INTO spend (day, automation_id, calls, cost_usd, unpriced) VALUES (?, ?, 1, ?, ?) ON CONFLICT (day, automation_id) DO UPDATE SET calls = calls + 1, cost_usd = cost_usd + excluded.cost_usd, unpriced = unpriced + excluded.unpriced',
      )
      .run(day, automationId, cost ?? 0, cost === null ? 1 : 0)
  }

  /** La spesa tra due giorni compresi (AAAA-MM-GG), per un'automazione. */
  spendBetween(automationId: string, from: string, to: string): { calls: number; cost: number; unpriced: number } {
    const row = this.db
      .prepare('SELECT coalesce(sum(calls), 0) AS calls, coalesce(sum(cost_usd), 0) AS cost, coalesce(sum(unpriced), 0) AS unpriced FROM spend WHERE automation_id = ? AND day BETWEEN ? AND ?')
      .get(automationId, from, to) as { calls: number; cost: number; unpriced: number }
    return { calls: Number(row.calls), cost: Number(row.cost), unpriced: Number(row.unpriced) }
  }

  addRunCost(runId: string, cost: number | null): void {
    this.db.prepare('UPDATE runs SET calls = calls + 1, cost_usd = coalesce(cost_usd, 0) + ? WHERE id = ?').run(cost ?? 0, runId)
  }

  // Diario degli effetti (4.2).

  effectOf(runId: string, site: string): EffectRow | null {
    return (this.db.prepare('SELECT * FROM effects WHERE run_id = ? AND site = ?').get(runId, site) as EffectRow | undefined) ?? null
  }

  effectsOf(runId: string): EffectRow[] {
    return this.db.prepare('SELECT * FROM effects WHERE run_id = ? ORDER BY intent_at, done_at, site').all(runId) as unknown as EffectRow[]
  }

  /** L'intento: su disco prima che l'effetto parta (synchronous=FULL). */
  effectIntent(effect: { runId: string; site: string; tool: string; server: string | null; argsHash: string; args: unknown; verify: unknown; at: number }): void {
    this.db
      .prepare(
        "INSERT OR REPLACE INTO effects (run_id, site, tool, server, side_effect, args_hash, args_json, status, verify_json, intent_at) VALUES (?, ?, ?, ?, 1, ?, ?, 'intent', ?, ?)",
      )
      .run(effect.runId, effect.site, effect.tool, effect.server, effect.argsHash, JSON.stringify(effect.args), effect.verify === null ? null : JSON.stringify(effect.verify), effect.at)
  }

  /** L'esito. Per le letture la riga nasce qui, senza intento. */
  effectOutcome(effect: {
    runId: string
    site: string
    tool: string
    server: string | null
    sideEffect: boolean
    argsHash: string
    status: 'done' | 'failed'
    result: string
    decidedBy?: string
    at: number
  }): void {
    this.db
      .prepare(
        'INSERT INTO effects (run_id, site, tool, server, side_effect, args_hash, status, result, done_at, decided_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (run_id, site) DO UPDATE SET status = excluded.status, result = excluded.result, done_at = excluded.done_at, decided_by = excluded.decided_by',
      )
      .run(effect.runId, effect.site, effect.tool, effect.server, effect.sideEffect ? 1 : 0, effect.argsHash, effect.status, effect.result, effect.at, effect.decidedBy ?? null)
  }

  /** Una decisione presa alla ripresa: verificato, sconosciuto, o deciso dalla persona. */
  effectDecide(runId: string, site: string, status: 'done' | 'unknown' | 'skipped', decidedBy: string, at: number, result?: string): void {
    this.db
      .prepare('UPDATE effects SET status = ?, decided_by = ?, done_at = ?, result = coalesce(?, result) WHERE run_id = ? AND site = ?')
      .run(status, decidedBy, at, result ?? null, runId, site)
  }

  deleteEffect(runId: string, site: string): void {
    this.db.prepare('DELETE FROM effects WHERE run_id = ? AND site = ?').run(runId, site)
  }

  /** Copia diario e chiamate di un'esecuzione interrotta in quella che la riprende (decisione 11.5). */
  adoptJournal(fromRunId: string, toRunId: string): void {
    this.db.prepare('INSERT OR IGNORE INTO llm_calls SELECT ?, site, request_hash, status, result_json, error_json, profile, model, input_tokens, output_tokens, cost_usd, local, at FROM llm_calls WHERE run_id = ?').run(toRunId, fromRunId)
    this.db
      .prepare('INSERT OR IGNORE INTO effects SELECT ?, site, tool, server, side_effect, args_hash, args_json, status, result, verify_json, intent_at, done_at, decided_by FROM effects WHERE run_id = ?')
      .run(toRunId, fromRunId)
  }

  // Domande persistenti (4.5).

  pendingAt(runId: string, site: string, kind: PendingKind): PendingRow | null {
    return (this.db.prepare('SELECT * FROM pending WHERE run_id = ? AND site = ? AND kind = ?').get(runId, site, kind) as PendingRow | undefined) ?? null
  }

  /** Una domanda nuova, se in quel punto non ce n'è già una (che si restituisce). */
  askOnce(ask: { id: string; runId: string; site: string; kind: PendingKind; question: unknown; at: number; automationId?: string | null; expiresAt?: number | null }): PendingRow {
    this.db
      .prepare(
        "INSERT OR IGNORE INTO pending (id, run_id, automation_id, site, kind, question_json, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?)",
      )
      .run(ask.id, ask.runId, ask.automationId ?? null, ask.site, ask.kind, JSON.stringify(ask.question), ask.at, ask.expiresAt ?? null)
    return this.pendingAt(ask.runId, ask.site, ask.kind)!
  }

  /** La domanda di quel punto torna aperta con un codice nuovo (una conferma che il principale ha rimesso in coda). */
  renewPending(runId: string, site: string, kind: PendingKind, ask: { id: string; question: unknown; at: number; expiresAt: number | null }): void {
    this.db
      .prepare(
        "UPDATE pending SET id = ?, question_json = ?, status = 'open', answer_json = NULL, answered_via = NULL, answered_at = NULL, created_at = ?, expires_at = ? WHERE run_id = ? AND site = ? AND kind = ?",
      )
      .run(ask.id, JSON.stringify(ask.question), ask.at, ask.expiresAt, runId, site, kind)
  }

  /** Le domande aperte, dalla più vecchia. */
  openPendings(): PendingRow[] {
    return this.db.prepare("SELECT * FROM pending WHERE status = 'open' ORDER BY created_at, id").all() as unknown as PendingRow[]
  }

  /** Le domande aperte scadute diventano `expired`; restituisce quelle cambiate. */
  expirePending(at: number): PendingRow[] {
    const rows = this.db.prepare("SELECT * FROM pending WHERE status = 'open' AND expires_at IS NOT NULL AND expires_at <= ?").all(at) as unknown as PendingRow[]
    this.db.prepare("UPDATE pending SET status = 'expired', answered_at = ? WHERE status = 'open' AND expires_at IS NOT NULL AND expires_at <= ?").run(at, at)
    return rows
  }

  /** Vero se la risposta è stata registrata (la domanda era aperta). */
  answerOpen(id: string, answer: unknown, via: 'window' | 'native' | 'tray', at: number): boolean {
    const result = this.db
      .prepare("UPDATE pending SET status = 'answered', answer_json = ?, answered_via = ?, answered_at = ? WHERE id = ? AND status = 'open'")
      .run(JSON.stringify(answer), via, at, id)
    return Number(result.changes) > 0
  }

  // Esecuzioni delle automazioni (4.3, 4.6).

  /** Una nuova esecuzione di un'automazione. false se la chiave dell'innesco è già stata vista. */
  insertAutomationRun(run: {
    id: string
    automationId: string
    snapshotHash: string
    projectName: string
    trigger: unknown
    dedupKey: string | null
    status: 'queued' | 'skipped' | 'refused'
    detail?: string
    at: number
    /** La chiave vista dell'innesco (`trigger_seen`): si registra nella stessa transazione dell'esecuzione. */
    seenKey?: string
  }): boolean {
    if (run.seenKey !== undefined) {
      const { seenKey, ...rest } = run
      return this.transaction(() => {
        this.markSeen(run.automationId, seenKey, run.at)
        return this.insertAutomationRun(rest)
      })
    }
    const result = this.db
      .prepare(
        "INSERT OR IGNORE INTO runs (id, kind, automation_id, snapshot_hash, project_name, trigger_json, dedup_key, status, detail, queued_at, ended_at) VALUES (?, 'automation', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        run.id,
        run.automationId,
        run.snapshotHash,
        run.projectName,
        JSON.stringify(run.trigger ?? null),
        run.dedupKey,
        run.status,
        run.detail ?? null,
        run.at,
        run.status === 'queued' ? null : run.at,
      )
    return Number(result.changes) > 0
  }

  runStarted(id: string, budgetMs: number | null, at: number): void {
    this.db.prepare("UPDATE runs SET status = 'running', started_at = coalesce(started_at, ?), budget_left_ms = coalesce(budget_left_ms, ?) WHERE id = ?").run(at, budgetMs, id)
  }

  setRunStatus(id: string, status: RunStatus, detail: string | null, at: number | null): void {
    this.db.prepare('UPDATE runs SET status = ?, detail = ?, ended_at = ? WHERE id = ?').run(status, detail, at, id)
  }

  setBudget(id: string, leftMs: number): void {
    this.db.prepare('UPDATE runs SET budget_left_ms = ? WHERE id = ?').run(Math.max(0, Math.round(leftMs)), id)
  }

  /** Una ripresa in più; restituisce il nuovo conteggio. */
  addRecovery(id: string): number {
    this.db.prepare('UPDATE runs SET recoveries = recoveries + 1 WHERE id = ?').run(id)
    return this.runOf(id)?.recoveries ?? 0
  }

  /** Le esecuzioni che all'avvio non sono finite: da riprendere o da segnare. */
  unfinishedRuns(): RunRow[] {
    return this.db
      .prepare("SELECT * FROM runs WHERE status IN ('running', 'waiting', 'queued') OR (kind = 'automation' AND status = 'interrupted') ORDER BY queued_at, rowid")
      .all() as unknown as RunRow[]
  }

  runsWith(automationId: string, statuses: RunStatus[]): RunRow[] {
    const marks = statuses.map(() => '?').join(', ')
    return this.db.prepare(`SELECT * FROM runs WHERE automation_id = ? AND status IN (${marks}) ORDER BY queued_at, rowid`).all(automationId, ...statuses) as unknown as RunRow[]
  }

  /** Quante esecuzioni (non saltate né rifiutate) un'automazione ha avuto da un certo momento. */
  runsSince(automationId: string, since: number): number {
    const row = this.db
      .prepare("SELECT count(*) AS n FROM runs WHERE automation_id = ? AND queued_at >= ? AND status NOT IN ('skipped', 'refused')")
      .get(automationId, since) as { n: number }
    return Number(row.n)
  }

  maxSeq(runId: string): number {
    const row = this.db.prepare('SELECT max(seq) AS n FROM events WHERE run_id = ?').get(runId) as { n: number | null }
    return row.n === null ? -1 : Number(row.n)
  }

  /** La cronologia, dalla più recente, a pagine. */
  queryRuns(filter: { automationId?: string; manual?: boolean; status?: string; from?: number; to?: number; text?: string }, before: { at: number; id: string } | null, limit: number): RunRow[] {
    const where: string[] = []
    const args: (string | number)[] = []
    const add = (clause: string, ...values: (string | number)[]): void => {
      where.push(clause)
      args.push(...values)
    }
    if (filter.automationId) add('automation_id = ?', filter.automationId)
    // Solo le esecuzioni a mano: nessuna automazione.
    if (filter.manual) add('automation_id IS NULL')
    if (filter.status) add('status = ?', filter.status)
    if (filter.from !== undefined) add('queued_at >= ?', filter.from)
    if (filter.to !== undefined) add('queued_at <= ?', filter.to)
    if (filter.text) {
      const like = `%${filter.text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
      add("(project_name LIKE ? ESCAPE '\\' OR coalesce(detail, '') LIKE ? ESCAPE '\\')", like, like)
    }
    if (before) add('(queued_at < ? OR (queued_at = ? AND id < ?))', before.at, before.at, before.id)
    const sql = `SELECT * FROM runs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY queued_at DESC, id DESC LIMIT ?`
    return this.db.prepare(sql).all(...args, limit) as unknown as RunRow[]
  }

  // Automazioni.

  saveAutomation(a: AutomationRow): void {
    this.db
      .prepare(
        `INSERT INTO automations (id, name, project_id, snapshot_hash, source_path, trigger_kind, trigger_json, inputs_json, missed, concurrency, max_parallel, ask_effects, notify_json, day_cap_usd, month_cap_usd, max_runs_day, pending_hours, enabled, state, state_detail, ledger, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ok', NULL, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, project_id = excluded.project_id, snapshot_hash = excluded.snapshot_hash, source_path = excluded.source_path,
           trigger_kind = excluded.trigger_kind, trigger_json = excluded.trigger_json, inputs_json = excluded.inputs_json, missed = excluded.missed, concurrency = excluded.concurrency,
           max_parallel = excluded.max_parallel, ask_effects = excluded.ask_effects, notify_json = excluded.notify_json, day_cap_usd = excluded.day_cap_usd, month_cap_usd = excluded.month_cap_usd,
           max_runs_day = excluded.max_runs_day, pending_hours = excluded.pending_hours, enabled = excluded.enabled, state = 'ok', state_detail = NULL, ledger = excluded.ledger, updated_at = excluded.updated_at`,
      )
      .run(
        a.id,
        a.name,
        a.project_id,
        a.snapshot_hash,
        a.source_path,
        a.trigger_kind,
        a.trigger_json,
        a.inputs_json,
        a.missed,
        a.concurrency,
        a.max_parallel,
        a.ask_effects,
        a.notify_json,
        a.day_cap_usd,
        a.month_cap_usd,
        a.max_runs_day,
        a.pending_hours,
        a.enabled,
        a.ledger,
        a.created_at,
        a.updated_at,
      )
  }

  automationOf(id: string): AutomationRow | null {
    return (this.db.prepare('SELECT * FROM automations WHERE id = ?').get(id) as AutomationRow | undefined) ?? null
  }

  automations(): AutomationRow[] {
    return this.db.prepare('SELECT * FROM automations ORDER BY name, id').all() as unknown as AutomationRow[]
  }

  removeAutomation(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM automations WHERE id = ?').run(id).changes) > 0
  }

  setAutomationEnabled(id: string, enabled: boolean, at: number): boolean {
    // Riattivarla toglie anche l'errore: la persona ha visto e deciso.
    const result = this.db.prepare("UPDATE automations SET enabled = ?, state = CASE WHEN ? = 1 THEN 'ok' ELSE state END, state_detail = CASE WHEN ? = 1 THEN NULL ELSE state_detail END, updated_at = ? WHERE id = ?").run(enabled ? 1 : 0, enabled ? 1 : 0, enabled ? 1 : 0, at, id)
    return Number(result.changes) > 0
  }

  setAutomationState(id: string, state: 'ok' | 'error', detail: string | null, at: number): void {
    this.db.prepare('UPDATE automations SET state = ?, state_detail = ?, updated_at = ? WHERE id = ?').run(state, detail, at, id)
  }

  markFired(id: string, at: number): void {
    this.db.prepare('UPDATE automations SET last_fired = ? WHERE id = ?').run(at, id)
  }

  /** Le esecuzioni di automazioni in fila, dalla più vecchia. */
  queuedRuns(): RunRow[] {
    return this.db.prepare("SELECT * FROM runs WHERE kind = 'automation' AND status = 'queued' ORDER BY queued_at, rowid").all() as unknown as RunRow[]
  }

  /**
   * Le impronte dei file che Arnia ha scritto dopo `since` (effetti `done` con `verify_json` di tipo file e quella
   * impronta): percorsi assoluti come li ha calcolati il diario. Per l'innesco su cartella (C, `ownWrite`).
   */
  writtenFiles(sha256: string, since: number): string[] {
    const rows = this.db
      .prepare(
        "SELECT json_extract(verify_json, '$.path') AS path FROM effects WHERE status = 'done' AND done_at >= ? AND json_extract(verify_json, '$.kind') = 'file' AND json_extract(verify_json, '$.sha256') = ? LIMIT 50",
      )
      .all(since, sha256) as { path: unknown }[]
    return rows.map((r) => r.path).filter((path): path is string => typeof path === 'string')
  }

  /**
   * I file che Arnia ha spostato (Sposta file) dopo `since`: dove sono arrivati, come li ha calcolati il diario.
   * Per l'innesco su cartella: un file spostato in una sottocartella osservata non è un file nuovo.
   */
  movedFiles(since: number): string[] {
    const rows = this.db
      .prepare("SELECT json_extract(verify_json, '$.to') AS path FROM effects WHERE status = 'done' AND done_at >= ? AND json_extract(verify_json, '$.kind') = 'move' ORDER BY done_at DESC LIMIT 500")
      .all(since) as { path: unknown }[]
    return rows.map((r) => r.path).filter((path): path is string => typeof path === 'string')
  }

  /** Solo le scelte che non cambiano che cosa l'automazione può fare (automation:options). */
  setAutomationOptions(
    id: string,
    options: Partial<Pick<AutomationRow, 'source_path' | 'inputs_json' | 'missed' | 'concurrency' | 'max_parallel' | 'notify_json' | 'day_cap_usd' | 'month_cap_usd' | 'max_runs_day' | 'pending_hours'>>,
    at: number,
  ): boolean {
    const allowed = ['source_path', 'inputs_json', 'missed', 'concurrency', 'max_parallel', 'notify_json', 'day_cap_usd', 'month_cap_usd', 'max_runs_day', 'pending_hours']
    const keys = allowed.filter((key) => (options as Record<string, unknown>)[key] !== undefined)
    if (keys.length === 0) return this.automationOf(id) !== null
    const sql = `UPDATE automations SET ${keys.map((key) => `${key} = ?`).join(', ')}, updated_at = ? WHERE id = ?`
    const values = keys.map((key) => (options as Record<string, string | number | null>)[key])
    return Number(this.db.prepare(sql).run(...values, at, id).changes) > 0
  }

  setAskEffects(id: string, askEffects: boolean, at: number): boolean {
    return Number(this.db.prepare('UPDATE automations SET ask_effects = ?, updated_at = ? WHERE id = ?').run(askEffects ? 1 : 0, at, id).changes) > 0
  }

  // Stato degli inneschi.

  triggerState(automationId: string): unknown {
    const row = this.db.prepare('SELECT json FROM trigger_state WHERE automation_id = ?').get(automationId) as { json: string } | undefined
    return row ? (JSON.parse(row.json) as unknown) : null
  }

  setTriggerState(automationId: string, value: unknown): void {
    this.db
      .prepare('INSERT INTO trigger_state (automation_id, json) VALUES (?, ?) ON CONFLICT (automation_id) DO UPDATE SET json = excluded.json')
      .run(automationId, JSON.stringify(value ?? null))
  }

  /** Vero se la chiave è già stata vista. Non la registra: la registra il distributore insieme all'esecuzione. */
  seen(automationId: string, key: string): boolean {
    return this.db.prepare('SELECT 1 FROM trigger_seen WHERE automation_id = ? AND key = ?').get(automationId, key) !== undefined
  }

  /** Registra una chiave vista (se c'era già non cambia nulla). */
  markSeen(automationId: string, key: string, at: number): void {
    this.db.prepare('INSERT OR IGNORE INTO trigger_seen (automation_id, key, at) VALUES (?, ?, ?)').run(automationId, key, at)
  }

  /** L'elenco di base di un innesco (`trigger_entries`): chiave → valore. */
  triggerEntries(automationId: string): Map<string, string> {
    const rows = this.db.prepare('SELECT key, value FROM trigger_entries WHERE automation_id = ?').all(automationId) as { key: string; value: string }[]
    return new Map(rows.map((r) => [r.key, r.value]))
  }

  /**
   * Cambia l'elenco di base di un innesco in una transazione: ogni coppia scrive la chiave, o la toglie con null.
   * `replace`: prima toglie tutto (elenco nuovo). Così un file cambiato scrive una riga, non tutto l'elenco.
   */
  writeTriggerEntries(automationId: string, changes: Iterable<[string, string | null]>, replace = false): void {
    const set = this.db.prepare('INSERT INTO trigger_entries (automation_id, key, value) VALUES (?, ?, ?) ON CONFLICT (automation_id, key) DO UPDATE SET value = excluded.value')
    const remove = this.db.prepare('DELETE FROM trigger_entries WHERE automation_id = ? AND key = ?')
    this.transaction(() => {
      if (replace) this.db.prepare('DELETE FROM trigger_entries WHERE automation_id = ?').run(automationId)
      for (const [key, value] of changes) {
        if (value === null) remove.run(automationId, key)
        else set.run(automationId, key, value)
      }
    })
  }

  // Eventi del sistema (voce 15): sospensione, risveglio, fuso, avvio e chiusura del motore.

  addSystemEvent(event: 'suspend' | 'resume' | 'timezone' | 'start' | 'stop', detail: string | null, at: number): void {
    this.db.prepare('INSERT INTO system_events (at, event, detail) VALUES (?, ?, ?)').run(at, event, detail === null ? null : detail.slice(0, 200))
  }

  /** Gli eventi del sistema dal più recente, tra `from` e `to` compresi. */
  systemEvents(filter: { from?: number; to?: number; limit?: number }): { at: number; event: string; detail: string | null }[] {
    return this.db
      .prepare('SELECT at, event, detail FROM system_events WHERE at >= ? AND at <= ? ORDER BY at DESC, rowid DESC LIMIT ?')
      .all(filter.from ?? 0, filter.to ?? Number.MAX_SAFE_INTEGER, filter.limit ?? 100) as { at: number; event: string; detail: string | null }[]
  }

  // La memoria delle Conversazioni (voce 9): per codice di conversazione e per modulo.

  memoryOf(conversationId: string, key: string): string | null {
    const row = this.db.prepare('SELECT messages_json FROM conversation_memory WHERE conversation_id = ? AND key = ?').get(conversationId, key) as { messages_json: string } | undefined
    return row?.messages_json ?? null
  }

  setMemory(conversationId: string, key: string, json: string, at: number): void {
    this.db
      .prepare('INSERT INTO conversation_memory (conversation_id, key, messages_json, at) VALUES (?, ?, ?, ?) ON CONFLICT (conversation_id, key) DO UPDATE SET messages_json = excluded.messages_json, at = excluded.at')
      .run(conversationId, key, json, at)
  }


  // Meta: pausa globale, avvisi già dati, ultima manutenzione.

  meta(key: string): string | null {
    return (this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string | null } | undefined)?.value ?? null
  }

  setMeta(key: string, value: string | null): void {
    if (value === null) this.db.prepare('DELETE FROM meta WHERE key = ?').run(key)
    else this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value)
  }

  // Conservazione (3.4).

  /** La dimensione dell'archivio, in byte (senza il WAL). */
  sizeBytes(): number {
    const pages = (this.db.prepare('PRAGMA page_count').get() as { page_count: number }).page_count
    const size = (this.db.prepare('PRAGMA page_size').get() as { page_size: number }).page_size
    return Number(pages) * Number(size)
  }

  /**
   * Cancella le esecuzioni finite più vecchie di `before` (al massimo `limit`, dalla più vecchia), con eventi,
   * chiamate, effetti e domande. Mai quelle in attesa, interrotte, o con effetti sconosciuti.
   */
  pruneRuns(before: number, limit = -1): number {
    const result = this.db
      .prepare(
        `DELETE FROM runs WHERE id IN (
           SELECT id FROM runs WHERE status IN ('done', 'error', 'stopped', 'skipped', 'refused') AND coalesce(ended_at, queued_at) < ?
             AND NOT EXISTS (SELECT 1 FROM effects WHERE effects.run_id = runs.id AND effects.status IN ('unknown', 'intent'))
             AND NOT EXISTS (SELECT 1 FROM pending WHERE pending.run_id = runs.id AND pending.status = 'open')
           ORDER BY coalesce(ended_at, queued_at), rowid LIMIT ?)`,
      )
      .run(before, limit)
    return Number(result.changes)
  }

  /**
   * Le copie dei progetti che nessuna esecuzione né automazione usa più, e prima di `before`: le chiavi viste, gli
   * eventi del sistema e la memoria delle conversazioni non più usate.
   */
  pruneLeftovers(seenBefore: number): void {
    this.db.prepare('DELETE FROM snapshots WHERE hash NOT IN (SELECT snapshot_hash FROM runs WHERE snapshot_hash IS NOT NULL) AND hash NOT IN (SELECT snapshot_hash FROM automations)').run()
    this.db.prepare('DELETE FROM trigger_seen WHERE at < ?').run(seenBefore)
    this.db.prepare('DELETE FROM system_events WHERE at < ?').run(seenBefore)
    this.db.prepare('DELETE FROM conversation_memory WHERE at < ?').run(seenBefore)
  }

  vacuum(): void {
    this.db.exec('PRAGMA incremental_vacuum')
  }

  /** La copia del giorno (3.5): si tiene anche quella del giorno prima. */
  backup(): void {
    if (!this.file) return
    const copy = sibling(this.file, `${basename(this.file, '.db')}-copia.db`)
    if (existsSync(copy)) renameSync(copy, sibling(this.file, `${basename(this.file, '.db')}-copia-ieri.db`))
    this.db.exec(`VACUUM INTO '${copy.replaceAll("'", "''")}'`)
  }

  /** Chiusura pulita: il WAL torna nel file principale. */
  close(): void {
    try {
      if (this.file) this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    } finally {
      this.db.close()
    }
  }
}
