// La vita del motore vista dal processo principale (docs/tappa-3.md, 2.9): avvio, richieste e risposte,
// battito, riavvio dopo un arresto con attesa crescente, chiusura. Non importa Electron: il processo
// lo crea `spawn` (utilityProcess.fork nell'app, un finto nelle prove).
import { parseFromEngine, parseReply, PROTOCOL_VERSION, type FromEngine, type Reply, type ReplyType } from '../shared/protocol'

export interface EngineChild {
  postMessage(message: unknown): void
  on(event: 'message', handler: (message: unknown) => void): void
  on(event: 'exit', handler: (code: number) => void): void
  kill(): boolean
}

export interface HelloConfig {
  userData: string
  lang: 'it' | 'en'
  settings: Record<string, unknown>
  profiles: { id: string; baseUrl: string; local: boolean }[]
  mcpServers: { id: string; name: string }[]
}

export interface EngineHostDeps {
  spawn(): EngineChild
  /** La configurazione da mandare a ogni avvio, anche dopo un riavvio. */
  hello(): HelloConfig
  /** I messaggi del motore che non sono risposte, già convalidati. */
  onMessage(message: Exclude<FromEngine, { type: 'reply' }>): void
  /** Il motore si è fermato da solo: le esecuzioni a mano in corso vanno chiuse con un errore. */
  onExit(code: number): void
  /** Troppi arresti: il principale smette di riavviarlo. */
  onGiveUp(): void
}

/** Ogni quanto si controlla che il motore risponda, e quanto si aspetta. */
const PING_EVERY = 15_000
const PING_TIMEOUT = 45_000
/** Attesa prima del riavvio: raddoppia da 1 a 60 secondi. Oltre 5 arresti in 10 minuti si smette. */
const FIRST_DELAY = 1_000
const MAX_DELAY = 60_000
const CRASH_WINDOW = 10 * 60_000
const MAX_CRASHES = 5
/** Quanto aspettare il motore alla chiusura. */
const SHUTDOWN_TIMEOUT = 5_000

type Waiting = { type: ReplyType; resolve: (body: unknown) => void; reject: (error: unknown) => void; timer?: ReturnType<typeof setTimeout> }

export class EngineHost {
  private child: EngineChild | null = null
  private waiting = new Map<number, Waiting>()
  private nextId = 1
  private crashes: number[] = []
  private stopping = false
  private gaveUp = false
  private heartbeat: ReturnType<typeof setInterval> | null = null
  private restartTimer: ReturnType<typeof setTimeout> | null = null
  private started: Promise<Reply<'hello'>> | null = null

  constructor(private deps: EngineHostDeps) {}

  /** Vero mentre il motore è vivo (non dice se ha già risposto a hello). */
  get alive(): boolean {
    return this.child !== null
  }

  start(): void {
    if (this.child || this.stopping || this.gaveUp) return
    const child = this.deps.spawn()
    this.child = child
    child.on('message', (raw) => {
      if (this.child === child) this.receive(raw)
    })
    child.on('exit', (code) => {
      if (this.child === child) this.exited(code)
    })
    this.started = this.request('hello', { ...this.deps.hello() }) as Promise<Reply<'hello'>>
    this.started.catch(() => undefined)
    this.heartbeat = setInterval(() => this.ping(), PING_EVERY)
  }

  /** La risposta a hello dell'ultimo avvio. */
  ready(): Promise<Reply<'hello'>> {
    return this.started ?? Promise.reject({ code: 'engine-stopped' })
  }

  /** Un messaggio senza risposta. Se il motore non c'è, si perde: chi lo manda lo sa da `alive`. */
  send(type: string, body: Record<string, unknown> = {}): void {
    this.child?.postMessage({ v: PROTOCOL_VERSION, type, ...body })
  }

