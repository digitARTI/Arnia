// Server MCP: programmi o indirizzi che offrono strumenti agli agenti (Model Context Protocol).
// Li aggiunge la persona su questo computer: un progetto può solo nominarli, mai portarne di nuovi.
// Qui ci sono l'archivio dei server e il collegamento, che parla JSON-RPC su due vie:
// un programma avviato sul computer (righe su ingresso e uscita) o un indirizzo web (richieste POST).
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname } from 'node:path'
import type { McpPolicy, McpServerInfo, McpTool, SaveMcpInput, SaveMcpResult } from '../shared/mcp'
import { textLimited } from '../shared/http'
import { checkUrl, type SystemCrypto } from './profiles'

export type { McpPolicy, McpServerInfo, McpTool, SaveMcpInput, SaveMcpResult }

interface Stored {
  id: string
  name: string
  kind: 'stdio' | 'http'
  target: string
  token?: string
  tools: McpTool[]
  policies: Record<string, McpPolicy>
}

const PROTOCOL = '2025-06-18'
const START_TIMEOUT = 60_000
const CALL_TIMEOUT = 120_000
const MAX_RESULT = 20_000
const MAX_TOOLS = 100
/** Quanto può essere lunga una risposta di un server in rete. */
const MAX_REPLY_BYTES = 8 * 1024 * 1024

// Le sole variabili d'ambiente che servono ad avviare un programma e a trovarne altri.
// Tutto il resto (chiavi, codici d'accesso, impostazioni di Arnia) resta fuori dal programma del server.
const KEPT_ENV = new Set(
  [
    'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TERM',
    'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'PATHEXT', 'TEMP', 'TMP', 'USERPROFILE', 'USERNAME',
    'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'COMMONPROGRAMFILES',
    'HOMEDRIVE', 'HOMEPATH', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS',
  ],
)

/** L'ambiente minimo per un programma MCP. Su Windows i nomi delle variabili non distinguono le maiuscole. */
export function minimalEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const kept: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && KEPT_ENV.has(name.toUpperCase())) kept[name] = value
  }
  return kept
}

/** Divide una riga di comando in programma e argomenti, rispettando le virgolette. */
export function splitCommand(line: string): string[] {
  const parts: string[] = []
  let current = ''
  let quote = ''
  let open = false
  for (const char of line.trim()) {
    if (quote) {
      if (char === quote) quote = ''
      else current += char
    } else if (char === '"' || char === "'") {
      quote = char
      open = true
    } else if (/\s/.test(char)) {
      if (current || open) parts.push(current)
      current = ''
      open = false
    } else current += char
  }
  if (current || open) parts.push(current)
  return parts
}

const slug = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 24) || 'server'

export class McpStore {
  private servers: Stored[] = []

  constructor(
    private file: string,
    private crypto: SystemCrypto,
  ) {
    try {
      const data: unknown = JSON.parse(readFileSync(file, 'utf8'))
      if (Array.isArray(data)) {
        this.servers = data.filter(
          (s): s is Stored =>
            typeof s?.id === 'string' && typeof s?.name === 'string' && typeof s?.target === 'string' && (s?.kind === 'stdio' || s?.kind === 'http'),
        )
        for (const server of this.servers) {
          server.tools = Array.isArray(server.tools) ? server.tools : []
          server.policies = typeof server.policies === 'object' && server.policies !== null ? server.policies : {}
        }
      }
    } catch {
      // Nessun server ancora.
    }
  }

  private write(): void {
    mkdirSync(dirname(this.file), { recursive: true })
    const temporary = `${this.file}.tmp`
    writeFileSync(temporary, JSON.stringify(this.servers, null, 2), 'utf8')
    renameSync(temporary, this.file)
  }

  private info(server: Stored): McpServerInfo {
    return {
      id: server.id,
      name: server.name,
      kind: server.kind,
      target: server.target,
      hasToken: Boolean(server.token),
      tools: server.tools.map((tool) => ({ ...tool, policy: this.policy(server.id, tool.name) })),
    }
  }

  list(): McpServerInfo[] {
    return this.servers.map((server) => this.info(server))
  }

  get(id: string): { id: string; name: string; kind: 'stdio' | 'http'; target: string; token?: string } | null {
    const server = this.servers.find((s) => s.id === id)
    if (!server) return null
    return { id: server.id, name: server.name, kind: server.kind, target: server.target, token: server.token ? this.crypto.decrypt(server.token) : undefined }
  }

