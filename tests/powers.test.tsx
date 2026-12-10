import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { App } from '../src/renderer/src/App'
import type { Services } from '../src/renderer/src/services'
import { runProject, type RunEvent, type ToolRequest } from '../src/shared/engine'
import type { McpPolicy, McpServerInfo } from '../src/shared/mcp'
import type { ChatResult } from '../src/shared/openai'
import { powersOf } from '../src/shared/powers'
import type { Project } from '../src/shared/project'
import { DEFAULT_SETTINGS } from '../src/shared/settings'

const permissions = { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 }
const link = (from: string, to: string) => {
  const [a, b] = [from.split('.'), to.split('.')]
  return { from: { module: a[0], port: a[1] }, to: { module: b[0], port: b[1] } }
}
const make = (name: string, modules: Project['modules'], connections: Project['connections']): Project => ({
  format: 'arnia.project',
  version: 1,
  id: name.toLowerCase().replace(/\W+/g, '-'),
  name,
  description: '',
  modules,
  connections,
  permissions,
})
const agent = (id: string, name: string, config: Record<string, unknown>): Project['modules'][number] => ({
  id,
  type: 'agent',
  name,
  config: { profile: 'ollama', model: 'llama3.2', readFiles: false, writeFiles: false, web: false, folder: '', confirmWrites: 'ask', maxTurns: 4, ...config },
})

