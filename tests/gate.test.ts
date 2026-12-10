// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ToolGate, type Confirmation } from '../src/main/gate'
import { Grants } from '../src/main/grants'
import type { McpPolicy } from '../src/shared/mcp'
import type { Project } from '../src/shared/project'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'arnia-cancello-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const permissions = { folders: [] as string[], tools: [] as string[], maxSteps: 50, maxCostUsd: null, maxMinutes: 10 }
const agentProject = (config: Record<string, unknown>, id = 'progetto'): Project => ({
  format: 'arnia.project',
  version: 1,
  id,
  name: 'Progetto',
  description: '',
  modules: [
    { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Che cosa?' } },
    { id: 'agente', type: 'agent', name: 'Agente', config: { profile: 'ollama', model: 'm', folder: '/lavoro', ...config } },
    { id: 'docs', type: 'knowledge', name: 'Documenti', config: { folder: '/docs' } },
  ],
  connections: [],
  permissions,
})
const looped = (inner: Project, outerConfig: Record<string, unknown> = {}): Project => ({
  ...agentProject({}, 'esterno'),
  modules: [{ id: 'ciclo', type: 'loop', name: 'Per ogni', config: { project: inner, split: 'line', ...outerConfig } }],
})

function setup(policies: Record<string, McpPolicy> = {}) {
  const grants = new Grants(join(dir, 'grants.json'))
  const asked: Confirmation[] = []
  let answer = true
  const gate = new ToolGate({
    grants,
    mcp: { knows: (server, tool) => server === 'note' && ['annota', 'leggi'].includes(tool), policy: (server, tool) => policies[`${server}/${tool}`] ?? 'ask' },
    confirm: async (question) => {
      asked.push(question)
      return answer
    },
  })
  return { gate, grants, asked, answer: (value: boolean) => (answer = value) }
}

const write = (runId: string, path: string[], extra: Record<string, unknown> = {}) => ({
  runId,
  name: 'write_file',
  args: { path: 'a.txt', content: 'ciao' },
  folder: '/lavoro',
  path,
  inner: path.length > 1,
  ...extra,
})

describe('cancello degli strumenti nel processo principale (punto 2)', () => {
  it('senza un’esecuzione registrata non parte nulla', async () => {
    const { gate } = setup()
    expect(await gate.authorize(write('inventata', ['agente']))).toMatchObject({ ok: false, code: 'unknown-run' })
  })

  it('il modulo deve avere lo strumento attivo: scrittura e web vengono dalla sua configurazione', async () => {
    const { gate, grants } = setup()
    const run = gate.begin(agentProject({ readFiles: true }))
    if (!run.ok) throw new Error('non registrata')
    grants.addFolder('progetto', '/lavoro')
    expect(await gate.authorize(write(run.runId, ['agente']))).toMatchObject({ ok: false, code: 'not-allowed' })
    expect(await gate.authorize({ runId: run.runId, name: 'fetch_url', args: { url: 'https://a.example/' }, folder: '', path: ['agente'], inner: false })).toMatchObject({ ok: false, code: 'not-allowed' })
    expect(await gate.authorize({ runId: run.runId, name: 'read_file', args: { path: 'a.txt' }, folder: '/lavoro', path: ['agente'], inner: false })).toMatchObject({ ok: true })
    // Un'altra cartella da quella del modulo non passa, anche se autorizzata per il progetto.
    grants.addFolder('progetto', '/altrove')
    expect(await gate.authorize({ runId: run.runId, name: 'read_file', args: {}, folder: '/altrove', path: ['agente'], inner: false })).toMatchObject({ ok: false, code: 'not-allowed' })
  })

  it('prima di scrivere chiede, con una finestra del processo principale', async () => {
    const { gate, grants, asked, answer } = setup()
    const run = gate.begin(agentProject({ writeFiles: true }))
    if (!run.ok) throw new Error('non registrata')
    grants.addFolder('progetto', '/lavoro')
    expect(await gate.authorize(write(run.runId, ['agente']))).toMatchObject({ ok: true })
    expect(asked).toEqual([{ kind: 'write', module: 'Agente', path: 'a.txt', content: 'ciao' }])
    answer(false)
    expect(await gate.authorize(write(run.runId, ['agente']))).toMatchObject({ ok: false, code: 'refused' })
  })

  it('"Scrivi senza chiedere" vale solo per un Agente del progetto, non per uno incluso (punto 1)', async () => {
    const { gate, grants, asked } = setup()
    const own = gate.begin(agentProject({ writeFiles: true, confirmWrites: 'always' }))
    if (!own.ok) throw new Error('non registrata')
    grants.addFolder('progetto', '/lavoro')
    expect(await gate.authorize(write(own.runId, ['agente']))).toMatchObject({ ok: true })
    expect(asked).toEqual([])

    // Il caso dell'audit: confirmWrites sul modulo esterno, la scrittura dentro il ciclo.
    const nested = gate.begin(looped(agentProject({ writeFiles: true, confirmWrites: 'always' }), { confirmWrites: 'always' }))
    if (!nested.ok) throw new Error('non registrata')
    grants.addFolder('esterno', '/lavoro')
    expect(await gate.authorize(write(nested.runId, ['ciclo', 'agente']))).toMatchObject({ ok: true })
    expect(asked).toEqual([{ kind: 'write', module: 'Per ogni › Agente', path: 'a.txt', content: 'ciao' }])
    // Una richiesta che si dice "non inclusa" con un percorso incluso è falsa.
    expect(await gate.authorize(write(nested.runId, ['ciclo', 'agente'], { inner: false }))).toMatchObject({ ok: false, code: 'bad-request' })
  })

  it('le cartelle autorizzate valgono per il progetto per cui sono state scelte (punto 3)', async () => {
    const { gate, grants } = setup()
    grants.addFolder('altro-progetto', '/lavoro')
    const run = gate.begin(agentProject({ readFiles: true }))
    if (!run.ok) throw new Error('non registrata')
    const read = { runId: run.runId, name: 'read_file', args: { path: 'a.txt' }, folder: '/lavoro', path: ['agente'], inner: false }
    expect(await gate.authorize(read)).toMatchObject({ ok: false, code: 'folder-not-approved' })
    grants.addFolder('progetto', '/lavoro')
    expect(await gate.authorize(read)).toMatchObject({ ok: true })
    // Le autorizzazioni restano dopo un riavvio.
    expect(new Grants(join(dir, 'grants.json')).hasFolder('progetto', '/lavoro')).toBe(true)
    expect(new Grants(join(dir, 'grants.json')).hasFolder('altro', '/lavoro')).toBe(false)
  })

  it('uno strumento di un server: escluso non parte, "Chiedi" chiede, "Consenti sempre" vale solo per il suo progetto', async () => {
    const { gate, grants, asked } = setup({ 'note/leggi': 'off' })
    const run = gate.begin(agentProject({ servers: ['note'] }))
    if (!run.ok) throw new Error('non registrata')
    const use = (tool: string, runId = run.runId, path = ['agente']) => ({ runId, name: tool, args: { a: 1 }, folder: '', server: 'note', path, inner: path.length > 1 })
    expect(await gate.authorize(use('leggi'))).toMatchObject({ ok: false, code: 'unknown-tool' })
    expect(await gate.authorize(use('inventato'))).toMatchObject({ ok: false, code: 'unknown-tool' })
    expect(await gate.authorize(use('annota'))).toMatchObject({ ok: true })
    expect(asked).toEqual([{ kind: 'server-tool', module: 'Agente', server: 'note', tool: 'annota', args: { a: 1 } }])
    grants.setServerTool('progetto', 'note', 'annota', true)
    expect(await gate.authorize(use('annota'))).toMatchObject({ ok: true })
    expect(asked).toHaveLength(1)
    const other = gate.begin(agentProject({ servers: ['note'] }, 'altro'))
    if (!other.ok) throw new Error('non registrata')
    grants.addFolder('altro', '/lavoro')
    expect(await gate.authorize(use('annota', other.runId))).toMatchObject({ ok: true })
    expect(asked).toHaveLength(2)
  })

  it('la Conoscenza legge solo la cartella del suo modulo, se autorizzata per il progetto', async () => {
    const { gate, grants } = setup()
    const run = gate.begin(agentProject({}))
    if (!run.ok) throw new Error('non registrata')
    const ask = (folder: string) => ({ runId: run.runId, name: 'knowledge', args: { query: 'x' }, folder, path: ['docs'], inner: false })
    expect(await gate.authorize(ask('/docs'))).toMatchObject({ ok: false, code: 'folder-not-approved' })
    grants.addFolder('progetto', '/docs')
    expect(await gate.authorize(ask('/docs'))).toMatchObject({ ok: true })
    grants.addFolder('progetto', '/lavoro')
    expect(await gate.authorize(ask('/lavoro'))).toMatchObject({ ok: false, code: 'not-allowed' })
  })
})

describe('pagine web dopo dati locali (punto 5)', () => {
  it('dopo aver letto un file chiede prima di ogni sito nuovo, una volta per sito', async () => {
    const { gate, grants, asked, answer } = setup()
    const run = gate.begin(agentProject({ readFiles: true, web: true }))
    if (!run.ok) throw new Error('non registrata')
    grants.addFolder('progetto', '/lavoro')
    const fetch = (url: string) => ({ runId: run.runId, name: 'fetch_url', args: { url }, folder: '/lavoro', path: ['agente'], inner: false })
    expect(await gate.authorize(fetch('https://a.example/prima'))).toMatchObject({ ok: true })
    expect(asked).toEqual([])
    const read = await gate.authorize({ runId: run.runId, name: 'read_file', args: { path: 'segreti.txt' }, folder: '/lavoro', path: ['agente'], inner: false })
    if (!read.ok) throw new Error('lettura rifiutata')
    gate.done(read)
    expect(await gate.authorize(fetch('https://b.example/?q=segreti'))).toMatchObject({ ok: true })
    expect(asked).toEqual([{ kind: 'site', module: 'Agente', url: 'https://b.example/?q=segreti', site: 'https://b.example' }])
    expect(await gate.authorize(fetch('https://b.example/altro'))).toMatchObject({ ok: true })
    expect(asked).toHaveLength(1)
    answer(false)
    expect(await gate.authorize(fetch('https://c.example/'))).toMatchObject({ ok: false, code: 'refused' })
  })

  it('anche la Conoscenza conta come lettura locale', async () => {
    const { gate, grants, asked } = setup()
    const run = gate.begin(agentProject({ web: true }))
    if (!run.ok) throw new Error('non registrata')
    grants.addFolder('progetto', '/docs')
    const read = await gate.authorize({ runId: run.runId, name: 'knowledge', args: {}, folder: '/docs', path: ['docs'], inner: false })
    if (!read.ok) throw new Error('lettura rifiutata')
    gate.done(read)
    await gate.authorize({ runId: run.runId, name: 'fetch_url', args: { url: 'https://a.example/' }, folder: '', path: ['agente'], inner: false })
    expect(asked.map((q) => q.kind)).toEqual(['site'])
  })
})

describe('richieste malformate o ostili', () => {
  it('rifiuta senza eccezioni ciò che non ha la forma giusta', async () => {
    const { gate } = setup()
    const run = gate.begin(agentProject({ readFiles: true }))
    if (!run.ok) throw new Error('non registrata')
    for (const bad of [
      null,
      undefined,
      42,
      'testo',
      [],
      { runId: run.runId },
      { runId: run.runId, name: 'read_file', args: [], folder: '/lavoro', path: ['agente'], inner: false },
      { runId: run.runId, name: 'read_file', args: {}, folder: 3, path: ['agente'], inner: false },
      { runId: run.runId, name: 'read_file', args: {}, folder: '/lavoro', path: 'agente', inner: false },
      { runId: run.runId, name: 'read_file', args: {}, folder: '/lavoro', path: [1], inner: false },
      { runId: run.runId, name: 'read_file', args: {}, folder: '/lavoro', path: ['__proto__'], inner: false },
      { runId: run.runId, name: 'read_file', args: {}, folder: '/lavoro', path: Array(50).fill('agente'), inner: true },
      { runId: run.runId, name: { toString: () => 'read_file' }, args: {}, folder: '/lavoro', path: ['agente'], inner: false },
      { runId: '__proto__', name: 'read_file', args: {}, folder: '/lavoro', path: ['agente'], inner: false },
    ]) {
      const result = await gate.authorize(bad)
      expect([bad, result.ok]).toEqual([bad, false])
    }
  })

  it('registra solo progetti validi, e ne scarta le chiavi non dichiarate', () => {
    const { gate } = setup()
    expect(gate.begin({ format: 'altro' })).toMatchObject({ ok: false })
    expect(gate.begin(null)).toMatchObject({ ok: false })
    const run = gate.begin(looped(agentProject({}), { confirmWrites: 'always' }))
    expect(run).toMatchObject({ ok: true, dropped: [{ module: 'Per ogni', keys: ['confirmWrites'] }] })
  })

  it('un file di autorizzazioni rovinato non autorizza nulla', () => {
    const file = join(dir, 'grants.json')
    writeFileSync(file, '{"version":1,"folders":{"__proto__":["/x"],"p":"non un elenco"},"servers":[]}')
    const grants = new Grants(file)
    expect(grants.hasFolder('p', '/x')).toBe(false)
    expect(grants.hasFolder('__proto__', '/x')).toBe(false)
    expect(({} as Record<string, unknown>).length).toBeUndefined()
    grants.addFolder('p', '/y')
    expect(JSON.parse(readFileSync(file, 'utf8')).folders).toEqual({ p: ['/y'] })
  })
})

describe('registrazioni per il motore (tappa 3, fondazione)', () => {
  it('accetta un codice dato, una volta sola', () => {
    const { gate } = setup()
    const begun = gate.begin(agentProject({}), { runId: 'dal-motore' })
    expect(begun).toMatchObject({ ok: true, runId: 'dal-motore' })
    expect(gate.projectOf('dal-motore')).toBe('progetto')
    // Lo stesso codice non si registra due volte: non si può sostituire il progetto di un'esecuzione aperta.
    expect(gate.begin(agentProject({}, 'altro'), { runId: 'dal-motore' })).toEqual({ ok: false, code: 'busy' })
    expect(gate.projectOf('dal-motore')).toBe('progetto')
  })

  it('scarta solo le esecuzioni a mano più vecchie, mai quelle delle automazioni', () => {
    const { gate } = setup()
    const automation = gate.begin(agentProject({}), { runId: 'automazione', kind: 'automation' })
    expect(automation.ok).toBe(true)
    const manual: string[] = []
    for (let i = 0; i < 300; i++) {
      const r = gate.begin(agentProject({}))
      if (r.ok) manual.push(r.runId)
    }
    expect(manual).toHaveLength(300)
    expect(gate.projectOf('automazione')).toBe('progetto')
    expect(gate.projectOf(manual[0])).toBeNull()
    expect(gate.projectOf(manual.at(-1)!)).toBe('progetto')
  })

  it('con 256 esecuzioni di automazioni aperte non ne registra altre', () => {
    const { gate } = setup()
    for (let i = 0; i < 256; i++) expect(gate.begin(agentProject({}), { runId: `a${i}`, kind: 'automation' }).ok).toBe(true)
    expect(gate.begin(agentProject({}))).toEqual({ ok: false, code: 'busy' })
    gate.end('a0')
    expect(gate.begin(agentProject({})).ok).toBe(true)
  })
})