  /** Uno strumento nuovo chiede sempre il permesso, finché la persona non decide altrimenti. */
  policy(id: string, tool: string): McpPolicy {
    return this.servers.find((s) => s.id === id)?.policies[tool] ?? 'ask'
  }

  knows(id: string, tool: string): boolean {
    return this.servers.find((s) => s.id === id)?.tools.some((t) => t.name === tool) === true
  }

  save(input: SaveMcpInput): SaveMcpResult {
    const name = (input.name ?? '').trim()
    if (!name || name.length > 60) return { ok: false, code: 'bad-name' }
    const kind = input.kind === 'http' ? 'http' : 'stdio'
    let target = (input.target ?? '').trim()
    if (kind === 'http') {
      const url = checkUrl(target)
      if (!url) return { ok: false, code: 'bad-url' }
      target = url
    } else if (splitCommand(target).length === 0 || target.length > 2000) return { ok: false, code: 'bad-command' }
    const token = (input.token ?? '').trim()
    if (token && !this.crypto.available()) return { ok: false, code: 'no-keychain' }
    // Il codice del server viene dal nome: lo stesso nome su un altro computer dà lo stesso codice.
    let id = slug(name)
    for (let n = 2; this.servers.some((s) => s.id === id); n++) id = `${slug(name)}-${n}`
    const server: Stored = { id, name, kind, target, tools: [], policies: {} }
    if (token && kind === 'http') server.token = this.crypto.encrypt(token)
    this.servers.push(server)
    this.write()
    return { ok: true, server: this.info(server) }
  }

  remove(id: string): void {
    this.servers = this.servers.filter((s) => s.id !== id)
    this.write()
  }

  setTools(id: string, tools: McpTool[]): McpServerInfo | null {
    const server = this.servers.find((s) => s.id === id)
    if (!server) return null
    server.tools = tools
    this.write()
    return this.info(server)
  }

  setPolicy(id: string, tool: string, policy: McpPolicy): McpServerInfo | null {
    const server = this.servers.find((s) => s.id === id)
    if (!server || !server.tools.some((t) => t.name === tool)) return null
    server.policies[tool] = policy
    this.write()
    return this.info(server)
  }
}

export class McpError extends Error {
  constructor(
    public code: 'start' | 'timeout' | 'protocol' | 'closed' | 'http' | 'tool',
    message: string,
  ) {
    super(message)
  }
}

interface Transport {
  request(method: string, params: unknown, signal: AbortSignal | undefined, timeout: number): Promise<unknown>
  notify(method: string, params?: unknown): Promise<void>
  close(): void
}

type RpcReply = { id?: unknown; result?: unknown; error?: { message?: unknown } }

const waitFor = <T>(work: Promise<T>, signal: AbortSignal | undefined, timeout: number, onCancel?: () => void): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      onCancel?.()
      reject(new McpError('timeout', 'The server did not answer in time.'))
    }, timeout)
    const abort = () => {
      clearTimeout(timer)
      onCancel?.()
      reject(new McpError('closed', 'Stopped.'))
    }
    if (signal?.aborted) return abort()
    signal?.addEventListener('abort', abort, { once: true })
    work.then(
      (value) => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        reject(error)
      },
    )
  })

/** Un programma sul computer: un messaggio JSON per riga, in entrata e in uscita. */
class StdioTransport implements Transport {
  private child: ChildProcess
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
  private next = 1
  private buffer = ''
  private errors = ''
  private dead: McpError | null = null

