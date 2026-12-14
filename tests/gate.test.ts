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
  version: 2,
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
  let windowOpen = true
  const gate = new ToolGate({
    grants,
    mcp: { knows: (server, tool) => server === 'note' && ['annota', 'leggi'].includes(tool), policy: (server, tool) => policies[`${server}/${tool}`] ?? 'ask' },
    confirm: async (question) => {
      asked.push(question)
      return answer
    },
    windowOpen: () => windowOpen,
  })
  return { gate, grants, asked, answer: (value: boolean) => (answer = value), window: (open: boolean) => (windowOpen = open) }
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

  it('anche i ricordi richiamati contano come lettura locale (run.readLocal dal motore); senza, nessuna domanda', async () => {
    const { gate, asked } = setup()
    const fetch = (runId: string) => ({ runId, name: 'fetch_url', args: { url: 'https://a.example/' }, folder: '', path: ['agente'], inner: false })
    const quiet = gate.begin(agentProject({ web: true }))
    const recalled = gate.begin(agentProject({ web: true }))
    if (!quiet.ok || !recalled.ok) throw new Error('non registrata')
    expect(await gate.authorize(fetch(quiet.runId))).toMatchObject({ ok: true })
    expect(asked).toEqual([])
    gate.readLocal(recalled.runId)
    // Un'esecuzione sconosciuta o un valore strano non fanno nulla.
    gate.readLocal('sconosciuta')
    gate.readLocal(42)
    await gate.authorize(fetch(recalled.runId))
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

  it('non scarta mai un’esecuzione registrata, neanche a mano: in attesa da ore resta (pacchetto S)', () => {
    const { gate } = setup()
    const waiting = gate.begin(agentProject({}))
    if (!waiting.ok) throw new Error('non registrata')
    const automation = gate.begin(agentProject({}), { runId: 'automazione', kind: 'automation' })
    expect(automation.ok).toBe(true)
    let refused = 0
    for (let i = 0; i < 300; i++) if (!gate.begin(agentProject({})).ok) refused += 1
    // Pieno: le nuove si rifiutano, le vecchie restano (prima la più vecchia a mano si perdeva).
    expect(refused).toBe(300 - 254)
    expect(gate.projectOf(waiting.runId)).toBe('progetto')
    expect(gate.projectOf('automazione')).toBe('progetto')
    gate.end(waiting.runId)
    expect(gate.begin(agentProject({})).ok).toBe(true)
  })

  it('con 256 esecuzioni di automazioni aperte non ne registra altre', () => {
    const { gate } = setup()
    for (let i = 0; i < 256; i++) expect(gate.begin(agentProject({}), { runId: `a${i}`, kind: 'automation' }).ok).toBe(true)
    expect(gate.begin(agentProject({}))).toEqual({ ok: false, code: 'busy' })
    gate.end('a0')
    expect(gate.begin(agentProject({})).ok).toBe(true)
  })
})

