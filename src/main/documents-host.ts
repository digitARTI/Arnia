// Il processo dei documenti visto dal principale: avvio al primo uso, richieste e risposte, riavvio dopo un arresto
// con attesa crescente (come EngineHost), chiusura. Non importa Electron: il processo lo crea `spawn`
// (utilityProcess.fork nell'app, un finto nelle prove).
//
// Dopo un riavvio si rimandano hello e project.open per ogni progetto aperto (e pause per quelli in pausa): il figlio
// riprende la lettura da dove l'archivio era rimasto. Le richieste in corso falliscono con `documents-stopped`.
// Oltre 5 arresti in 10 minuti ci si arrende (`documents-unavailable`); passati altri 10 minuti la prossima richiesta
// riprova da capo. Tre richieste di fila scadute senza risposta: il processo è bloccato, si termina e riparte.
// extract ha sempre un limite (extractTimeout), anche quando chi chiede non passa un segnale.
import {
  parseDocumentsReply,
  parseFromDocuments,
  type DocumentSource,
  type DocumentsHello,
  type DocumentsReply,
  type DocumentsRequestType,
} from '../shared/documents-protocol'
import type { KnowledgeResult } from '../shared/knowledge'
import type { IndexStatus } from '../documents/indexer'
import type { EngineChild } from './engine-host'

export type { DocumentSource, DocumentsHello } from '../shared/documents-protocol'

export interface DocumentsHostDeps {
  spawn(): EngineChild
  /** La configurazione da mandare a ogni avvio, anche dopo un riavvio. */
  hello(): DocumentsHello
  onStatus(projectId: string, status: IndexStatus): void
  /** Le righe del registro del processo dei documenti (nomi e motivi, mai contenuti). Predefinito: la console. */
  onLog?(level: 'info' | 'warn' | 'error', text: string): void
}

/** Un errore di una richiesta: `code` lo legge chi chiede (per esempio «documenti non disponibili»). */
export interface DocumentsError {
  code: string
  message?: string
}

/** Attesa prima del riavvio: raddoppia da 1 a 60 secondi. Oltre 5 arresti in 10 minuti si smette. */
const FIRST_DELAY = 1_000
const MAX_DELAY = 60_000
const CRASH_WINDOW = 10 * 60_000
const MAX_CRASHES = 5
/** Dopo essersi arresi, la prossima richiesta passati 10 minuti riprova da capo (una nuova azione della persona). */
const GIVE_UP_COOLDOWN = 10 * 60_000
/** Richieste di fila scadute senza risposta dopo le quali il processo si considera bloccato e si termina. */
const MAX_TIMEOUTS = 3
/** Quanto aspettare il processo alla chiusura. */
const SHUTDOWN_TIMEOUT = 5_000
/** extract: 60 s più 60 s per pagina da leggere con l'OCR, al massimo 30 minuti, anche senza il segnale di chi chiede. */
export const extractTimeout = (maxOcrPages: number): number => Math.min(60_000 + 60_000 * maxOcrPages, 30 * 60_000)
/** Limiti di attesa per tipo (0: nessuno). Aprire un progetto può voler dire caricare il modello. */
const TIMEOUTS: Record<DocumentsRequestType, number> = {
  hello: 30_000,
  'project.open': 120_000,
  'project.close': 30_000,
  search: 120_000,
  status: 30_000,
  skipped: 30_000,
  pause: 30_000,
  resume: 30_000,
  rebuild: 30_000,
  // L'OCR di molte pagine è lungo: il limite vero lo calcola extractTimeout dalle pagine.
  extract: 30 * 60_000,
  documentText: 60_000,
  keywordIn: 60_000,
  'memory.upsert': 120_000,
  'memory.delete': 30_000,
  'memory.drop': 30_000,
  'memory.sync': 120_000,
  'memory.nearest': 60_000,
  cancel: 10_000,
  shutdown: SHUTDOWN_TIMEOUT,
}

type Waiting = {
  type: DocumentsRequestType
  resolve: (body: unknown) => void
  reject: (error: DocumentsError) => void
  timer?: ReturnType<typeof setTimeout>
}

