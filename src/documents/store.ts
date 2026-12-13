// L'archivio di un progetto: un file SQLite con documenti, brani a due livelli, indice di parole (FTS5) e vettori.
// È l'unico file di src/documents/ che importa node:sqlite (tests/architecture.test.ts). Non importa Electron.
//
// I vettori stanno in una tabella sqlite-vec `vec0` se l'estensione si carica; altrimenti (Windows arm64, certi Mac x64)
// in `chunk_vectors` e la vicinanza si calcola in JS: stesse risposte, più lenta.
import { DatabaseSync } from 'node:sqlite'
import { getLoadablePath } from 'sqlite-vec'
import type { ChildChunk, ParentChunk } from '../shared/documents'
import type { Skip } from './extract'

export interface DocRow {
  id: number
  source: number
  rel: string
  size: number
  mtime: number
  sha256: string
  state: 'ready' | 'pending' | 'skipped'
  reason: Skip | 'ocr-language' | 'ocr-limit' | 'no-codec' | null
  ocrPages: number[]
}

interface RawDoc {
  id: number
  source: number
  rel: string
  size: number
  mtime: number
  sha256: string
  state: DocRow['state']
  reason: DocRow['reason']
  ocr_pages: string
}

const toDocRow = (r: RawDoc): DocRow => ({
  id: r.id,
  source: r.source,
  rel: r.rel,
  size: r.size,
  mtime: r.mtime,
  sha256: r.sha256,
  state: r.state,
  reason: r.reason,
  ocrPages: JSON.parse(r.ocr_pages) as number[],
})

type SourceKind = 'folder' | 'uploads'
interface SourceRow { id: number; kind: SourceKind; path: string; recursive: boolean }

/** Carica sqlite-vec nel database (aperto con allowExtension); poi chiude la porta alle altre estensioni. */
export function loadSqliteVec(db: DatabaseSync): boolean {
  return tryLoadSqliteVec(db).ok
}

/** Come loadSqliteVec, ma dice anche perché non è partita (da registrare quando si ripiega sulla memoria). */
export function tryLoadSqliteVec(db: DatabaseSync): { ok: boolean; error?: string } {
  try {
    // sqlite-vec non sta nel bundle: si risolve dalla cartella node_modules accanto all'asar (o del progetto in sviluppo).
    db.loadExtension(getLoadablePath())
    const version = db.prepare('SELECT vec_version() AS v').get() as { v?: string } | undefined
    if (typeof version?.v !== 'string') return { ok: false, error: 'sqlite-vec non risponde a vec_version()' }
    return { ok: true }
  } catch (error) {
    return { ok: false, error: String((error as Error)?.message ?? error) }
  } finally {
    try {
      db.enableLoadExtension(false)
    } catch {
      /* già chiusa */
    }
  }
}

/** vec0 non risponde a più di 4096 vicini per volta. */
const MAX_K = 4096

const SCHEMA_VERSION = 1

/** vec0 vuole un intero vero come rowid: node:sqlite lega i number come REAL, i BigInt come INTEGER. */
const rowid = (id: number): bigint => BigInt(id)
const bytesOf = (v: Float32Array): Uint8Array => new Uint8Array(v.buffer, v.byteOffset, v.byteLength)
const vectorOf = (blob: Uint8Array): Float32Array => {
  const copy = new Uint8Array(blob.byteLength)
  copy.set(blob)
  return new Float32Array(copy.buffer)
}

/**
 * La condizione SQL che tiene solo i documenti (`d`) delle fonti date: '' senza elenco (tutte), null con un elenco
 * vuoto (nessuna). Gli id sono interi dell'archivio: si scrivono nel testo, senza legarli uno per uno.
 */