// Pacchetto S (docs/tappa-3.md, 2.6, punti 3-5): le esecuzioni senza una persona davanti.
describe('conferme in coda e pre-consenso (2.6, punto 3)', () => {
  const automation = (gate: ToolGate, config: Record<string, unknown> = { writeFiles: true }, options: Record<string, unknown> = {}, runId = 'auto-1') => {
    const begun = gate.begin(agentProject(config), { runId, kind: 'automation', ...options })
    if (!begun.ok) throw new Error('non registrata')
    return begun.runId
  }

  it('un’automazione non apre la finestra: la conferma va in coda, e si apre quando la persona sceglie la voce', async () => {
    const { gate, grants, asked } = setup()
    grants.addFolder('progetto', '/lavoro')
    const runId = automation(gate)
    const first = await gate.authorize(write(runId, ['agente'], { site: 'agente#1' }))
    expect(first).toMatchObject({ ok: false, code: 'needs-confirm' })
    expect(asked).toEqual([])
    const confirmId = first.ok ? '' : first.message
    expect(gate.queued()).toEqual([
      expect.objectContaining({ id: confirmId, runId, question: { kind: 'write', module: 'Agente', path: 'a.txt', content: 'ciao' } }),
    ])
    // La persona sceglie la voce: solo ora la finestra di sistema.
    expect(await gate.answerQueued(confirmId)).toEqual({ ok: true, runId, allowed: true })
    expect(asked).toHaveLength(1)
    expect(gate.queued()).toEqual([])
    // Il motore ripete la richiesta: il pre-consenso la lascia passare senza chiedere di nuovo.
    expect(await gate.authorize(write(runId, ['agente'], { site: 'agente#1' }))).toMatchObject({ ok: true })
    expect(asked).toHaveLength(1)
  })

  it('il pre-consenso vale una volta sola', async () => {
    const { gate, grants } = setup()
    grants.addFolder('progetto', '/lavoro')
    const runId = automation(gate)
    const first = await gate.authorize(write(runId, ['agente'], { site: 'agente#1' }))
    await gate.answerQueued(first.ok ? '' : first.message)
    expect(await gate.authorize(write(runId, ['agente'], { site: 'agente#1' }))).toMatchObject({ ok: true })
    expect(await gate.authorize(write(runId, ['agente'], { site: 'agente#1' }))).toMatchObject({ ok: false, code: 'needs-confirm' })
  })

  it('due richieste uguali insieme non usano lo stesso pre-consenso due volte', async () => {
    const { gate, grants } = setup()
    grants.addFolder('progetto', '/lavoro')
    const runId = automation(gate)
    const first = await gate.authorize(write(runId, ['agente'], { site: 'agente#1' }))
    await gate.answerQueued(first.ok ? '' : first.message)
    const both = await Promise.all([gate.authorize(write(runId, ['agente'], { site: 'agente#1' })), gate.authorize(write(runId, ['agente'], { site: 'agente#1' }))])
    expect(both.filter((r) => r.ok)).toHaveLength(1)
  })

  it('il pre-consenso è legato all’esecuzione, al punto (site) e all’impronta della domanda', async () => {
    const { gate, grants } = setup()
    grants.addFolder('progetto', '/lavoro')
    const runId = automation(gate)
    const other = automation(gate, { writeFiles: true }, {}, 'auto-2')
    const first = await gate.authorize(write(runId, ['agente'], { site: 'agente#1' }))
    await gate.answerQueued(first.ok ? '' : first.message)
    // Un'altra esecuzione con la stessa richiesta.
    expect(await gate.authorize(write(other, ['agente'], { site: 'agente#1' }))).toMatchObject({ code: 'needs-confirm' })
    // Un altro punto del progetto.
    expect(await gate.authorize(write(runId, ['agente'], { site: 'agente#2' }))).toMatchObject({ code: 'needs-confirm' })
    // Un altro contenuto, anche oltre l'inizio mostrato nella finestra.
    const long = 'x'.repeat(2000)
    expect(await gate.authorize(write(runId, ['agente'], { site: 'agente#1', args: { path: 'a.txt', content: 'ciao!' } }))).toMatchObject({ code: 'needs-confirm' })
    const longFirst = await gate.authorize(write(runId, ['agente'], { site: 'agente#3', args: { path: 'a.txt', content: long } }))
    await gate.answerQueued(longFirst.ok ? '' : longFirst.message)
    expect(await gate.authorize(write(runId, ['agente'], { site: 'agente#3', args: { path: 'a.txt', content: `${long}y` } }))).toMatchObject({ code: 'needs-confirm' })
    // Quella consentita passa ancora: le altre non l'hanno consumata.
    expect(await gate.authorize(write(runId, ['agente'], { site: 'agente#1' }))).toMatchObject({ ok: true })
  })

  it('un rifiuto dalla coda diventa un rifiuto, una volta', async () => {
    const { gate, grants, answer } = setup()
    grants.addFolder('progetto', '/lavoro')
    const runId = automation(gate)
    const first = await gate.authorize(write(runId, ['agente'], { site: 'agente#1' }))
    answer(false)
    expect(await gate.answerQueued(first.ok ? '' : first.message)).toEqual({ ok: true, runId, allowed: false })
    expect(await gate.authorize(write(runId, ['agente'], { site: 'agente#1' }))).toMatchObject({ ok: false, code: 'refused' })
    expect(await gate.authorize(write(runId, ['agente'], { site: 'agente#1' }))).toMatchObject({ ok: false, code: 'needs-confirm' })
  })

  it('la stessa domanda ripetuta resta una voce sola; una voce si apre una volta', async () => {
    const { gate, grants, asked } = setup()
    grants.addFolder('progetto', '/lavoro')
    const runId = automation(gate)
    const a = await gate.authorize(write(runId, ['agente'], { site: 'agente#1' }))
    const b = await gate.authorize(write(runId, ['agente'], { site: 'agente#1' }))
    expect(a).toEqual(b)
    expect(gate.queued()).toHaveLength(1)
    const id = a.ok ? '' : a.message
    const [one, two] = await Promise.all([gate.answerQueued(id), gate.answerQueued(id)])
    expect([one.ok, two.ok].sort()).toEqual([false, true])
    expect(asked).toHaveLength(1)
    expect(await gate.answerQueued('inventata')).toEqual({ ok: false })
    expect(await gate.answerQueued(42)).toEqual({ ok: false })
  })

  it('una conferma senza finestra aperta va in coda invece di comparire da sola o essere rifiutata', async () => {
    const { gate, grants, asked, window } = setup()
    grants.addFolder('progetto', '/lavoro')
    const run = gate.begin(agentProject({ writeFiles: true }))
    if (!run.ok) throw new Error('non registrata')
    window(false)
    expect(await gate.authorize(write(run.runId, ['agente'], { site: 'agente#1' }))).toMatchObject({ ok: false, code: 'needs-confirm' })
    expect(asked).toEqual([])
    expect(gate.queued()).toHaveLength(1)
    // Con la finestra aperta, un'esecuzione a mano chiede subito, come sempre.
    window(true)
    expect(await gate.authorize(write(run.runId, ['agente'], { site: 'agente#2' }))).toMatchObject({ ok: true })
    expect(asked).toHaveLength(1)
    // La voce rimasta in coda, scelta dopo, non fa chiedere una seconda volta.
    await gate.answerQueued(gate.queued()[0].id)
    expect(asked).toHaveLength(2)
    expect(await gate.authorize(write(run.runId, ['agente'], { site: 'agente#1' }))).toMatchObject({ ok: true })
    expect(asked).toHaveLength(2)
  })

  it('la fine di un’esecuzione toglie le sue voci e i suoi pre-consensi', async () => {
    const { gate, grants } = setup()
    grants.addFolder('progetto', '/lavoro')
    const runId = automation(gate)
    const first = await gate.authorize(write(runId, ['agente'], { site: 'agente#1' }))
    const second = await gate.authorize(write(runId, ['agente'], { site: 'agente#2' }))
    await gate.answerQueued(first.ok ? '' : first.message)
    gate.end(runId)
    expect(gate.queued()).toEqual([])
    expect(await gate.answerQueued(second.ok ? '' : second.message)).toEqual({ ok: false })
    automation(gate)
    expect(await gate.authorize(write(runId, ['agente'], { site: 'agente#1' }))).toMatchObject({ code: 'needs-confirm' })
  })

  it('il motore fermato: le registrazioni si tolgono, la coda delle automazioni resta per la ripresa', async () => {
    const { gate, grants } = setup()
    grants.addFolder('progetto', '/lavoro')
    const runId = automation(gate)
    const manual = gate.begin(agentProject({ writeFiles: true }))
    if (!manual.ok) throw new Error('non registrata')
    await gate.authorize(write(runId, ['agente'], { site: 'agente#1' }))
    gate.engineStopped()
    expect(gate.projectOf(runId)).toBeNull()
    expect(gate.projectOf(manual.runId)).toBeNull()
    expect(gate.queued().map((q) => q.runId)).toEqual([runId])
    // Il motore riparte e chiede di nuovo la stessa registrazione.
    expect(automation(gate)).toBe(runId)
    const [item] = gate.queued()
    await gate.answerQueued(item.id)
    expect(await gate.authorize(write(runId, ['agente'], { site: 'agente#1' }))).toMatchObject({ ok: true })
  })
})

