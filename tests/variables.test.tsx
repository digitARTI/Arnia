import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../src/renderer/src/App'
import { motoreLocale } from './fixtures/motore-locale'
import { retryable, runProject, type ModelCall, type RunEvent, type RunHost } from '../src/shared/engine'
import { connectionOptions } from '../src/shared/graph'
import { validate } from '../src/shared/graph'
import { builtinModules } from '../src/shared/modules'
import { loadProject, serializeProject, type Project } from '../src/shared/project'
import { DEFAULT_SETTINGS } from '../src/shared/settings'
import { fieldNames, fill, parseStructured, parseVariables, pick, references } from '../src/shared/variables'

const link = (from: string, to: string) => {
  const [a, b] = [from.split('.'), to.split('.')]
  return { from: { module: a[0], port: a[1] }, to: { module: b[0], port: b[1] } }
}
const make = (
  name: string,
  modules: Project['modules'],
  connections: Project['connections'],
  variables?: Record<string, string>,
): Project => ({
  format: 'arnia.project',
  version: 1,
  id: name.toLowerCase(),
  name,
  description: '',
  modules,
  connections,
  permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
  ...(variables ? { variables } : {}),
})
const model = (config: Record<string, unknown> = {}) => ({
  id: 'modello',
  type: 'model',
  name: 'Modello',
  config: { profile: 'ollama', model: 'm', instructionsAs: 'system', ...config },
})
const question = { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Domanda?' } }
const answer = { id: 'risposta', type: 'output', name: 'Risposta', config: {} }

/** Domanda → Modello a campi → Trasforma → Risposta. */
const sorted = (template: string, fields = 'categoria, urgenza', variables?: Record<string, string>): Project =>
  make(
    'Smistamento',
    [question, model({ fields }), { id: 'componi', type: 'transform', name: 'Componi', config: { template } }, answer],
    [link('domanda.text', 'modello.prompt'), link('modello.text', 'componi.first'), link('domanda.text', 'componi.second'), link('componi.text', 'risposta.text')],
    variables,
  )

async function run(project: Project, chat: RunHost['chat'], more: Partial<RunHost> = {}) {
  const events: RunEvent[] = []
  const asked: string[] = []
  const outcome = await runProject(project, {
    askInput: async (_id, text) => (asked.push(text), 'Ciao'),
    chat,
    emit: (event) => events.push(event),
    retryDelayMs: 0,
    ...more,
  })
  const output = events.find((e) => e.type === 'output')
  return { outcome, events, asked, output: output?.type === 'output' ? output.text : null }
}
const codes = (project: Project) => validate(project, builtinModules).map((p) => `${p.code}:${p.moduleId}:${p.detail ?? ''}`)

describe('richiami e dati', () => {
  it('trova i richiami, con spazi e campi, senza doppioni', () => {
    expect(references('Ciao {{nome}}, {{ primo.categoria }} e ancora {{nome}}. {non} {{}}')).toEqual([
      { raw: 'nome', name: 'nome', path: [] },
      { raw: 'primo.categoria', name: 'primo', path: ['categoria'] },
    ])
  })

  it('sostituisce ciò che conosce e lascia com’è ciò che non conosce', () => {
    expect(fill('{{a}} e {{b}}', (ref) => (ref.name === 'a' ? 'uno' : undefined))).toBe('uno e {{b}}')
  })

  it('legge una risposta a campi anche tra altre parole, e la rifiuta se manca un campo', () => {
    expect(parseStructured('Ecco:\n```json\n{"categoria": "reso", "urgenza": 2, "altro": true}\n```', ['categoria', 'urgenza'])).toEqual({
      categoria: 'reso',
      urgenza: '2',
    })
    expect(parseStructured('{"categoria": "reso"}', ['categoria', 'urgenza'])).toBeNull()
    expect(parseStructured('{"categoria": null}', ['categoria'])).toBeNull()
    expect(parseStructured('nessun dato', ['categoria'])).toBeNull()
    expect(parseStructured('["a"]', ['categoria'])).toBeNull()
  })

  it('prende un campo da un testo che contiene dati', () => {
    expect(pick('{"a": {"b": "x"}, "n": 3}', ['a', 'b'])).toBe('x')
    expect(pick('{"a": {"b": "x"}, "n": 3}', ['n'])).toBe('3')
    expect(pick('{"a": 1}', ['z'])).toBeUndefined()
    expect(pick('testo libero', ['a'])).toBeUndefined()
  })

  it('i nomi dei campi: separati da virgola, senza doppioni, solo quelli validi', () => {
    expect(fieldNames({ fields: 'categoria, urgenza,categoria, due parole, città_1' })).toEqual(['categoria', 'urgenza', 'città_1'])
    expect(fieldNames({})).toEqual([])
  })

  it('legge le variabili una per riga e dice quale riga non va', () => {
    expect(parseVariables('negozio = Da Mario\n\ntono=cortese = sempre')).toEqual({ ok: true, variables: { negozio: 'Da Mario', tono: 'cortese = sempre' } })
    expect(parseVariables('negozio = x\nsenza uguale')).toEqual({ ok: false, line: 2 })
    expect(parseVariables('due parole = x')).toEqual({ ok: false, line: 1 })
    expect(parseVariables('a = 1\na = 2')).toEqual({ ok: false, line: 2 })
    expect(parseVariables('primo = x')).toEqual({ ok: false, line: 1 })
    expect(parseVariables('')).toEqual({ ok: true, variables: {} })
  })
})

describe('variabili del progetto', () => {
  const project = (variables?: Record<string, string>) =>
    make(
      'Negozio',
      [
        { ...question, config: { question: 'Che cosa chiedi a {{negozio}}?' } },
        { id: 'istruzioni', type: 'instructions', name: 'Istruzioni', config: { text: 'Rispondi per {{negozio}} con tono {{tono}}.' } },
        model(),
        answer,
      ],
      [link('domanda.text', 'modello.prompt'), link('istruzioni.text', 'modello.instructions'), link('modello.text', 'risposta.text')],
      variables,
    )

  it('entrano nelle istruzioni e nella domanda', async () => {
    const calls: ModelCall[] = []
    const r = await run(project({ negozio: 'Da Mario', tono: 'cortese' }), async (call) => (calls.push(call), { text: 'ok' }))
    expect(r.asked).toEqual(['Che cosa chiedi a Da Mario?'])
    expect(calls[0].messages[0]).toEqual({ role: 'system', content: 'Rispondi per Da Mario con tono cortese.' })
  })

  it('una variabile che non esiste è un problema, detto con il suo nome', () => {
    expect(codes(project({ negozio: 'Da Mario', tono: 'cortese' }))).toEqual([])
    expect(codes(project({ negozio: 'Da Mario' }))).toEqual(['unknown-variable:istruzioni:tono'])
    expect(codes(project())).toEqual(['unknown-variable:domanda:negozio', 'unknown-variable:istruzioni:negozio', 'unknown-variable:istruzioni:tono'])
  })

  it('si salvano nel file del progetto, e un progetto senza variabili resta valido', () => {
    const saved = loadProject(JSON.parse(serializeProject(project({ negozio: 'Da Mario' }))))
    expect(saved).toMatchObject({ ok: true, project: { variables: { negozio: 'Da Mario' } } })
    expect(loadProject(JSON.parse(serializeProject(project())))).toMatchObject({ ok: true })
    expect(loadProject({ ...project(), variables: { n: 3 } })).toMatchObject({ ok: false })
  })

  it('un progetto incluso usa le sue variabili, non quelle di chi lo include', async () => {
    const inner = project({ negozio: 'Dentro', tono: 'breve' })
    const outer = make(
      'Fuori',
      [
        { id: 'testo', type: 'input', name: 'Testo', config: { question: 'Testo?' } },
        { id: 'sotto', type: 'subagent', name: 'Sotto', config: { project: inner } },
        { id: 'fine', type: 'output', name: 'Fine', config: {} },
      ],
      [link('testo.text', 'sotto.domanda'), link('sotto.risposta', 'fine.text')],
      { negozio: 'Fuori' },
    )
    const calls: ModelCall[] = []
    await run(outer, async (call) => (calls.push(call), { text: 'ok' }))
    expect(calls[0].messages[0].content).toBe('Rispondi per Dentro con tono breve.')
  })
})

describe('risposta a campi di un Modello', () => {
  const reply = (text: string): RunHost['chat'] => async () => ({ text })

  it('chiede i campi al modello e al servizio, e mette ogni campo su una sua uscita', async () => {
    const calls: ModelCall[] = []
    const project = make(
      'Campi',
      [question, model({ fields: 'categoria, urgenza' }), answer, { id: 'urgenza', type: 'output', name: 'Urgenza', config: {} }],
      [link('domanda.text', 'modello.prompt'), link('modello.text', 'risposta.text'), link('modello.f-urgenza', 'urgenza.text')],
    )
    expect(codes(project)).toEqual([])
    const r = await run(project, async (call) => (calls.push(call), { text: 'Certo! {"urgenza": "alta", "categoria": "reso", "extra": 1}' }), { language: 'it' })
    expect(calls[0].json).toBe(true)
    expect(calls[0].messages[0].content).toBe(
      "Rispondi solo con un oggetto JSON che ha esattamente questi campi: categoria, urgenza. Il valore di ogni campo è un testo. Non scrivere nulla fuori dall'oggetto.",
    )
    const outputs = r.events.filter((e) => e.type === 'output').map((e) => (e.type === 'output' ? [e.moduleId, e.text] : []))
    expect(outputs).toEqual([
      ['risposta', '{\n  "categoria": "reso",\n  "urgenza": "alta"\n}'],
      ['urgenza', 'alta'],
    ])
  })

  it('senza campi non chiede nulla di speciale', async () => {
    const calls: ModelCall[] = []
    await run(make('Libero', [question, model(), answer], [link('domanda.text', 'modello.prompt'), link('modello.text', 'risposta.text')]), async (call) => (calls.push(call), { text: 'ok' }))
    expect(calls[0].json).toBeUndefined()
    expect(calls[0].messages).toEqual([{ role: 'user', content: 'Ciao' }])
  })

  it('le uscite dei campi compaiono tra i collegamenti possibili', () => {
    const project = make('Campi', [question, model({ fields: 'categoria, urgenza' }), answer], [link('domanda.text', 'modello.prompt')])
    const ports = connectionOptions(project, builtinModules, 'modello')
      .filter((o) => o.from.module === 'modello')
      .map((o) => o.from.port)
    expect(ports).toEqual(expect.arrayContaining(['text', 'f-categoria', 'f-urgenza']))
  })

  it('se il modello non dà i campi l’esecuzione si ferma e lo dice; è un errore per cui vale riprovare', async () => {
    const project = make('Campi', [question, model({ fields: 'categoria' }), answer], [link('domanda.text', 'modello.prompt'), link('modello.text', 'risposta.text')])
    const r = await run(project, reply('Non saprei.'))
    expect(r.events.at(-1)).toMatchObject({ type: 'error', code: 'bad-structure', moduleId: 'modello' })
    expect(retryable({ type: 'error', code: 'bad-structure', moduleId: 'modello' })).toBe(true)

    let turn = 0
    const retried = await run(
      make('Campi', [question, model({ fields: 'categoria', retries: 1 }), answer], [link('domanda.text', 'modello.prompt'), link('modello.f-categoria', 'risposta.text')]),
      async () => ({ text: turn++ === 0 ? 'Non saprei.' : '{"categoria": "reso"}' }),
    )
    expect(retried.output).toBe('reso')
  })

  it('nomi di campo scritti male sono un problema; togliere un campo collegato anche', () => {
    const bad = make('Campi', [question, model({ fields: 'categoria, due parole' }), answer], [link('domanda.text', 'modello.prompt'), link('modello.text', 'risposta.text')])
    expect(codes(bad)).toEqual(['bad-fields:modello:due parole'])
    const gone = make('Campi', [question, model({ fields: 'categoria' }), answer], [link('domanda.text', 'modello.prompt'), link('modello.f-urgenza', 'risposta.text')])
    expect(codes(gone)).toContain('broken-connection:risposta:')
  })
})

describe('modulo Trasforma', () => {
  const data = async () => ({ text: '{"categoria": "reso", "urgenza": "alta"}' })

  it('compone un testo da testi ricevuti, campi e variabili', async () => {
    const project = sorted('{{negozio}}: richiesta di tipo {{primo.categoria}} ({{first.urgenza}}). Testo: {{secondo}}', undefined, { negozio: 'Da Mario' })
    expect(codes(project)).toEqual([])
    const r = await run(project, data)
    expect(r.output).toBe('Da Mario: richiesta di tipo reso (alta). Testo: Ciao')
    expect(r.events.find((e) => e.type === 'step' && e.moduleId === 'componi')).toMatchObject({
      received: ['{\n  "categoria": "reso",\n  "urgenza": "alta"\n}', 'Ciao'],
    })
  })

  it('un campo che il Modello collegato non dà è un problema prima di eseguire', () => {
    expect(codes(sorted('{{primo.priorita}}'))).toEqual(['unknown-variable:componi:primo.priorita'])
    // Un Modello senza campi dà testo libero: non ha campi da prendere.
    expect(codes(sorted('{{primo.categoria}}', ''))).toEqual(['unknown-variable:componi:primo.categoria'])
    expect(codes(sorted('{{primo.categoria.sotto}}'))).toEqual(['unknown-variable:componi:primo.categoria.sotto'])
  })

  it('un ingresso richiamato ma non collegato, o una variabile che non esiste, sono problemi', () => {
    expect(codes(sorted('{{terzo}}'))).toEqual(['unknown-variable:componi:terzo'])
    expect(codes(sorted('{{negozio}} {{primo}}'))).toEqual(['unknown-variable:componi:negozio'])
  })

  it('dopo un modulo di cui non si conoscono i campi il controllo avviene durante l’esecuzione', async () => {
    const project = make(
      'Dati incollati',
      [question, { id: 'componi', type: 'transform', name: 'Componi', config: { template: 'Nome: {{primo.nome}}' } }, answer],
      [link('domanda.text', 'componi.first'), link('componi.text', 'risposta.text')],
    )
    expect(codes(project)).toEqual([])
    const good = await runProject(project, { askInput: async () => '{"nome": "Anna"}', chat: data, emit: () => {} })
    expect(good).toBe('done')
    const r = await run(project, data)
    expect(r.events.at(-1)).toEqual({ type: 'error', code: 'missing-data', moduleId: 'componi', cause: 'primo.nome' })
  })

  it('senza richiami passa il testo scritto così com’è, e il campo vuoto è un problema', async () => {
    expect((await run(sorted('Fisso'), data)).output).toBe('Fisso')
    expect(validate(sorted(''), builtinModules)).toEqual([{ code: 'missing-field', moduleId: 'componi', fieldId: 'template' }])
  })
})

describe('variabili e campi nell’interfaccia', () => {
  const status = () => {
    // Le notizie urgenti (un'esecuzione interrotta) hanno un canale loro; l'altro resta vuoto.
    const urgent = document.querySelector('[data-channel="urgent"]')?.textContent?.trim()
    return urgent || screen.getAllByRole('status').at(-1)!.textContent!.trim()
  }
  const services = (chat: RunHost['chat']) => motoreLocale({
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
    listServers: async () => [],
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
    ],
    saveProfile: async () => ({ ok: false, code: 'not-found' }),
    removeProfile: async () => {},
    listModels: async () => ({ ok: true, models: ['m'] }),
    chat,
  })
  const open = async (project: Project, chat: RunHost['chat'] = async () => ({ text: 'ok' })) => {
    const user = userEvent.setup()
    render(<App lang="it" initial={project} services={services(chat)} />)
    await new Promise((resolve) => setTimeout(resolve, 50))
    return user
  }
  const variables = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    await user.keyboard('{Control>}{Shift>}p{/Shift}{/Control}')
    await user.keyboard('variabili del{Enter}')
    const dialog = await screen.findByRole('dialog', { name: `Variabili di ${name}` })
    return within(dialog).getByLabelText('Variabili, una per riga, nella forma nome = valore') as HTMLTextAreaElement
  }
  // Senza problemi la zona Problemi non c'è.
  const problems = () => { const zone = screen.queryByRole('region', { name: 'Problemi' }); return zone ? within(zone).queryAllByRole('button').map((b) => b.textContent) : [] }

  it('il problema dice quale richiamo non corrisponde a nulla; scritta la variabile, sparisce', async () => {
    const user = await open(sorted('{{negozio}}: {{primo.categoria}}'))
    expect(problems()).toEqual([
      'Componi: nel campo Testo da comporre c’è {{ negozio }}, che non rimanda a nulla. Controlla le variabili del progetto, i collegamenti in ingresso e i campi della risposta del modulo collegato.',
    ])
    const box = await variables(user, 'Smistamento')
    expect(document.activeElement).toBe(box)
    expect(box.value).toBe('')
    await user.type(box, 'negozio = Da Mario{Enter}tono = cortese')
    await user.keyboard('{Control>}{Enter}{/Control}')
    await waitFor(() => expect(status()).toBe('Il progetto ha 2 variabili: negozio, tono.'))
    expect(problems()).toEqual([])

    // Riaprendo si ritrovano; il cambio si annulla come le altre modifiche.
    expect((await variables(user, 'Smistamento')).value).toBe('negozio = Da Mario\ntono = cortese')
    await user.keyboard('{Escape}')
    await user.keyboard('{Control>}z{/Control}')
    expect(problems()).toHaveLength(1)
  })

  it('una riga scritta male non cambia nulla e dice quale riga', async () => {
    const user = await open(sorted('{{primo}}'))
    const box = await variables(user, 'Smistamento')
    await user.type(box, 'negozio = x{Enter}senza uguale')
    await user.keyboard('{Control>}{Enter}{/Control}')
    await waitFor(() => expect(status()).toContain('La riga 2 non va bene'))
    expect((await variables(user, 'Smistamento')).value).toBe('')
  })

  it('esegue un progetto con campi e Trasforma, e spiega se il modello non dà i campi', async () => {
    let good = true
    const user = await open(sorted('Tipo: {{primo.categoria}}'), async () => ({ text: good ? '{"categoria": "reso", "urgenza": "alta"}' : 'boh' }))
    await user.keyboard('{F5}')
    await screen.findByRole('dialog', { description: /^Da Domanda,/ })
    await user.keyboard('Ciao{Enter}')
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Risposta: Tipo: reso'))

    good = false
    await user.keyboard('{F5}')
    await screen.findByRole('dialog', { description: /^Da Domanda,/ })
    await user.keyboard('Ciao{Enter}')
    await waitFor(() =>
      expect(status()).toBe(
        'Esecuzione interrotta. Modello: il modello non ha risposto con i campi richiesti. Riprova, scegli un modello più capace oppure chiedi meno campi.',
      ),
    )
  })

  it('la Struttura dice a chi va ogni campo della risposta', async () => {
    const project = make(
      'Campi',
      [question, model({ fields: 'categoria, urgenza' }), answer],
      [link('domanda.text', 'modello.prompt'), link('modello.f-categoria', 'risposta.text')],
    )
    await open(project)
    const labels = screen.getAllByRole('treeitem').map((e) => e.getAttribute('aria-label') ?? '')
    expect(labels.find((l) => l.startsWith('Modello'))).toContain('categoria: consegna a Risposta')
  })
})