  constructor(command: string) {
    const [program, ...args] = splitCommand(command)
    const windows = process.platform === 'win32'
    // Su Windows molti programmi (npx, uvx) sono file .cmd, che si avviano solo attraverso l'interprete:
    // lì la riga passa così com'è, come se la persona l'avesse scritta in un terminale.
    const options = { cwd: homedir(), env: minimalEnv(process.env), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] as ['pipe', 'pipe', 'pipe'] }
    this.child = windows ? spawn(command, { ...options, shell: true }) : spawn(program, args, options)
    const fail = (error: McpError) => {
      if (this.dead) return
      this.dead = error
      for (const waiting of this.pending.values()) waiting.reject(error)
      this.pending.clear()
    }
    this.child.on('error', (error) => fail(new McpError('start', error.message)))
    this.child.on('exit', () => fail(new McpError('closed', this.errors.trim().split('\n').slice(-3).join(' ') || 'The program has ended.')))
    this.child.stdin?.on('error', () => {})
    this.child.stderr?.setEncoding('utf8').on('data', (text: string) => {
      this.errors = (this.errors + text).slice(-2000)
    })
    this.child.stdout?.setEncoding('utf8').on('data', (text: string) => {
      this.buffer += text
      let end: number
      while ((end = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, end).trim()
        this.buffer = this.buffer.slice(end + 1)
        if (!line) continue
        let message: RpcReply & { method?: unknown }
        try {
          message = JSON.parse(line)
        } catch {
          continue
        }
        if (typeof message.id === 'number' && message.method === undefined) {
          const waiting = this.pending.get(message.id)
          this.pending.delete(message.id)
          if (!waiting) continue
          if (message.error) waiting.reject(new McpError('protocol', String(message.error.message ?? 'Error')))
          else waiting.resolve(message.result)
        } else if (message.id !== undefined && typeof message.method === 'string') {
          // Richieste del server (per esempio di generare testo): Arnia non le esaudisce.
          this.send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Not supported' } })
        }
      }
      if (this.buffer.length > 5_000_000) this.buffer = ''
    })
  }

  private send(message: unknown): void {
    this.child.stdin?.write(`${JSON.stringify(message)}\n`)
  }

  request(method: string, params: unknown, signal: AbortSignal | undefined, timeout: number): Promise<unknown> {
    if (this.dead) return Promise.reject(this.dead)
    const id = this.next++
    const work = new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.send({ jsonrpc: '2.0', id, method, params })
    })
    return waitFor(work, signal, timeout, () => {
      this.pending.delete(id)
      if (!this.dead) this.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id } })
    })
  }

  async notify(method: string, params?: unknown): Promise<void> {
    if (!this.dead) this.send({ jsonrpc: '2.0', method, params })
  }

  close(): void {
    this.child.stdin?.end()
    const child = this.child
    if (process.platform === 'win32' && child.pid) {
      // Con l'interprete di mezzo va chiuso tutto il ramo di processi.
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {})
    } else setTimeout(() => child.kill(), 500).unref()
  }
}

/** Un indirizzo web: ogni messaggio è una richiesta POST; la risposta è JSON o un flusso di eventi. */
class HttpTransport implements Transport {
  private next = 1
  private session = ''
  version = ''

  constructor(
    private url: string,
    private token: string | undefined,
  ) {}

  private async post(body: unknown, signal: AbortSignal): Promise<Response> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
    if (this.token) headers.Authorization = `Bearer ${this.token}`
    if (this.session) headers['Mcp-Session-Id'] = this.session
    if (this.version) headers['MCP-Protocol-Version'] = this.version
    let response: Response
    try {
      // Nessun reindirizzamento: il codice d'accesso va solo all'indirizzo scelto dalla persona.
      response = await fetch(this.url, { method: 'POST', headers, body: JSON.stringify(body), signal, redirect: 'error' })
    } catch (error) {
      if (signal.aborted) throw new McpError('closed', 'Stopped.')
      throw new McpError('start', error instanceof Error ? error.message : String(error))
    }
    const session = response.headers.get('mcp-session-id')
    if (session) this.session = session
    return response
  }

  request(method: string, params: unknown, signal: AbortSignal | undefined, timeout: number): Promise<unknown> {
    const id = this.next++
    const controller = new AbortController()
    const work = (async () => {
      const response = await this.post({ jsonrpc: '2.0', id, method, params }, controller.signal)
      if (!response.ok) throw new McpError('http', `HTTP ${response.status}`)
      const { text, cut } = await textLimited(response, MAX_REPLY_BYTES)
      if (cut) throw new McpError('protocol', 'The answer is too long.')
      const replies: RpcReply[] = []
      if ((response.headers.get('content-type') ?? '').includes('text/event-stream')) {
        for (const event of text.split(/\r?\n\r?\n/)) {
          const data = event
            .split(/\r?\n/)
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trimStart())
            .join('\n')
          if (!data) continue
          try {
            replies.push(JSON.parse(data))
          } catch {
            // Un evento che non è JSON si ignora.
          }
        }
      } else {
        try {
          replies.push(JSON.parse(text))
        } catch {
          throw new McpError('protocol', 'The answer is not JSON.')
        }
      }
      const reply = replies.find((r) => r.id === id)
      if (!reply) throw new McpError('protocol', 'The server gave no answer.')
      if (reply.error) throw new McpError('protocol', String(reply.error.message ?? 'Error'))
      return reply.result
    })()
    return waitFor(work, signal, timeout, () => controller.abort())
  }

  async notify(method: string, params?: unknown): Promise<void> {
    await this.post({ jsonrpc: '2.0', method, params }, AbortSignal.timeout(10_000)).then(
      (response) => void response.body?.cancel(),
      () => {},
    )
  }

  close(): void {
    if (!this.session) return
    const headers: Record<string, string> = { 'Mcp-Session-Id': this.session }
    if (this.token) headers.Authorization = `Bearer ${this.token}`
    void fetch(this.url, { method: 'DELETE', headers, redirect: 'error', signal: AbortSignal.timeout(5000) }).catch(() => {})
  }
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

