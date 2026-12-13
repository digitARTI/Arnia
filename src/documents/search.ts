// La ricerca nei documenti di un progetto: per parole (FTS5) e per significato (vettori e5), fuse per posizione.
// Gira nel processo dei documenti, dentro `indexer.yieldTo` (passa davanti alla lettura). Niente Electron, niente
// node:sqlite: tutto passa dall'archivio.
//
// Il percorso:
//  1. `ftsQueries` dà la frase intera e le parole che contano: prima la frase, poi le parole, 50 brani in tutto.
//  2. Il vettore della domanda (`E5.query`, lo mette l'embedder) dà i 50 brani più vicini. I brani trovati solo per
//     parole ricevono la loro distanza da `vectorsOf`: così l'ordine per significato li comprende tutti.
//  3. `fuse` con `keywordWeight`; poi al posto di ogni brano il suo genitore (il testo intero della sezione), senza
//     doppioni, finché il testo sta in `maxChars`. Ogni genitore comincia con `[<documento>, pagina <n>]` (`page` con Arnia in inglese).
// Senza embedder, o con un archivio a cui mancano vettori (`needsVectors`), solo parole: `vectors: 'assenti'`.
// `needsVectors` si legge dallo stato della lettura (indexer.status lo calcola già): è una scansione di tutti i
// brani, e non si rifà né qui né in `nearest`.
import { ftsQueries, fuse, keywordWeight } from '../shared/documents'
import { select, wrapDocument, type Doc, type KnowledgeResult } from '../shared/knowledge'
import type { Embedder } from './embedder'
import type { IndexStatus } from './indexer'
import type { DocumentStore } from './store'

/** Brani da prendere per ciascuna delle due ricerche. */
const CANDIDATES = 50
/** Quanti nomi di documenti saltati riferire (come la Conoscenza di oggi). */
const MAX_NAMES = 10

export interface SearchDeps {
  store: DocumentStore
  /** null se il modello non si carica: si cerca solo per parole. */
  embedder: Embedder | null
  /** Lo stato della lettura, calcolato adesso (indexer.status): ne servono `reading`, `ready` e `needsVectors`. */
  status(): IndexStatus
}

