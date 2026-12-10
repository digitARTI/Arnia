// Il motore: riceve i messaggi del processo principale, esegue i progetti, salva eventi e domande
// nell'archivio, chiede al principale strumenti, segreti e permessi. Non sa nulla del trasporto
// (src/engine/index.ts lo collega a parentPort o, nelle prove, a process.send) e non importa Electron.
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { ModelCall, RunEvent, ServerTool, ToolRequest } from '../shared/engine'
import { LlmError, streamChat, type ChatMessage } from '../shared/openai'
import { loadProject, type Project } from '../shared/project'
import { parseFromMain, parseReply, PROTOCOL_VERSION, type AskAnswer, type FromEngine, type FromMain, type ReplyType, type RunAsk } from '../shared/protocol'
import type { Checkpoint } from '../shared/resume'
import { listAutomations } from './automations'
import { executeRun, memoryOf, resumePlan } from './runner'
import { openStore, type Store } from './store'

/** Un messaggio verso il principale, senza la versione (la aggiunge `send`). */
type Outgoing = FromEngine extends infer M ? (M extends { v: 1 } ? Omit<M, 'v'> : never) : never

export interface EngineDeps {
  send(message: unknown): void
  now?: () => number
  /** Il collegamento ai servizi AI: finto nelle prove. */
  streamChat?: typeof streamChat
  /** Il file dell'archivio; se manca, `<userData>/archivio.db`. ':memory:' nelle prove. */
  archive?: string
}

interface LiveRun {
  controller: AbortController
  seq: number
  asks: Map<string, { kind: RunAsk['kind']; resolve: (answer: AskAnswer) => void }>
}

interface Profile {
  id: string
  baseUrl: string
  local: boolean
}

/** Quanto aspettare una risposta del principale a una richiesta che non è uno strumento. */
const REQUEST_TIMEOUT = 30_000

export class Engine {
  private store: Store | null = null
  private profiles = new Map<string, Profile>()
  private lang: 'it' | 'en' = 'it'
  private runs = new Map<string, LiveRun>()
  private conversations = new Map<string, Map<string, ChatMessage[]>>()
  private requests = new Map<number, { type: ReplyType; resolve: (body: unknown) => void; reject: (error: unknown) => void }>()
  private nextId = 1
  private now: () => number
  private chatWith: typeof streamChat

  constructor(private deps: EngineDeps) {
    this.now = deps.now ?? Date.now
    this.chatWith = deps.streamChat ?? streamChat
  }

  private send(message: Outgoing): void {
    this.deps.send({ v: PROTOCOL_VERSION, ...message })
  }

  private log(level: 'info' | 'warn' | 'error', text: string): void {
    this.send({ type: 'log', level, text: text.slice(0, 4000) })
  }

  private reply(re: number, body: unknown): void {
    this.send({ type: 'reply', re, body })
  }