export class DocumentsHost {
  private child: EngineChild | null = null
  private waiting = new Map<number, Waiting>()
  private nextId = 1
  private crashes: number[] = []
  private stopping = false
  private gaveUp = false
  private gaveUpAt = 0
  /** Richieste scadute di fila, senza una risposta in mezzo. */
  private timeouts = 0
  private restartTimer: ReturnType<typeof setTimeout> | null = null
  /** I progetti aperti dal principale, con le loro fonti: si riaprono dopo un riavvio. */
  private opened = new Map<string, DocumentSource[]>()
  private paused = new Set<string>()
  /** Quante volte il processo è partito: cambia a ogni riavvio (i vettori dei ricordi si riallineano). */
  private starts = 0

  constructor(private deps: DocumentsHostDeps) {}

  /** Il processo è partito (e non si è fermato): chiuderne un archivio non lo deve far partire. */
  get running(): boolean {
    return this.child !== null
  }

  /** Il numero dell'avvio in corso del processo (0 prima del primo). */
  generation(): number {
    return this.starts
  }

  async open(projectId: string, sources: DocumentSource[]): Promise<void> {
    // Prima si avvia (un avvio riapre i progetti già noti), poi si ricorda questo: così non parte due volte.
    const problem = this.ensure()
    this.opened.set(projectId, sources)
    if (problem) throw problem
    await this.send('project.open', { projectId, sources })
  }

  async close(projectId: string): Promise<void> {
    this.opened.delete(projectId)
    this.paused.delete(projectId)
    if (this.child) await this.request('project.close', { projectId })
  }

  search(projectId: string, req: { query: string; mode: 'search' | 'all'; maxChars: number; roots: string[] }, signal?: AbortSignal): Promise<KnowledgeResult> {
    return this.request('search', { projectId, ...req }, signal)
  }

  status(projectId: string): Promise<IndexStatus> {
    return this.request('status', { projectId })
  }

  skipped(projectId: string): Promise<{ name: string; reason: string; folder?: string | null; partial?: true }[]> {
    return this.request('skipped', { projectId })
  }

  extract(path: string, maxOcrPages: number, signal?: AbortSignal): Promise<string | null> {
    return this.extractPages(path, maxOcrPages, signal).then((got) => got.text)
  }

  /** Come extract, e dice anche quante pagine da leggere con l'OCR sono rimaste oltre `maxOcrPages`. */
  extractPages(path: string, maxOcrPages: number, signal?: AbortSignal): Promise<{ text: string | null; unread: number }> {
    return this.request('extract', { path, maxOcrPages }, signal, extractTimeout(maxOcrPages))
  }

  /** Il testo salvato di un documento pronto dei Documenti del progetto; null se non c'è o non è ancora pronto. */
  documentText(projectId: string, path: string, signal?: AbortSignal): Promise<string | null> {
    return this.request('documentText', { projectId, path }, signal)
  }

  /** Le parole nei PDF e Word dei Documenti del progetto che stanno sotto `pathPrefix`: percorso, pagina, estratto. */
  keywordIn(
    projectId: string,
    req: { query: string; pathPrefix: string; limit: number },
    signal?: AbortSignal,
  ): Promise<{ path: string; page: number | null; text: string }[]> {
    return this.request('keywordIn', { projectId, ...req }, signal)
  }

  // I vettori dei ricordi (modulo Memoria): un archivio per progetto, separato dai Documenti.

  memoryUpsert(projectId: string, items: { id: string; text: string; fingerprint: string }[]): Promise<void> {
    return this.request('memory.upsert', { projectId, items }).then(() => undefined)
  }

  memoryDelete(projectId: string, ids: string[]): Promise<void> {
    return this.request('memory.delete', { projectId, ids }).then(() => undefined)
  }

  /** Chiude l'archivio dei vettori di un progetto cancellato, per poterne togliere il file. */
  memoryDrop(projectId: string): Promise<void> {
    return this.request('memory.drop', { projectId }).then(() => undefined)
  }

