// Le migrazioni dell'archivio (docs/tappa-3.md, 3.3). Ognuna gira in una transazione BEGIN IMMEDIATE;
// dopo l'ultima si scrive PRAGMA user_version. Questo file non importa node:sqlite: riceve solo `exec`.
// Lo schema è completo fin dalla versione 1, inneschi compresi, così i pacchetti paralleli non
// scrivono migrazioni in concorrenza. Una nuova versione si aggiunge in fondo, mai cambiando quelle già uscite.

export interface MigrationDb {
  exec(sql: string): void
}

const V1 = `
CREATE TABLE meta (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE snapshots (
  hash TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE automations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  project_id TEXT NOT NULL,
  snapshot_hash TEXT NOT NULL REFERENCES snapshots (hash),
  source_path TEXT,
  trigger_kind TEXT NOT NULL CHECK (trigger_kind IN ('schedule', 'file', 'webhook', 'email')),
  trigger_json TEXT NOT NULL,
  inputs_json TEXT NOT NULL DEFAULT '{}',
  missed TEXT NOT NULL DEFAULT 'catch-up' CHECK (missed IN ('catch-up', 'skip')),
  concurrency TEXT NOT NULL DEFAULT 'queue' CHECK (concurrency IN ('queue', 'skip', 'parallel')),
  max_parallel INTEGER NOT NULL DEFAULT 1 CHECK (max_parallel BETWEEN 1 AND 3),
  ask_effects INTEGER NOT NULL DEFAULT 1,
  notify_json TEXT NOT NULL DEFAULT '{}',
  day_cap_usd REAL,
  month_cap_usd REAL,
  max_runs_day INTEGER NOT NULL DEFAULT 100,
  pending_hours INTEGER NOT NULL DEFAULT 72,
  enabled INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'ok' CHECK (state IN ('ok', 'error')),
  state_detail TEXT,
  next_due INTEGER,
  last_fired INTEGER,
  ledger TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX automations_due ON automations (enabled, next_due);

CREATE TABLE runs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('manual', 'chat', 'case', 'automation', 'rerun')),
  automation_id TEXT REFERENCES automations (id) ON DELETE SET NULL,
  snapshot_hash TEXT REFERENCES snapshots (hash),
  project_name TEXT NOT NULL DEFAULT '',
  trigger_json TEXT,
  dedup_key TEXT,
  parent_run_id TEXT,
  conversation_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'waiting', 'done', 'error', 'stopped', 'interrupted', 'skipped', 'refused')),
  detail TEXT,
  queued_at INTEGER NOT NULL,
  started_at INTEGER,
  ended_at INTEGER,
  budget_left_ms INTEGER,
  recoveries INTEGER NOT NULL DEFAULT 0,
  calls INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL
);
CREATE INDEX runs_automation ON runs (automation_id, queued_at DESC);
CREATE INDEX runs_status ON runs (status);
CREATE INDEX runs_queued ON runs (queued_at DESC);
CREATE UNIQUE INDEX runs_dedup ON runs (automation_id, dedup_key) WHERE dedup_key IS NOT NULL;

CREATE TABLE events (
  run_id TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  at INTEGER NOT NULL,
  type TEXT NOT NULL,
  json TEXT NOT NULL,
  PRIMARY KEY (run_id, seq)
) WITHOUT ROWID;

CREATE TABLE llm_calls (
  run_id TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  site TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ok', 'failed')),
  result_json TEXT,
  error_json TEXT,
  profile TEXT,
  model TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  cost_usd REAL,
  local INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  PRIMARY KEY (run_id, site)
);

CREATE TABLE effects (
  run_id TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  site TEXT NOT NULL,
  tool TEXT NOT NULL,
  server TEXT,
  side_effect INTEGER NOT NULL DEFAULT 0,
  args_hash TEXT,
  args_json TEXT,
  status TEXT NOT NULL CHECK (status IN ('intent', 'done', 'failed', 'unknown', 'skipped')),
  result TEXT,
  verify_json TEXT,
  intent_at INTEGER,
  done_at INTEGER,
  decided_by TEXT,
  PRIMARY KEY (run_id, site)
);
CREATE INDEX effects_status ON effects (status);

CREATE TABLE pending (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  automation_id TEXT,
  site TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('input', 'review', 'step', 'confirm', 'unknown-effect')),
  question_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'answered', 'cancelled', 'expired')),
  answer_json TEXT,
  answered_via TEXT CHECK (answered_via IN ('window', 'native', 'tray')),
  created_at INTEGER NOT NULL,
  answered_at INTEGER,
  expires_at INTEGER,
  UNIQUE (run_id, site, kind)
);
CREATE INDEX pending_open ON pending (status, created_at);

CREATE TABLE spend (
  day TEXT NOT NULL,
  automation_id TEXT NOT NULL DEFAULT '',
  calls INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  unpriced INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, automation_id)
);

CREATE TABLE trigger_state (
  automation_id TEXT PRIMARY KEY REFERENCES automations (id) ON DELETE CASCADE,
  json TEXT NOT NULL
);

CREATE TABLE trigger_seen (
  automation_id TEXT NOT NULL REFERENCES automations (id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (automation_id, key)
);
CREATE INDEX trigger_seen_at ON trigger_seen (at);
`