describe('approvazioni accese di default nelle automazioni (2.6, punto 4)', () => {
  it('chiedono anche con "Scrivi senza chiedere" e con "Consenti sempre"', async () => {
    const { gate, grants } = setup()
    grants.addFolder('progetto', '/lavoro')
    grants.setServerTool('progetto', 'note', 'annota', true)
    const begun = gate.begin(agentProject({ writeFiles: true, readFiles: true, confirmWrites: 'always', servers: ['note'] }), { runId: 'a', kind: 'automation' })
    if (!begun.ok) throw new Error('non registrata')
    expect(await gate.authorize(write('a', ['agente'], { site: 's1' }))).toMatchObject({ code: 'needs-confirm' })
    expect(await gate.authorize({ runId: 'a', name: 'annota', args: {}, folder: '', server: 'note', path: ['agente'], inner: false, site: 's2' })).toMatchObject({ code: 'needs-confirm' })
    // Leggere non ha effetti esterni: non chiede.
    expect(await gate.authorize({ runId: 'a', name: 'read_file', args: {}, folder: '/lavoro', path: ['agente'], inner: false })).toMatchObject({ ok: true })
  })

  it('spente per quell’automazione, valgono le scelte del progetto', async () => {
    const { gate, grants, asked } = setup()
    grants.addFolder('progetto', '/lavoro')
    const begun = gate.begin(agentProject({ writeFiles: true, confirmWrites: 'always' }), { runId: 'a', kind: 'automation', confirmEffects: false })
    if (!begun.ok) throw new Error('non registrata')
    expect(await gate.authorize(write('a', ['agente'], { site: 's1' }))).toMatchObject({ ok: true })
    expect(asked).toEqual([])
  })
})