  /** Un blocco dell'allineamento: risponde con i ricordi i cui vettori mancano o sono vecchi. */
  memorySync(projectId: string, items: { id: string; fingerprint: string }[], start: boolean, end: boolean): Promise<{ missing: string[] }> {
    return this.request('memory.sync', { projectId, items, start, end })
  }

  memoryNearest(
    projectId: string,
    req: { question: string; limit: number; candidates: string[] | null },
    signal?: AbortSignal,
  ): Promise<{ items: { id: string; fingerprint: string }[]; vectors: 'sqlite-vec' | 'memoria' | 'assenti' }> {
    return this.request('memory.nearest', { projectId, ...req }, signal)
  }

  async pause(projectId: string): Promise<void> {
    const problem = this.ensure()
    this.paused.add(projectId)
    if (problem) throw problem
    await this.send('pause', { projectId })
  }

  async resume(projectId: string): Promise<void> {
    this.paused.delete(projectId)
    await this.request('resume', { projectId })
  }

  async rebuild(projectId: string): Promise<void> {
    await this.request('rebuild', { projectId })
  }

  /** Chiusura: il processo chiude archivi e letture; dopo 5 secondi si termina comunque. Non si riavvia più. */
  async stop(): Promise<void> {
    this.stopping = true
    if (this.restartTimer) clearTimeout(this.restartTimer)
    this.restartTimer = null
    const child = this.child
    if (!child) return
    try {
      await this.send('shutdown', {})
    } catch {
      // Non ha risposto in tempo: si termina.
    }
    if (this.child === child) {
      this.clear({ code: 'documents-stopped' })
      child.kill()
    }
  }

  /** Avvia il processo se serve e non è in attesa di un riavvio; dice se c'è. */
  private ensure(): DocumentsError | null {
    if (this.child) return null
    if (this.stopping) return { code: 'documents-stopped' }
    if (this.gaveUp && Date.now() - this.gaveUpAt >= GIVE_UP_COOLDOWN) {
      this.gaveUp = false
      this.crashes = []
    }
    if (this.gaveUp) return { code: 'documents-unavailable', message: 'Il processo dei documenti si è fermato troppe volte.' }
    if (this.restartTimer) return { code: 'documents-stopped', message: 'Il processo dei documenti sta ripartendo.' }
    this.start()
    return null
  }

  private start(): void {
    const child = this.deps.spawn()
    this.child = child
    this.starts++
    child.on('message', (raw) => {
      if (this.child === child) this.receive(raw)
    })
    child.on('exit', (code) => {
      if (this.child === child) this.exited(code)
    })
    // In ordine: hello, poi i progetti aperti e le loro pause. Gli errori qui si annotano soltanto.
    const note = (what: string) => (error: DocumentsError) => this.log('error', `documenti: ${what} non riuscito (${error?.code ?? error})`)
    this.send('hello', { ...this.deps.hello() }).catch(note('hello'))
    for (const [projectId, sources] of this.opened) {
      this.send('project.open', { projectId, sources }).catch(note('project.open'))
      if (this.paused.has(projectId)) this.send('pause', { projectId }).catch(note('pause'))
    }
  }

  private request<T extends DocumentsRequestType>(
    type: T,
    body: Record<string, unknown>,
    signal?: AbortSignal,
    timeout?: number,
  ): Promise<DocumentsReply<T>> {
    const problem = this.ensure()
    if (problem) return Promise.reject(problem)
    return this.send(type, body, signal, timeout)
  }

