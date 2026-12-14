// L'archivio dei vettori dei ricordi di un progetto: un file SQLite per progetto, in `<userData>/memoria-vettori/`,
// fuori da `<userData>/documenti/` (la pulizia degli archivi orfani dei Documenti non lo tocca). I testi dei ricordi
// stanno nell'archivio del motore: qui ci sono solo `(id, impronta, modello, vettore)`.
// Un vettore fatto con un altro modello vale come mancante. Come store.ts: i vettori stanno in una tabella sqlite-vec
// `vec0` (coseno) se l'estensione si carica, altrimenti in una tabella di blob e la vicinanza si calcola in JS.
// Gli id dei ricordi sono testi: la tabella `memory_map` li lega a un numero intero, il rowid dei vettori.
// Come store.ts, importa node:sqlite (tests/architecture.test.ts) e non importa Electron.
import { DatabaseSync } from 'node:sqlite'

/** vec0 non risponde a più di 4096 vicini per volta. */
const MAX_K = 4096
/** Quanti id si legano in una sola interrogazione (il limite delle variabili di SQLite è più alto, ma non serve arrivarci). */
const CANDIDATE_BATCH = 500

export interface MemoryVector {
  id: string
  fingerprint: string
  model: string
  vector: Float32Array
}

const bytesOf = (v: Float32Array): Uint8Array => new Uint8Array(v.buffer, v.byteOffset, v.byteLength)
const vectorOf = (blob: Uint8Array): Float32Array => {
  const copy = new Uint8Array(blob.byteLength)
  copy.set(blob)
  return new Float32Array(copy.buffer)
}

function cosineDistance(a: Float32Array, b: Float32Array): number {
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  const norm = Math.sqrt(na) * Math.sqrt(nb)
  return norm === 0 ? 1 : 1 - dot / norm
}

export class MemoryVectorStore {
  private constructor(
    private readonly db: DatabaseSync,
    readonly vec: boolean,
    private readonly dims: number,
  ) {}

