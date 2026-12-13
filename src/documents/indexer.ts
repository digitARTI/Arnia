// La lettura delle fonti di un progetto: cammina nelle cartelle collegate e in quella dei caricati, legge ogni
// documento una volta (estrazione → OCR delle pagine senza testo → brani → vettori → archivio) e tiene l'archivio
// allineato ai file. Gira nel processo dei documenti: niente Electron, niente node:sqlite (passa dall'archivio).
//
// Regole:
//  - Un documento alla volta. Tra due pagine di OCR e tra due gruppi di vettori c'è un «punto di sosta»: lì si ferma
//    la pausa e passano le domande (`yieldTo`); mai a metà di una pagina.
//  - Un file si legge solo se resta uguale (dimensione e data) per 2 s, come nell'automazione su cartella. La firma
//    (dimensione, data, sha256) presa prima della lettura si confronta con quella di dopo: se è cambiata il documento
//    resta in coda e si rilegge, così un PDF scritto a metà da uno scanner non entra a metà nell'archivio.
//  - Prima si guardano dimensione e data, che costano poco; se sono cambiate si calcola lo sha256 e si rilegge solo se
//    è diverso (molti programmi cambiano la data senza cambiare il contenuto).
//  - Si saltano del tutto i nomi nascosti (col punto), `node_modules`, i file di blocco di Office (`~$…`) e i
//    collegamenti simbolici (lstat: non si seguono mai). Ogni altro file conta: quelli in un formato che non si legge
//    finiscono tra i non letti come `unsupported`, con il nome, e rientrano nel limite di documenti. Limiti: documenti, profondità, pagine con OCR; `truncated` dice che un
//    limite ha fermato il cammino.
//  - Senza embedder (modello mancante) i documenti si salvano con i brani e senza vettori: la ricerca per parole
//    funziona; quando un embedder c'è e all'archivio mancano vettori, si rifanno solo quelli.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chunkDocument, DOCUMENT_MAX_BYTES, type PageText } from '../shared/documents'
import { isInsideFolder } from '../shared/paths'
import { EmbedderUnavailableError, type Embedder } from './embedder'
import { kindOf, type extract as extractFn } from './extract'
import { OcrError, type Ocr } from './ocr'
import type { DocRow, DocumentStore } from './store'

export interface IndexStatus {
  ready: number
  reading: number
  skipped: number
  /** Dei pronti, quelli letti solo in parte (ocr-limit, ocr-language): stanno anche nell'elenco dei non letti. */
  partial?: number
  total: number
  paused: boolean
  needsVectors: boolean
  current: string | null
  truncated: boolean
  /** L'OCR del sistema non risponde: le pagine scansionate restano senza testo. */
  ocrUnavailable: boolean
  /** Come si cerca per significato: non lo sa l'indicizzatore, lo aggiunge il servizio (vectorsMode). */
  vectors?: 'sqlite-vec' | 'memoria' | 'assenti'
}

export interface IndexLimits {
  docs: number
  depth: number
  ocrPagesPerDoc: number
}

export const DEFAULT_LIMITS: IndexLimits = { docs: 20_000, depth: 12, ocrPagesPerDoc: 300 }

/** Dimensioni massime per tipo: oltre, il documento è `too-large` senza nemmeno calcolarne l'impronta. */
export const MAX_BYTES: Record<'text' | 'pdf' | 'docx' | 'image', number> = { ...DOCUMENT_MAX_BYTES }

/** Quanto un file deve restare fermo prima di leggerlo. */
export const STABLE_MS = 2000
/** Al massimo uno stato ogni tanto (più quello finale). */
export const STATUS_MS = 1000
/** Brani per gruppo di vettori: tra un gruppo e l'altro c'è un punto di sosta. */
const BATCH = 16

export interface Indexer {
  status(): IndexStatus
  /** I documenti non letti, o letti solo in parte (ocr-limit, ocr-language), con il motivo. */
  /** `folder`: la cartella collegata del documento; null per i file caricati. */
  /** I non letti e i letti solo in parte (`partial`), con il motivo e la cartella collegata (null: i caricati). */
  skipped(): { name: string; reason: string; folder: string | null; partial?: true }[]
  /** Confronta le fonti con l'archivio e mette in coda ciò che è cambiato; non aspetta la lettura. */
  sync(): Promise<void>
  /** «Rileggi tutto». */
  rebuild(): Promise<void>
  pause(): void
  resume(): void
  /** Una domanda passa davanti: la lettura si ferma al prossimo punto di sosta, mai a metà di una pagina. */
  yieldTo<T>(job: () => Promise<T>): Promise<T>
  /** Si risolve quando non c'è più nulla da leggere (con la pausa, aspetta la ripresa). */
  idle(): Promise<void>
  /** Ferma la lettura (annulla OCR e vettori in corso) e si risolve quando è tutto fermo. */
  close(): Promise<void>
}