  /** Una richiesta al principale; la risposta si convalida con lo schema di quel tipo. */
  private request<T extends ReplyType>(type: T, body: Record<string, unknown>, timeout = REQUEST_TIMEOUT): Promise<unknown> {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = timeout > 0 ? setTimeout(() => (this.requests.delete(id), reject({ code: 'timeout', message: 'The main process did not answer.' })), timeout) : null
      this.requests.set(id, {
        type,
        resolve: (value) => (timer && clearTimeout(timer), resolve(value)),
        reject: (error) => (timer && clearTimeout(timer), reject(error)),
      })
      this.send({ type, id, ...body } as Outgoing)
    })
  }

  /** Un messaggio dal principale, non ancora convalidato. */
  receive(raw: unknown): void {
    const parsed = parseFromMain(raw)
    if (!parsed.ok) {
      console.error('[arnia] messaggio non valido', parsed.error)
      const id = (raw as { id?: unknown } | null)?.id
      if (typeof id === 'number' && Number.isInteger(id) && id >= 0) this.reply(id, { ok: false, code: 'bad-message' })
      return
    }
    void this.handle(parsed.message).catch((error: unknown) => this.log('error', `motore: ${String(error)}`))
  }

  private async handle(message: FromMain): Promise<void> {
    switch (message.type) {
      case 'reply': {
        const waiting = this.requests.get(message.re)
        if (!waiting) return
        this.requests.delete(message.re)
        const body = parseReply(waiting.type, message.body)
        if (body.ok) waiting.resolve(body.message)
        else waiting.reject({ code: 'bad-message', message: body.error })
        return
      }
      case 'hello':
        this.configure(message)
        return this.reply(message.id, this.open(message.userData))
      case 'config.update':
        return this.configure(message)
      case 'ping':
        return this.reply(message.id, { pong: true })
      case 'run.start':
        return this.reply(message.id, this.startRun(message))
      case 'run.answer':
        return this.answer(message.runId, message.askId, message.answer)
      case 'run.stop':
        return void this.stop(message.runId)
      case 'runs.stopAll':
        return this.reply(message.id, { stopped: this.stopAll() })
      case 'history.run':
        return this.reply(message.id, this.history(message.runId))
      case 'automations.list':
        return this.reply(message.id, { items: listAutomations() })
      case 'shutdown':
        this.shutdown()
        return this.reply(message.id, { ok: true })
      case 'automations.pause':
      case 'confirm.answer':
      case 'system':
        // Pacchetti successivi (docs/tappa-3.md, sezione 10).
        return
      default:
        // Richieste di pacchetti successivi: si risponde che non ci sono ancora.
        return this.reply(message.id, { ok: false, code: 'not-implemented' })
    }
  }

  private configure(message: Extract<FromMain, { type: 'hello' } | { type: 'config.update' }>): void {
    if (message.lang) this.lang = message.lang
    if (message.profiles) this.profiles = new Map(message.profiles.map((p) => [p.id, p]))
  }

  /** Apre l'archivio; le esecuzioni a mano rimaste a metà diventano "interrotte" (decisione 11.5). */
  private open(userData: string): { schema: number | 'newer'; recovering: boolean } {
    if (this.store) return { schema: 1, recovering: false }
    try {
      const opened = openStore(this.deps.archive ?? join(userData, 'archivio.db'), { now: this.now })
      if (opened.recovered) this.log('warn', `archivio: ${opened.recovered}`)
      this.store = opened.store
      const interrupted = this.store?.interruptManual(this.now()) ?? 0
      if (interrupted > 0) this.log('info', `archivio: ${interrupted} esecuzioni interrotte`)
      return { schema: opened.schema, recovering: false }
    } catch (error) {
      // Senza archivio le esecuzioni a mano funzionano lo stesso, ma non si salvano.
      this.log('error', `archivio non aperto: ${String(error)}`)
      return { schema: 1, recovering: false }
    }
  }

  /** Ciò che resta dell'ultima esecuzione a mano di questo progetto: serve a riprenderla, anche dopo un riavvio. */
  private checkpoint(projectId: string): Checkpoint | null {
    const last = this.store?.lastRun(projectId, 'manual')
    if (!last || !this.store) return null
    const loaded = loadProject(this.store.snapshotOf(last.snapshotHash))
    if (!loaded.ok) return null
    const checkpoint: Checkpoint = { project: loaded.project, done: [], values: {} }
    for (const event of this.store.eventsOf(last.id)) {
      if (event.type !== 'values') continue
      const moduleId = String(event.moduleId)
      checkpoint.values[moduleId] = (event.values ?? {}) as Record<string, unknown>
      if (!checkpoint.done.includes(moduleId)) checkpoint.done.push(moduleId)
    }
    return checkpoint
  }

  private startRun(message: Extract<FromMain, { type: 'run.start' }>): { ok: true; kept: string[] } | { ok: false; code: string } {
    if (this.runs.has(message.runId)) return { ok: false, code: 'busy' }
    const loaded = loadProject(message.project)
    if (!loaded.ok) return { ok: false, code: 'invalid' }
    const project = loaded.project
    const plan = resumePlan(message.kind === 'manual' ? this.checkpoint(project.id) : null, project, message.mode)
    if (plan === 'nothing') return { ok: false, code: 'nothing-to-resume' }

    const runId = message.runId
    const run: LiveRun = { controller: new AbortController(), seq: 0, asks: new Map() }
    this.runs.set(runId, run)
    const at = this.now()
    try {
      const hash = this.store?.saveSnapshot(project)
      if (hash) this.store!.insertRun({ id: runId, kind: message.kind, snapshotHash: hash, projectName: project.name, conversationId: message.conversationId, at })
      // I valori dei moduli tenuti restano nel punto di ripresa di questa esecuzione.
      for (const id of plan?.done ?? []) {
        const values = Object.fromEntries(Object.entries(plan!.values).filter(([key]) => key.startsWith(`${id}.`)))
        this.store?.appendEvent(runId, run.seq++, { type: 'values', moduleId: id, values }, at)
      }
    } catch (error) {
      this.log('error', `archivio: ${String(error)}`)
    }
    let memory = undefined
    if (message.kind === 'chat' && message.conversationId) {
      if (!this.conversations.has(message.conversationId)) this.conversations.set(message.conversationId, new Map())
      memory = memoryOf(this.conversations.get(message.conversationId)!)
    }
    // Prima la risposta a run.start, poi gli eventi: si comincia al giro successivo.
    setImmediate(() => void this.execute(runId, run, project, message, plan, memory))
    return { ok: true, kept: plan?.done ?? [] }
  }

  private async execute(
    runId: string,
    run: LiveRun,
    project: Project,
    message: Extract<FromMain, { type: 'run.start' }>,
    plan: { done: string[]; values: Record<string, unknown> } | null,
    memory: ReturnType<typeof memoryOf> | undefined,
  ): Promise<void> {
    const signal = run.controller.signal
    let outcome: 'done' | 'stopped' | 'error' = 'error'
    try {
      outcome = await executeRun(
        {
          project,
          kind: message.kind,
          mode: message.mode,
          message: message.message,
          answers: message.answers,
          lang: message.lang ?? this.lang,
          resume: plan ?? undefined,
          memory,
        },
        {
          emit: (event) => this.emit(runId, run, event),
          local: (id) => this.profiles.get(id)?.local === true,
          chat: (call, onDelta, s) => this.chat(runId, call, onDelta, s),
          tool: (request, s) => this.tool(runId, request, s),
          serverTools: (servers, s) => this.serverTools(runId, servers, s),
          ask: (ask, site, s) => this.ask(runId, run, ask, site, s),
        },
        signal,
      )
    } catch (error) {
      this.log('error', `esecuzione ${runId}: ${String(error)}`)
      this.emit(runId, run, { type: 'error', code: 'module', cause: { message: String(error) } })
    } finally {
      this.runs.delete(runId)
      try {
        this.store?.endRun(runId, outcome, '', this.now())
      } catch (error) {
        this.log('error', `archivio: ${String(error)}`)
      }
      this.send({ type: 'run.ended', runId, outcome, summary: '' })
    }
  }

  private emit(runId: string, run: LiveRun, event: RunEvent): void {
    const seq = run.seq++
    // Gli spezzoni di testo non si salvano: il testo intero arriva con il passo.
    if (event.type !== 'delta') {
      try {
        this.store?.appendEvent(runId, seq, event, this.now())
      } catch (error) {
        this.log('error', `archivio: ${String(error)}`)
      }
    }
    this.send({ type: 'run.event', runId, seq, event })
  }

  private ask(runId: string, run: LiveRun, ask: RunAsk, site: string, signal: AbortSignal): Promise<AskAnswer> {
    const stopped: AskAnswer = ask.kind === 'step' ? false : null
    if (signal.aborted) return Promise.resolve(stopped)
    const askId = randomUUID()
    try {
      this.store?.openPending({ id: askId, runId, site, kind: ask.kind, question: ask.payload, at: this.now() })
    } catch (error) {
      this.log('error', `archivio: ${String(error)}`)
    }
    return new Promise((resolve) => {
      const done = (answer: AskAnswer) => {
        signal.removeEventListener('abort', abort)
        run.asks.delete(askId)
        resolve(answer)
      }
      const abort = () => done(stopped)
      signal.addEventListener('abort', abort)
      run.asks.set(askId, { kind: ask.kind, resolve: done })
      this.send({ type: 'run.ask', runId, askId, ...ask })
    })
  }

  /** Una risposta della persona: vale solo per una domanda aperta di quel tipo. */
  private answer(runId: string, askId: string, answer: AskAnswer): void {
    const open = this.runs.get(runId)?.asks.get(askId)
    if (!open) return
    const fits =
      open.kind === 'input'
        ? typeof answer === 'string' || answer === null
        : open.kind === 'review'
          ? answer === null || (typeof answer === 'object' && answer !== null)
          : typeof answer === 'boolean' || answer === 'all'
    if (!fits) return this.log('warn', `risposta non valida per ${askId}`)
    try {
      this.store?.answerPending(askId, answer, 'window', this.now())
    } catch (error) {
      this.log('error', `archivio: ${String(error)}`)
    }
    open.resolve(answer)
  }

  private stop(runId: string): boolean {
    const run = this.runs.get(runId)
    if (!run) return false
    run.controller.abort()
    try {
      this.store?.cancelPending(runId, this.now())
    } catch {
      // L'archivio non risponde: l'esecuzione si ferma comunque.
    }
    return true
  }

  private stopAll(): number {
    let stopped = 0
    for (const runId of [...this.runs.keys()]) if (this.stop(runId)) stopped++
    return stopped
  }

  private history(runId: string): { ok: true; run: Record<string, unknown>; events: Record<string, unknown>[] } | { ok: false; code: string } {
    const run = this.store?.runOf(runId)
    if (!run) return { ok: false, code: 'unknown-run' }
    return { ok: true, run: { ...run }, events: this.store!.eventsOf(runId) }
  }

  private async chat(runId: string, call: ModelCall, onDelta: (text: string) => void, signal: AbortSignal) {
    const profile = this.profiles.get(call.profile)
    if (!profile) throw { code: 'unknown-profile', message: call.profile }
    // La chiave la tiene il processo principale: la dà una richiesta per volta, solo per un'esecuzione che usa quel servizio.
    const secret = (await this.request('secret.get', { kind: 'profile', of: profile.id, runId })) as { ok: boolean; value?: string }
    if (!secret.ok) throw { code: 'unknown-profile', message: call.profile }
    try {
      return await this.chatWith(
        {
          baseUrl: profile.baseUrl,
          apiKey: secret.value || undefined,
          model: call.model,
          messages: call.messages,
          temperature: call.temperature,
          tools: call.tools,
          json: call.json === true,
        },
        onDelta,
        signal,
      )
    } catch (error) {
      if (signal.aborted) throw error
      throw {
        code: error instanceof LlmError ? error.code : 'unknown',
        message: error instanceof Error ? error.message : String(error),
        status: error instanceof LlmError ? error.status : undefined,
      }
    }
  }

  private async tool(runId: string, request: ToolRequest, signal: AbortSignal): Promise<string> {
    const requestId = randomUUID()
    const abort = () => this.send({ type: 'tool.abort', requestId })
    signal.addEventListener('abort', abort)
    try {
      // Una conferma della persona può durare quanto vuole: nessun limite di tempo.
      const reply = (await this.request('tool.run', { runId, requestId, request }, 0)) as { ok: true; text: string } | { ok: false; code: string; message: string }
      if (!reply.ok) throw { code: reply.code, message: reply.message }
      return reply.text
    } finally {
      signal.removeEventListener('abort', abort)
    }
  }

  private async serverTools(runId: string, servers: string[], _signal: AbortSignal): Promise<ServerTool[]> {
    const reply = (await this.request('mcp.tools', { runId, servers }, 0)) as { ok: true; tools: ServerTool[] } | { ok: false; code: string; message: string; server: string }
    if (!reply.ok) throw { code: reply.code, message: reply.message, server: reply.server }
    return reply.tools
  }

  /** Chiusura: le esecuzioni in corso si fermano, l'archivio si chiude pulito. */
  shutdown(): void {
    for (const [runId, run] of this.runs) {
      run.controller.abort()
      try {
        this.store?.endRun(runId, 'interrupted', 'shutdown', this.now())
      } catch {
        // Si chiude comunque.
      }
    }
    this.runs.clear()
    try {
      this.store?.close()
    } catch (error) {
      console.error('[arnia] archivio non chiuso', error)
    }
    this.store = null
  }
}
