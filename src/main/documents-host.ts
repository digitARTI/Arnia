// Il processo dei documenti visto dal principale: avvio al primo uso, richieste e risposte, riavvio dopo un arresto
// con attesa crescente (come EngineHost), chiusura. Non importa Electron: il processo lo crea `spawn`
// (utilityProcess.fork nell'app, un finto nelle prove).
//
// Dopo un riavvio si rimandano hello e project.open per ogni progetto aperto (e pause per quelli in pausa): il figlio
// riprende la lettura da dove l'archivio era rimasto. Le richieste in corso falliscono con `documents-stopped`.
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
/** Quanto aspettare il processo alla chiusura. */
const SHUTDOWN_TIMEOUT = 5_000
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
  // L'OCR di molte pagine è lungo: si ferma con il segnale di chi chiede.
  extract: 0,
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
  private restartTimer: ReturnType<typeof setTimeout> | null = null
  /** I progetti aperti dal principale, con le loro fonti: si riaprono dopo un riavvio. */
  private opened = new Map<string, DocumentSource[]>()
  private paused = new Set<string>()

  constructor(private deps: DocumentsHostDeps) {}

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

  search(projectId: string, req: { query: string; mode: 'search' | 'all'; maxChars: number }, signal?: AbortSignal): Promise<KnowledgeResult> {
    return this.request('search', { projectId, ...req }, signal)
  }

  status(projectId: string): Promise<IndexStatus> {
    return this.request('status', { projectId })
  }

  skipped(projectId: string): Promise<{ name: string; reason: string }[]> {
    return this.request('skipped', { projectId })
  }

  extract(path: string, maxOcrPages: number, signal?: AbortSignal): Promise<string | null> {
    return this.request('extract', { path, maxOcrPages }, signal)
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
    if (this.gaveUp) return { code: 'documents-unavailable', message: 'Il processo dei documenti si è fermato troppe volte.' }
    if (this.restartTimer) return { code: 'documents-stopped', message: 'Il processo dei documenti sta ripartendo.' }
    this.start()
    return null
  }

  private start(): void {
    const child = this.deps.spawn()
    this.child = child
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

  private request<T extends DocumentsRequestType>(type: T, body: Record<string, unknown>, signal?: AbortSignal): Promise<DocumentsReply<T>> {
    const problem = this.ensure()
    if (problem) return Promise.reject(problem)
    return this.send(type, body, signal)
  }

  private send<T extends DocumentsRequestType>(type: T, body: Record<string, unknown>, signal?: AbortSignal): Promise<DocumentsReply<T>> {
    const child = this.child
    if (!child) return Promise.reject({ code: 'documents-stopped' })
    if (signal?.aborted) return Promise.reject({ code: 'aborted' })
    const id = this.nextId++
    return new Promise<DocumentsReply<T>>((resolve, reject) => {
      const entry: Waiting = { type, resolve: resolve as (body: unknown) => void, reject }
      const timeout = TIMEOUTS[type]
      if (timeout > 0) {
        entry.timer = setTimeout(() => {
          this.waiting.delete(id)
          reject({ code: 'timeout' })
        }, timeout)
      }
      if (signal) {
        const onAbort = () => {
          if (!this.waiting.delete(id)) return
          if (entry.timer) clearTimeout(entry.timer)
          reject({ code: 'aborted' })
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

  private receive(raw: unknown): void {
    const parsed = parseFromDocuments(raw)
    if (!parsed.ok) {
      console.error('[arnia] messaggio non valido dal processo dei documenti:', parsed.error)
      return
    }
    const message = parsed.message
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
      console.error(`[arnia] risposta non valida dal processo dei documenti (${waiting.type}):`, body.error)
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
  }

  private exited(code: number): void {
    this.clear({ code: 'documents-stopped', message: `Il processo dei documenti si è fermato (codice ${code}).` })
    if (this.stopping) return
    console.error(`[arnia] il processo dei documenti si è fermato (codice ${code})`)
    const now = Date.now()
    this.crashes = [...this.crashes.filter((at) => now - at < CRASH_WINDOW), now]
    if (this.crashes.length > MAX_CRASHES) {
      this.gaveUp = true
      console.error('[arnia] il processo dei documenti si è fermato troppe volte: non si riavvia più')
      return
    }
    const delay = Math.min(FIRST_DELAY * 2 ** (this.crashes.length - 1), MAX_DELAY)
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null
      if (!this.stopping && !this.child) this.start()
    }, delay)
  }
}
