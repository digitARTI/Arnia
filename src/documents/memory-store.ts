// L'archivio dei vettori dei ricordi di un progetto: un file SQLite per progetto, in `<userData>/memoria-vettori/`,
// fuori da `<userData>/documenti/` (la pulizia degli archivi orfani dei Documenti non lo tocca). I testi dei ricordi
// stanno nell'archivio del motore: qui ci sono solo `(id, impronta, modello, vettore)`.
// Un vettore fatto con un altro modello vale come mancante. La vicinanza si calcola in JS (i ricordi sono poche
// migliaia): niente sqlite-vec, che qui non servirebbe a una cartella di dimensioni così.
// Come store.ts, importa node:sqlite (tests/architecture.test.ts) e non importa Electron.
import { DatabaseSync } from 'node:sqlite'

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
  private constructor(private readonly db: DatabaseSync) {}

  static open(file: string): MemoryVectorStore {
    const db = new DatabaseSync(file)
    try {
      db.exec('PRAGMA journal_mode = WAL')
      db.exec(
        'CREATE TABLE IF NOT EXISTS memory_vectors (id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, model TEXT NOT NULL, vector BLOB NOT NULL)',
      )
      return new MemoryVectorStore(db)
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

  upsert(rows: MemoryVector[]): void {
    const put = this.db.prepare('INSERT OR REPLACE INTO memory_vectors(id, fingerprint, model, vector) VALUES (?, ?, ?, ?)')
    this.transaction(() => {
      for (const r of rows) put.run(r.id, r.fingerprint, r.model, bytesOf(r.vector))
    })
  }

  delete(ids: readonly string[]): void {
    const del = this.db.prepare('DELETE FROM memory_vectors WHERE id = ?')
    this.transaction(() => {
      for (const id of ids) del.run(id)
    })
  }

  /**
   * Allinea ai ricordi dati: toglie i vettori che non ci sono più e dice quali mancano (nuovi, con un'altra impronta
   * o fatti con un altro modello).
   */
  sync(items: readonly { id: string; fingerprint: string }[], model: string): string[] {
    const have = new Map(
      (this.db.prepare('SELECT id, fingerprint, model FROM memory_vectors').all() as { id: string; fingerprint: string; model: string }[]).map(
        (r) => [r.id, r],
      ),
    )
    const wanted = new Set(items.map((i) => i.id))
    this.delete([...have.keys()].filter((id) => !wanted.has(id)))
    return items.filter((i) => {
      const row = have.get(i.id)
      return !row || row.fingerprint !== i.fingerprint || row.model !== model
    }).map((i) => i.id)
  }

  /** Gli id dei `limit` ricordi più vicini (del modello dato), dal più vicino; `candidates` restringe la scelta. */
  nearest(query: Float32Array, limit: number, model: string, candidates: readonly string[] | null): string[] {
    const rows = this.db.prepare('SELECT id, vector FROM memory_vectors WHERE model = ?').all(model) as { id: string; vector: Uint8Array }[]
    const allowed = candidates ? new Set(candidates) : null
    const scored: { id: string; distance: number }[] = []
    for (const r of rows) {
      if (allowed && !allowed.has(r.id)) continue
      const v = vectorOf(r.vector)
      if (v.length !== query.length) continue
      scored.push({ id: r.id, distance: cosineDistance(query, v) })
    }
    scored.sort((a, b) => a.distance - b.distance || (a.id < b.id ? -1 : 1))
    return scored.slice(0, limit).map((s) => s.id)
  }

  close(): void {
    this.db.close()
  }
}