  private send<T extends DocumentsRequestType>(
    type: T,
    body: Record<string, unknown>,
    signal?: AbortSignal,
    timeout: number = TIMEOUTS[type],
  ): Promise<DocumentsReply<T>> {
    const child = this.child
    if (!child) return Promise.reject({ code: 'documents-stopped' })
    if (signal?.aborted) return Promise.reject({ code: 'aborted' })
    const id = this.nextId++
    return new Promise<DocumentsReply<T>>((resolve, reject) => {
      const entry: Waiting = { type, resolve: resolve as (body: unknown) => void, reject }
      if (timeout > 0) {
        entry.timer = setTimeout(() => {
          this.waiting.delete(id)
          entry.reject({ code: 'timeout' })
          this.timedOut(child)
        }, timeout)
      }
      if (signal) {
        const onAbort = () => {
          if (!this.waiting.delete(id)) return
          if (entry.timer) clearTimeout(entry.timer)
          reject({ code: 'aborted' })
          // Un'estrazione tiene l'OCR occupato per minuti: si ferma anche di là, non solo l'attesa di qua.
          if (type === 'extract' && this.child === child) this.send('cancel', { re: id }).catch(() => {})
        }
        signal.addEventListener('abort', onAbort, { once: true })
        const settle = () => signal.removeEventListener('abort', onAbort)
        entry.resolve = (value) => {
          settle()
          resolve(value as DocumentsReply<T>)
        }
        entry.reject = (error) => {
          settle()
          reject(error)
        }
      }
      this.waiting.set(id, entry)
      child.postMessage({ type, id, ...body })
    })
  }

  private log(level: 'info' | 'warn' | 'error', text: string): void {
    if (this.deps.onLog) this.deps.onLog(level, text)
    else if (level === 'error') console.error(`[arnia] ${text}`)
    else console.log(`[arnia] ${text}`)
  }

  /** Tre richieste di fila senza risposta: il processo è bloccato, si termina e il riavvio lo riporta. */
  private timedOut(child: EngineChild): void {
    if (this.child !== child) return
    this.timeouts++
    if (this.timeouts < MAX_TIMEOUTS) return
    this.timeouts = 0
    this.log('error', 'documenti: il processo non risponde, lo riavvio')
    child.kill()
  }

  private receive(raw: unknown): void {
    const parsed = parseFromDocuments(raw)
    // Si annota dove e perché, mai i valori (potrebbero contenere testo dei documenti).
    if (!parsed.ok) return this.log('error', `documenti: messaggio non valido dal processo dei documenti: ${parsed.error}`)
    const message = parsed.message
    if (message.type === 'reply') this.timeouts = 0
    if (message.type === 'status.changed') return this.deps.onStatus(message.projectId, message.status)
    if (message.type === 'log') return this.log(message.level, message.text)
    const waiting = this.waiting.get(message.re)
    if (!waiting) return
    this.waiting.delete(message.re)
    if (waiting.timer) clearTimeout(waiting.timer)
    if (!message.ok) return waiting.reject({ code: message.code, ...(message.message ? { message: message.message } : {}) })
    const body = parseDocumentsReply(waiting.type, message.body)
    if (body.ok) waiting.resolve(body.message)
    else {
      this.log('error', `documenti: risposta non valida dal processo dei documenti (${waiting.type}): ${body.error}`)
      waiting.reject({ code: 'bad-message', message: body.error })
    }
  }

  private clear(error: DocumentsError): void {
    for (const [, waiting] of this.waiting) {
      if (waiting.timer) clearTimeout(waiting.timer)
      waiting.reject(error)
    }
    this.waiting.clear()
    this.child = null
    this.timeouts = 0
  }

  private exited(code: number): void {
    this.clear({ code: 'documents-stopped', message: `Il processo dei documenti si è fermato (codice ${code}).` })
    if (this.stopping) return
    this.log('error', `documenti: il processo dei documenti si è fermato (codice ${code})`)
    const now = Date.now()
    this.crashes = [...this.crashes.filter((at) => now - at < CRASH_WINDOW), now]
    if (this.crashes.length > MAX_CRASHES) {
      this.gaveUp = true
      this.gaveUpAt = now
      this.log('error', 'documenti: il processo dei documenti si è fermato troppe volte: non si riavvia più (riprova la prossima richiesta dopo 10 minuti)')
      return
    }
    const delay = Math.min(FIRST_DELAY * 2 ** (this.crashes.length - 1), MAX_DELAY)
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null
      if (!this.stopping && !this.child) this.start()
    }, delay)
  }
}
