// Il processo dei documenti: riceve i messaggi del principale (src/shared/documents-protocol.ts), tiene aperti gli
// archivi dei progetti con la loro lettura e la loro sorveglianza, risponde alle ricerche. index.ts lo collega alla
// porta di utilityProcess; le prove lo usano direttamente. Niente Electron, niente node:sqlite (passa dall'archivio).
//
// I vettori dei ricordi (memory.*) stanno a parte: `<userData>/memoria-vettori/<projectId>.sqlite`, fuori da
// `documenti/`. Si ricalcolano in pezzi da 16 con una sosta tra l'uno e l'altro, dove passa `memory.nearest`.
//
// Dove stanno le cose: `<userData>/documenti/<projectId>/archivio.sqlite` e, per i caricati, la cartella
// `<userData>/documenti/<projectId>/caricati` (la radice della fonte `uploads`).
//
// Regole:
//  - L'embedder si crea una volta per processo, al primo progetto. Se non si carica lo si annota una volta e si va
//    avanti senza: la lettura salva i brani senza vettori, la ricerca va per parole (`vectors: 'assenti'`).
//  - sqlite-vec: se non si carica lo si annota una volta e l'archivio ripiega sulla vicinanza in memoria.
//  - Il registro porta nomi di file e motivi, mai il contenuto dei file né il testo delle domande.
//  - Un progetto aperto dal principale (project.open) resta aperto, con lettura e sorveglianza, fino a project.close.
//  - Una richiesta (search, status, skipped, rebuild) per un progetto non aperto apre il suo archivio, se c'è, solo
//    per cercare: con le fonti salvate dall'ultimo project.open, senza sorveglianza né confronto con le cartelle. Se
//    l'archivio non c'è risponde `not-available` (il principale dirà «documenti non disponibili»). Questi archivi si
//    chiudono dopo 10 minuti senza uso, ma non mentre leggono (allora si rimanda di altri 10 minuti). `status`
//    non conta come uso: un'interfaccia che chiede lo stato ogni tanto non deve tenere aperto un archivio per sempre.
//  - Una ricerca passa da `indexer.yieldTo`: va davanti alla lettura, che si ferma al prossimo punto di sosta.
//  - Una ricerca guarda solo le fonti le cui radici il principale manda in `roots` (la copia approvata
//    dell'esecuzione): le fonti salvate nell'archivio da un'apertura più recente non entrano.
//  - documentText e keywordIn (gli strumenti dei file dell'agente) riconoscono un percorso assoluto solo se sta in una
//    fonte salvata nell'archivio, con il percorso com'è stato dato in project.open (o nella cartella dei caricati).
import { existsSync, mkdirSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { ftsQueries } from '../shared/documents'
import {
  parseToDocuments,
  type DocumentSource,
  type DocumentsHello,
  type FromDocuments,
  type ToDocuments,
} from '../shared/documents-protocol'
import { isInsideFolder } from '../shared/paths'
import { createEmbedder, EMBEDDER_MODEL, type Embedder } from './embedder'
import { extract as realExtract, kindOf } from './extract'
import { createIndexer, MAX_BYTES, type Indexer, type IndexerDeps, type LogLevel } from './indexer'
import { MemoryVectorStore } from './memory-store'
import { createOcr, type Ocr } from './ocr'
import { searchProject, vectorsMode } from './search'
import { DocumentStore, tryLoadSqliteVec } from './store'
import { watchSources, type SourceWatcher, type WatchFn } from './watch'

/** Dopo quanto un archivio aperto solo per cercare si chiude, senza uso. */
export const IDLE_MS = 10 * 60_000
const MODEL_DIR = ['modelli', 'multilingual-e5-small']
const MAX_LOG = 4000

/** Il database di un archivio, senza importare node:sqlite fuori da store.ts (tests/architecture.test.ts). */
type Database = Parameters<typeof tryLoadSqliteVec>[0]

export interface DocumentsServiceDeps {
  send(message: FromDocuments): void
  /** Predefinito: l'embedder vero, dal modello in `<resources>/modelli`. */
  createEmbedder?(modelDir: string): Promise<Embedder>
  /** Predefinito: l'aiutante OCR del sistema, da `<resources>/ocr`. */
  createOcr?(resources: string): Ocr
  extract?: IndexerDeps['extract']
  /** Il modello con cui aprire gli archivi quando l'embedder manca. Predefinito: quello del pacchetto. */
  model?: { id: string; dims: number }
  loadVec?(db: Database): { ok: boolean; error?: string }
  clock?: IndexerDeps['clock']
  watch?: WatchFn
  idleMs?: number
}

export interface DocumentsService {
  handle(raw: unknown): Promise<void>
  /** I progetti con l'archivio aperto adesso (per le prove). */
  openProjects(): string[]
  /** Chiude archivi, letture, sorveglianze e OCR. */
  close(): Promise<void>
}

interface Project {
  store: DocumentStore
  indexer: Indexer
  watcher: SourceWatcher | null
  /** Aperto dal principale (lettura e sorveglianza) o solo per cercare. */
  full: boolean
  sources: string
  idle: ReturnType<typeof setTimeout> | null
  /** «Rileggi tutto» in corso, fino alla fine della lettura che ha messo in coda. */
  rebuilding: boolean
}

class RequestError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

const messageOf = (error: unknown) => String((error as Error)?.message ?? error)

export function createDocumentsService(deps: DocumentsServiceDeps): DocumentsService {
  const clock = deps.clock ?? { now: Date.now, setTimeout, clearTimeout }
  const extract = deps.extract ?? realExtract
  const idleMs = deps.idleMs ?? IDLE_MS
  let config: DocumentsHello | null = null
  let embedder: Promise<Embedder | null> | null = null
  let ocr: Ocr | null = null
  let vecLogged = false
  let closed = false

  /** Progetti aperti (o in apertura). */
  const projects = new Map<string, Promise<Project>>()
  /** Progetti aperti dal principale, con le loro fonti. */
  const wanted = new Map<string, DocumentSource[]>()
  const paused = new Set<string>()

  // I vettori dei ricordi. Gli archivi si aprono al primo uso e restano aperti fino alla chiusura del processo.
  const memoryStores = new Map<string, MemoryVectorStore>()
  /** Una sola rifacitura di vettori alla volta, in coda. */
  let memoryChain: Promise<unknown> = Promise.resolve()
  /** Domande `memory.nearest` in corso: i pezzi di rifacitura le lasciano passare. */
  let nearestWaiting = 0
  const MEMORY_BATCH = 16
  /** Gli id visti da `memory.sync` dal blocco di inizio, per progetto. */
  const memorySeen = new Map<string, Set<string>>()

  const log = (level: LogLevel, text: string) => deps.send({ type: 'log', level, text: text.slice(0, MAX_LOG) })

  function ready(): DocumentsHello {
    if (!config) throw new RequestError('not-ready', 'Manca hello.')
    return config
  }

  function getEmbedder(): Promise<Embedder | null> {
    if (!embedder) {
      const modelDir = join(ready().resources, ...MODEL_DIR)
      const create = deps.createEmbedder ?? ((dir: string) => createEmbedder({ modelDir: dir }))
      embedder = create(modelDir).catch((error: unknown) => {
        log('warn', `documenti: ricerca per significato non disponibile, solo per parole: ${messageOf(error)}`)
        return null
      })
    }
    return embedder
  }

  function getOcr(): Ocr {
    if (!ocr) {
      const resources = ready().resources
      ocr = deps.createOcr ? deps.createOcr(resources) : createOcr({ platform: process.platform, resources })
    }
    return ocr
  }

  function loadVec(db: Database): boolean {
    const result = (deps.loadVec ?? tryLoadSqliteVec)(db)
    if (!result.ok && !vecLogged) {
      vecLogged = true
      log('warn', `documenti: sqlite-vec non si carica, la vicinanza si calcola in memoria: ${result.error ?? 'motivo sconosciuto'}`)
    }
    return result.ok
  }

  const folderOf = (projectId: string) => join(ready().userData, 'documenti', projectId)
  const archiveOf = (projectId: string) => join(folderOf(projectId), 'archivio.sqlite')
  const uploadsOf = (projectId: string) => join(folderOf(projectId), 'caricati')

  function scheduleIdle(projectId: string, project: Project): void {
    if (project.full) return
    // Un timer vero, non l'orologio della lettura: questo conta minuti di calma, non file fermi.
    if (project.idle) clearTimeout(project.idle)
    project.idle = setTimeout(() => {
      project.idle = null
      // Mentre una lettura gira davvero (un documento in corso, o «Rileggi tutto» non finito) non si chiude: si
      // riprova più tardi. Le righe in attesa da sole non bastano: un archivio aperto solo per cercare non le legge
      // (niente sync), e terrebbero aperto l'archivio per sempre. In pausa non legge, e si chiude.
      const s = project.indexer.status()
      if (!s.paused && (s.current !== null || project.rebuilding)) return scheduleIdle(projectId, project)
      void closeProject(projectId)
    }, idleMs)
    ;(project.idle as unknown as { unref?: () => void })?.unref?.()
  }

  async function openProject(projectId: string, full: boolean): Promise<Project> {
    const file = archiveOf(projectId)
    if (!full && !existsSync(file)) throw new RequestError('not-available', 'Questo progetto non ha ancora un archivio dei documenti.')
    const uploads = uploadsOf(projectId)
    mkdirSync(full ? uploads : folderOf(projectId), { recursive: true })
    const emb = await getEmbedder()
    const store = DocumentStore.open(file, { model: emb?.model ?? deps.model ?? EMBEDDER_MODEL, loadVec })
    try {
      const sources = wanted.get(projectId) ?? []
      if (full) {
        store.setSources(sources.map((s) => (s.kind === 'uploads' ? { kind: 'uploads' as const, path: '', recursive: false } : s)))
      }
      const roots = new Map(store.sources().map((s) => [s.id, s.kind === 'uploads' ? uploads : s.path]))
      const indexer = createIndexer({
        store,
        extract,
        ocr: getOcr(),
        embedder: emb,
        roots: (id) => roots.get(id) ?? uploads,
        clock,
        onStatus: (status) => {
          if (!closed) deps.send({ type: 'status.changed', projectId, status: { ...status, vectors: vectorsMode(emb !== null, status.needsVectors, store.vec) } })
        },
        onLog: log,
        // La cartella dei dati di Arnia (l'archivio stesso, i caricati degli altri progetti) non è mai una fonte.
        exclude: [ready().userData],
      })
      if (paused.has(projectId)) indexer.pause()
      let watcher: SourceWatcher | null = null
      if (full) {
        watcher = watchSources({
          roots: [...new Set(roots.values())],
          onChange: () => void indexer.sync(),
          watch: deps.watch,
          exclude: [ready().userData],
        })
        void indexer.sync()
      }
      const project: Project = { store, indexer, watcher, full, sources: JSON.stringify(sources), idle: null, rebuilding: false }
      scheduleIdle(projectId, project)
      return project
    } catch (error) {
      store.close()
      throw error
    }
  }

  async function closeProject(projectId: string): Promise<void> {
    const pending = projects.get(projectId)
    if (!pending) return
    projects.delete(projectId)
    let project: Project
    try {
      project = await pending
    } catch {
      return
    }
    if (project.idle) clearTimeout(project.idle)
    project.watcher?.close()
    await project.indexer.close()
    project.store.close()
  }

  /** L'archivio del progetto, aperto se serve. `use`: la richiesta conta come uso (rimanda la chiusura). */
  async function ensure(projectId: string, use: boolean): Promise<Project> {
    let pending = projects.get(projectId)
    let fresh = false
    if (!pending) {
      fresh = true
      pending = openProject(projectId, wanted.has(projectId))
      projects.set(projectId, pending)
      pending.catch(() => {
        if (projects.get(projectId) === pending) projects.delete(projectId)
      })
    }
    const project = await pending
    if (use && !fresh) scheduleIdle(projectId, project)
    return project
  }

  /**
   * Il testo di un documento (estrazione e OCR delle pagine senza testo, fino a `maxOcrPages`); null se non si legge.
   * `unread`: le pagine da leggere con l'OCR rimaste oltre il limite.
   */
  async function extractText(path: string, maxOcrPages: number, signal: AbortSignal): Promise<{ text: string | null; unread: number }> {
    const stopped = () => new RequestError('aborted', 'Estrazione annullata da chi l\'aveva chiesta.')
    const got = await extract(path, { maxBytes: MAX_BYTES })
    if (signal.aborted) throw stopped()
    if (!got.ok) return { text: null, unread: 0 }
    const pages = got.pages.map((p) => ({ ...p }))
    const todo = got.ocrPages.slice(0, maxOcrPages)
    if (todo.length > 0) {
      const image = kindOf(path) === 'image'
      try {
        for (const read of await getOcr().read(path, image ? null : todo, signal)) {
          const target = read.page === null ? pages[0] : pages.find((p) => p.page === read.page)
          if (target && read.text.trim()) target.text = read.text
        }
      } catch (error) {
        if (signal.aborted) throw stopped()
        // Senza OCR si tiene il testo che c'è.
        log('warn', `documenti: OCR non riuscito durante un'estrazione: ${messageOf(error)}`)
      }
    }
    const text = pages
      .map((p) => p.text.trim())
      .filter(Boolean)
      .join('\n\n')
    return { text: text || null, unread: got.ocrPages.length - todo.length }
  }

  /** Le radici delle fonti salvate nell'archivio: la cartella com'è stata data, o quella dei caricati. */
  const rootsOf = (projectId: string, project: Project) =>
    project.store.sources().map((s) => ({ id: s.id, root: s.kind === 'uploads' ? uploadsOf(projectId) : s.path }))

  /** Il percorso relativo (con `/`) di `path` dentro `root`; null se non ci sta o è la radice stessa. */
  function relOf(root: string, path: string): string | null {
    if (!isInsideFolder(root, path)) return null
    const rel = relative(root, path)
    if (!rel || rel.startsWith('..')) return null
    return rel.split(sep).join('/')
  }

  async function documentText(projectId: string, path: string): Promise<string | null> {
    const project = await ensure(projectId, true)
    for (const { id, root } of rootsOf(projectId, project)) {
      const rel = relOf(root, path)
      if (rel === null) continue
      const doc = project.store.documentAt(id, rel)
      if (doc?.state !== 'ready') return null
      return project.store.documentText(doc.id) || null
    }
    return null
  }

  /** Quante righe di FTS guardare al massimo per keywordIn, prima di fermarsi. */
  const KEYWORD_SCAN = 5000

  async function keywordIn(projectId: string, query: string, pathPrefix: string, limit: number) {
    const project = await ensure(projectId, true)
    const match = ftsQueries(query).phrase
    // Per fonte: il percorso relativo sotto cui cercare ('' per tutta la fonte).
    const under = new Map<number, { root: string; rel: string }>()
    for (const { id, root } of rootsOf(projectId, project)) {
      if (isInsideFolder(root, pathPrefix)) under.set(id, { root, rel: relOf(root, pathPrefix) ?? '' })
      else if (isInsideFolder(pathPrefix, root)) under.set(id, { root, rel: '' })
    }
    const found: { path: string; page: number | null; text: string }[] = []
    if (!match || under.size === 0) return found
    return project.indexer.yieldTo(async () => {
      let seen = 0
      for (const row of project.store.keywordMatches(match)) {
        if (found.length >= limit || ++seen > KEYWORD_SCAN) break
        const place = under.get(row.source)
        if (!place || (place.rel && row.rel !== place.rel && !row.rel.startsWith(`${place.rel}/`))) continue
        const kind = kindOf(row.rel)
        if (kind !== 'pdf' && kind !== 'docx') continue
        found.push({ path: join(place.root, ...row.rel.split('/')), page: row.page, text: row.text })
      }
      return found
    })
  }

  async function memoryStore(projectId: string): Promise<MemoryVectorStore> {
    let store = memoryStores.get(projectId)
    if (!store) {
      const dims = ((await getEmbedder())?.model ?? deps.model ?? EMBEDDER_MODEL).dims
      // Un'altra richiesta può aver aperto l'archivio mentre si aspettava l'embedder.
      store = memoryStores.get(projectId)
      if (!store) {
        const folder = join(ready().userData, 'memoria-vettori')
        mkdirSync(folder, { recursive: true })
        store = MemoryVectorStore.open(join(folder, `${projectId}.sqlite`), { dims, loadVec })
        memoryStores.set(projectId, store)
      }
    }
    return store
  }

  /** Rifà i vettori di questi ricordi a pezzi, dopo le domande in attesa. Senza embedder non si può: `failed`. */
  function memoryUpsert(projectId: string, items: { id: string; text: string; fingerprint: string }[]): Promise<void> {
    // Un ricordo scritto mentre un allineamento è in corso conta come visto: la sua fine non deve toglierlo.
    const seen = memorySeen.get(projectId)
    if (seen) for (const item of items) seen.add(item.id)
    const run = async () => {
      const emb = await getEmbedder()
      if (!emb) throw new RequestError('no-embedder', 'Il modello per i vettori non è disponibile.')
      const store = await memoryStore(projectId)
      for (let i = 0; i < items.length; i += MEMORY_BATCH) {
        while (nearestWaiting > 0) await new Promise((resolve) => setImmediate(resolve))
        const part = items.slice(i, i + MEMORY_BATCH)
        const vectors = await emb.passages(part.map((p) => p.text))
        store.upsert(part.map((p, n) => ({ id: p.id, fingerprint: p.fingerprint, model: emb.model.id, vector: vectors[n] })))
      }
    }
    const next = memoryChain.then(run, run)
    memoryChain = next.catch(() => undefined)
    return next
  }

  async function memoryNearest(projectId: string, question: string, limit: number, candidates: string[] | null) {
    const emb = await getEmbedder()
    if (!emb) return { items: [] as { id: string; fingerprint: string }[], vectors: 'assenti' as const }
    nearestWaiting++
    try {
      const query = await emb.query(question)
      const store = await memoryStore(projectId)
      return { items: store.nearest(query, limit, emb.model.id, candidates), vectors: store.vec ? ('sqlite-vec' as const) : ('memoria' as const) }
    } finally {
      nearestWaiting--
    }
  }

  async function shutdown(): Promise<void> {
    closed = true
    await memoryChain
    for (const store of memoryStores.values()) store.close()
    memoryStores.clear()
    await Promise.all([...projects.keys()].map((id) => closeProject(id)))
    ocr?.close()
    ocr = null
  }

  /** Le estrazioni in corso, per numero di richiesta: `cancel` le ferma. */
  const extracting = new Map<number, AbortController>()

  async function dispatch(message: ToDocuments): Promise<unknown> {
    if (message.type === 'hello') {
      config = { userData: message.userData, resources: message.resources, lang: message.lang }
      return { ok: true }
    }
    if (message.type === 'shutdown') {
      await shutdown()
      return {}
    }
    ready()
    if (closed) throw new RequestError('documents-stopped', 'Il processo dei documenti si sta chiudendo.')
    switch (message.type) {
      case 'project.open': {
        const { projectId, sources } = message
        const current = projects.get(projectId)
        wanted.set(projectId, sources)
        if (current) {
          const project = await current.catch(() => null)
          // Già aperto con le stesse fonti: basta un confronto con le cartelle.
          if (project?.full && project.sources === JSON.stringify(sources)) {
            void project.indexer.sync()
            return {}
          }
          await closeProject(projectId)
        }
        await ensure(projectId, true)
        return {}
      }
      case 'project.close':
        wanted.delete(message.projectId)
        paused.delete(message.projectId)
        await closeProject(message.projectId)
        return {}
      case 'search': {
        const project = await ensure(message.projectId, true)
        const emb = await getEmbedder()
        const { query, mode, maxChars } = message
        // Solo le fonti date dal principale: l'archivio può avere cartelle collegate dopo il consenso.
        const allowed = new Set(message.roots.map((root) => resolve(root)))
        const sources = rootsOf(message.projectId, project)
          .filter((s) => allowed.has(resolve(s.root)))
          .map((s) => s.id)
        return project.indexer.yieldTo(() =>
          searchProject({ store: project.store, embedder: emb, status: () => project.indexer.status() }, { query, mode, maxChars, sources, lang: config?.lang }),
        )
      }
      case 'status': {
        const project = await ensure(message.projectId, false)
        const status = project.indexer.status()
        return { ...status, vectors: vectorsMode((await getEmbedder()) !== null, status.needsVectors, project.store.vec) }
      }
      case 'skipped':
        return (await ensure(message.projectId, true)).indexer.skipped()
      case 'pause': {
        paused.add(message.projectId)
        const project = await projects.get(message.projectId)?.catch(() => null)
        project?.indexer.pause()
        return {}
      }
      case 'resume': {
        paused.delete(message.projectId)
        const project = await projects.get(message.projectId)?.catch(() => null)
        project?.indexer.resume()
        return {}
      }
      case 'rebuild': {
        const project = await ensure(message.projectId, true)
        // Rileggere può durare: si risponde subito, gli stati diranno come va.
        project.rebuilding = true
        project.indexer
          .rebuild()
          .then(() => project.indexer.idle())
          .catch((error: unknown) => log('error', `documenti: «Rileggi tutto» non riuscito: ${messageOf(error)}`))
          .finally(() => (project.rebuilding = false))
        return {}
      }
      case 'extract': {
        const controller = new AbortController()
        extracting.set(message.id, controller)
        try {
          return await extractText(message.path, message.maxOcrPages, controller.signal)
        } finally {
          extracting.delete(message.id)
        }
      }
      case 'memory.upsert':
        await memoryUpsert(message.projectId, message.items)
        return {}
      case 'memory.delete': {
        // In fila come il resto: dopo un memory.drop non deve riaprire l'archivio chiuso.
        const remove = async () => {
          for (const id of message.ids) memorySeen.get(message.projectId)?.delete(id)
          ;(await memoryStore(message.projectId)).delete(message.ids)
        }
        const next = memoryChain.then(remove, remove)
        memoryChain = next.catch(() => undefined)
        await next
        return {}
      }
      case 'memory.drop': {
        // In fila con gli aggiornamenti in corso: nessuno deve riaprire l'archivio subito dopo.
        const run = async () => {
          memorySeen.delete(message.projectId)
          memoryStores.get(message.projectId)?.close()
          memoryStores.delete(message.projectId)
        }
        const dropped = memoryChain.then(run, run)
        memoryChain = dropped.catch(() => undefined)
        await dropped
        return {}
      }
      case 'memory.sync': {
        const { projectId } = message
        if (message.start) memorySeen.set(projectId, new Set())
        const seen = memorySeen.get(projectId)
        if (!seen) throw new RequestError('sync-not-started', 'Un blocco di memory.sync senza il blocco di inizio.')
        for (const item of message.items) seen.add(item.id)
        const store = await memoryStore(projectId)
        // Senza modello non si sa con quale confrontare: tutto manca.
        const emb = await getEmbedder()
        const missing = store.missing(message.items, emb?.model.id ?? '')
        if (message.end) {
          store.deleteExcept(seen, emb?.model.id ?? null)
          memorySeen.delete(projectId)
        }
        return { missing }
      }
      case 'memory.nearest':
        return memoryNearest(message.projectId, message.question, message.limit, message.candidates)
      case 'cancel':
        extracting.get(message.re)?.abort()
        return {}
      case 'documentText':
        return documentText(message.projectId, message.path)
      case 'keywordIn':
        return keywordIn(message.projectId, message.query, message.pathPrefix, message.limit)
    }
  }

  return {
    async handle(raw) {
      const parsed = parseToDocuments(raw)
      if (!parsed.ok) {
        const re = (raw as { id?: unknown } | null)?.id
        log('warn', `documenti: richiesta non valida dal principale: ${parsed.error}`)
        if (typeof re === 'number' && Number.isInteger(re) && re >= 0) {
          deps.send({ type: 'reply', re, ok: false, code: 'bad-message', message: parsed.error.slice(0, MAX_LOG) })
        }
        return
      }
      const message = parsed.message
      try {
        const body = await dispatch(message)
        deps.send({ type: 'reply', re: message.id, ok: true, body })
      } catch (error) {
        const code = error instanceof RequestError ? error.code : 'failed'
        deps.send({ type: 'reply', re: message.id, ok: false, code, message: messageOf(error).slice(0, MAX_LOG) })
      }
    },
    openProjects: () => [...projects.keys()],
    close: shutdown,
  }
}
