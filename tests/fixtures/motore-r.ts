// Attrezzi per le prove del pacchetto R: il motore nello stesso processo, con orologio finto, un finto
// processo principale (gate.begin, tool.run, secret.get) e un finto modello con un copione. Un "arresto"
// si simula abbandonando il motore a metà (nessuna scrittura in più) e aprendone un altro sullo stesso archivio.
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cartellaTemporanea } from './cartelle'
import { Engine, type EngineDeps } from '../../src/engine/engine'
import type { Clock } from '../../src/engine/triggers/types'
import type { ModelCall } from '../../src/shared/engine'
import type { ChatResult } from '../../src/shared/openai'
import { PROTOCOL_VERSION } from '../../src/shared/protocol'

export type Message = Record<string, unknown> & { type: string }

/** Un orologio finto: i timer partono solo con `advance`. */
export class FakeClock implements Clock {
  at = Date.UTC(2026, 11, 11, 9, 0, 0)
  private timers: { due: number; callback: () => void; handle: number }[] = []
  private next = 1
  now = (): number => this.at
  setTimeout = (callback: () => void, ms: number): unknown => {
    const handle = this.next++
    this.timers.push({ due: this.at + ms, callback, handle })
    return handle
  }
  clearTimeout = (handle: unknown): void => {
    this.timers = this.timers.filter((t) => t.handle !== handle)
  }
  advance(ms: number): void {
    const until = this.at + ms
    for (;;) {
      const due = this.timers.filter((t) => t.due <= until).sort((a, b) => a.due - b.due)[0]
      if (!due) break
      this.timers = this.timers.filter((t) => t !== due)
      this.at = due.due
      due.callback()
    }
    this.at = until
  }
}

/** Il copione del modello: riceve la chiamata e il suo numero (da 1), restituisce la risposta o una promessa che non finisce. */
export type Script = (request: { messages: ModelCall['messages']; model: string }, n: number) => ChatResult | Promise<ChatResult>

/** Una promessa che non finisce: il servizio non risponde mai (per simulare un arresto lì). */
export const never = <T>(): Promise<T> => new Promise<T>(() => {})

export interface ToolHandler {
  /** Che cosa fa il finto principale con uno strumento: risponde, oppure tace (arresto prima della risposta). */
  (request: Record<string, unknown>, reply: (body: unknown) => void): void
}

export const sha = (text: string): string => createHash('sha256').update(text).digest('hex')

/** La chiave dei webhook delle prove: il finto principale dà al motore solo la sua impronta. */
export const WEBHOOK_KEY = 'chiave-di-prova'
/** Un percorso valido per un webhook: 32 byte casuali in base64url. */
export const webhookPath = (): string => randomBytes(32).toString('base64url')

export class Rig {
  engine: Engine
  received: Message[] = []
  modelCalls = 0
  private nextId = 1
  private waiting = new Map<number, (body: unknown) => void>()
  private listeners: ((m: Message) => void)[] = []
  gate: (m: Message) => unknown = () => ({ ok: true })
  /** La risposta a gate.authorize, per gli strumenti che il motore esegue da sé (Sposta file, Salva bozza email). */
  authorize: (m: Message) => unknown = () => ({ ok: true })
  /**
   * La risposta a document.text (il testo di un PDF o Word arrivato in una cartella osservata), come la dà il
   * principale. Senza, il motore aspetterebbe DOCUMENT_TEXT_TIMEOUT (7 minuti veri) prima di partire.
   */
  documentText: (m: Message) => unknown = () => ({ text: null, more: 0 })
  /** Gli strumenti dei server che il finto principale offre. */
  serverTools: Record<string, unknown>[] = []
  /** L'impronta della chiave di un webhook, come la dà il custode del principale (W). */
  webhookDigest: (automationId: string) => unknown = () => ({ ok: true, value: sha(WEBHOOK_KEY) })
  /** La risposta a secret.get: la chiave vuota di un servizio, l'impronta di un webhook; si cambia per l'email. */
  secret: (m: Message) => unknown = (m) => (m.kind === 'webhook-digest' ? this.webhookDigest(m.of as string) : { ok: true, value: '' })

