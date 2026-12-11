// Legge l'archivio di Arnia (archivio.db, node:sqlite) in sola lettura, senza disturbare il motore che ci scrive.
// Apre il file con readOnly e query_only; se non si può (per esempio manca il file -shm con Arnia chiusa), legge una
// copia fatta con l'API di backup di SQLite in una cartella temporanea, e poi la cancella.
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import type { Automazione, Domanda, Effetto, Esecuzione, RigaSistema } from './rapporto.ts'

export interface LettoArchivio {
  automazioni: Automazione[]
  esecuzioni: Esecuzione[]
  effetti: Effetto[]
  domande: Domanda[]
  /** Le righe di sistema del motore (`system_events`, archivio v2): vuoto con un archivio più vecchio. */
  sistema: RigaSistema[]
}

/** La cartella dei dati di Arnia installata: la stessa in sviluppo, perché i nomi "Arnia" e "arnia" coincidono su Mac e Windows. */
export function cartellaDatiPredefinita(): string {
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'Arnia')
  if (process.platform === 'win32') return join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'Arnia')
  return join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'Arnia')
}

/** Byte dell'archivio più il suo WAL, o null se non c'è. */
export function dimensioneArchivio(file: string): number | null {
  if (!existsSync(file)) return null
  const wal = `${file}-wal`
  return statSync(file).size + (existsSync(wal) ? statSync(wal).size : 0)
}

const json = (testo: unknown): unknown => {
  if (typeof testo !== 'string') return null
  try {
    return JSON.parse(testo)
  } catch {
    return null
  }
}

function leggi(db: DatabaseSync, da: number): LettoArchivio {
  db.exec('PRAGMA query_only = ON')
  const tutte = <T>(sql: string, ...p: (number | string)[]) => db.prepare(sql).all(...p) as T[]
  const automazioni = tutte<Record<string, unknown>>(
    'SELECT id, name, trigger_kind, trigger_json, missed, enabled, state, state_detail, created_at FROM automations',
  ).map((r) => ({
    id: String(r.id),
    name: String(r.name),
    trigger_kind: String(r.trigger_kind),
    trigger: json(r.trigger_json),
    missed: String(r.missed),
    enabled: Number(r.enabled),
    state: String(r.state),
    state_detail: r.state_detail === null ? null : String(r.state_detail),
    created_at: Number(r.created_at),
  }))
  const esecuzioni = tutte<Record<string, unknown>>(
    "SELECT id, automation_id, dedup_key, status, detail, queued_at, started_at, ended_at, recoveries, trigger_json FROM runs WHERE kind = 'automation' AND queued_at >= ? ORDER BY queued_at",
    da,
  ).map((r) => ({
    id: String(r.id),
    automation_id: r.automation_id === null ? null : String(r.automation_id),
    dedup_key: r.dedup_key === null ? null : String(r.dedup_key),
    status: String(r.status),
    detail: r.detail === null ? null : String(r.detail),
    queued_at: Number(r.queued_at),
    started_at: r.started_at === null ? null : Number(r.started_at),
    ended_at: r.ended_at === null ? null : Number(r.ended_at),
    recoveries: Number(r.recoveries),
    trigger: json(r.trigger_json) as Esecuzione['trigger'],
  }))
  const effetti = tutte<Effetto>(
    "SELECT e.run_id, e.site, e.tool, e.args_hash, e.status FROM effects e JOIN runs r ON r.id = e.run_id WHERE r.kind = 'automation' AND r.queued_at >= ?",
    da,
  ).map((e) => ({ ...e }))
  const domande = tutte<Domanda>(
    "SELECT p.run_id, p.automation_id, p.kind, p.status, p.created_at, p.answered_at FROM pending p JOIN runs r ON r.id = p.run_id WHERE r.kind = 'automation' AND r.queued_at >= ?",
    da,
  ).map((d) => ({ ...d }))
  // Dall'archivio v2 il motore scrive una riga a ogni avvio, chiusura, sospensione, risveglio e cambio di fuso.
  const conSistema = tutte<{ n: number }>("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'system_events'")[0]?.n === 1
  const sistema = conSistema
    ? tutte<Record<string, unknown>>('SELECT at, event, detail FROM system_events WHERE at >= ? ORDER BY at, rowid', da).map((r) => ({
        at: Number(r.at),
        evento: String(r.event),
        dettaglio: r.detail === null ? null : String(r.detail),
      }))
    : []
  return { automazioni, esecuzioni, effetti, domande, sistema }
}

/**
 * Le righe che servono al rapporto, dalle esecuzioni delle automazioni nate da `da` in poi. Non scrive mai
 * nell'archivio: lo apre in sola lettura, oppure ne legge una copia.
 */
export async function leggiArchivio(file: string, da: number): Promise<LettoArchivio> {
  if (!existsSync(file)) throw new Error(`il file ${file} non c'è`)
  try {
    const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 })
    try {
      return leggi(db, da)
    } finally {
      db.close()
    }
  } catch (primo) {
    // Con Arnia chiusa il WAL può mancare del suo file -shm, che la sola lettura non può creare: si legge una copia.
    const cartella = mkdtempSync(join(tmpdir(), 'arnia-prova-settimana-'))
    try {
      const copia = join(cartella, 'copia.db')
      const sorgente = new DatabaseSync(file, { readOnly: true, timeout: 5000 })
      try {
        await backup(sorgente, copia)
      } finally {
        sorgente.close()
      }
      const db = new DatabaseSync(copia, { readOnly: true })
      try {
        return leggi(db, da)
      } finally {
        db.close()
      }
    } catch {
      throw primo instanceof Error ? primo : new Error(String(primo))
    } finally {
      rmSync(cartella, { recursive: true, force: true })
    }
  }
}
