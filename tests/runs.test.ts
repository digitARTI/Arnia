// @vitest-environment node
// Le esecuzioni passano dal principale al motore (docs/tappa-3.md, 2.4): il principale registra il progetto,
// instrada eventi e domande alla finestra che ha avviato, e risponde al motore per strumenti e segreti.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Broker, type Sender } from '../src/main/broker'
import { ToolGate, type Confirmation } from '../src/main/gate'
import { Grants } from '../src/main/grants'
import { createRunHandlers } from '../src/main/handlers/runs'
import { createToolHandlers } from '../src/main/handlers/tools'
import { McpStore } from '../src/main/mcp'
import type { Origin } from '../src/shared/policy'
import type { Project } from '../src/shared/project'
import { PROTOCOL_VERSION } from '../src/shared/protocol'

const v = PROTOCOL_VERSION
const crypto = { available: () => true, encrypt: (t: string) => t, decrypt: (t: string) => t }
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'arnia-esecuzioni-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const project = (config: Record<string, unknown> = {}, id = 'progetto'): Project => ({
  format: 'arnia.project',
  version: 2,
  id,
  name: 'Progetto',
  description: '',
  modules: [{ id: 'agente', type: 'agent', name: 'Agente', config: { profile: 'openai', model: 'm', folder: '/lavoro', writeFiles: true, ...config } }],
  connections: [],
  permissions: { folders: [], tools: [], maxSteps: 10, maxCostUsd: null, maxMinutes: 10 },
})

class FakeSender implements Sender {
  received: { channel: string; payload: Record<string, unknown> }[] = []
  constructor(public id: number) {}
  send(channel: string, payload: unknown): void {
    this.received.push({ channel, payload: payload as Record<string, unknown> })
  }
  isDestroyed(): boolean {
    return false
  }
}

function setup(
  options: { origin?: Origin | null; answer?: boolean; engine?: (type: string, body: Record<string, unknown>) => unknown; seen?: unknown[]; ended?: string[] } = {},
) {
  const grants = new Grants(join(dir, 'grants.json'))
  const store = new McpStore(join(dir, 'mcp.json'), crypto)
  const asked: Confirmation[] = []
  const confirm = async (q: Confirmation) => (asked.push(q), options.answer ?? true)
  const gate = new ToolGate({ grants, mcp: store, confirm })
  const running = new Map<string, AbortController>()
  const tools = createToolHandlers({
    gate,
    grants,
    mcp: store,
    hub: { callTool: async () => 'dal server', discover: async (id) => store.list().find((s) => s.id === id)!, close: () => {} },
    runTool: async () => 'scritto',
    knowledge: async () => ({ text: '', files: 0, used: [], passages: 0, cut: false, tooLarge: [], tooLargeCount: 0, notText: [], notTextCount: 0, truncated: false }),
    confirm,
    chooseFolder: async () => '/lavoro',
    origins: { of: () => (options.origin === undefined ? 'this-computer' : options.origin), trust: () => {} },
    running,
    lang: () => 'it',
  })
  const toEngine: { type: string; body: Record<string, unknown> }[] = []
  const replies: { re: number; body: unknown }[] = []
  const broker = new Broker()
  const handlers = createRunHandlers({
    tools,
    gate,
    broker,
    running,
    engine: {
      alive: true,
      request: async (type, body) => {
        toEngine.push({ type, body })
        return options.engine ? options.engine(type, body) : { ok: true, kept: [] }
      },
      send: (type, body) => void toEngine.push({ type, body: body ?? {} }),
      reply: (re, body) => void replies.push({ re, body }),
    },
    secrets: { profile: (id) => (id === 'openai' ? 'sk-prova' : id === 'ollama' ? '' : null) },
    serverName: (id) => id,
    serverSeen: options.seen ? (projectId, server) => void options.seen!.push({ projectId, server: server.name }) : undefined,
    runEnded: options.ended ? (runId) => void options.ended!.push(runId) : undefined,
  })
  return { handlers, gate, grants, broker, toEngine, replies, asked, store }
}

const startRequest = (p: Project = project(), extra: Record<string, unknown> = {}) => ({
  project: p,
  path: null,
  kind: 'manual',
  mode: { step: false, resume: false },
  lang: 'it',
  ...extra,
})