export type LogLevel = 'info' | 'warn' | 'error'

export interface IndexerDeps {
  store: DocumentStore
  extract: typeof extractFn
  ocr: Ocr
  /** null se il modello non si carica: si salvano i brani senza vettori. */
  embedder: Embedder | null
  /** La cartella (assoluta) di una fonte. */
  roots: (sourceId: number) => string
  clock: { now(): number; setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout }
  onStatus(s: IndexStatus): void
  /** Nomi di file e motivi, mai il contenuto. */
  onLog?(level: LogLevel, text: string): void
  limits?: Partial<IndexLimits>
  /** Cartelle in cui non si entra mai, anche se stanno dentro una fonte: quella dei dati di Arnia. */
  exclude?: string[]
}

interface Item {
  id: number
  source: number
  rel: string
}

interface Sig {
  size: number
  mtime: number
}

/** Perché un documento è letto in parte (ocr-language, ocr-limit) o, per un'immagine, non letto (no-codec). */
type Reason = 'ocr-language' | 'ocr-limit' | 'no-codec'

function abortError(): Error {
  const error = new Error('Lettura fermata')
  error.name = 'AbortError'
  return error
}

const isAbort = (error: unknown) => (error as { name?: string } | null)?.name === 'AbortError'

const message = (error: unknown) => String((error as Error)?.message ?? error)

/** Nomi che non si guardano: nascosti, dipendenze, file di blocco di Office. */
export function ignoredName(name: string): boolean {
  return name.startsWith('.') || name === 'node_modules' || name.startsWith('~$')
}

async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

async function sigOf(path: string): Promise<Sig | null> {
  try {
    const st = await lstat(path)
    return st.isFile() ? { size: st.size, mtime: Math.floor(st.mtimeMs) } : null
  } catch {
    return null
  }
}

const sizeKind = (rel: string): keyof typeof MAX_BYTES | null => {
  const kind = kindOf(rel)
  return kind === null ? null : kind === 'html' ? 'text' : kind
}

const nameOf = (rel: string) => rel.slice(rel.lastIndexOf('/') + 1)