export interface SearchRequest {
  query: string
  mode: 'search' | 'all'
  maxChars: number
  /**
   * Le fonti dell'archivio in cui cercare (id di `store.sources()`): quelle consentite all'esecuzione. Senza, tutte.
   * Un documento di un'altra fonte non entra nel testo, nei nomi, né nei conteggi.
   */
  sources?: readonly number[]
  /** La lingua di Arnia: l'etichetta di pagina si scrive in quella («pagina», «page»). Senza, italiano. */
  lang?: 'it' | 'en'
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

const PAGE_WORD = { it: 'pagina', en: 'page' } as const
const labelIn = (lang: 'it' | 'en' | undefined) => (document: string, page: number | null) =>
  page === null ? `[${document}]` : `[${document}, ${PAGE_WORD[lang ?? 'it']} ${page}]`

/** Ciò che il risultato dice dell'archivio, uguale nei due modi. */
function about(store: DocumentStore, status: IndexStatus, vectors: KnowledgeResult['vectors'], sources?: readonly number[]) {
  const tooLarge: string[] = []
  const notText: string[] = []
  const unread: { name: string; reason: string; partial?: true }[] = []
  const allowed = sources ? new Set(sources) : null
  let ready = 0
  let reading = 0
  for (const d of store.documents()) {
    if (allowed && !allowed.has(d.source)) continue
    if (d.state === 'ready') ready++
    if (d.state === 'pending') reading++
    if (d.state === 'ready' && d.reason !== null) unread.push({ name: d.rel, reason: d.reason, partial: true })
    if (d.state !== 'skipped') continue
    if (d.reason === 'too-large') tooLarge.push(d.rel)
    else if (d.reason === 'unsupported') notText.push(d.rel)
    else unread.push({ name: d.rel, reason: d.reason ?? 'unreadable' })
  }
  return {
    files: allowed ? ready : status.ready,
    tooLarge: tooLarge.slice(0, MAX_NAMES),
    tooLargeCount: tooLarge.length,
    notText: notText.slice(0, MAX_NAMES),
    notTextCount: notText.length,
    truncated: status.truncated,
    reading: allowed ? reading : status.reading,
    vectors,
    unread: unread.slice(0, MAX_NAMES),
    unreadCount: unread.length,
  }
}

/** Tutti i documenti finché ci stanno, come la Conoscenza di oggi in modo 'all'. */
function everything(
  store: DocumentStore,
  maxChars: number,
  sources: readonly number[] | undefined,
  label: ReturnType<typeof labelIn>,
): Pick<KnowledgeResult, 'text' | 'passages' | 'used' | 'cut'> {
  const { parents, more } = store.readyParents(maxChars, sources)
  const docs = new Map<string, string[]>()
  for (const p of parents) docs.set(p.document, [...(docs.get(p.document) ?? []), `${label(p.document, p.page)}\n${p.text}`])
  const list: Doc[] = [...docs].map(([name, texts]) => ({ name, text: texts.join('\n\n') }))
  const picked = select(list, '', 'all', maxChars)
  return { ...picked, cut: picked.cut || more }
}

/** Come si cerca per significato: con sqlite-vec, in memoria (più lento) o per nulla (solo parole). */
export function vectorsMode(hasEmbedder: boolean, needsVectors: boolean, vec: boolean): NonNullable<KnowledgeResult['vectors']> {
  if (!hasEmbedder || needsVectors) return 'assenti'
  return vec ? 'sqlite-vec' : 'memoria'
}

export async function searchProject(deps: SearchDeps, req: SearchRequest): Promise<KnowledgeResult> {
  const { store, embedder } = deps
  const status = deps.status()
  const vectors = vectorsMode(embedder !== null, status.needsVectors, store.vec)
  const semantic = vectors !== 'assenti'
  const { sources } = req
  const label = labelIn(req.lang)
  if (req.mode === 'all') return { ...everything(store, req.maxChars, sources, label), ...about(store, status, vectors, sources) }

  // 1. Parole: prima la frase intera, poi le parole che contano.
  const q = ftsQueries(req.query)
  const byWords: number[] = []
  let phraseHit = false
  if (q.phrase) {
    const hits = store.keyword(q.phrase, CANDIDATES, sources)
    phraseHit = hits.length > 0
    for (const h of hits) byWords.push(h.chunk)
  }
  if (q.any && byWords.length < CANDIDATES) {
    for (const h of store.keyword(q.any, CANDIDATES, sources)) {
      if (byWords.length >= CANDIDATES) break
      if (!byWords.includes(h.chunk)) byWords.push(h.chunk)
    }
  }

  // 2. Significato: i più vicini, più i brani trovati solo per parole con la loro distanza.
  let byMeaning: number[] = []
  if (semantic && embedder) {
    const vector = await embedder.query(req.query)
    const near = store.nearest(vector, CANDIDATES, { needsVectors: false }, sources)
    const seen = new Set(near.map((n) => n.chunk))
    const onlyWords = byWords.filter((id) => !seen.has(id))
    const extra = [...store.vectorsOf(onlyWords)].map(([chunk, v]) => ({ chunk, distance: cosineDistance(vector, v) }))
    byMeaning = [...near, ...extra].sort((a, b) => a.distance - b.distance).map((n) => n.chunk)
  }

  // 3. Fusione e genitori.
  const order = fuse(byWords, byMeaning, { keywordWeight: keywordWeight(req.query, phraseHit) })
  const blocks: string[] = []
  const used: string[] = []
  const given = new Set<number>()
  let length = 0
  let cut = false
  for (const { parent } of store.parentsOf(order, sources)) {
    if (given.has(parent.key)) continue
    const separator = blocks.length > 0 ? 2 : 0
    let block = wrapDocument(parent.document, `${label(parent.document, parent.page)}\n${parent.text}`)
    if (length + separator + block.length > req.maxChars) {
      cut = true
      // Il primo genitore si accorcia pur di dare qualcosa; gli altri, se non ci stanno, restano fuori.
      if (blocks.length > 0) break
      const room = req.maxChars - wrapDocument(parent.document, '').length
      if (room <= 0) break
      block = wrapDocument(parent.document, `${label(parent.document, parent.page)}\n${parent.text}`.slice(0, room))
    }
    given.add(parent.key)
    blocks.push(block)
    length += separator + block.length
    if (!used.includes(parent.document)) used.push(parent.document)
    if (cut) break
  }
  return { text: blocks.join('\n\n'), passages: blocks.length, used, cut, ...about(store, status, vectors, sources) }
}