  /** Una richiesta: la risposta si convalida con lo schema di quel tipo. `timeout` 0: nessun limite. */
  request<T extends ReplyType>(type: T | string, body: Record<string, unknown> = {}, timeout = 30_000): Promise<unknown> {
    if (!this.child) return Promise.reject({ code: 'engine-stopped' })
    const id = this.nextId++
    const replyType = (type in REPLY_TYPES ? type : 'generic') as ReplyType
    return new Promise((resolve, reject) => {
      const entry: Waiting = { type: replyType, resolve, reject }
      if (timeout > 0) {
        entry.timer = setTimeout(() => {
          this.waiting.delete(id)
          reject({ code: 'timeout' })
        }, timeout)
      }
      this.waiting.set(id, entry)
      this.child!.postMessage({ v: PROTOCOL_VERSION, type, id, ...body })
    })
  }

  /** Risponde a una richiesta del motore. */
  reply(re: number, body: unknown): void {
    this.send('reply', { re, body })
  }

  private receive(raw: unknown): void {
    const parsed = parseFromEngine(raw)
    if (!parsed.ok) {
      console.error('[arnia] messaggio non valido dal motore:', parsed.error)
      return
    }
    const message = parsed.message
    if (message.type !== 'reply') return this.deps.onMessage(message)
    const waiting = this.waiting.get(message.re)
    if (!waiting) return
    this.waiting.delete(message.re)
    if (waiting.timer) clearTimeout(waiting.timer)
    const body = parseReply(waiting.type, message.body)
    if (body.ok) waiting.resolve(body.message)
    else waiting.reject({ code: 'bad-message', message: body.error })
  }

  private ping(): void {
    this.request('ping', {}, PING_TIMEOUT).catch((error: { code?: string }) => {
      // Un motore bloccato (per esempio da una chiamata sincrona lunga) si termina: il riavvio lo riporta.
      if (error?.code === 'timeout' && this.child) {
        console.error('[arnia] il motore non risponde: lo riavvio')
        this.child.kill()
      }
    })
  }

  private clear(): void {
    if (this.heartbeat) clearInterval(this.heartbeat)
    this.heartbeat = null
    for (const [, waiting] of this.waiting) {
      if (waiting.timer) clearTimeout(waiting.timer)
      waiting.reject({ code: 'engine-stopped' })
    }
    this.waiting.clear()
    this.child = null
  }

  private exited(code: number): void {
    this.clear()
    if (this.stopping) return
    console.error(`[arnia] il motore si è fermato (codice ${code})`)
    this.deps.onExit(code)
    const now = Date.now()
    this.crashes = [...this.crashes.filter((at) => now - at < CRASH_WINDOW), now]
    if (this.crashes.length > MAX_CRASHES) {
      this.gaveUp = true
      this.deps.onGiveUp()
      return
    }
    const delay = Math.min(FIRST_DELAY * 2 ** (this.crashes.length - 1), MAX_DELAY)
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null
      this.start()
    }, delay)
  }

  /** Solo per le prove e per Ferma: termina il processo come un arresto. */
  kill(): void {
    this.child?.kill()
  }

  /** Chiusura: il motore salva lo stato e chiude l'archivio; dopo 5 secondi si termina comunque. */
  async stop(reason: string): Promise<void> {
    this.stopping = true
    if (this.restartTimer) clearTimeout(this.restartTimer)
    const child = this.child
    if (!child) return
    try {
      await this.request('shutdown', { reason }, SHUTDOWN_TIMEOUT)
    } catch {
      // Non ha risposto in tempo: si termina.
    }
    if (this.child === child) {
      this.clear()
      child.kill()
    }
  }
}

const REPLY_TYPES: Record<string, true> = {
  hello: true,
  'run.start': true,
  'runs.stopAll': true,
  'history.run': true,
  shutdown: true,
  ping: true,
  'automation.save': true,
  'automation.remove': true,
  'automation.setEnabled': true,
  'automation.runNow': true,
  'automations.list': true,
  'history.query': true,
  'pending.list': true,
  'pending.answer': true,
}
