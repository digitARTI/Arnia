// @vitest-environment node
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ToolGate, type Confirmation } from '../src/main/gate'
import { Grants } from '../src/main/grants'
import { Broker } from '../src/main/broker'
import { createAutomationHandlers } from '../src/main/handlers/automations'
import { createRunHandlers } from '../src/main/handlers/runs'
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
  version: 2,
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
  const probed: string[] = []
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
    probeFolder: (folder) => void probed.push(folder),
    origins: { of: () => (options.origin === undefined ? 'this-computer' : options.origin), trust: (path) => trusted.push(path) },
    running: new Map(),
    lang: () => 'it',
  })
  return { handlers, grants, store, asked, trusted, ran, probed, chooser: () => chooser, answer: (v: boolean) => (answer = v) }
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
    expect(s.probed).toEqual([])
  })

  it('la cartella scelta si legge subito, così il permesso del Mac compare mentre la persona è lì (C)', async () => {
    const s = setup()
    expect(await s.handlers['folder:choose']('progetto')).toBe('/lavoro')
    expect(s.probed).toEqual(['/lavoro'])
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

// Pacchetto S (docs/tappa-3.md, 2.6, punti 3-6, e decisione 11.2): le automazioni nel processo principale.
describe('automazioni: registro, cancello per il motore, coda, verdetti', () => {
  const trigger = { kind: 'webhook', path: 'ordini' }
  const schedule = { kind: 'schedule', rule: { every: 'day', at: '08:30' } }
  /** L'innesco come lo salva il motore e lo rimanda con gate.begin: tipo e configurazione. */
  const saved = ({ kind, ...config }: Record<string, unknown>) => ({ kind, config })

  function automations(options: { answer?: boolean } = {}) {
    const grants = new Grants(join(dir, 'grants.json'))
    const store = new McpStore(join(dir, 'mcp.json'), crypto)
    const asked: Confirmation[] = []
    let answer = options.answer ?? true
    const confirm = async (q: Confirmation) => (asked.push(q), answer)
    const gate = new ToolGate({ grants, mcp: store, confirm })
    const requests: { type: string; body: Record<string, unknown> }[] = []
    const sent: { type: string; body: Record<string, unknown> }[] = []
    const handlers = createAutomationHandlers({
      gate,
      grants,
      confirm,
      lang: () => 'it',
      engine: {
        request: async (type, body) => {
          requests.push({ type, body })
          // Il motore conserva la copia salvata e la ridà con automation.snapshot.
          if (type === 'automation.save') snapshots.set((body.definition as { id: string }).id, body.snapshot)
          if (type === 'automation.snapshot') {
            const snapshot = snapshots.get(body.automationId as string)
            return snapshot ? { ok: true, snapshot } : { ok: false, code: 'unknown-automation' }
          }
          return { ok: true }
        },
        send: (type, body) => sent.push({ type, body: body ?? {} }),
      },
    })
    const snapshots = new Map<string, unknown>()
    const activate = (p: Project = project({ writeFiles: true }), t: unknown = trigger, id = 'auto') =>
      handlers['automation:activate']({ id, name: 'Ordini', trigger: t, project: p })
    return { handlers, gate, grants, asked, requests, sent, activate, snapshots, answer: (v: boolean) => (answer = v) }
  }

  it('attivare chiede con una finestra di sistema: nome, innesco in parole e che cosa può fare', async () => {
    const s = automations({ answer: false })
    expect(await s.activate()).toEqual({ ok: false, code: 'refused' })
    expect(s.asked).toEqual([
      {
        kind: 'automation',
        name: 'Ordini',
        trigger: ['Webhook locale', 'path: ordini'],
        lines: ['Agente: usa il servizio ollama, modello m.', 'Agente: scrive file nella cartella /lavoro, chiedendo ogni volta.'],
        effects: true,
      },
    ])
    // Rifiutata: nulla nel registro e nulla al motore.
    expect(s.grants.automation('auto')).toBeNull()
    expect(s.requests).toEqual([])
  })

  it('consentita, registra l’impronta della copia congelata e la dà al motore con la copia', async () => {
    const s = automations()
    const result = await s.activate()
    if (!result.ok) throw new Error('non attivata')
    expect(result.ledger).toMatch(/^[0-9a-f]{64}$/)
    expect(s.requests).toEqual([
      {
        type: 'automation.save',
        // Per il motore: tipo e configurazione dell'innesco, accesa; le approvazioni le tiene il registro.
        body: { definition: { id: 'auto', name: 'Ordini', trigger: { kind: 'webhook', config: { path: 'ordini' } }, askEffects: true, enabled: true }, snapshot: project({ writeFiles: true }), ledger: result.ledger },
      },
    ])
    // Il registro sta in autorizzazioni.json: vale anche dopo un riavvio.
    expect(new Grants(join(dir, 'grants.json')).automation('auto')).toMatchObject({ fingerprint: result.ledger, trigger, confirmEffects: true })
  })

  it('la copia approvata di un’automazione, per i Documenti: solo se la sua impronta torna', async () => {
    const s = automations()
    await s.activate()
    expect(await s.handlers.snapshot('auto')).toEqual(project({ writeFiles: true }))
    expect(await s.handlers.snapshot('mai-vista')).toBeNull()
    // Una copia cambiata nell'archivio del motore non vale.
    s.snapshots.set('auto', project({ writeFiles: true, folder: '/altrove' }))
    expect(await s.handlers.snapshot('auto')).toBeNull()
  })

  it('i codici vivi per la memoria: ogni copia approvata, accesa o spenta, con i progetti inclusi a ogni livello', async () => {
    const s = automations()
    await s.activate()
    await s.activate(project({ writeFiles: true }, 'spenta'), trigger, 'spenta')
    s.grants.setAutomationEnabled('spenta', false)
    const deep = project({}, 'profondo')
    const middle: Project = { ...project({}, 'mezzo'), modules: [{ id: 's', type: 'subagent', name: 'S', config: { project: deep } }] }
    s.snapshots.set('auto', { ...project({}, 'progetto'), modules: [{ id: 'c', type: 'loop', name: 'C', config: { project: middle } }] })
    expect((await s.handlers.memoryLiveIds()).sort()).toEqual(['mezzo', 'profondo', 'progetto', 'spenta'])
    // Una copia che il motore non ha più non conta.
    s.snapshots.delete('spenta')
    expect((await s.handlers.memoryLiveIds()).sort()).toEqual(['mezzo', 'profondo', 'progetto'])
  })

  it('il motore esegue solo la copia registrata: una copia cambiata nell’archivio è rifiutata', async () => {
    const s = automations()
    await s.activate()
    const begin = (p: unknown, automationId = 'auto', runId = 'r1') => s.handlers.gateBegin({ runId, project: p, automationId, trigger: saved(trigger) })
    expect(begin(project({ writeFiles: true, confirmWrites: 'always' }))).toEqual({ ok: false, code: 'not-allowed' })
    expect(begin(project({ writeFiles: true, folder: '/altrove' }))).toEqual({ ok: false, code: 'not-allowed' })
    expect(begin(project({ writeFiles: true }), 'altra')).toEqual({ ok: false, code: 'not-allowed' })
    expect(begin({ format: 'niente' })).toEqual({ ok: false, code: 'not-allowed' })
    // Anche l'innesco salvato nel motore conta: cambiato, mancante o di forma strana è rifiutato.
    const run = (t: unknown) => s.handlers.gateBegin({ runId: 'r1', project: project({ writeFiles: true }), automationId: 'auto', trigger: t })
    expect(run({ kind: 'webhook', config: { path: 'altro' } })).toEqual({ ok: false, code: 'not-allowed' })
    expect(run({ kind: 'file', config: { path: 'ordini' } })).toEqual({ ok: false, code: 'not-allowed' })
    expect(run({ kind: 'webhook', config: { path: 'ordini', kind: 'webhook' } })).toEqual({ ok: false, code: 'not-allowed' })
    expect(run({ kind: 'webhook', config: null })).toEqual({ ok: false, code: 'not-allowed' })
    expect(run(undefined)).toEqual({ ok: false, code: 'bad-message' })
    expect(s.gate.projectOf('r1')).toBeNull()
    expect(begin(project({ writeFiles: true }))).toEqual({ ok: true })
    expect(s.gate.projectOf('r1')).toBe('progetto')
  })

  it('aggiornare la copia chiede di nuovo, e la copia vecchia non vale più', async () => {
    const s = automations()
    await s.activate()
    await s.activate(project({ writeFiles: true, readFiles: true }))
    expect(s.asked).toHaveLength(2)
    expect(s.handlers.gateBegin({ runId: 'r1', project: project({ writeFiles: true }), automationId: 'auto', trigger: saved(trigger) })).toEqual({ ok: false, code: 'not-allowed' })
    expect(s.handlers.gateBegin({ runId: 'r2', project: project({ writeFiles: true, readFiles: true }), automationId: 'auto', trigger: saved(trigger) })).toEqual({ ok: true })
    // Tolta, non parte più.
    await s.handlers['automation:forget']('auto')
    expect(s.handlers.gateBegin({ runId: 'r3', project: project({ writeFiles: true, readFiles: true }), automationId: 'auto', trigger: saved(trigger) })).toEqual({ ok: false, code: 'not-allowed' })
    expect(s.requests.at(-1)).toEqual({ type: 'automation.remove', body: { automationId: 'auto' } })
  })

  it('le esecuzioni dell’automazione sono non presidiate: le conferme vanno in coda', async () => {
    const s = automations()
    await s.activate()
    s.grants.addFolder('progetto', '/lavoro')
    s.handlers.gateBegin({ runId: 'r1', project: project({ writeFiles: true }), automationId: 'auto', trigger: saved(trigger) })
    const request = { name: 'write_file', args: { path: 'a.txt', content: 'ciao' }, folder: '/lavoro', path: ['agente'], inner: false, site: 'agente#1' }
    const first = await s.handlers.gateAuthorize({ runId: 'r1', requestId: 'q1', request })
    expect(first).toEqual({ ok: false, code: 'needs-confirm', confirmId: expect.any(String) })
    expect(s.asked).toHaveLength(1) // solo l'attivazione
    const confirmId = (first as { confirmId: string }).confirmId
    expect(s.handlers['confirms:list']()).toEqual([
      { id: confirmId, runId: 'r1', automationId: 'auto', kind: 'write', module: 'Agente', target: 'a.txt', at: expect.any(Number) },
    ])
    expect(await s.handlers['confirms:ask'](confirmId)).toEqual({ ok: true, allowed: true })
    expect(s.asked.at(-1)).toMatchObject({ kind: 'write', path: 'a.txt' })
    expect(s.sent).toEqual([{ type: 'confirm.answer', body: { pendingId: confirmId, allowed: true } }])
    expect(await s.handlers.gateAuthorize({ runId: 'r1', requestId: 'q2', request })).toEqual({ ok: true })
    // Una voce sconosciuta non apre nulla e non dice nulla al motore.
    expect(await s.handlers['confirms:ask']('inventata')).toEqual({ ok: false })
    expect(s.sent).toHaveLength(1)
  })

  it('i dati di un webhook, di un file o di un’email non sono fidati; quelli di un orario sì', async () => {
    const s = automations()
    const web = project({ web: true })
    await s.activate(web, trigger, 'hook')
    await s.activate(web, schedule, 'ore')
    const fetch = { name: 'fetch_url', args: { url: 'https://a.example/' }, folder: '', path: ['agente'], inner: false, site: 'agente#1' }
    s.handlers.gateBegin({ runId: 'h', project: web, automationId: 'hook', trigger: saved(trigger) })
    s.handlers.gateBegin({ runId: 'o', project: web, automationId: 'ore', trigger: saved(schedule) })
    expect(await s.handlers.gateAuthorize({ runId: 'h', requestId: 'q', request: fetch })).toMatchObject({ code: 'needs-confirm' })
    expect(await s.handlers.gateAuthorize({ runId: 'o', requestId: 'q', request: fetch })).toEqual({ ok: true })
    // Dopo un riavvio il motore dice che l'esecuzione aveva già letto dati locali: vale.
    s.handlers.gateBegin({ runId: 'o2', project: web, automationId: 'ore', web: { readLocal: true }, trigger: saved(schedule) })
    expect(await s.handlers.gateAuthorize({ runId: 'o2', requestId: 'q', request: fetch })).toMatchObject({ code: 'needs-confirm' })
  })

  it('spegnere le approvazioni di default chiede una seconda finestra; riaccenderle no', async () => {
    const s = automations()
    await s.activate()
    s.answer(false)
    expect(await s.handlers['automation:effects']({ id: 'auto', on: false })).toEqual({ ok: false, code: 'refused' })
    expect(s.asked.at(-1)).toEqual({ kind: 'automation-effects', name: 'Ordini' })
    expect(s.grants.automation('auto')?.confirmEffects).toBe(true)
    s.answer(true)
    expect(await s.handlers['automation:effects']({ id: 'auto', on: false })).toEqual({ ok: true })
    expect(s.grants.automation('auto')?.confirmEffects).toBe(false)
    const count = s.asked.length
    expect(await s.handlers['automation:effects']({ id: 'auto', on: true })).toEqual({ ok: true })
    expect(s.asked).toHaveLength(count)
    expect(await s.handlers['automation:effects']({ id: 'inventata', on: false })).toEqual({ ok: false, code: 'unknown' })
  })

  it('con le approvazioni spente valgono le scelte del progetto', async () => {
    const s = automations()
    const free = project({ writeFiles: true, confirmWrites: 'always' })
    await s.activate(free)
    s.grants.addFolder('progetto', '/lavoro')
    const request = { name: 'write_file', args: { path: 'a.txt', content: 'ciao' }, folder: '/lavoro', path: ['agente'], inner: false, site: 'agente#1' }
    // Accese di default: "Scrivi senza chiedere" non basta.
    s.handlers.gateBegin({ runId: 'prima', project: free, automationId: 'auto', trigger: saved(trigger) })
    expect(await s.handlers.gateAuthorize({ runId: 'prima', requestId: 'q', request })).toMatchObject({ code: 'needs-confirm' })
    await s.handlers['automation:effects']({ id: 'auto', on: false })
    s.handlers.gateBegin({ runId: 'r', project: free, automationId: 'auto', trigger: saved(trigger) })
    expect(await s.handlers.gateAuthorize({ runId: 'r', requestId: 'q', request })).toEqual({ ok: true })
  })

  it('"Approvato" dalla coda diventa effettivo solo dopo una finestra di sistema con l’inizio del testo (11.2)', async () => {
    const s = automations({ answer: false })
    const text = `Gentile cliente, ${'a'.repeat(3000)}`
    expect(await s.handlers['pending:answer']({ pendingId: 'p1', answer: { approved: true, text } })).toEqual({ ok: false, code: 'refused' })
    expect(s.asked).toEqual([{ kind: 'review', text: text.slice(0, 600) }])
    expect(s.requests).toEqual([])
    s.answer(true)
    expect(await s.handlers['pending:answer']({ pendingId: 'p1', answer: { approved: true, text } })).toEqual({ ok: true })
    expect(s.requests).toEqual([{ type: 'pending.answer', body: { pendingId: 'p1', answer: { approved: true, text } } }])
  })

  it('il rifiuto e le risposte di contenuto non chiedono conferma; le risposte malformate non passano', async () => {
    const s = automations()
    expect(await s.handlers['pending:answer']({ pendingId: 'p1', answer: { approved: false, text: 'no' } })).toEqual({ ok: true })
    expect(await s.handlers['pending:answer']({ pendingId: 'p2', answer: 'un testo' })).toEqual({ ok: true })
    expect(s.asked).toEqual([])
    for (const bad of [null, 1, {}, { pendingId: '' , answer: 'x' }, { pendingId: 'p', answer: { approved: 'sì', text: '' } }, { pendingId: 'p', answer: 'x', extra: 1 }]) {
      expect(await s.handlers['pending:answer'](bad)).toEqual({ ok: false, code: 'invalid' })
    }
    expect(s.requests).toHaveLength(2)
  })

  it('richieste malformate non attivano nulla e non aprono finestre', async () => {
    const s = automations()
    for (const bad of [
      null,
      'x',
      { id: 'a', name: 'N', trigger, project: { format: 'niente' } },
      { id: '', name: 'N', trigger, project: project() },
      { id: 'a', name: 'N', trigger: 'webhook', project: project() },
      { id: 'a', name: 7, trigger, project: project() },
      { id: '__proto__', name: 'N', trigger, project: project() },
    ]) {
      expect(await s.handlers['automation:activate'](bad)).toEqual({ ok: false, code: 'invalid' })
    }
    expect(s.asked).toEqual([])
    expect(s.handlers.gateBegin(null)).toEqual({ ok: false, code: 'bad-message' })
    expect(await s.handlers.gateAuthorize({ runId: 'x' })).toEqual({ ok: false, code: 'bad-message', message: '' })
    expect(await s.handlers['automation:effects']('auto')).toEqual({ ok: false, code: 'invalid' })
  })

  it('un file di autorizzazioni con automazioni rovinate non autorizza nulla', () => {
    const file = join(dir, 'grants.json')
    writeFileSync(file, JSON.stringify({ automations: { a: { fingerprint: 3 }, b: 'x', __proto__: { fingerprint: 'f', trigger: {}, confirmEffects: true, name: 'n' } } }))
    const grants = new Grants(file)
    expect(grants.automation('a')).toBeNull()
    expect(grants.automation('b')).toBeNull()
    expect(grants.automation('__proto__')).toBeNull()
  })
})

describe('il motore raggiunge gate.begin e gate.authorize (pacchetto S)', () => {
  it('le richieste del motore arrivano ai gestori delle automazioni e hanno risposta; il motore fermato libera il cancello', async () => {
    const grants = new Grants(join(dir, 'grants.json'))
    const store = new McpStore(join(dir, 'mcp.json'), crypto)
    const confirm = async () => true
    const gate = new ToolGate({ grants, mcp: store, confirm })
    const replies: { re: number; body: unknown }[] = []
    const engine = { alive: true, request: async () => ({ ok: true }), send: () => {}, reply: (re: number, body: unknown) => void replies.push({ re, body }) }
    const automations = createAutomationHandlers({ gate, grants, confirm, lang: () => 'it', engine })
    const runs = createRunHandlers({
      tools: { 'run:begin': async () => ({ ok: false, code: 'x' }), 'tool:run': async () => ({ ok: false, code: 'x', message: '' }), 'mcp:discover': async () => ({ ok: false as const, code: 'failed' as const, message: '' }) },
      gate,
      broker: new Broker(),
      running: new Map(),
      engine,
      secrets: { profile: () => null },
      serverName: (id) => id,
      automations,
    })
    const p = project({ writeFiles: true })
    await automations['automation:activate']({ id: 'auto', name: 'A', trigger: { kind: 'schedule' }, project: p })
    await runs.engineMessage({ v: 1, type: 'gate.begin', id: 1, runId: 'r1', project: p, automationId: 'auto', trigger: { kind: 'schedule', config: {} } })
    await runs.engineMessage({ v: 1, type: 'gate.begin', id: 2, runId: 'r2', project: project({ writeFiles: true, folder: '/x' }), automationId: 'auto', trigger: { kind: 'schedule', config: {} } })
    grants.addFolder('progetto', '/lavoro')
    const request = { name: 'write_file', args: { path: 'a', content: 'b' }, folder: '/lavoro', path: ['agente'], inner: false, site: 's' }
    await runs.engineMessage({ v: 1, type: 'gate.authorize', id: 3, runId: 'r1', requestId: 'q', request })
    expect(replies).toEqual([
      { re: 1, body: { ok: true } },
      { re: 2, body: { ok: false, code: 'not-allowed' } },
      { re: 3, body: { ok: false, code: 'needs-confirm', confirmId: expect.any(String) } },
    ])
    expect(gate.projectOf('r1')).toBe('progetto')
    runs.engineStopped()
    expect(gate.projectOf('r1')).toBeNull()
    expect(gate.queued()).toHaveLength(1)
  })
})

describe('il motore chiede il testo di un documento arrivato in una cartella osservata', () => {
  it('document.text risponde con il testo o con null, anche se la lettura non riesce', async () => {
    const grants = new Grants(join(dir, 'grants.json'))
    const gate = new ToolGate({ grants, mcp: new McpStore(join(dir, 'mcp.json'), crypto), confirm: async () => true })
    const replies: { re: number; body: unknown }[] = []
    const engine = { alive: true, request: async () => ({ ok: true }), send: () => {}, reply: (re: number, body: unknown) => void replies.push({ re, body }) }
    const asked: string[] = []
    const runs = createRunHandlers({
      tools: { 'run:begin': async () => ({ ok: false, code: 'x' }), 'tool:run': async () => ({ ok: false, code: 'x', message: '' }), 'mcp:discover': async () => ({ ok: false as const, code: 'failed' as const, message: '' }) },
      gate,
      broker: new Broker(),
      running: new Map(),
      engine,
      secrets: { profile: () => null },
      serverName: (id) => id,
      documentText: async (path) => {
        asked.push(path)
        if (path.endsWith('rotto.pdf')) throw { code: 'timeout', message: 'testo segreto' }
        return path.endsWith('a.pdf') ? { text: 'Il contratto', more: 3 } : null
      },
    })
    await runs.engineMessage({ v: 1, type: 'document.text', id: 1, path: '/osservata/a.pdf' })
    await runs.engineMessage({ v: 1, type: 'document.text', id: 2, path: '/osservata/b.docx' })
    await runs.engineMessage({ v: 1, type: 'document.text', id: 3, path: '/osservata/rotto.pdf' })
    expect(replies).toEqual([
      { re: 1, body: { text: 'Il contratto', more: 3 } },
      { re: 2, body: { text: null, more: 0 } },
      { re: 3, body: { text: null, more: 0 } },
    ])
    expect(asked).toEqual(['/osservata/a.pdf', '/osservata/b.docx', '/osservata/rotto.pdf'])
  })
})

describe('confini per la verifica 4.12 (8.4, punto 1)', () => {
  const read = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8')
  const sources = (folder: string): string[] =>
    readdirSync(join(__dirname, '..', folder), { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.tsx?$/.test(f))
      .map((f) => join(folder, f))

  it('solo il gestore delle automazioni manda confirm.answer al motore, e solo dopo la finestra di sistema', () => {
    const senders = [...sources('src/main'), ...sources('src/preload'), ...sources('src/renderer')].filter((f) =>
      /send\(\s*'confirm\.answer'/.test(read(f)),
    )
    expect(senders).toEqual([join('src/main/handlers/automations.ts')])
    const body = read('src/main/handlers/automations.ts')
    const ask = body.slice(body.indexOf("'confirms:ask'"), body.indexOf("'pending:answer'"))
    expect(ask.indexOf('answerQueued')).toBeGreaterThan(-1)
    expect(ask.indexOf('answerQueued')).toBeLessThan(ask.indexOf("'confirm.answer'"))
  })

  it('l’interfaccia non ha canali per gate.begin, gate.authorize o confirm.answer', () => {
    for (const file of [...sources('src/preload'), ...sources('src/renderer')]) {
      expect(read(file), file).not.toMatch(/gate\.(begin|authorize)|confirm\.answer|gateBegin|gateAuthorize/)
    }
    // Nel principale nessun canale ipcMain porta ai gestori del motore.
    expect(read('src/main/services.ts')).not.toMatch(/ipcMain\.\w+\([^)]*(gateBegin|gateAuthorize)/)
  })
})
