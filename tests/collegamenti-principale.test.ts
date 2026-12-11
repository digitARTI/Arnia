// @vitest-environment node
// Il percorso intero di un'automazione con il principale vero (cancello, registro delle automazioni, gestori) e il
// motore vero nello stesso processo, collegati come nell'app (docs/tappa-3-collegamenti.md). Solo le finestre di
// sistema, il modello e il disco degli strumenti sono finti.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Engine } from '../src/engine/engine'
import { Broker } from '../src/main/broker'
import { ToolGate, type Confirmation } from '../src/main/gate'
import { Grants } from '../src/main/grants'
import { createAutomationHandlers } from '../src/main/handlers/automations'
import { createRunHandlers, setEngineNotices } from '../src/main/handlers/runs'
import { createToolHandlers } from '../src/main/handlers/tools'
import { McpStore } from '../src/main/mcp'
import { parseFromEngine, PROTOCOL_VERSION } from '../src/shared/protocol'
import { agentProject, FakeClock, settle, writeThenAnswer } from './fixtures/motore-r'

const crypto = { available: () => true, encrypt: (t: string) => t, decrypt: (t: string) => t }
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'arnia-collegamenti-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function app(options: { answer?: (q: Confirmation) => boolean } = {}) {
  const folder = mkdtempSync(join(dir, 'lavoro-'))
  const grants = new Grants(join(dir, 'autorizzazioni.json'))
  const mcp = new McpStore(join(dir, 'mcp.json'), crypto)
  const asked: Confirmation[] = []
  const confirm = async (q: Confirmation) => (asked.push(q), options.answer ? options.answer(q) : true)
  // Nessuna finestra di Arnia aperta: le conferme vanno in coda.
  const gate = new ToolGate({ grants, mcp, confirm, windowOpen: () => false })
  const written: string[] = []
  const tools = createToolHandlers({
    gate,
    grants,
    mcp,
    hub: { callTool: async () => '', discover: async () => mcp.list()[0], close: () => {} },
    runTool: async (name, args) => {
      if (name === 'write_file') {
        writeFileSync(join(folder, String(args.path)), String(args.content))
        written.push(String(args.path))
      }
      return 'Fatto.'
    },
    knowledge: async () => ({ text: '', files: 0, used: [], passages: 0, cut: false, tooLarge: [], tooLargeCount: 0, notText: [], notTextCount: 0, truncated: false }),
    confirm,
    chooseFolder: async () => folder,
    origins: { of: () => 'this-computer', trust: () => {} },
    running: new Map(),
    lang: () => 'it',
  })

  // Il trasporto: principale → motore con receive, motore → principale con i gestori veri.
  const clock = new FakeClock()
  const waiting = new Map<number, (body: unknown) => void>()
  let nextId = 1
  const toEngine = (type: string, body: Record<string, unknown> = {}) => engine.receive({ v: PROTOCOL_VERSION, type, ...body })
  const calls = {
    request: (type: string, body: Record<string, unknown>) =>
      new Promise<unknown>((resolve) => {
        const id = nextId++
        waiting.set(id, resolve)
        toEngine(type, { ...body, id })
      }),
    send: (type: string, body?: Record<string, unknown>) => toEngine(type, body),
  }
  const automations = createAutomationHandlers({ gate, grants, confirm, lang: () => 'it', engine: calls, queueChanged: () => runs.queueChanged() })
  const runs = createRunHandlers({
    tools,
    gate,
    broker: new Broker(),
    running: new Map(),
    engine: { alive: true, ...calls, reply: (re, body) => toEngine('reply', { re, body }) },
    secrets: { profile: () => '' },
    serverName: (id) => id,
    automations,
  })
  const fromEngine: Record<string, unknown>[] = []
  const engine = new Engine({
    send: (raw) => {
      const parsed = parseFromEngine(raw)
      if (!parsed.ok) throw new Error(`messaggio non valido dal motore: ${parsed.error}`)
      const message = parsed.message
      fromEngine.push(message as Record<string, unknown>)
      if (message.type === 'reply') return void queueMicrotask(() => waiting.get(message.re)?.(message.body))
      queueMicrotask(() => void runs.engineMessage(message))
    },
    clock,
    archive: join(dir, 'archivio.db'),
    streamChat: (async (req: { messages: { role: string }[]; model: string }, onDelta: (t: string) => void) => {
      const result = await writeThenAnswer('Buongiorno')(req as never, 1)
      if (result.text) onDelta(result.text)
      return result
    }) as never,
  })
  return { folder, grants, gate, asked, written, clock, automations, runs, engine, fromEngine, calls }
}

const until = async (test: () => boolean, rounds = 200) => {
  for (let i = 0; i < rounds && !test(); i++) await settle(1)
  if (!test()) throw new Error('condizione non raggiunta')
}

