// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ToolGate, type Confirmation } from '../src/main/gate'
import { Grants } from '../src/main/grants'
import { createToolHandlers } from '../src/main/handlers/tools'
import { McpStore } from '../src/main/mcp'
import type { Origin } from '../src/shared/policy'
import type { Project } from '../src/shared/project'

const crypto = { available: () => true, encrypt: (t: string) => t, decrypt: (t: string) => t }
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'arnia-gestori-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const project = (config: Record<string, unknown> = {}, id = 'progetto'): Project => ({
  format: 'arnia.project',
  version: 1,
  id,
  name: 'Progetto',
  description: '',
  modules: [{ id: 'agente', type: 'agent', name: 'Agente', config: { profile: 'ollama', model: 'm', folder: '/lavoro', ...config } }],
  connections: [],
  permissions: { folders: [], tools: [], maxSteps: 10, maxCostUsd: null, maxMinutes: 10 },
})

function setup(options: { answer?: boolean; origin?: Origin | null; folder?: string | null } = {}) {
  const grants = new Grants(join(dir, 'grants.json'))
  const store = new McpStore(join(dir, 'mcp.json'), crypto)
  const asked: Confirmation[] = []
  const trusted: string[] = []
  const ran: { name: string; folder?: string }[] = []
  let answer = options.answer ?? true
  const confirm = async (q: Confirmation) => {
    asked.push(q)
    return answer
  }
  let chooser = 0
  const handlers = createToolHandlers({
    gate: new ToolGate({ grants, mcp: store, confirm }),
    grants,
    mcp: store,
    hub: { callTool: async () => 'dal server', discover: async (id) => store.list().find((s) => s.id === id)!, close: () => {} },
    runTool: async (name, _args, ctx) => {
      ran.push({ name, folder: ctx.folder })
      return 'fatto'
    },
    knowledge: async () => ({ text: '', files: 0, used: [], passages: 0, cut: false, tooLarge: [], tooLargeCount: 0, notText: [], notTextCount: 0, truncated: false }),
    confirm,
    chooseFolder: async () => {
      chooser += 1
      return options.folder === undefined ? '/lavoro' : options.folder
    },
    origins: { of: () => (options.origin === undefined ? 'this-computer' : options.origin), trust: (path) => trusted.push(path) },
    running: new Map(),
    lang: () => 'it',
  })
  return { handlers, grants, store, asked, trusted, ran, chooser: () => chooser, answer: (v: boolean) => (answer = v) }
}

describe('esecuzioni', () => {
  it('un progetto ricevuto chiede conferma alla prima esecuzione, con il riepilogo (punto 4)', async () => {
    const s = setup({ origin: 'received', answer: false })
    const p = project({ writeFiles: true, confirmWrites: 'always' })
    expect(await s.handlers['run:begin']({ project: p, path: '/scaricati/p.arnia.json' })).toEqual({ ok: false, code: 'no-consent' })
    expect(s.asked).toEqual([{ kind: 'consent', project: 'Progetto', lines: ['Agente: usa il servizio ollama, modello m.', 'Agente: scrive file nella cartella /lavoro senza chiedere.'] }])
    expect(s.trusted).toEqual([])
    s.answer(true)
    expect(await s.handlers['run:begin']({ project: p, path: '/scaricati/p.arnia.json' })).toMatchObject({ ok: true, projectId: 'progetto' })
    expect(s.trusted).toEqual(['/scaricati/p.arnia.json'])
  })

  it('un progetto di questo computer parte senza chiedere', async () => {
    const s = setup()
    expect(await s.handlers['run:begin']({ project: project(), path: '/miei/p.arnia.json' })).toMatchObject({ ok: true })
    expect(await s.handlers['run:begin']({ project: project(), path: null })).toMatchObject({ ok: true })
    expect(s.asked).toEqual([])
  })

  it('uno strumento passa dal cancello e poi si esegue', async () => {
    const s = setup()
    const run = await s.handlers['run:begin']({ project: project({ readFiles: true }) })
    if (!run.ok) throw new Error('non registrata')
    const read = { requestId: 'r1', runId: run.runId, name: 'read_file', args: { path: 'a' }, folder: '/lavoro', path: ['agente'], inner: false }
    expect(await s.handlers['tool:run'](read)).toMatchObject({ ok: false, code: 'folder-not-approved' })
    expect(await s.handlers['folder:choose']('progetto')).toBe('/lavoro')
    expect(await s.handlers['tool:run'](read)).toEqual({ ok: true, text: 'fatto' })
    expect(s.ran).toEqual([{ name: 'read_file', folder: '/lavoro' }])
    s.handlers['run:end'](run.runId)
    expect(await s.handlers['tool:run'](read)).toMatchObject({ ok: false, code: 'unknown-run' })
  })

  it('richieste malformate o ostili non arrivano mai a uno strumento', async () => {
    const s = setup()
    const run = await s.handlers['run:begin']({ project: project({ readFiles: true, writeFiles: true }) })
    if (!run.ok) throw new Error('non registrata')
    await s.handlers['folder:choose']('progetto')
    for (const bad of [null, 1, 'x', [], { requestId: 3 }, { requestId: 'r', runId: run.runId }, { requestId: 'r', runId: run.runId, name: 'write_file', args: {}, folder: '/lavoro' }]) {
      expect((await s.handlers['tool:run'](bad)).ok).toBe(false)
    }
    for (const bad of [null, 1, {}, { project: 'x' }, { project: { format: 'arnia.project' } }]) {
      expect((await s.handlers['run:begin'](bad)).ok).toBe(false)
    }
    expect(s.ran).toEqual([])
  })
})