function sourceFilter(sources?: readonly number[]): string | null {
  if (sources === undefined) return ''
  const ids = sources.filter((id) => Number.isSafeInteger(id))
  return ids.length === 0 ? null : `AND d.source IN (${ids.join(',')})`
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

export class DocumentStore {
  private constructor(
    private readonly db: DatabaseSync,
    readonly vec: boolean,
    private readonly dims: number,
  ) {}

  static open(
    file: string,
    opts: { model: { id: string; dims: number }; loadVec: (db: DatabaseSync) => boolean },
  ): DocumentStore {
    const { dims } = opts.model
    if (!Number.isInteger(dims) || dims <= 0) throw new Error(`Dimensioni del modello non valide: ${dims}`)
    const db = new DatabaseSync(file, { allowExtension: true })
    try {
      db.exec('PRAGMA journal_mode = WAL')
      db.exec('PRAGMA foreign_keys = ON')
      const vec = opts.loadVec(db)
      DocumentStore.createSchema(db)
      DocumentStore.alignVectors(db, vec, opts.model)
      return new DocumentStore(db, vec, opts.model.dims)
    } catch (error) {
      db.close()
      throw error
    }
  }

  private static createSchema(db: DatabaseSync): void {
    db.exec(`
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sources (
        id INTEGER PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('folder', 'uploads')),
        path TEXT NOT NULL,
        recursive INTEGER NOT NULL DEFAULT 0,
        UNIQUE (kind, path)
      );
      CREATE TABLE IF NOT EXISTS documents (
        id INTEGER PRIMARY KEY,
        source INTEGER NOT NULL REFERENCES sources(id),
        rel TEXT NOT NULL,
        size INTEGER NOT NULL DEFAULT 0,
        mtime INTEGER NOT NULL DEFAULT 0,
        sha256 TEXT NOT NULL DEFAULT '',
        state TEXT NOT NULL CHECK (state IN ('ready', 'pending', 'skipped')),
        reason TEXT,
        ocr_pages TEXT NOT NULL DEFAULT '[]',
        read_at INTEGER,
        UNIQUE (source, rel)
      );
      CREATE TABLE IF NOT EXISTS parents (
        id INTEGER PRIMARY KEY,
        document INTEGER NOT NULL REFERENCES documents(id),
        page INTEGER,
        heading TEXT NOT NULL,
        text TEXT NOT NULL,
        ocr INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS parents_document ON parents(document);
      CREATE TABLE IF NOT EXISTS chunks (
        id INTEGER PRIMARY KEY,
        parent INTEGER NOT NULL REFERENCES parents(id),
        text TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS chunks_parent ON chunks(parent);
      CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
        text, content='chunks', content_rowid='id', tokenize="unicode61 remove_diacritics 2"
      );
    `)
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
  }

  /** Allinea la tabella dei vettori a modello, dimensioni e modalità: se uno cambia, i vettori vecchi si buttano. */
  private static alignVectors(db: DatabaseSync, vec: boolean, model: { id: string; dims: number }): void {
    const meta = new Map(
      (db.prepare('SELECT key, value FROM meta').all() as { key: string; value: string }[]).map((r) => [r.key, r.value]),
    )
    const mode = vec ? 'sqlite-vec' : 'memoria'
    const same = meta.get('model') === model.id && meta.get('dims') === String(model.dims) && meta.get('vec') === mode
    const exists = (name: string) => db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(name) !== undefined
    if (!same) {
      // vec0 si può togliere solo con l'estensione caricata; se non c'è, la tabella resta ma nessuno la usa
      if (exists('chunks_vec') && vec) db.exec('DROP TABLE chunks_vec')
      db.exec('DROP TABLE IF EXISTS chunk_vectors')
    }
    if (vec) {
      if (!exists('chunks_vec'))
        db.exec(`CREATE VIRTUAL TABLE chunks_vec USING vec0(embedding float[${model.dims}] distance_metric=cosine)`)
    } else {
      db.exec('CREATE TABLE IF NOT EXISTS chunk_vectors (chunk INTEGER PRIMARY KEY, embedding BLOB NOT NULL)')
    }
    const set = db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)')
    set.run('model', model.id)
    set.run('dims', String(model.dims))
    set.run('vec', mode)
  }

  private transaction<T>(work: () => T): T {
    this.db.exec('BEGIN')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      // se la transazione è già saltata da sola, il ROLLBACK darebbe un secondo errore e nasconderebbe il primo
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      throw error
    }
  }

  /** Vero finché qualche brano non ha il suo vettore (dopo un cambio di modello o di dimensioni). */
  get needsVectors(): boolean {
    const table = this.vec ? 'chunks_vec' : 'chunk_vectors'
    const column = this.vec ? 'rowid' : 'chunk'
    return this.db.prepare(`SELECT 1 FROM chunks c WHERE c.id NOT IN (SELECT ${column} FROM ${table}) LIMIT 1`).get() !== undefined
  }

  sources(): SourceRow[] {
    const rows = this.db.prepare('SELECT id, kind, path, recursive FROM sources ORDER BY id').all() as {
      id: number
      kind: SourceKind
      path: string
      recursive: number
    }[]
    return rows.map((r) => ({ id: r.id, kind: r.kind, path: r.path, recursive: r.recursive === 1 }))
  }

  /** Allinea le fonti all'elenco dato; i documenti delle fonti tolte spariscono con brani e vettori. */
  setSources(list: { kind: SourceKind; path: string; recursive: boolean }[]): void {
    this.transaction(() => {
      const keep = new Set<number>()
      for (const item of list) {
        const found = this.db.prepare('SELECT id FROM sources WHERE kind = ? AND path = ?').get(item.kind, item.path) as
          | { id: number }
          | undefined
        if (found) {
          this.db.prepare('UPDATE sources SET recursive = ? WHERE id = ?').run(item.recursive ? 1 : 0, found.id)
          keep.add(found.id)
        } else {
          const added = this.db.prepare('INSERT INTO sources(kind, path, recursive) VALUES (?, ?, ?)').run(item.kind, item.path, item.recursive ? 1 : 0)
          keep.add(Number(added.lastInsertRowid))
        }
      }
      for (const { id } of this.db.prepare('SELECT id FROM sources').all() as { id: number }[]) {
        if (keep.has(id)) continue
        for (const doc of this.db.prepare('SELECT id FROM documents WHERE source = ?').all(id) as { id: number }[]) {
          this.dropContent(doc.id)
          this.db.prepare('DELETE FROM documents WHERE id = ?').run(doc.id)
        }
        this.db.prepare('DELETE FROM sources WHERE id = ?').run(id)
      }
    })
  }

  /** Un documento solo, per id (per ricontrollarne lo stato senza rileggere l'elenco intero). */
  document(id: number): DocRow | undefined {
    const row = this.db.prepare('SELECT * FROM documents WHERE id = ?').get(id) as RawDoc | undefined
    return row ? toDocRow(row) : undefined
  }

  /** Il documento di una fonte con quel percorso relativo (con `/`), se c'è. */
  documentAt(source: number, rel: string): DocRow | undefined {
    const row = this.db.prepare('SELECT * FROM documents WHERE source = ? AND rel = ?').get(source, rel) as RawDoc | undefined
    return row ? toDocRow(row) : undefined
  }

  /** Il testo salvato di un documento: i suoi genitori in ordine, separati da una riga vuota. */
  documentText(id: number): string {
    const rows = this.db.prepare('SELECT text FROM parents WHERE document = ? ORDER BY id').all(id) as { text: string }[]
    return rows.map((r) => r.text).join('\n\n')
  }

  documents(source?: number): DocRow[] {
    const rows = (
      source === undefined
        ? this.db.prepare('SELECT * FROM documents ORDER BY id').all()
        : this.db.prepare('SELECT * FROM documents WHERE source = ? ORDER BY id').all(source)
    ) as unknown as RawDoc[]
    return rows.map(toDocRow)
  }

  /** Segna il documento come da leggere (nuovo o cambiato). I brani vecchi si tolgono: un documento a metà non si cerca. */
  markPending(source: number, rel: string, sig: { size: number; mtime: number; sha256: string }): number {
    return this.transaction(() => {
      const found = this.db.prepare('SELECT id FROM documents WHERE source = ? AND rel = ?').get(source, rel) as { id: number } | undefined
      if (found) {
        this.dropContent(found.id)
        this.db
          .prepare("UPDATE documents SET size = ?, mtime = ?, sha256 = ?, state = 'pending', reason = NULL, ocr_pages = '[]', read_at = NULL WHERE id = ?")
          .run(sig.size, sig.mtime, sig.sha256, found.id)
        return found.id
      }
      const added = this.db
        .prepare("INSERT INTO documents(source, rel, size, mtime, sha256, state) VALUES (?, ?, ?, ?, ?, 'pending')")
        .run(source, rel, sig.size, sig.mtime, sig.sha256)
      return Number(added.lastInsertRowid)
    })
  }

  /**
   * Una sola transazione: toglie i brani di prima, mette i nuovi e solo qui il documento diventa pronto.
   * Senza embedder `vectors` è vuoto: i brani si salvano senza vettori (si trovano per parole) e `needsVectors`
   * resta vero finché qualcuno non li rifà. `reason` dice perché un documento pronto è letto solo in parte.
   */
  saveDocument(
    id: number,
    parents: ParentChunk[],
    children: ChildChunk[],
    vectors: Float32Array[],
    ocrPages: number[],
    reason: 'ocr-language' | 'ocr-limit' | null = null,
  ): void {
    if (vectors.length !== 0 && vectors.length !== children.length) {
      throw new Error(`Servono ${children.length} vettori, ce ne sono ${vectors.length}`)
    }
    for (const v of vectors) if (v.length !== this.dims) throw new Error(`Un vettore ha ${v.length} dimensioni, ne servono ${this.dims}`)
    this.transaction(() => {
      this.dropContent(id)
      const parentIds = new Map<number, number>()
      const addParent = this.db.prepare('INSERT INTO parents(document, page, heading, text, ocr) VALUES (?, ?, ?, ?, ?)')
      for (const p of parents) {
        parentIds.set(p.key, Number(addParent.run(id, p.page, p.heading, p.text, p.ocr ? 1 : 0).lastInsertRowid))
      }
      const addChunk = this.db.prepare('INSERT INTO chunks(parent, text) VALUES (?, ?)')
      const addFts = this.db.prepare('INSERT INTO chunks_fts(rowid, text) VALUES (?, ?)')
      children.forEach((c, i) => {
        const parent = parentIds.get(c.parent)
        if (parent === undefined) throw new Error(`Il brano punta a un genitore che non c'è: ${c.parent}`)
        const chunk = Number(addChunk.run(parent, c.text).lastInsertRowid)
        addFts.run(chunk, c.text)
        if (vectors.length) this.putVector(chunk, vectors[i])
      })
      this.db
        .prepare("UPDATE documents SET state = 'ready', reason = ?, ocr_pages = ?, read_at = ? WHERE id = ?")
        .run(reason, JSON.stringify(ocrPages), Date.now(), id)
    })
  }

  /** Aggiorna dimensione, data e impronta senza toccare brani e stato (il contenuto non è cambiato, o sta per essere salvato). */
  setSignature(id: number, sig: { size: number; mtime: number; sha256: string }): void {
    this.db.prepare('UPDATE documents SET size = ?, mtime = ?, sha256 = ? WHERE id = ?').run(sig.size, sig.mtime, sig.sha256, id)
  }

  skip(id: number, reason: DocRow['reason']): void {
    this.transaction(() => {
      this.dropContent(id)
      this.db.prepare("UPDATE documents SET state = 'skipped', reason = ?, ocr_pages = '[]', read_at = ? WHERE id = ?").run(reason, Date.now(), id)
    })
  }

  remove(id: number): void {
    this.transaction(() => {
      this.dropContent(id)
      this.db.prepare('DELETE FROM documents WHERE id = ?').run(id)
    })
  }

  /** Toglie brani, genitori, indice e vettori di un documento (dentro una transazione del chiamante). */
  private dropContent(document: number): void {
    const chunks = this.db
      .prepare('SELECT c.id FROM chunks c JOIN parents p ON p.id = c.parent WHERE p.document = ?')
      .all(document) as { id: number }[]
    this.db
      .prepare("INSERT INTO chunks_fts(chunks_fts, rowid, text) SELECT 'delete', c.id, c.text FROM chunks c JOIN parents p ON p.id = c.parent WHERE p.document = ?")
      .run(document)
    const del = this.db.prepare(this.vec ? 'DELETE FROM chunks_vec WHERE rowid = ?' : 'DELETE FROM chunk_vectors WHERE chunk = ?')
    for (const { id } of chunks) del.run(this.vec ? rowid(id) : id)
    this.db.prepare('DELETE FROM chunks WHERE parent IN (SELECT id FROM parents WHERE document = ?)').run(document)
    this.db.prepare('DELETE FROM parents WHERE document = ?').run(document)
  }

  private putVector(chunk: number, vector: Float32Array): void {
    if (this.vec) {
      this.db.prepare('DELETE FROM chunks_vec WHERE rowid = ?').run(rowid(chunk))
      this.db.prepare('INSERT INTO chunks_vec(rowid, embedding) VALUES (?, ?)').run(rowid(chunk), bytesOf(vector))
    } else {
      this.db.prepare('INSERT OR REPLACE INTO chunk_vectors(chunk, embedding) VALUES (?, ?)').run(chunk, bytesOf(vector))
    }
  }

  /** `query` è già una MATCH di FTS5 (la costruisce ftsQueries). Il rank di bm25: più basso è meglio. */
  keyword(query: string, limit: number, sources?: readonly number[]): { chunk: number; rank: number }[] {
    const within = sourceFilter(sources)
    if (within === null) return []
    const rows = (
      within === ''
        ? this.db.prepare('SELECT rowid AS chunk, rank FROM chunks_fts WHERE chunks_fts MATCH ? ORDER BY rank LIMIT ?')
        : this.db.prepare(
            `SELECT chunks_fts.rowid AS chunk, rank FROM chunks_fts JOIN chunks c ON c.id = chunks_fts.rowid JOIN parents p ON p.id = c.parent
             JOIN documents d ON d.id = p.document WHERE chunks_fts MATCH ? ${within} ORDER BY rank LIMIT ?`,
          )
    ).all(query, limit) as { chunk: number; rank: number }[]
    return rows.map((r) => ({ chunk: Number(r.chunk), rank: r.rank }))
  }

  /** Dei brani dati, solo quelli dei documenti delle fonti date (tutti senza `sources`). */
  private chunksIn(chunks: number[], sources?: readonly number[]): Set<number> {
    const within = sourceFilter(sources)
    if (within === '') return new Set(chunks)
    if (within === null || chunks.length === 0) return new Set()
    const get = this.db.prepare(
      `SELECT 1 FROM chunks c JOIN parents p ON p.id = c.parent JOIN documents d ON d.id = p.document WHERE c.id = ? ${within}`,
    )
    return new Set(chunks.filter((id) => get.get(id) !== undefined))
  }

  /**
   * I brani dei documenti pronti che rispondono a `query` (una MATCH di FTS5), dal migliore, con fonte, percorso
   * relativo, pagina e un breve estratto intorno alle parole trovate. Si leggono uno alla volta: chi chiama si ferma
   * quando ne ha abbastanza.
   */
  *keywordMatches(query: string): Generator<{ source: number; rel: string; page: number | null; text: string }> {
    const rows = this.db
      .prepare(
        `SELECT d.source AS source, d.rel AS rel, p.page AS page, snippet(chunks_fts, 0, '', '', '…', 24) AS text
         FROM chunks_fts JOIN chunks c ON c.id = chunks_fts.rowid JOIN parents p ON p.id = c.parent JOIN documents d ON d.id = p.document
         WHERE chunks_fts MATCH ? AND d.state = 'ready' ORDER BY rank`,
      )
      .iterate(query) as Iterable<{ source: number; rel: string; page: number | null; text: string }>
    for (const r of rows) yield { source: Number(r.source), rel: r.rel, page: r.page === null ? null : Number(r.page), text: r.text }
  }

  /**
   * I brani più vicini per distanza coseno, dal più vicino. Vuoto finché i vettori non sono rifatti dopo un cambio di
   * modello. `known.needsVectors`: chi ha già controllato (una scansione di tutti i brani) lo passa, e non si rifà.
   */
  nearest(
    vector: Float32Array,
    limit: number,
    known?: { needsVectors: boolean },
    sources?: readonly number[],
  ): { chunk: number; distance: number }[] {
    if (vector.length !== this.dims || limit <= 0 || (known ? known.needsVectors : this.needsVectors)) return []
    const within = sourceFilter(sources)
    if (within === null) return []
    if (this.vec) {
      // vec0 non filtra per fonte: si chiedono più vicini, si tengono quelli delle fonti date, e se non bastano si
      // allarga (fino al massimo di vec0). Un brano di un'altra fonte non passa mai.
      const want = Math.floor(limit)
      for (let k = Math.min(want, MAX_K); ; k = Math.min(k * 4, MAX_K)) {
        const rows = this.db
          .prepare('SELECT rowid AS chunk, distance FROM chunks_vec WHERE embedding MATCH ? AND k = ? ORDER BY distance')
          .all(bytesOf(vector), k) as { chunk: number; distance: number }[]
        const all = rows.map((r) => ({ chunk: Number(r.chunk), distance: r.distance }))
        const keep = this.chunksIn(
          all.map((r) => r.chunk),
          sources,
        )
        const found = all.filter((r) => keep.has(r.chunk))
        if (found.length >= want || rows.length < k || k >= MAX_K) return found.slice(0, want)
      }
    }
    const rows = (
      within === ''
        ? this.db.prepare('SELECT chunk, embedding FROM chunk_vectors').all()
        : this.db
            .prepare(
              `SELECT v.chunk AS chunk, v.embedding AS embedding FROM chunk_vectors v JOIN chunks c ON c.id = v.chunk JOIN parents p ON p.id = c.parent
               JOIN documents d ON d.id = p.document WHERE 1 ${within}`,
            )
            .all()
    ) as { chunk: number; embedding: Uint8Array }[]
    return rows
      .map((r) => ({ chunk: Number(r.chunk), distance: cosineDistance(vector, vectorOf(r.embedding)) }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, limit)
  }

  vectorsOf(chunks: number[]): Map<number, Float32Array> {
    const out = new Map<number, Float32Array>()
    const get = this.db.prepare(this.vec ? 'SELECT embedding FROM chunks_vec WHERE rowid = ?' : 'SELECT embedding FROM chunk_vectors WHERE chunk = ?')
    for (const id of chunks) {
      const row = get.get(this.vec ? rowid(id) : id) as { embedding: Uint8Array } | undefined
      if (row) out.set(id, vectorOf(row.embedding))
    }
    return out
  }

  /** Brani senza vettore (dopo un cambio di modello), a gruppi. */
  chunksForRevectoring(limit: number): { id: number; text: string }[] {
    const table = this.vec ? 'chunks_vec' : 'chunk_vectors'
    const column = this.vec ? 'rowid' : 'chunk'
    const rows = this.db
      .prepare(`SELECT c.id, c.text FROM chunks c WHERE c.id NOT IN (SELECT ${column} FROM ${table}) ORDER BY c.id LIMIT ?`)
      .all(limit) as { id: number; text: string }[]
    return rows.map((r) => ({ id: Number(r.id), text: r.text }))
  }

  saveVectors(rows: { id: number; vector: Float32Array }[]): void {
    for (const r of rows) if (r.vector.length !== this.dims) throw new Error(`Un vettore ha ${r.vector.length} dimensioni, ne servono ${this.dims}`)
    this.transaction(() => {
      for (const r of rows) this.putVector(r.id, r.vector)
    })
  }

  /** Per ogni brano il suo genitore (il testo da dare al modello) e il nome del documento. */
  parentsOf(chunks: number[], sources?: readonly number[]): { chunk: number; parent: ParentChunk & { document: string } }[] {
    const within = sourceFilter(sources)
    if (within === null) return []
    const get = this.db.prepare(
      `SELECT p.id, p.page, p.heading, p.text, p.ocr, d.rel FROM chunks c JOIN parents p ON p.id = c.parent JOIN documents d ON d.id = p.document WHERE c.id = ? ${within}`,
    )
    const out: { chunk: number; parent: ParentChunk & { document: string } }[] = []
    for (const chunk of chunks) {
      const r = get.get(chunk) as { id: number; page: number | null; heading: string; text: string; ocr: number; rel: string } | undefined
      if (r) out.push({ chunk, parent: { key: r.id, page: r.page, heading: r.heading, text: r.text, ocr: r.ocr === 1, document: r.rel } })
    }
    return out
  }

  /**
   * I genitori dei documenti pronti, documento per documento (in ordine di nome), finché il testo letto non supera
   * `maxChars`: per passare i documenti interi (Conoscenza in modo 'all') senza caricare tutto l'archivio.
   * `more` dice che ne restavano altri.
   */
  readyParents(
    maxChars: number,
    sources?: readonly number[],
  ): { parents: { document: string; page: number | null; text: string }[]; more: boolean } {
    const parents: { document: string; page: number | null; text: string }[] = []
    const within = sourceFilter(sources)
    if (within === null) return { parents, more: false }
    let total = 0
    const rows = this.db
      .prepare(
        `SELECT d.rel AS document, p.page AS page, p.text AS text FROM parents p JOIN documents d ON d.id = p.document WHERE d.state = 'ready' ${within} ORDER BY d.rel, p.id`,
      )
      .iterate() as Iterable<{ document: string; page: number | null; text: string }>
    for (const row of rows) {
      if (total >= maxChars) return { parents, more: true }
      parents.push({ document: row.document, page: row.page, text: row.text })
      total += row.text.length
    }
    return { parents, more: false }
  }

  close(): void {
    if (this.db.isOpen) this.db.close()
  }
}