  static open(file: string, opts: { dims: number; loadVec: (db: DatabaseSync) => boolean }): MemoryVectorStore {
    const db = new DatabaseSync(file, { allowExtension: true })
    try {
      db.exec('PRAGMA journal_mode = WAL')
      const vec = opts.loadVec(db)
      db.exec(`
        CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS memory_map (
          rowid INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, fingerprint TEXT NOT NULL, model TEXT NOT NULL
        );
      `)
      const meta = new Map((db.prepare('SELECT key, value FROM meta').all() as { key: string; value: string }[]).map((r) => [r.key, r.value]))
      const mode = vec ? 'sqlite-vec' : 'memoria'
      const exists = (name: string) => db.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(name) !== undefined
      if (meta.get('dims') !== String(opts.dims) || meta.get('vec') !== mode) {
        // Dimensioni o modalità diverse: i vettori vecchi non servono più (vec0 si toglie solo con l'estensione).
        if (exists('memory_vec') && vec) db.exec('DROP TABLE memory_vec')
        db.exec('DROP TABLE IF EXISTS memory_blob')
        db.exec('DELETE FROM memory_map')
      }
      if (vec) {
        if (!exists('memory_vec')) db.exec(`CREATE VIRTUAL TABLE memory_vec USING vec0(embedding float[${opts.dims}] distance_metric=cosine)`)
      } else {
        db.exec('CREATE TABLE IF NOT EXISTS memory_blob (rowid INTEGER PRIMARY KEY, embedding BLOB NOT NULL)')
      }
      const set = db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)')
      set.run('dims', String(opts.dims))
      set.run('vec', mode)
      return new MemoryVectorStore(db, vec, opts.dims)
    } catch (error) {
      db.close()
      throw error
    }
  }

  private transaction(work: () => void): void {
    this.db.exec('BEGIN')
    try {
      work()
      this.db.exec('COMMIT')
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      throw error
    }
  }

  private get table(): string {
    return this.vec ? 'memory_vec' : 'memory_blob'
  }

  private dropRow(rowid: bigint): void {
    this.db.prepare(`DELETE FROM ${this.table} WHERE rowid = ?`).run(rowid)
    this.db.prepare('DELETE FROM memory_map WHERE rowid = ?').run(rowid)
  }

  upsert(rows: MemoryVector[]): void {
    this.transaction(() => {
      for (const r of rows) {
        if (r.vector.length !== this.dims) throw new Error(`Vettore di ${r.vector.length} dimensioni, ne servono ${this.dims}`)
        const old = this.db.prepare('SELECT rowid FROM memory_map WHERE id = ?').get(r.id) as { rowid: number } | undefined
        if (old) this.dropRow(BigInt(old.rowid))
        const added = this.db.prepare('INSERT INTO memory_map(id, fingerprint, model) VALUES (?, ?, ?)').run(r.id, r.fingerprint, r.model)
        const rowid = BigInt(added.lastInsertRowid)
        this.db.prepare(`INSERT INTO ${this.table}(rowid, embedding) VALUES (?, ?)`).run(rowid, bytesOf(r.vector))
      }
    })
  }

  delete(ids: readonly string[]): void {
    this.transaction(() => {
      for (const id of ids) {
        const old = this.db.prepare('SELECT rowid FROM memory_map WHERE id = ?').get(id) as { rowid: number } | undefined
        if (old) this.dropRow(BigInt(old.rowid))
      }
    })
  }

  /** Di questi ricordi: quali mancano (nuovi, con un'altra impronta o fatti con un altro modello). */
  missing(items: readonly { id: string; fingerprint: string }[], model: string): string[] {
    const get = this.db.prepare('SELECT fingerprint, model FROM memory_map WHERE id = ?')
    return items
      .filter((i) => {
        const row = get.get(i.id) as { fingerprint: string; model: string } | undefined
        return !row || row.fingerprint !== i.fingerprint || row.model !== model
      })
      .map((i) => i.id)
  }

  /** Toglie i vettori il cui id non sta in `keep` e, se si sa il modello, quelli fatti con un altro (non devono affollare la ricerca). */
  deleteExcept(keep: ReadonlySet<string>, model: string | null): void {
    const all = this.db.prepare('SELECT id, model FROM memory_map').all() as { id: string; model: string }[]
    this.delete(all.filter((r) => !keep.has(r.id) || (model !== null && r.model !== model)).map((r) => r.id))
  }

  /**
   * I `limit` ricordi più vicini (del modello dato), dal più vicino, con l'impronta del testo da cui è fatto il vettore;
   * `candidates` restringe la scelta.
   */
  nearest(query: Float32Array, limit: number, model: string, candidates: readonly string[] | null): { id: string; fingerprint: string }[] {
    if (query.length !== this.dims) return []
    if (this.vec && candidates === null) {
      // Il modello giusto si sceglie dopo: si chiedono tutti i vicini possibili, poi si tengono i `limit` del modello.
      const total = (this.db.prepare('SELECT COUNT(*) AS n FROM memory_map').get() as { n: number }).n
      if (total === 0) return []
      const near = this.db
        .prepare('SELECT rowid, distance FROM memory_vec WHERE embedding MATCH ? AND k = ? ORDER BY distance')
        .all(bytesOf(query), Math.min(total, MAX_K)) as { rowid: number; distance: number }[]
      const info = this.db.prepare('SELECT id, fingerprint, model FROM memory_map WHERE rowid = ?')
      const out: { id: string; fingerprint: string }[] = []
      for (const n of near) {
        const row = info.get(BigInt(n.rowid)) as { id: string; fingerprint: string; model: string } | undefined
        if (row && row.model === model) out.push({ id: row.id, fingerprint: row.fingerprint })
        if (out.length >= limit) break
      }
      return out
    }
    // Con i candidati (o senza sqlite-vec) si misura in JS; con i candidati si leggono solo le loro righe (a gruppi).
    const from = `SELECT m.id AS id, m.fingerprint AS fingerprint, v.embedding AS embedding FROM memory_map m JOIN ${this.table} v ON v.rowid = m.rowid WHERE m.model = ?`
    const rows: { id: string; fingerprint: string; embedding: Uint8Array }[] = []
    if (candidates === null) {
      rows.push(...(this.db.prepare(from).all(model) as typeof rows))
    } else {
      const unique = [...new Set(candidates)]
      for (let i = 0; i < unique.length; i += CANDIDATE_BATCH) {
        const part = unique.slice(i, i + CANDIDATE_BATCH)
        rows.push(...(this.db.prepare(`${from} AND m.id IN (${part.map(() => '?').join(',')})`).all(model, ...part) as typeof rows))
      }
    }
    const scored: { id: string; fingerprint: string; distance: number }[] = []
    for (const r of rows) scored.push({ id: r.id, fingerprint: r.fingerprint, distance: cosineDistance(query, vectorOf(r.embedding)) })
    scored.sort((a, b) => a.distance - b.distance || (a.id < b.id ? -1 : 1))
    return scored.slice(0, limit).map(({ id, fingerprint }) => ({ id, fingerprint }))
  }

  close(): void {
    this.db.close()
  }
}
