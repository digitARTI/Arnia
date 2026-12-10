// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { McpHub, McpStore, minimalEnv } from '../src/main/mcp'

const crypto = { available: () => true, encrypt: (text: string) => `cifrato:${text}`, decrypt: (data: string) => data.replace('cifrato:', '') }
const fixture = join(__dirname, 'fixtures', 'mcp-prova.mjs')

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

describe('ambiente dei programmi MCP', () => {
  it('passa solo le variabili che servono ad avviare un programma', () => {
    const env = minimalEnv({ PATH: '/bin', HOME: '/h', OPENAI_API_KEY: 'sk-segreto', ARNIA_DATI: '/d', SystemRoot: 'C:\\Windows', Path: 'C:\\bin', AWS_SECRET_ACCESS_KEY: 'x', LANG: 'it_IT.UTF-8' })
    expect(env).toEqual({ PATH: '/bin', HOME: '/h', SystemRoot: 'C:\\Windows', Path: 'C:\\bin', LANG: 'it_IT.UTF-8' })
  })

  it('un server avviato non vede le chiavi presenti nell’ambiente di Arnia', async () => {
    process.env.ARNIA_SEGRETO_PROVA = 'non-deve-uscire'
    try {
      const s = new McpStore(join(dir, 'mcp.json'), crypto)
      s.save({ name: 'Prova', kind: 'stdio', target: `node "${fixture}"` })
      hub = new McpHub(s)
      const names = (await hub.callTool('prova', 'ambiente', {})).split(',')
      expect(names).not.toContain('ARNIA_SEGRETO_PROVA')
      expect(names.some((n) => n.toUpperCase() === 'PATH')).toBe(true)
    } finally {
      delete process.env.ARNIA_SEGRETO_PROVA
    }
  }, 20000)
})

describe('risposte di un server MCP in rete', () => {
  let server: Server
  let url = ''
  beforeEach(async () => {
    server = createServer((req, res) => {
      let body = ''
      req.on('data', (chunk) => (body += chunk))
      req.on('end', () => {
        if (req.method !== 'POST') return res.writeHead(200).end()
        const message = JSON.parse(body)
        if (message.id === undefined) return res.writeHead(202).end()
        if (message.method === 'initialize') {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          return res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-06-18', capabilities: {} } }))
        }
        // Un corpo che non finisce mai.
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        const chunk = `data: ${'x'.repeat(64 * 1024)}\n`
        const pump = () => {
          while (res.write(chunk)) {
            /* riempie */
          }
        }
        res.on('drain', pump)
        res.on('error', () => {})
        pump()
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/mcp`
  })
  afterEach(() => {
    server.closeAllConnections()
    return new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it('una risposta senza fine si ferma al limite invece di riempire la memoria', async () => {
    const s = new McpStore(join(dir, 'mcp.json'), crypto)
    s.save({ name: 'Web', kind: 'http', target: url })
    hub = new McpHub(s)
    await expect(hub.callTool('web', 'eco', {})).rejects.toMatchObject({ code: 'protocol' })
  }, 8000)
})
