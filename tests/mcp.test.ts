// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { McpError, McpHub, McpStore, splitCommand } from '../src/main/mcp'

const crypto = { available: () => true, encrypt: (text: string) => `cifrato:${text}`, decrypt: (data: string) => data.replace('cifrato:', '') }
const fixture = join(__dirname, 'fixtures', 'mcp-prova.mjs')
const command = `node "${fixture}"`

let dir: string
let hub: McpHub | null = null
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'arnia-mcp-'))
})
afterEach(async () => {
  hub?.closeAll()
  hub = null
  await new Promise((r) => setTimeout(r, 300))
  rmSync(dir, { recursive: true, force: true })
})
const store = () => new McpStore(join(dir, 'mcp.json'), crypto)

describe('riga di comando', () => {
  it('si divide rispettando le virgolette', () => {
    expect(splitCommand('npx -y @x/server "C:\\Le mie cose" \'a b\' ""')).toEqual(['npx', '-y', '@x/server', 'C:\\Le mie cose', 'a b', ''])
    expect(splitCommand('   ')).toEqual([])
  })
})

describe('archivio dei server', () => {
  it('salva, rilegge e rimuove; il codice viene dal nome', () => {
    const first = store()
    const saved = first.save({ name: 'Conti di Prova', kind: 'stdio', target: command })
    expect(saved).toMatchObject({ ok: true, server: { id: 'conti-di-prova', name: 'Conti di Prova', kind: 'stdio', hasToken: false, tools: [] } })
    expect(first.save({ name: 'Conti di prova', kind: 'stdio', target: command })).toMatchObject({ ok: true, server: { id: 'conti-di-prova-2' } })
    expect(store().list().map((s) => s.id)).toEqual(['conti-di-prova', 'conti-di-prova-2'])
    first.remove('conti-di-prova-2')
    expect(store().list()).toHaveLength(1)
  })

  it('rifiuta nomi vuoti, comandi vuoti e indirizzi non sicuri', () => {
    const s = store()
    expect(s.save({ name: ' ', kind: 'stdio', target: 'node x' })).toEqual({ ok: false, code: 'bad-name' })
    expect(s.save({ name: 'A', kind: 'stdio', target: '  ' })).toEqual({ ok: false, code: 'bad-command' })
    expect(s.save({ name: 'A', kind: 'http', target: 'http://example.com/mcp' })).toEqual({ ok: false, code: 'bad-url' })
    expect(s.save({ name: 'A', kind: 'http', target: 'https://example.com/mcp' })).toMatchObject({ ok: true })
  })

  it('il codice d’accesso è cifrato sul disco e non arriva all’interfaccia', () => {
    const s = store()
    const saved = s.save({ name: 'Remoto', kind: 'http', target: 'https://example.com/mcp', token: 'segreto' })
    expect(saved).toMatchObject({ ok: true, server: { hasToken: true } })
    expect(JSON.stringify(saved)).not.toContain('segreto')
    expect(readFileSync(join(dir, 'mcp.json'), 'utf8')).toContain('cifrato:segreto')
    expect(s.get('remoto')?.token).toBe('segreto')
    const none = new McpStore(join(dir, 'altro.json'), { ...crypto, available: () => false })
    expect(none.save({ name: 'R', kind: 'http', target: 'https://example.com/mcp', token: 'x' })).toEqual({ ok: false, code: 'no-keychain' })
  })
})