/**
 * Versione 2 (docs/tappa-3-rifiniture-motore.md):
 * - `trigger_entries`: l'elenco di base dell'innesco su cartella, una riga per file, invece di tutto l'elenco nel JSON
 *   di `trigger_state` riscritto a ogni file (voce 6);
 * - `system_events`: sospensioni, risvegli, cambi di fuso, avvio e chiusura del motore (voce 15);
 * - `conversation_memory`: la memoria delle Conversazioni, che prima si perdeva a ogni riavvio del motore (voce 9).
 */
const V2 = `
CREATE TABLE trigger_entries (
  automation_id TEXT NOT NULL REFERENCES automations (id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (automation_id, key)
) WITHOUT ROWID;

CREATE TABLE system_events (
  at INTEGER NOT NULL,
  event TEXT NOT NULL CHECK (event IN ('suspend', 'resume', 'timezone', 'start', 'stop')),
  detail TEXT
);
CREATE INDEX system_events_at ON system_events (at);

CREATE TABLE conversation_memory (
  conversation_id TEXT NOT NULL,
  key TEXT NOT NULL,
  messages_json TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, key)
);
CREATE INDEX conversation_memory_at ON conversation_memory (at);
`

const V3 = `
CREATE TABLE memory_notebooks (
  project_id TEXT NOT NULL,
  notebook TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, notebook)
) WITHOUT ROWID;

CREATE TABLE memories (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  project_id TEXT NOT NULL,
  notebook TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('automation', 'chat', 'editor', 'case', 'manual')),
  origin_name TEXT,
  run_id TEXT,
  test INTEGER NOT NULL DEFAULT 0,
  fingerprint TEXT NOT NULL
);
CREATE INDEX memories_notebook ON memories (project_id, notebook, created_at);
CREATE INDEX memories_run ON memories (run_id);

CREATE VIRTUAL TABLE memories_fts USING fts5(text, tokenize = 'unicode61 remove_diacritics 2');

CREATE TRIGGER memories_ai AFTER INSERT ON memories BEGIN
  INSERT INTO memories_fts (rowid, text) VALUES (new.seq, new.text);
END;
CREATE TRIGGER memories_ad AFTER DELETE ON memories BEGIN
  DELETE FROM memories_fts WHERE rowid = old.seq;
END;
CREATE TRIGGER memories_au AFTER UPDATE OF text ON memories BEGIN
  DELETE FROM memories_fts WHERE rowid = old.seq;
  INSERT INTO memories_fts (rowid, text) VALUES (new.seq, new.text);
END;
`

/**
 * Versione 4: niente ricordi doppi quando un Salva nella memoria si rifà (tentativi di un Ciclo o di un Sotto-agente,
 * riprese dopo Ferma, un errore o un arresto).
 * - `memories.save_key`: l'esecuzione (la prima, se è stata ripresa), il progetto, il quaderno e il punto del Salva
 *   senza i segni dei tentativi. Con la stessa chiave il ricordo si riscrive invece di aggiungerne un altro. Nulla per i
 *   ricordi scritti a mano e per quelli di prima.
 * - `runs.memory_scope`: per un'esecuzione che ne riprende un'altra, la prima della serie, che dà le chiavi dei ricordi.
 * - `memory_keys_held`: le chiavi dei ricordi che la persona ha corretto o cancellato a mano. Un Salva rifatto con una
 *   di queste chiavi non scrive niente: la correzione resta e un ricordo cancellato non torna. Progetto, quaderno e
 *   prova servono a liberarle quando si svuota il quaderno, si cancellano le prove o si elimina il progetto.
 */
const V4 = `
ALTER TABLE memories ADD COLUMN save_key TEXT;
CREATE UNIQUE INDEX memories_save_key ON memories (save_key) WHERE save_key IS NOT NULL;
ALTER TABLE runs ADD COLUMN memory_scope TEXT;
CREATE INDEX runs_memory_scope ON runs (memory_scope) WHERE memory_scope IS NOT NULL;

CREATE TABLE memory_keys_held (
  save_key TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  notebook TEXT NOT NULL,
  test INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
CREATE INDEX memory_keys_held_notebook ON memory_keys_held (project_id, notebook);
`

/** Le migrazioni in ordine: la posizione n porta l'archivio dalla versione n alla n + 1. */
export const MIGRATIONS: ((db: MigrationDb) => void)[] = [(db) => db.exec(V1), (db) => db.exec(V2), (db) => db.exec(V3), (db) => db.exec(V4)]

/** La versione dello schema che questo codice conosce. */
export const SCHEMA_VERSION = MIGRATIONS.length