  constructor(
    public archive: string,
    public clock: FakeClock,
    public script: Script,
    public onTool: ToolHandler,
    extra: Partial<EngineDeps> = {},
  ) {
    this.engine = new Engine({
      ...extra,
      send: (raw) => this.receive(raw as Message),
      clock,
      archive,
      streamChat: (async (req: { messages: ModelCall['messages']; model: string }, onDelta: (t: string) => void, signal?: AbortSignal) => {
        this.modelCalls += 1
        // Come il servizio vero: una richiesta fermata finisce subito.
        const stopped = new Promise<never>((_resolve, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted'))))
        const result = await Promise.race([this.script(req, this.modelCalls), stopped])
        if (result.text) onDelta(result.text)
        return result
      }) as never,
    })
  }

  private receive(m: Message): void {
    this.received.push(m)
    if (m.type === 'reply') this.waiting.get(m.re as number)?.(m.body)
    else if (m.type === 'secret.get') this.reply(m, this.secret(m))
    else if (m.type === 'gate.begin') this.reply(m, this.gate(m))
    else if (m.type === 'gate.authorize') this.reply(m, this.authorize(m))
    else if (m.type === 'document.text') this.reply(m, this.documentText(m))
    else if (m.type === 'mcp.tools') this.reply(m, { ok: true, tools: this.serverTools })
    else if (m.type === 'tool.run') this.onTool(m.request as Record<string, unknown>, (body) => this.reply(m, body))
    for (const listener of [...this.listeners]) listener(m)
  }

  send(message: Record<string, unknown>): void {
    this.engine.receive({ v: PROTOCOL_VERSION, ...message })
  }

  reply(m: Message, body: unknown): void {
    queueMicrotask(() => this.send({ type: 'reply', re: m.id, body }))
  }

  request(message: Record<string, unknown>): Promise<unknown> {
    const id = this.nextId++
    return new Promise((resolve) => {
      this.waiting.set(id, resolve)
      this.send({ ...message, id })
    })
  }

  until(test: (m: Message) => boolean, timeout = 5_000): Promise<Message> {
    const found = this.received.find(test)
    if (found) return Promise.resolve(found)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('messaggio non arrivato')), timeout)
      const listener = (m: Message) => {
        if (!test(m)) return
        clearTimeout(timer)
        this.listeners = this.listeners.filter((l) => l !== listener)
        resolve(m)
      }
      this.listeners.push(listener)
    })
  }

  hello(
    profiles = [{ id: 'ollama', baseUrl: 'http://127.0.0.1:1', local: true }, { id: 'rete', baseUrl: 'https://example.invalid', local: false }],
    // Il webhook su una porta libera: le prove non usano la 47321 vera.
    settings: Record<string, unknown> = { webhookPort: 0 },
  ): Promise<unknown> {
    return this.request({ type: 'hello', userData: tmpdir(), lang: 'it', settings, profiles, mcpServers: [] })
  }

  ended(runId: string): Promise<Message> {
    return this.until((m) => m.type === 'run.ended' && m.runId === runId)
  }
}

/** Una cartella di lavoro vera: il finto principale ci scrive davvero, così la verifica dopo un arresto la legge. */
export function workFolder(): string {
  return cartellaTemporanea('arnia-r-lavoro-')
}

export function archiveFile(): string {
  return join(cartellaTemporanea('arnia-r-archivio-'), 'archivio.db')
}

/** Il finto principale che scrive davvero i file e conta gli effetti, per percorso. */
export function writer(folder: string, counts: Map<string, number>, mode: 'reply' | 'silent-after' | 'silent-before' = 'reply'): ToolHandler {
  return (request, reply) => {
    const args = request.args as { path?: string; content?: string }
    if (request.name === 'write_file' && mode !== 'silent-before') {
      writeFileSync(join(folder, args.path!), args.content!)
      counts.set(args.path!, (counts.get(args.path!) ?? 0) + 1)
    } else if (request.server && mode !== 'silent-before') {
      counts.set(`${String(request.server)}:${String(request.name)}`, (counts.get(`${String(request.server)}:${String(request.name)}`) ?? 0) + 1)
    }
    if (mode === 'reply') reply({ ok: true, text: `Written ${args.path ?? ''}` })
  }
}