describe('collegamento a un programma sul computer', () => {
  it('scopre gli strumenti, li ricorda e li usa', async () => {
    const s = store()
    s.save({ name: 'Prova', kind: 'stdio', target: command })
    hub = new McpHub(s)
    const info = await hub.discover('prova')
    expect(info.tools.map((t) => [t.name, t.policy, t.readOnly])).toEqual([
      ['somma', 'ask', true],
      ['annota', 'ask', false],
      ['rompi', 'ask', false],
      ['ambiente', 'ask', false],
    ])
    expect(info.tools[0].parameters).toMatchObject({ type: 'object', required: ['a', 'b'] })
    expect(store().list()[0].tools).toHaveLength(4)
    expect(await hub.callTool('prova', 'somma', { a: 1234, b: 4321 })).toBe('5555')
    expect(await hub.callTool('prova', 'somma', { a: 1, b: 1 })).toBe('2')
  }, 20000)

  it('un errore dello strumento e uno del protocollo arrivano come errori', async () => {
    const s = store()
    s.save({ name: 'Prova', kind: 'stdio', target: command })
    hub = new McpHub(s)
    await expect(hub.callTool('prova', 'rompi', {})).rejects.toMatchObject({ code: 'tool', message: 'It broke.' })
    await expect(hub.callTool('prova', 'inesistente', {})).rejects.toMatchObject({ code: 'protocol', message: 'Unknown tool: inesistente' })
  }, 20000)

  it('un programma che non esiste o che si chiude subito dà un errore, non un’attesa', async () => {
    const s = store()
    s.save({ name: 'Manca', kind: 'stdio', target: 'programma-che-non-esiste-arnia' })
    s.save({ name: 'Esce', kind: 'stdio', target: 'node -e "process.exit(3)"' })
    hub = new McpHub(s)
    await expect(hub.discover('manca')).rejects.toBeInstanceOf(McpError)
    await expect(hub.discover('esce')).rejects.toMatchObject({ code: 'closed' })
  }, 20000)

  it('le scelte sugli strumenti restano, e si fermano le richieste in corso', async () => {
    const s = store()
    s.save({ name: 'Prova', kind: 'stdio', target: command })
    hub = new McpHub(s)
    await hub.discover('prova')
    expect(s.setPolicy('prova', 'somma', 'always')?.tools[0].policy).toBe('always')
    expect(s.setPolicy('prova', 'inventato', 'always')).toBeNull()
    expect((await hub.discover('prova')).tools[0].policy).toBe('always')
    const controller = new AbortController()
    controller.abort()
    await expect(hub.callTool('prova', 'somma', { a: 1, b: 2 }, controller.signal)).rejects.toMatchObject({ code: 'closed' })
  }, 20000)
})

describe('collegamento a un indirizzo', () => {
  let server: Server
  const seen: { auth?: string; session?: string; version?: string; method: string }[] = []
  let url = ''
  beforeEach(async () => {
    seen.length = 0
    server = createServer((req, res) => {
      let body = ''
      req.on('data', (chunk) => (body += chunk))
      req.on('end', () => {
        if (req.method !== 'POST') return res.writeHead(200).end()
        const message = JSON.parse(body)
        seen.push({
          auth: req.headers.authorization,
          session: req.headers['mcp-session-id'] as string | undefined,
          version: req.headers['mcp-protocol-version'] as string | undefined,
          method: message.method,
        })
        if (message.id === undefined) return res.writeHead(202).end()
        const reply = (result: unknown) => JSON.stringify({ jsonrpc: '2.0', id: message.id, result })
        if (message.method === 'initialize') {
          res.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'sessione-1' })
          return res.end(reply({ protocolVersion: '2025-03-26', capabilities: {} }))
        }
        if (message.method === 'tools/list') {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          return res.end(reply({ tools: [{ name: 'eco', description: 'Echo', inputSchema: { type: 'object' } }] }))
        }
        // La chiamata risponde con un flusso di eventi, preceduto da un avviso che va ignorato.
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: {} })}\n\n`)
        res.end(`event: message\ndata: ${reply({ content: [{ type: 'text', text: `eco: ${message.params.arguments.text}` }, { type: 'image', data: '' }] })}\n\n`)
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/mcp`
  })
  afterEach(() => new Promise<void>((resolve) => server.close(() => resolve())))

  it('usa sessione, versione e codice d’accesso, e legge risposte JSON e a eventi', async () => {
    const s = store()
    expect(s.save({ name: 'Web', kind: 'http', target: url, token: 'tk' })).toMatchObject({ ok: true })
    hub = new McpHub(s)
    expect((await hub.discover('web')).tools.map((t) => t.name)).toEqual(['eco'])
    expect(await hub.callTool('web', 'eco', { text: 'ciao' })).toBe('eco: ciao\n[image]')
    expect(seen.map((r) => r.method)).toEqual(['initialize', 'notifications/initialized', 'tools/list', 'tools/call'])
    expect(seen.every((r) => r.auth === 'Bearer tk')).toBe(true)
    expect(seen[0].session).toBeUndefined()
    expect(seen[3]).toMatchObject({ session: 'sessione-1', version: '2025-03-26' })
  }, 20000)
})