describe('avviare un’esecuzione', () => {
  it('registra il progetto ripulito nel cancello e lo passa al motore con il codice dato dal principale', async () => {
    const s = setup()
    const window = new FakeSender(1)
    const started = await s.handlers['run:start'](window, startRequest(project({ inventata: true })))
    expect(started).toMatchObject({ ok: true, kept: [] })
    const runId = (started as { runId: string }).runId
    expect(s.gate.projectOf(runId)).toBe('progetto')
    expect(s.toEngine[0]).toMatchObject({ type: 'run.start', body: { runId, kind: 'manual', mode: { step: false, resume: false }, lang: 'it' } })
    // Il motore riceve il progetto senza le chiavi non dichiarate.
    const sent = s.toEngine[0].body.project as Project
    expect(sent.modules[0].config).not.toHaveProperty('inventata')
  })

  it('l’interfaccia non sceglie il codice, né un’automazione', async () => {
    const s = setup()
    expect(await s.handlers['run:start'](new FakeSender(1), startRequest(project(), { runId: 'mio' }))).toEqual({ ok: false, code: 'invalid' })
    expect(await s.handlers['run:start'](new FakeSender(1), startRequest(project(), { kind: 'automation' }))).toEqual({ ok: false, code: 'invalid' })
    expect(await s.handlers['run:start'](new FakeSender(1), startRequest({ nome: 'non un progetto' } as never))).toEqual({ ok: false, code: 'invalid' })
    expect(s.toEngine).toEqual([])
  })

  it('un progetto ricevuto e non confermato non arriva al motore', async () => {
    const s = setup({ origin: 'received', answer: false })
    expect(await s.handlers['run:start'](new FakeSender(1), startRequest(project(), { path: '/scaricati/p.arnia.json' }))).toEqual({ ok: false, code: 'no-consent' })
    expect(s.toEngine).toEqual([])
  })

  it('se il motore non accetta, la registrazione si chiude', async () => {
    const s = setup({ engine: () => ({ ok: false, code: 'nothing-to-resume' }) })
    const started = await s.handlers['run:start'](new FakeSender(1), startRequest(project(), { mode: { step: false, resume: true } }))
    expect(started).toEqual({ ok: false, code: 'nothing-to-resume' })
    expect(s.broker.all()).toEqual([])
  })

  it('se il motore è fermo lo dice', async () => {
    const s = setup({ engine: () => Promise.reject({ code: 'engine-stopped' }) })
    expect(await s.handlers['run:start'](new FakeSender(1), startRequest())).toEqual({ ok: false, code: 'engine-stopped' })
  })

  it('un avvio non riuscito (anche per tempo scaduto) chiude l\'esecuzione anche per i Documenti', async () => {
    const ended: string[] = []
    const late = setup({ engine: () => Promise.reject({ code: 'timeout' }), ended })
    expect(await late.handlers['run:start'](new FakeSender(1), startRequest())).toEqual({ ok: false, code: 'failed' })
    expect(ended).toHaveLength(1)
    const refused = setup({ engine: () => ({ ok: false, code: 'nothing-to-resume' }), ended })
    await refused.handlers['run:start'](new FakeSender(1), startRequest())
    expect(ended).toHaveLength(2)
  })
})

describe('eventi e domande', () => {
  it('vanno solo alla finestra che ha avviato; risponde solo lei, una volta, a una domanda aperta', async () => {
    const s = setup()
    const mine = new FakeSender(1)
    const other = new FakeSender(2)
    const { runId } = (await s.handlers['run:start'](mine, startRequest())) as { runId: string }
    await s.handlers.engineMessage({ v, type: 'run.event', runId, seq: 0, event: { type: 'module-start', moduleId: 'agente' } })
    await s.handlers.engineMessage({ v, type: 'run.ask', runId, askId: 'a1', kind: 'input', payload: { moduleId: 'agente', question: 'Che cosa?' } })
    expect(mine.received.map((r) => r.channel)).toEqual(['run:event', 'run:ask'])
    expect(other.received).toEqual([])
    const before = s.toEngine.length
    s.handlers['run:answer'](other, { runId, askId: 'a1', answer: 'intruso' })
    s.handlers['run:answer'](mine, { runId, askId: 'sconosciuta', answer: 'x' })
    s.handlers['run:answer'](mine, { runId, askId: 'a1', answer: 'Una nota' })
    s.handlers['run:answer'](mine, { runId, askId: 'a1', answer: 'di nuovo' })
    expect(s.toEngine.slice(before)).toEqual([{ type: 'run.answer', body: { runId, askId: 'a1', answer: 'Una nota' } }])
  })

  it('Ferma vale solo per le esecuzioni della propria finestra', async () => {
    const s = setup()
    const mine = new FakeSender(1)
    const { runId } = (await s.handlers['run:start'](mine, startRequest())) as { runId: string }
    s.handlers['run:stop'](new FakeSender(2), runId)
    expect(s.toEngine.some((m) => m.type === 'run.stop')).toBe(false)
    s.handlers['run:stop'](mine, runId)
    expect(s.toEngine.at(-1)).toEqual({ type: 'run.stop', body: { runId } })
  })

  it('a esecuzione finita la registrazione si chiude e la finestra lo sa', async () => {
    const s = setup()
    const mine = new FakeSender(1)
    const { runId } = (await s.handlers['run:start'](mine, startRequest())) as { runId: string }
    await s.handlers.engineMessage({ v, type: 'run.ended', runId, outcome: 'done', summary: '' })
    expect(mine.received.at(-1)).toEqual({ channel: 'run:ended', payload: { runId, outcome: 'done' } })
    expect(s.gate.projectOf(runId)).toBeNull()
  })

  it('se il motore si ferma, ogni esecuzione registrata finisce anche per i Documenti: a mano, di finestre chiuse, di automazioni', async () => {
    const ended: string[] = []
    const s = setup({ ended })
    const { runId: open } = (await s.handlers['run:start'](new FakeSender(1), startRequest())) as { runId: string }
    const closing = new FakeSender(2)
    const { runId: gone } = (await s.handlers['run:start'](closing, startRequest())) as { runId: string }
    s.handlers.senderGone(closing)
    const automation = s.gate.begin(project(), { kind: 'automation', automationId: 'a1' })
    if (!automation.ok) throw new Error('non registrata')
    s.handlers.engineStopped()
    expect(ended.sort()).toEqual([open, gone, automation.runId].sort())
  })

  it('se il motore si ferma, le esecuzioni a mano finiscono con un errore detto', async () => {
    const s = setup()
    const mine = new FakeSender(1)
    const { runId } = (await s.handlers['run:start'](mine, startRequest())) as { runId: string }
    s.handlers.engineStopped()
    expect(mine.received.at(-1)).toEqual({ channel: 'run:ended', payload: { runId, outcome: 'error', code: 'engine-stopped' } })
    expect(s.gate.projectOf(runId)).toBeNull()
  })
})