describe('un’automazione a orario, dal consenso alla fine (R, S, O, Y insieme)', () => {
  it('attivata con la finestra di sistema, parte all’ora, la conferma va in coda, la persona consente, finisce in archivio', async () => {
    const a = app()
    const counts: number[] = []
    const notices: { kind: string; title: string }[] = []
    setEngineNotices({ pendingChanged: (n) => counts.push(n), notify: (n) => notices.push(n) })
    await a.calls.request('hello', { userData: dir, lang: 'it', settings: {}, profiles: [{ id: 'ollama', baseUrl: 'http://127.0.0.1:1', local: true }], mcpServers: [] })
    const project = agentProject(a.folder)
    const first = a.clock.at + 60_000
    const activated = await a.automations['automation:activate']({
      id: 'mattino',
      name: 'Riepilogo del mattino',
      trigger: { kind: 'schedule', repeat: 'minutes', every: 5, anchor: first },
      project,
      options: { inputs: { domanda: 'quando' } },
    })
    expect(activated).toMatchObject({ ok: true })
    // La finestra di sistema dice l'orario in parole, calcolato dall'innesco vero.
    expect(a.asked[0]).toMatchObject({ kind: 'automation', name: 'Riepilogo del mattino', trigger: ['A orario', 'Ogni 5 minuti'] })
    a.grants.addFolder(project.id as string, a.folder)
    const list = (await a.calls.request('automations.list', {})) as { items: { id: string; enabled: boolean; nextDue: number }[] }
    expect(list.items).toEqual([expect.objectContaining({ id: 'mattino', enabled: true, nextDue: first })])

    // L'ora arriva: il motore registra l'esecuzione nel cancello con la copia congelata, che il principale riconosce.
    a.clock.advance(60_000)
    await until(() => a.automations['confirms:list']().length === 1)
    const [item] = a.automations['confirms:list']()
    expect(item).toMatchObject({ automationId: 'mattino', kind: 'write', target: 'uscita.txt' })
    expect(a.written).toEqual([])
    expect(counts.at(-1)).toBe(1)
    expect(notices).toEqual([expect.objectContaining({ kind: 'approval', title: 'Riepilogo del mattino' })])

    // La persona sceglie la voce: finestra di sistema, poi il motore ripete la richiesta identica e scrive.
    expect(await a.automations['confirms:ask'](item.id)).toEqual({ ok: true, allowed: true })
    await until(() => a.fromEngine.some((m) => m.type === 'run.ended'))
    expect(a.fromEngine.find((m) => m.type === 'run.ended')).toMatchObject({ outcome: 'done' })
    expect(a.written).toEqual(['uscita.txt'])
    expect(counts.at(-1)).toBe(0)
    const page = (await a.calls.request('history.query', { filter: { automationId: 'mattino' } })) as { rows: { status: string; id: string }[] }
    expect(page.rows).toEqual([expect.objectContaining({ status: 'done' })])
    // Finita: il cancello l'ha tolta.
    expect(a.gate.projectFor(page.rows[0].id)).toBeNull()
    a.engine.shutdown()
  })

  it('una copia cambiata nell’archivio del motore non parte: il principale la rifiuta e la cronologia lo dice', async () => {
    const a = app()
    await a.calls.request('hello', { userData: dir, lang: 'it', settings: {}, profiles: [{ id: 'ollama', baseUrl: 'http://127.0.0.1:1', local: true }], mcpServers: [] })
    const project = agentProject(a.folder)
    await a.automations['automation:activate']({ id: 'a1', name: 'Uno', trigger: { kind: 'schedule', repeat: 'minutes', every: 5, anchor: a.clock.at + 60_000 }, project })
    // Qualcuno salva nel motore una copia diversa, senza passare dalla finestra di sistema.
    const changed = { ...project, permissions: { ...(project.permissions as object), maxMinutes: 60 } }
    await a.calls.request('automation.save', {
      definition: { id: 'a1', name: 'Uno', trigger: { kind: 'schedule', config: { repeat: 'minutes', every: 5, anchor: a.clock.at + 60_000 } }, enabled: true },
      snapshot: changed,
      ledger: 'falsa',
    })
    await settle()
    a.clock.advance(60_000)
    await until(() => a.fromEngine.some((m) => m.type === 'gate.begin'))
    await settle()
    const page = (await a.calls.request('history.query', { filter: { automationId: 'a1' } })) as { rows: { status: string; detail: string }[] }
    expect(page.rows).toEqual([expect.objectContaining({ status: 'refused', detail: 'not-allowed' })])
    expect(a.written).toEqual([])
    a.engine.shutdown()
  })

  it('un innesco cambiato a mano nell’archivio del motore non parte: gate.begin confronta anche l’innesco salvato', async () => {
    const a = app()
    await a.calls.request('hello', { userData: dir, lang: 'it', settings: {}, profiles: [{ id: 'ollama', baseUrl: 'http://127.0.0.1:1', local: true }], mcpServers: [] })
    const project = agentProject(a.folder)
    a.grants.addFolder(project.id as string, a.folder)
    const anchor = a.clock.at + 60_000
    await a.automations['automation:activate']({ id: 'a2', name: 'Due', trigger: { kind: 'schedule', repeat: 'minutes', every: 5, anchor }, project })
    // Qualcuno cambia l'innesco direttamente nell'archivio (la copia del progetto resta quella consentita).
    const db = new DatabaseSync(join(dir, 'archivio.db'))
    db.prepare('UPDATE automations SET trigger_json = ? WHERE id = ?').run(JSON.stringify({ repeat: 'minutes', every: 10, anchor }), 'a2')
    db.close()
    // L'innesco riparte leggendo la riga cambiata.
    await a.calls.request('automation.setEnabled', { automationId: 'a2', enabled: false })
    await a.calls.request('automation.setEnabled', { automationId: 'a2', enabled: true })
    a.clock.advance(60_000)
    await until(() => a.fromEngine.some((m) => m.type === 'gate.begin'))
    await settle()
    const page = (await a.calls.request('history.query', { filter: { automationId: 'a2' } })) as { rows: { status: string; detail: string }[] }
    expect(page.rows).toEqual([expect.objectContaining({ status: 'refused', detail: 'not-allowed' })])
    expect(a.written).toEqual([])
    a.engine.shutdown()
  })
})