/** Tiene aperti i collegamenti ai server in uso e li chiude alla fine. */
export class McpHub {
  private open = new Map<string, Promise<Transport>>()

  constructor(private store: McpStore) {}

  private connect(id: string, signal?: AbortSignal): Promise<Transport> {
    const existing = this.open.get(id)
    if (existing) return existing
    const server = this.store.get(id)
    if (!server) return Promise.reject(new McpError('start', 'Unknown server.'))
    const transport: Transport = server.kind === 'http' ? new HttpTransport(server.target, server.token) : new StdioTransport(server.target)
    const ready = (async () => {
      try {
        const result = record(
          await transport.request(
            'initialize',
            { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'Arnia', version: '0.1.0' } },
            signal,
            START_TIMEOUT,
          ),
        )
        if (transport instanceof HttpTransport) transport.version = typeof result.protocolVersion === 'string' ? result.protocolVersion : PROTOCOL
        await transport.notify('notifications/initialized')
        return transport
      } catch (error) {
        transport.close()
        this.open.delete(id)
        throw error
      }
    })()
    this.open.set(id, ready)
    return ready
  }

  private async call(id: string, method: string, params: unknown, signal: AbortSignal | undefined, timeout: number): Promise<unknown> {
    const transport = await this.connect(id, signal)
    try {
      return await transport.request(method, params, signal, timeout)
    } catch (error) {
      // Un collegamento caduto si riapre alla prossima richiesta.
      if (error instanceof McpError && (error.code === 'closed' || error.code === 'start') && !signal?.aborted) this.close(id)
      throw error
    }
  }

  /** Chiede al server i suoi strumenti e li ricorda nell'archivio. */
  async discover(id: string, signal?: AbortSignal): Promise<McpServerInfo> {
    const tools: McpTool[] = []
    let cursor: unknown
    do {
      const page = record(await this.call(id, 'tools/list', cursor ? { cursor } : {}, signal, START_TIMEOUT))
      for (const item of Array.isArray(page.tools) ? page.tools : []) {
        const tool = record(item)
        if (typeof tool.name !== 'string' || !tool.name) continue
        tools.push({
          name: tool.name,
          description: typeof tool.description === 'string' ? tool.description.slice(0, 2000) : '',
          parameters: Object.keys(record(tool.inputSchema)).length > 0 ? record(tool.inputSchema) : { type: 'object', properties: {} },
          readOnly: record(tool.annotations).readOnlyHint === true,
        })
      }
      cursor = typeof page.nextCursor === 'string' && page.nextCursor ? page.nextCursor : undefined
    } while (cursor && tools.length < MAX_TOOLS)
    const info = this.store.setTools(id, tools.slice(0, MAX_TOOLS))
    if (!info) throw new McpError('start', 'Unknown server.')
    return info
  }

  /** Usa uno strumento e ne restituisce il testo. Un errore dichiarato dallo strumento diventa un McpError 'tool'. */
  async callTool(id: string, name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
    const result = record(await this.call(id, 'tools/call', { name, arguments: args }, signal, CALL_TIMEOUT))
    const parts = (Array.isArray(result.content) ? result.content : []).map((item) => {
      const part = record(item)
      if (part.type === 'text' && typeof part.text === 'string') return part.text
      if (part.type === 'resource' && typeof record(part.resource).text === 'string') return record(part.resource).text as string
      return `[${typeof part.type === 'string' ? part.type : 'content'}]`
    })
    let text = parts.join('\n')
    if (!text && result.structuredContent !== undefined) text = JSON.stringify(result.structuredContent)
    if (text.length > MAX_RESULT) text = `${text.slice(0, MAX_RESULT)}\n[cut: the result was longer]`
    if (result.isError === true) throw new McpError('tool', text || 'The tool failed.')
    return text
  }

  close(id: string): void {
    const ready = this.open.get(id)
    this.open.delete(id)
    ready?.then(
      (transport) => transport.close(),
      () => {},
    )
  }

  closeAll(): void {
    for (const id of [...this.open.keys()]) this.close(id)
  }
}