describe('richieste del motore', () => {
  it('i server che il motore legge durante un’esecuzione arrivano all’interfaccia, con il progetto', async () => {
    const seen: unknown[] = []
    const s = setup({ seen })
    const saved = s.store.save({ name: 'Note', kind: 'stdio', target: 'npx server-note' })
    if (!saved.ok) throw new Error('server non salvato')
    const { runId } = (await s.handlers['run:start'](new FakeSender(1), startRequest())) as { runId: string }
    await s.handlers.engineMessage({ v, type: 'mcp.tools', id: 9, runId, servers: [saved.server.id] })
    expect(s.replies.at(-1)).toMatchObject({ re: 9, body: { ok: true } })
    expect(seen).toEqual([{ projectId: 'progetto', server: 'Note' }])
    await s.handlers.engineMessage({ v, type: 'mcp.tools', id: 10, runId, servers: ['manca'] })
    expect(seen).toHaveLength(1)
  })

  it('una chiave solo per un’esecuzione registrata che usa quel servizio', async () => {
    const s = setup()
    const { runId } = (await s.handlers['run:start'](new FakeSender(1), startRequest())) as { runId: string }
    await s.handlers.engineMessage({ v, type: 'secret.get', id: 1, kind: 'profile', of: 'openai', runId })
    await s.handlers.engineMessage({ v, type: 'secret.get', id: 2, kind: 'profile', of: 'ollama', runId })
    await s.handlers.engineMessage({ v, type: 'secret.get', id: 3, kind: 'profile', of: 'openai', runId: 'sconosciuta' })
    await s.handlers.engineMessage({ v, type: 'secret.get', id: 4, kind: 'imap', of: 'posta', runId })
    expect(s.replies).toEqual([
      { re: 1, body: { ok: true, value: 'sk-prova' } },
      { re: 2, body: { ok: false } },
      { re: 3, body: { ok: false } },
      { re: 4, body: { ok: false } },
    ])
  })

  it('ogni strumento passa dal cancello del principale', async () => {
    const s = setup()
    const { runId } = (await s.handlers['run:start'](new FakeSender(1), startRequest())) as { runId: string }
    s.grants.addFolder('progetto', '/lavoro')
    const request = { name: 'write_file', args: { path: 'a.txt', content: 'x' }, folder: '/lavoro', path: ['agente'], inner: false, site: 'agente#2' }
    await s.handlers.engineMessage({ v, type: 'tool.run', id: 7, runId, requestId: 'q1', request })
    await s.handlers.engineMessage({ v, type: 'tool.run', id: 8, runId: 'sconosciuta', requestId: 'q2', request })
    expect(s.asked.map((q) => q.kind)).toEqual(['write'])
    expect(s.replies).toEqual([
      { re: 7, body: { ok: true, text: 'scritto' } },
      { re: 8, body: { ok: false, code: 'unknown-run', message: 'This run is not registered.' } },
    ])
  })

  it('il motore non registra da solo esecuzioni di automazioni: non ancora', async () => {
    const s = setup()
    await s.handlers.engineMessage({ v, type: 'gate.begin', id: 9, runId: 'x', project: project(), automationId: 'a', trigger: { kind: 'schedule', config: {} } })
    expect(s.replies).toEqual([{ re: 9, body: { ok: false, code: 'not-implemented' } }])
  })
})
