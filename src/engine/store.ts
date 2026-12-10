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