describe('dati degli inneschi non fidati (2.6, punto 5)', () => {
  const fetch = (runId: string, url: string) => ({ runId, name: 'fetch_url', args: { url }, folder: '', path: ['agente'], inner: false, site: 'agente#1' })

  it('un’esecuzione partita da email, webhook o file chiede prima del primo sito', async () => {
    const { gate } = setup()
    gate.begin(agentProject({ web: true }), { runId: 'email', kind: 'automation', untrusted: true })
    expect(await gate.authorize(fetch('email', 'https://a.example/?q=testo'))).toMatchObject({ code: 'needs-confirm' })
    expect(gate.queued()[0].question).toEqual({ kind: 'site', module: 'Agente', url: 'https://a.example/?q=testo', site: 'https://a.example' })
  })

  it('una a orario no; dopo un riavvio vale lo stato più prudente', async () => {
    const { gate } = setup()
    gate.begin(agentProject({ web: true }), { runId: 'orario', kind: 'automation' })
    expect(await gate.authorize(fetch('orario', 'https://a.example/'))).toMatchObject({ ok: true })
    gate.begin(agentProject({ web: true }), { runId: 'ripresa', kind: 'automation', readLocal: true })
    expect(await gate.authorize(fetch('ripresa', 'https://a.example/'))).toMatchObject({ code: 'needs-confirm' })
  })

  it('il sito consentito dalla coda non si chiede di nuovo nella stessa esecuzione', async () => {
    const { gate } = setup()
    gate.begin(agentProject({ web: true }), { runId: 'email', kind: 'automation', untrusted: true })
    const first = await gate.authorize(fetch('email', 'https://a.example/uno'))
    await gate.answerQueued(first.ok ? '' : first.message)
    expect(await gate.authorize(fetch('email', 'https://a.example/uno'))).toMatchObject({ ok: true })
    expect(await gate.authorize({ ...fetch('email', 'https://a.example/due'), site: 'agente#2' })).toMatchObject({ ok: true })
  })
})