export function createIndexer(deps: IndexerDeps): Indexer {
  const { store, clock } = deps
  const limits: IndexLimits = { ...DEFAULT_LIMITS, ...deps.limits }
  let embedder = deps.embedder
  const log = (level: LogLevel, text: string) => deps.onLog?.(level, `documenti: ${text}`)

  const queue: Item[] = []
  const queued = new Map<number, Item>()
  /** Quando si è vista per la prima volta la firma attuale di un file: serve a sapere se è fermo da 2 s. */
  const seen = new Map<number, Sig & { at: number }>()
  const abort = new AbortController()

  let closed = false
  let closing: Promise<void> | null = null
  let paused = false
  let truncated = false
  let ocrUnavailable = false
  let current: Item | null = null
  let worker: Promise<void> | null = null
  let revectorFailed = false

  // Punto di sosta: `busy` è vero solo mentre una pagina o un gruppo di vettori è in corso.
  let busy = false
  let runningJobs = 0
  const jobs: (() => Promise<void>)[] = []
  let wakers: (() => void)[] = []
  const wake = () => {
    const list = wakers
    wakers = []
    for (const fn of list) fn()
  }
  const waitWake = () => new Promise<void>((resolve) => wakers.push(resolve))

  /** Fine di una pagina o di un gruppo: le domande in attesa partono subito, senza aspettare il punto di sosta. */
  const release = () => {
    busy = false
    for (let job = jobs.shift(); job; job = jobs.shift()) void job()
  }

  // Timer dell'orologio ancora vivi: chiudere li ferma tutti.
  const timers = new Map<ReturnType<typeof setTimeout>, () => void>()
  const after = (ms: number, fn: () => void) => {
    if (closed) return fn()
    const handle = clock.setTimeout(() => {
      timers.delete(handle)
      fn()
    }, ms)
    ;(handle as unknown as { unref?: () => void })?.unref?.()
    timers.set(handle, fn)
  }
  const sleep = (ms: number) => new Promise<void>((resolve) => after(ms, resolve))

  // --- stato ---

  let lastStatus: IndexStatus = {
    ready: 0,
    reading: 0,
    skipped: 0,
    partial: 0,
    total: 0,
    paused: false,
    needsVectors: false,
    current: null,
    truncated: false,
    ocrUnavailable: false,
  }
  let lastEmit = Number.NEGATIVE_INFINITY

  function status(): IndexStatus {
    if (closed) return { ...lastStatus, paused, current: null }
    let ready = 0
    let reading = 0
    let skipped = 0
    let partial = 0
    const docs = store.documents()
    for (const d of docs) {
      if (d.state === 'ready') {
        ready++
        if (d.reason !== null) partial++
      } else if (d.state === 'pending') reading++
      else skipped++
    }
    lastStatus = {
      ready,
      reading,
      skipped,
      partial,
      total: docs.length,
      paused,
      needsVectors: store.needsVectors,
      current: current?.rel ?? null,
      truncated,
      ocrUnavailable,
    }
    return lastStatus
  }

  function emit(force = false): void {
    if (closed) return
    const t = clock.now()
    if (!force && t - lastEmit < STATUS_MS) return
    lastEmit = t
    deps.onStatus(status())
  }

  /** Uno stato che non deve perdersi (pausa, ripresa): subito se è passato un secondo, se no appena passa. */
  let trailing = false
  function emitSoon(): void {
    if (closed || trailing) return
    const wait = STATUS_MS - (clock.now() - lastEmit)
    if (wait <= 0) return emit(true)
    trailing = true
    after(wait, () => {
      trailing = false
      emit(true)
    })
  }

  // --- domande e pausa ---

  async function runJob<T>(job: () => Promise<T>): Promise<T> {
    runningJobs++
    try {
      return await job()
    } finally {
      runningJobs--
      wake()
    }
  }

  /** Tra due pagine o due gruppi: passano le domande in attesa, si aspetta la ripresa, ci si ferma se si chiude. */
  async function checkpoint(): Promise<void> {
    release()
    for (;;) {
      if (closed) throw abortError()
      if (runningJobs > 0 || paused) {
        await waitWake()
        continue
      }
      break
    }
    busy = true
  }

  // --- coda ---

  function enqueue(item: Item, sig?: Sig): void {
    if (current?.id === item.id || queued.has(item.id)) return
    queued.set(item.id, item)
    queue.push(item)
    if (sig && !seen.has(item.id)) seen.set(item.id, { ...sig, at: clock.now() })
  }

  function dequeue(id: number): void {
    queued.delete(id)
    seen.delete(id)
  }

  function next(): Item | undefined {
    for (let item = queue.shift(); item; item = queue.shift()) {
      if (queued.get(item.id) === item) {
        queued.delete(item.id)
        return item
      }
    }
    return undefined
  }

  const pathOf = (item: { source: number; rel: string }) => join(deps.roots(item.source), ...item.rel.split('/'))

  /** Aspetta che il file resti uguale per STABLE_MS. null se è sparito o non è più un file. */
  async function waitStable(item: Item, path: string): Promise<Sig | null> {
    for (;;) {
      if (closed) throw abortError()
      const sig = await sigOf(path)
      if (!sig) return null
      const prev = seen.get(item.id)
      const t = clock.now()
      if (!prev || prev.size !== sig.size || prev.mtime !== sig.mtime) {
        seen.set(item.id, { ...sig, at: t })
        await sleep(STABLE_MS)
        continue
      }
      if (t - prev.at >= STABLE_MS) {
        seen.delete(item.id)
        return sig
      }
      await sleep(STABLE_MS - (t - prev.at))
    }
  }

  /** La firma di adesso è uguale a quella presa prima della lettura? */
  async function unchanged(path: string, before: Sig & { sha256: string }): Promise<boolean> {
    const sig = await sigOf(path)
    if (!sig || sig.size !== before.size || sig.mtime !== before.mtime) return false
    try {
      return (await sha256Of(path)) === before.sha256
    } catch {
      return false
    }
  }

  /** Il file è cambiato durante la lettura: resta in attesa e torna in fondo alla coda. */
  function requeue(item: Item): void {
    log('info', `«${item.rel}» è cambiato durante la lettura: si rilegge`)
    current = null
    enqueue(item)
  }

  async function readOne(item: Item): Promise<void> {
    // Un elenco vecchio può aver rimesso in coda un documento già finito o tolto: si legge solo ciò che è in attesa.
    if (store.document(item.id)?.state !== 'pending') return
    const path = pathOf(item)
    current = item
    emit()
    const stable = await waitStable(item, path)
    if (!stable) {
      store.remove(item.id)
      return
    }
    await checkpoint()
    const kind = sizeKind(item.rel)
    if (kind && stable.size > MAX_BYTES[kind]) {
      store.setSignature(item.id, { ...stable, sha256: '' })
      store.skip(item.id, 'too-large')
      log('warn', `«${item.rel}» non letto: too-large`)
      return
    }
    let sha256: string
    try {
      sha256 = await sha256Of(path)
    } catch {
      sha256 = ''
    }
    const before = { ...stable, sha256 }

    const extracted = await deps.extract(path, { maxBytes: MAX_BYTES })
    if (!extracted.ok) {
      if (sha256 && !(await unchanged(path, before))) return requeue(item)
      store.setSignature(item.id, before)
      store.skip(item.id, extracted.reason)
      log('warn', `«${item.rel}» non letto: ${extracted.reason}`)
      return
    }

    const pages: PageText[] = extracted.pages.map((p) => ({ ...p }))
    let reason: Reason | null = null
    let todo = extracted.ocrPages
    if (todo.length > limits.ocrPagesPerDoc) {
      todo = todo.slice(0, limits.ocrPagesPerDoc)
      reason = 'ocr-limit'
    }
    const image = kindOf(item.rel) === 'image'
    const done: number[] = []
    for (const n of todo) {
      await checkpoint()
      const target = pages.find((p) => p.page === n) ?? (image ? pages[0] : undefined)
      try {
        const got = await deps.ocr.read(path, image ? null : [n], abort.signal)
        const text = got.map((g) => g.text).join('\n').trim()
        ocrUnavailable = false
        if (target && text) {
          target.text = text
          target.ocr = true
          done.push(n)
        }
      } catch (error) {
        if (closed || isAbort(error)) throw abortError()
        const code = error instanceof OcrError ? error.code : 'failed'
        if (code === 'no-codec') {
          // Il sistema non sa leggere quel formato (HEIC su un Windows senza l'estensione HEIF): non letto, con il motivo.
          reason = 'no-codec'
          log('warn', `«${item.rel}»: formato d'immagine che il sistema non sa leggere`)
          break
        }
        if (code === 'no-language' || code === 'unavailable') {
          reason = 'ocr-language'
          if (code === 'unavailable') ocrUnavailable = true
          log('warn', `«${item.rel}»: OCR ${code}, si tiene il testo che c'è`)
          break
        }
        // 'failed' o 'unreadable' su una pagina: quella resta vuota, le altre continuano
        log('warn', `«${item.rel}», pagina ${n}: OCR ${code}`)
      }
    }

    const textPages = pages.filter((p) => p.text.trim() !== '')
    if (textPages.length === 0) {
      if (!(await unchanged(path, before))) return requeue(item)
      store.setSignature(item.id, before)
      store.skip(item.id, reason ?? 'empty')
      log('warn', `«${item.rel}» non letto: ${reason ?? 'empty'}`)
      return
    }

    const { parents, children } = chunkDocument(nameOf(item.rel), textPages)
    let vectors: Float32Array[] = []
    if (embedder) {
      try {
        for (let i = 0; i < children.length; i += BATCH) {
          await checkpoint()
          vectors.push(...(await embedder.passages(children.slice(i, i + BATCH).map((c) => c.text), abort.signal)))
        }
      } catch (error) {
        if (closed || isAbort(error)) throw abortError()
        if (!(error instanceof EmbedderUnavailableError)) throw error
        log('error', `ricerca per significato non disponibile: ${error.message}`)
        embedder = null
        vectors = []
      }
    }
    release()
    if (!(await unchanged(path, before))) return requeue(item)
    store.setSignature(item.id, before)
    store.saveDocument(item.id, parents, children, vectors, done, reason === 'no-codec' ? null : reason)
  }

  /** Rifà un gruppo di vettori mancanti (cambio di modello, o documenti letti senza embedder). Vero se ne ha fatti. */
  async function revector(): Promise<boolean> {
    if (!embedder || revectorFailed || !store.needsVectors) return false
    await checkpoint()
    const rows = store.chunksForRevectoring(BATCH)
    if (rows.length === 0) return false
    try {
      const vectors = await embedder.passages(
        rows.map((r) => r.text),
        abort.signal,
      )
      store.saveVectors(rows.map((r, i) => ({ id: r.id, vector: vectors[i] })))
    } catch (error) {
      if (closed || isAbort(error)) throw abortError()
      log('error', `vettori non rifatti: ${message(error)}`)
      if (error instanceof EmbedderUnavailableError) embedder = null
      revectorFailed = true
      return false
    } finally {
      release()
    }
    emit()
    return true
  }

  async function run(): Promise<void> {
    try {
      while (!closed) {
        const item = next()
        if (!item) {
          if (await revector()) continue
          break
        }
        try {
          await readOne(item)
        } catch (error) {
          if (closed || isAbort(error)) throw error
          // un errore inatteso: il documento resta in attesa e si riprova al prossimo sync
          log('error', `«${item.rel}» non letto: ${message(error)}`)
        } finally {
          release()
          if (current?.id === item.id) current = null
        }
        emit()
      }
    } catch (error) {
      if (!isAbort(error)) log('error', `lettura interrotta: ${message(error)}`)
    } finally {
      release()
      current = null
    }
  }

  function kick(): void {
    if (worker || closed) return
    worker = run().finally(() => {
      worker = null
      if (closed) return
      if (queue.length > 0) kick()
      else emit(true)
    })
  }

  // --- cammino nelle fonti ---

  interface Walk {
    ok: boolean
    complete: boolean
  }

  async function walk(root: string, recursive: boolean, found: Map<string, Sig>, budget: { left: number }): Promise<Walk> {
    // Una fonte che sta già dentro una cartella esclusa (i caricati) si legge tutta.
    const skip = (deps.exclude ?? []).filter((folder) => !isInsideFolder(folder, root))
    const excluded = (dir: string) => skip.some((folder) => isInsideFolder(folder, dir))
    const dirs: { dir: string; rel: string; depth: number }[] = [{ dir: root, rel: '', depth: 0 }]
    let complete = true
    for (let entry = dirs.shift(); entry; entry = dirs.shift()) {
      if (closed) return { ok: true, complete: false }
      let names
      try {
        names = await readdir(entry.dir, { withFileTypes: true })
      } catch (error) {
        if (entry.rel === '') {
          log('warn', `cartella non raggiungibile: ${message(error)}`)
          return { ok: false, complete: false }
        }
        complete = false
        continue
      }
      names.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      for (const d of names) {
        if (ignoredName(d.name) || d.isSymbolicLink()) continue
        const rel = entry.rel ? `${entry.rel}/${d.name}` : d.name
        if (d.isDirectory()) {
          if (!recursive) continue
          if (excluded(join(entry.dir, d.name))) continue
          if (entry.depth + 1 > limits.depth) {
            truncated = true
            complete = false
            continue
          }
          dirs.push({ dir: join(entry.dir, d.name), rel, depth: entry.depth + 1 })
          continue
        }
        if (!d.isFile()) continue
        if (budget.left <= 0) {
          truncated = true
          return { ok: true, complete: false }
        }
        const sig = await sigOf(join(entry.dir, d.name))
        if (!sig) {
          complete = false
          continue
        }
        budget.left--
        found.set(rel, sig)
      }
    }
    return { ok: true, complete }
  }

  async function doSync(): Promise<void> {
    if (closed) return
    truncated = false
    revectorFailed = false
    const budget = { left: limits.docs }
    for (const source of store.sources()) {
      if (closed) return
      const root = deps.roots(source.id)
      const found = new Map<string, Sig>()
      const walked = await walk(root, source.recursive, found, budget)
      if (!walked.ok || closed) continue
      const known = new Map<string, DocRow>(store.documents(source.id).map((d) => [d.rel, d]))
      for (const [rel, sig] of found) {
        if (closed) return
        const doc = known.get(rel)
        if (kindOf(rel) === null) {
          // Un formato che non si legge (.doc, .odt, .zip…) si conta tra i non letti, con il nome; si ricontrolla
          // solo quando cambiano dimensione o data.
          if (doc && doc.state === 'skipped' && doc.reason === 'unsupported' && doc.size === sig.size && doc.mtime === sig.mtime) continue
          if (doc) dequeue(doc.id)
          store.skip(store.markPending(source.id, rel, { ...sig, sha256: '' }), 'unsupported')
          continue
        }
        if (!doc) {
          const id = store.markPending(source.id, rel, { ...sig, sha256: '' })
          enqueue({ id, source: source.id, rel }, sig)
          continue
        }
        const item = { id: doc.id, source: source.id, rel }
        // l'elenco è stato preso prima delle attese di questo ciclo: lo stato si ricontrolla adesso
        const now = store.document(doc.id)
        if (!now) continue
        if (now.state === 'pending') {
          enqueue(item, sig)
          continue
        }
        if (now.size === sig.size && now.mtime === sig.mtime) continue
        let sha256 = ''
        try {
          sha256 = await sha256Of(join(root, ...rel.split('/')))
        } catch {
          // illeggibile adesso: lo si mette in coda, la lettura dirà perché
        }
        if (sha256 && sha256 === now.sha256) {
          store.setSignature(doc.id, { ...sig, sha256 })
          continue
        }
        store.markPending(source.id, rel, { ...sig, sha256 })
        enqueue(item, sig)
      }
      for (const [rel, doc] of known) {
        if (found.has(rel) || current?.id === doc.id) continue
        // Con un cammino incompleto (limite, cartella illeggibile) si toglie solo ciò che non c'è davvero più.
        if (!walked.complete && (await sigOf(join(root, ...rel.split('/'))))) continue
        dequeue(doc.id)
        store.remove(doc.id)
      }
    }
    emit()
    kick()
  }

  let chain: Promise<void> = Promise.resolve()
  let pendingSync: Promise<void> | null = null

  function sync(): Promise<void> {
    if (closed) return Promise.resolve()
    // Più richieste mentre una aspetta il suo turno diventano una sola.
    if (pendingSync) return pendingSync
    const p = chain.then(() => {
      pendingSync = null
      return doSync()
    })
    pendingSync = p
    chain = p.catch((error) => log('error', `confronto con le fonti non riuscito: ${message(error)}`))
    return p
  }

  return {
    status,
    skipped() {
      if (closed) return []
      const folderOf = new Map(store.sources().map((s) => [s.id, s.kind === 'folder' ? s.path : null]))
      return store
        .documents()
        .filter((d) => d.reason !== null && d.state !== 'pending')
        .map((d) => ({
          name: d.rel,
          reason: d.reason as string,
          folder: folderOf.get(d.source) ?? null,
          ...(d.state === 'ready' ? { partial: true as const } : {}),
        }))
    },
    sync,
    async rebuild() {
      if (closed) return
      ocrUnavailable = false
      // Solo le fonti raggiungibili adesso: quelle su un disco staccato tengono il loro contenuto.
      for (const source of store.sources()) {
        try {
          await readdir(deps.roots(source.id))
        } catch {
          log('warn', 'una fonte non si raggiunge: non si rilegge')
          continue
        }
        for (const d of store.documents(source.id)) {
          if (current?.id === d.id || d.reason === 'unsupported') continue
          store.markPending(d.source, d.rel, { size: d.size, mtime: d.mtime, sha256: '' })
        }
      }
      await sync()
    },
    pause() {
      if (paused || closed) return
      paused = true
      emitSoon()
    },
    resume() {
      if (!paused || closed) return
      paused = false
      wake()
      emitSoon()
    },
    yieldTo<T>(job: () => Promise<T>): Promise<T> {
      if (closed) return Promise.reject(new Error('La lettura dei documenti è chiusa'))
      if (!busy) return runJob(job)
      return new Promise<T>((resolve, reject) => {
        jobs.push(() => runJob(job).then(resolve, reject))
      })
    },
    async idle() {
      for (;;) {
        await chain
        if (pendingSync) continue
        if (worker) {
          await worker
          continue
        }
        if (queue.length > 0 && !closed) {
          kick()
          continue
        }
        return
      }
    },
    close() {
      if (closing) return closing
      closed = true
      abort.abort()
      wake()
      for (const [handle, fn] of [...timers]) {
        clock.clearTimeout(handle)
        timers.delete(handle)
        fn()
      }
      closing = (async () => {
        await worker
        await chain
        // le domande già accettate ricevono comunque la risposta
        for (let job = jobs.shift(); job; job = jobs.shift()) await job()
      })()
      return closing
    },
  }
}