describe('cartelle', () => {
  it('senza un progetto non si autorizza nulla, e non si apre la finestra', async () => {
    const s = setup()
    for (const bad of [undefined, null, '', 3, {}]) expect(await s.handlers['folder:choose'](bad)).toBeNull()
    expect(s.chooser()).toBe(0)
    expect(s.grants.hasFolder('progetto', '/lavoro')).toBe(false)
  })

  it('se la persona rinuncia non si autorizza nulla', async () => {
    const s = setup({ folder: null })
    expect(await s.handlers['folder:choose']('progetto')).toBeNull()
  })
})

describe('server MCP (punti 2 e 3)', () => {
  it('un server che è un programma si aggiunge solo dopo aver mostrato il comando', async () => {
    const s = setup({ answer: false })
    expect(await s.handlers['mcp:save']({ name: 'Note', kind: 'stdio', target: 'npx server-note' })).toEqual({ ok: false, code: 'refused' })
    expect(s.asked).toEqual([{ kind: 'server-command', name: 'Note', command: 'npx server-note' }])
    expect(s.store.list()).toEqual([])
    s.answer(true)
    expect(await s.handlers['mcp:save']({ name: 'Note', kind: 'stdio', target: 'npx server-note' })).toMatchObject({ ok: true })
    // Un indirizzo non esegue nulla sul computer: non serve la finestra.
    s.asked.length = 0
    expect(await s.handlers['mcp:save']({ name: 'Web', kind: 'http', target: 'https://mcp.example/' })).toMatchObject({ ok: true })
    expect(s.asked).toEqual([])
    expect(await s.handlers['mcp:save'](null)).toMatchObject({ ok: false })
  })

  it('"Consenti sempre" chiede conferma e vale solo per il progetto indicato', async () => {
    const s = setup()
    s.store.save({ name: 'Note', kind: 'stdio', target: 'npx server-note' })
    s.store.setTools('note', [{ name: 'annota', description: '', parameters: {}, readOnly: false }])
    expect(await s.handlers['mcp:policy']({ id: 'note', tool: 'annota', policy: 'always' })).toBeNull()
    expect(s.asked).toEqual([])
    const updated = await s.handlers['mcp:policy']({ id: 'note', tool: 'annota', policy: 'always', project: 'progetto' })
    expect(updated?.tools[0].policy).toBe('always')
    expect(s.asked).toEqual([{ kind: 'server-always', project: 'progetto', server: 'Note', tool: 'annota', target: 'npx server-note' }])
    expect(s.handlers['mcp:list']('progetto')[0].tools[0].policy).toBe('always')
    expect(s.handlers['mcp:list']('altro')[0].tools[0].policy).toBe('ask')
    expect(s.handlers['mcp:list']()[0].tools[0].policy).toBe('ask')
    // Rifiutata la conferma, nulla cambia.
    s.answer(false)
    expect(await s.handlers['mcp:policy']({ id: 'note', tool: 'annota', policy: 'always', project: 'altro' })).toBeNull()
    expect(s.grants.hasServerTool('altro', 'note', 'annota')).toBe(false)
    // "Chiedi" per il progetto toglie il suo "Consenti sempre".
    await s.handlers['mcp:policy']({ id: 'note', tool: 'annota', policy: 'ask', project: 'progetto' })
    expect(s.grants.hasServerTool('progetto', 'note', 'annota')).toBe(false)
  })

  it('un "Consenti sempre" globale di prima ora chiede di nuovo', () => {
    const s = setup()
    s.store.save({ name: 'Note', kind: 'stdio', target: 'npx server-note' })
    s.store.setTools('note', [{ name: 'annota', description: '', parameters: {}, readOnly: false }])
    s.store.setPolicy('note', 'annota', 'always')
    expect(s.handlers['mcp:list']('progetto')[0].tools[0].policy).toBe('ask')
  })

  it('richieste malformate non cambiano nulla', async () => {
    const s = setup()
    for (const bad of [null, {}, { id: 'note' }, { id: 'note', tool: 'annota', policy: 'sempre' }, { id: 1, tool: 'x', policy: 'ask' }]) {
      expect(await s.handlers['mcp:policy'](bad)).toBeNull()
    }
    expect(await s.handlers['mcp:discover'](null)).toMatchObject({ ok: false, code: 'unknown-server' })
  })
})