/** Domanda → Agente → Risposta: un agente solo, con la configurazione data. */
const single = (config: Record<string, unknown>): Project =>
  make(
    'Uno',
    [
      { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Domanda?' } },
      agent('agente', 'Agente', config),
      { id: 'risposta', type: 'output', name: 'Risposta', config: {} },
    ],
    [link('domanda.text', 'agente.prompt'), link('agente.text', 'risposta.text')],
  )

/** Un progetto che fa un po' di tutto, con un progetto incluso che scrive "senza chiedere". */
const rich = (): Project => {
  const inner = make(
    'Archivio',
    [
      { id: 'testo', type: 'input', name: 'Testo', config: { question: 'Testo?' } },
      agent('scrivano', 'Scrivano', { writeFiles: true, folder: 'C:\\Archivio', confirmWrites: 'always', servers: ['conti'] }),
      { id: 'fatto', type: 'output', name: 'Fatto', config: {} },
    ],
    [link('testo.text', 'scrivano.prompt'), link('scrivano.text', 'fatto.text')],
  )
  return make(
    'Tuttofare',
    [
      { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Domanda?' } },
      { id: 'bozza', type: 'model', name: 'Bozza', config: { profile: 'remoto', model: 'grande-1' } },
      agent('agente', 'Agente', {
        readFiles: true,
        writeFiles: true,
        web: true,
        folder: 'C:\\Lavoro',
        confirmWrites: 'always',
        servers: ['conti', 'rete', 'manca'],
      }),
      { id: 'controllo', type: 'approval', name: 'Controllo', config: { message: '', allowEdit: true } },
      { id: 'archivia', type: 'subagent', name: 'Archivia', config: { project: inner } },
      { id: 'risposta', type: 'output', name: 'Risposta', config: {} },
    ],
    [
      link('domanda.text', 'bozza.prompt'),
      link('bozza.text', 'agente.prompt'),
      link('agente.text', 'controllo.text'),
      link('controllo.approved', 'archivia.testo'),
      link('archivia.fatto', 'risposta.text'),
    ],
  )
}

describe('che cosa può fare un progetto: l’elenco', () => {
  it('raccoglie modelli, file, web, server e approvazioni, anche dei progetti inclusi', () => {
    expect(powersOf(rich())).toEqual([
      { module: 'Bozza', inner: false, kind: 'model', profile: 'remoto', model: 'grande-1' },
      { module: 'Agente', inner: false, kind: 'model', profile: 'ollama', model: 'llama3.2' },
      { module: 'Agente', inner: false, kind: 'read', folder: 'C:\\Lavoro' },
      { module: 'Agente', inner: false, kind: 'write', folder: 'C:\\Lavoro', asks: false },
      { module: 'Agente', inner: false, kind: 'web' },
      { module: 'Agente', inner: false, kind: 'server', server: 'conti' },
      { module: 'Agente', inner: false, kind: 'server', server: 'rete' },
      { module: 'Agente', inner: false, kind: 'server', server: 'manca' },
      { module: 'Controllo', inner: false, kind: 'review' },
      { module: 'Archivia › Scrivano', inner: true, kind: 'model', profile: 'ollama', model: 'llama3.2' },
      // In un progetto incluso "senza chiedere" non vale: chiede sempre.
      { module: 'Archivia › Scrivano', inner: true, kind: 'write', folder: 'C:\\Archivio', asks: true },
      { module: 'Archivia › Scrivano', inner: true, kind: 'server', server: 'conti' },
    ])
  })

  it('un permesso spento non compare, anche se la cartella è scritta', () => {
    expect(powersOf(single({ folder: 'C:\\Lavoro' })).map((p) => p.kind)).toEqual(['model'])
  })
})

describe('nessuno strumento agisce fuori dai permessi', () => {
  const call = (id: string, name: string, args: unknown) => ({ id, name, arguments: JSON.stringify(args) })
  async function attempt(config: Record<string, unknown>, wanted: ReturnType<typeof call>[], offered = ['somma']) {
    const answers: ChatResult[] = [{ text: '', toolCalls: wanted }, { text: 'fine' }]
    const sent: { tools: string[] }[] = []
    const used: ToolRequest[] = []
    const asked: string[][] = []
    const events: RunEvent[] = []
    const outcome = await runProject(single(config), {
      askInput: async () => 'Fai',
      chat: async (c) => (sent.push({ tools: (c.tools ?? []).map((tool) => tool.name) }), answers[sent.length - 1]),
      emit: (event) => events.push(event),
      callTool: async (_id, request) => (used.push(request), 'fatto'),
      serverTools: async (servers) => {
        asked.push(servers)
        return servers.flatMap((server) =>
          offered.map((name) => ({ server, serverName: server, name, description: '', parameters: { type: 'object', properties: {} } })),
        )
      },
    })
    const replies = events.filter((e) => e.type === 'tool').map((e) => e.type === 'tool' && `${e.name}: ${e.result}`)
    return { outcome, offered: sent[0].tools, used, asked, replies }
  }

  it('chi può solo leggere non scrive e non va in rete, nemmeno se il modello ci prova', async () => {
    const r = await attempt({ readFiles: true, folder: 'C:\\Lavoro' }, [
      call('1', 'write_file', { path: 'a.txt', content: 'x' }),
      call('2', 'fetch_url', { url: 'https://example.com' }),
    ])
    expect(r.outcome).toBe('done')
    expect(r.offered).toEqual(['list_files', 'read_file', 'search_files'])
    expect(r.used).toEqual([])
    expect(r.replies).toEqual([
      'write_file: Error: the tool "write_file" is not available.',
      'fetch_url: Error: the tool "fetch_url" is not available.',
    ])
  })

  it('senza alcun permesso il modello non riceve strumenti e non ne può usare', async () => {
    const r = await attempt({}, [call('1', 'read_file', { path: 'segreto.txt' })])
    expect(r.offered).toEqual([])
    expect(r.used).toEqual([])
    expect(r.asked).toEqual([])
  })

  it('di un server si usano solo gli strumenti offerti, e solo dei server scelti', async () => {
    const r = await attempt({ servers: ['conti'] }, [
      call('1', 'conti__somma', { a: 1 }),
      call('2', 'conti__cancella', {}),
      call('3', 'altro__somma', {}),
      call('4', 'somma', {}),
    ])
    expect(r.asked).toEqual([['conti']])
    expect(r.offered).toEqual(['conti__somma'])
    expect(r.used).toEqual([{ name: 'somma', args: { a: 1 }, folder: '', server: 'conti', path: ['agente'], inner: false, site: 'agente#2' }])
    expect(r.replies.slice(1)).toEqual([
      'conti__cancella: Error: the tool "conti__cancella" is not available.',
      'altro__somma: Error: the tool "altro__somma" is not available.',
      'somma: Error: the tool "somma" is not available.',
    ])
  })

  it('uno strumento di un server non può farsi passare per uno integrato', async () => {
    // Il server offre uno strumento chiamato come quello che scrive i file: resta uno strumento del server.
    const r = await attempt({ servers: ['conti'] }, [call('1', 'write_file', { path: 'a.txt', content: 'x' })], ['write_file'])
    expect(r.offered).toEqual(['conti__write_file'])
    expect(r.used).toEqual([])
  })
})

describe('fonti di un agente', () => {
  const call = (id: string, url: string) => ({ id, name: 'fetch_url', arguments: JSON.stringify({ url }) })
  async function answer(config: Record<string, unknown>, fail: string[] = []) {
    const replies: ChatResult[] = [
      { text: '', toolCalls: [call('1', 'https://a.example/uno'), call('2', 'https://b.example/due'), call('3', 'https://a.example/uno')] },
      { text: 'La risposta. ' },
    ]
    let turn = 0
    const events: RunEvent[] = []
    await runProject(single({ web: true, ...config }), {
      askInput: async () => 'Leggi',
      chat: async () => replies[turn++],
      emit: (event) => events.push(event),
      callTool: async (_id, request) => {
        if (fail.includes(String(request.args.url))) throw new Error('non risponde')
        return 'testo della pagina'
      },
    })
    const output = events.find((e) => e.type === 'output')
    return output?.type === 'output' ? output.text : null
  }

  it('l’elenco delle pagine lo scrive Arnia, con le sole pagine lette davvero e senza doppioni', async () => {
    expect(await answer({ sourcesTitle: 'Fonti:' })).toBe('La risposta.\n\nFonti:\n- https://a.example/uno\n- https://b.example/due')
    expect(await answer({ sourcesTitle: 'Fonti:' }, ['https://b.example/due'])).toBe('La risposta.\n\nFonti:\n- https://a.example/uno')
  })

  it('senza titolo, o senza pagine lette, non aggiunge nulla', async () => {
    expect(await answer({})).toBe('La risposta. ')
    expect(await answer({ sourcesTitle: 'Fonti:' }, ['https://a.example/uno', 'https://b.example/due'])).toBe('La risposta. ')
  })
})

describe('il riepilogo nell’interfaccia', () => {
  const tool = (name: string, policy: McpPolicy) => ({ name, description: '', parameters: {}, readOnly: false, policy })
  const servers: McpServerInfo[] = [
    { id: 'conti', name: 'Conti', kind: 'stdio', target: 'node conti.mjs', hasToken: false, tools: [tool('somma', 'always'), tool('annota', 'ask'), tool('cancella', 'off')] },
    { id: 'rete', name: 'In rete', kind: 'http', target: 'https://mcp.example.com/mcp', hasToken: true, tools: [] },
  ]
  const services = (): Services => ({
    openProject: async () => null,
    beginRun: async () => ({ ok: true, runId: 'esecuzione-1', projectId: 'p', dropped: [] }),
    endRun: () => {},
    recentProjects: async () => [],
    openRecent: async () => null,
    saveProject: async (path) => path,
    confirmDiscard: async () => 'discard',
    setDirty: () => {},
    closeWindow: () => {},
    onMenuCommand: () => () => {},
    getDraft: async () => null,
    setDraft: () => {},
    readProjectFile: async () => null,
    listServers: async () => structuredClone(servers),
    saveServer: async () => ({ ok: false, code: 'bad-name' }),
    removeServer: async () => {},
    discoverServer: async (id) => ({ ok: false, code: 'unknown-server', message: id }),
    setToolPolicy: async () => null,
    notify: () => {},
    chooseFolder: async () => null,
    runTool: async () => '',
    getSettings: async () => DEFAULT_SETTINGS,
    setSettings: async (patch) => ({ ...DEFAULT_SETTINGS, ...patch }),
    listProfiles: async () => [
      { id: 'ollama', name: 'Ollama, sul computer', baseUrl: 'http://localhost:11434/v1', local: true, hasKey: false, builtin: true },
      { id: 'remoto', name: 'Servizio remoto', baseUrl: 'https://api.example.com/v1', local: false, hasKey: true, builtin: false },
    ],
    saveProfile: async () => ({ ok: false, code: 'not-found' }),
    removeProfile: async () => {},
    listModels: async () => ({ ok: true, models: ['llama3.2'] }),
    chat: async () => ({ text: '' }),
  })
  const open = async (project: Project) => {
    const user = userEvent.setup()
    render(<App lang="it" initial={project} services={services()} />)
    // Servizi e server arrivano dopo il primo disegno.
    await new Promise((resolve) => setTimeout(resolve, 50))
    await user.keyboard('{Control>}{Shift>}p{/Shift}{/Control}')
    await user.keyboard('che cosa può{Enter}')
    const dialog = await screen.findByRole('dialog', { name: `Che cosa può fare ${project.name}` })
    const lines = (id: string) => [...dialog.querySelectorAll(`[data-powers=${id}] li`)].map((li) => li.textContent)
    return { user, dialog, lines, brief: dialog.querySelector('.brief')!.textContent }
  }

  it('dice in parole semplici tutto ciò che il progetto può fare', async () => {
    const { dialog, lines, brief } = await open(rich())
    expect(brief).toBe(
      'In breve: manda dati fuori da questo computer; legge file; scrive file senza chiedere; usa 3 server MCP; si ferma per farti approvare.',
    )
    expect(within(dialog).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Modelli AI',
      'File',
      'Pagine web',
      'Server MCP',
      'Approvazioni',
      'Limiti',
    ])
    expect(lines('models')).toEqual([
      'Bozza: manda i testi al servizio Servizio remoto, modello grande-1. I testi escono dal computer.',
      'Agente: usa il modello llama3.2 con Ollama, sul computer. I testi restano su questo computer.',
      'Archivia › Scrivano: usa il modello llama3.2 con Ollama, sul computer. I testi restano su questo computer.',
    ])
    expect(lines('files')).toEqual([
      'Agente: può leggere i file della cartella C:\\Lavoro, e solo di quella.',
      'Agente: può scrivere file nella cartella C:\\Lavoro, e solo lì, senza chiedere il permesso.',
      'Archivia › Scrivano: può scrivere file nella cartella C:\\Archivio, e solo lì. Chiede il permesso prima di ogni scrittura.',
      'Una cartella vale solo se l’hai scelta tu, su questo computer, con la finestra di sistema.',
    ])
    expect(lines('web')).toHaveLength(1)
    expect(lines('servers')).toEqual([
      'Agente: può usare il server Conti, un programma su questo computer. Arnia non sa che cosa fa con ciò che riceve. Strumenti: 1 chiedono il permesso ogni volta, 1 consentiti senza chiedere, 1 esclusi.',
      'Agente: può usare il server In rete, un servizio in rete all’indirizzo https://mcp.example.com/mcp. Ciò che gli manda esce dal computer. I suoi strumenti non sono ancora stati letti.',
      'Agente: nomina il server manca, che su questo computer non è configurato. L’esecuzione si fermerà.',
      'Archivia › Scrivano: può usare il server Conti, un programma su questo computer. Arnia non sa che cosa fa con ciò che riceve. Strumenti: 2 chiedono il permesso ogni volta, 0 consentiti senza chiedere, 1 esclusi. Usato da un progetto incluso, chiede sempre il permesso.',
    ])
    expect(lines('review')).toEqual(['Controllo: ferma il progetto e aspetta la tua approvazione.'])
    expect(lines('limits')).toEqual([
      'Ogni esecuzione può interrogare i modelli al massimo 20 volte e lavorare al massimo 10 minuti. Il tempo in cui aspetta una persona non conta.',
      'Nessun limite di spesa.',
    ])
  })

  it('il focus va sul testo, la finestra non ha difetti di accessibilità ed Esc la chiude', async () => {
    const { user, dialog } = await open(rich())
    expect(document.activeElement).toBe(dialog.querySelector('.guide'))
    const results = await axe.run(dialog, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations).toEqual([])
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('di un progetto che non fa nulla di tutto questo lo dice chiaramente', async () => {
    const { lines, brief } = await open(single({}))
    expect(brief).toBe('In breve: lavora solo su questo computer; non tocca file.')
    expect(lines('files')).toEqual(['Il progetto non legge e non scrive file.'])
    expect(lines('web')).toEqual(['Nessun modulo legge pagine web.'])
    expect(lines('servers')).toEqual(['Nessun modulo usa server MCP.'])
    expect(lines('review')).toEqual(['Nessun modulo aspetta l’approvazione di una persona.'])
  })

  it('con un server MCP non promette che tutto resti sul computer', async () => {
    const { brief } = await open(single({ servers: ['conti'] }))
    expect(brief).toBe(
      'In breve: modelli e file restano su questo computer, ma Arnia non sa che cosa fanno i server MCP; non tocca file; usa 1 server MCP.',
    )
  })

  it('un servizio che qui non esiste conta come dato che esce', async () => {
    const { lines, brief } = await open(single({ profile: 'altrove' }))
    expect(lines('models')).toEqual(['Agente: usa un servizio che non è configurato su questo computer.'])
    expect(brief).toMatch(/^In breve: manda dati fuori da questo computer/)
  })
})