export const fileText = (folder: string, name: string): string | null => (existsSync(join(folder, name)) ? readFileSync(join(folder, name), 'utf8') : null)

/** Un progetto: Ingresso → Agente che può scrivere file → Uscita. */
export function agentProject(folder: string, options: { profile?: string; priceIn?: number; priceOut?: number; approval?: boolean } = {}): Record<string, unknown> {
  const agent = {
    id: 'agente',
    type: 'agent',
    name: 'Agente',
    config: {
      profile: options.profile ?? 'ollama',
      model: 'finto',
      readFiles: true,
      writeFiles: true,
      folder,
      web: false,
      confirmWrites: 'ask',
      maxTurns: 8,
      ...(options.priceIn !== undefined ? { priceIn: options.priceIn, priceOut: options.priceOut ?? options.priceIn } : {}),
    },
  }
  const modules: Record<string, unknown>[] = [{ id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Che cosa?' } }, agent]
  const connections = [{ from: { module: 'domanda', port: 'text' }, to: { module: 'agente', port: 'prompt' } }]
  if (options.approval) {
    modules.push({ id: 'controllo', type: 'approval', name: 'Controllo', config: { message: 'Va bene?' } })
    connections.push({ from: { module: 'agente', port: 'text' }, to: { module: 'controllo', port: 'text' } })
    connections.push({ from: { module: 'controllo', port: 'approved' }, to: { module: 'risposta', port: 'text' } })
  } else connections.push({ from: { module: 'agente', port: 'text' }, to: { module: 'risposta', port: 'text' } })
  modules.push({ id: 'risposta', type: 'output', name: 'Risposta', config: { format: 'plain' } })
  return {
    format: 'arnia.project',
    version: 1,
    id: 'prova-r',
    name: 'Prova R',
    description: '',
    modules,
    connections,
    permissions: { folders: [folder], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
  }
}

/** Il copione tipico, come un modello vero: se non ha ancora il risultato dello strumento scrive `uscita.txt`, poi risponde. */
export const writeThenAnswer =
  (content = 'ciao', tool = 'write_file'): Script =>
  (req, n) =>
    req.messages.at(-1)?.role === 'tool'
      ? { text: 'Fatto' }
      : { text: '', toolCalls: [{ id: `c${n}`, name: tool, arguments: tool === 'write_file' ? JSON.stringify({ path: 'uscita.txt', content }) : '{"a":1}' }] }

/** Salva un'automazione e restituisce il suo codice. */
export async function saveAutomation(rig: Rig, project: Record<string, unknown>, definition: Record<string, unknown> = {}): Promise<string> {
  const saved = (await rig.request({
    type: 'automation.save',
    definition: { name: 'Riepilogo', trigger: { kind: 'webhook', config: { path: webhookPath() } }, inputs: { domanda: 'testo' }, enabled: true, ...definition },
    snapshot: project,
    ledger: 'firma',
  })) as { ok: boolean; id: string; errors?: string[] }
  if (!saved.ok) throw new Error(`automazione non salvata: ${JSON.stringify(saved.errors)}`)
  return saved.id
}

/** Aspetta che i giri di setImmediate e microtask finiscano. */
export const settle = async (rounds = 10): Promise<void> => {
  for (let i = 0; i < rounds; i++) await new Promise((resolve) => setImmediate(resolve))
}

/** Come un innesco: fa partire un'esecuzione dell'automazione con i suoi dati. */
export function fire(rig: Rig, automationId: string, fields: Record<string, string> = { testo: 'Scrivi il file' }, dedupKey: string | null = null): { ok: boolean; runId?: string; code?: string } {
  const automations = (rig.engine as unknown as { automations: { dispatch(id: string, p: unknown, k: string | null): { ok: boolean; runId?: string; code?: string } } }).automations
  return automations.dispatch(automationId, { fields, untrusted: false }, dedupKey)
}
