import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { App } from '../src/renderer/src/App'
import { motoreLocale, type LocalServices } from './fixtures/motore-locale'
import { runProject, type ModelCall, type ReviewRequest, type RunEvent, type RunHost, type ToolRequest } from '../src/shared/engine'
import { connectionOptions, validate } from '../src/shared/graph'
import { builtinModules, definitionOf, itemsOf } from '../src/shared/modules'
import { loadProject, type Project } from '../src/shared/project'
import { DEFAULT_SETTINGS } from '../src/shared/settings'

const file = (name: string) => readFileSync(join(__dirname, '..', 'examples', name), 'utf8')
const example = (name: string): Project => {
  const loaded = loadProject(JSON.parse(file(name)))
  if (!loaded.ok) throw new Error('esempio non valido')
  return loaded.project
}
const assistant = () => example('assistente.arnia.json')

const permissions = { folders: [], tools: [], maxSteps: 50, maxCostUsd: null, maxMinutes: 10 }
const link = (from: string, to: string) => {
  const [a, b] = [from.split('.'), to.split('.')]
  return { from: { module: a[0], port: a[1] }, to: { module: b[0], port: b[1] } }
}
const shell = (modules: Project['modules'], connections: Project['connections']): Project => ({
  format: 'arnia.project',
  version: 2,
  id: 'esterno',
  name: 'Esterno',
  description: '',
  modules,
  connections,
  permissions,
})

/** Testo → Sotto-agente (un progetto incluso) → Fine. */
const withSub = (sub: unknown, inputId = 'domanda', outputId = 'risposta'): Project =>
  shell(
    [
      { id: 'testo', type: 'input', name: 'Testo', config: { question: 'Testo?' } },
      { id: 'sub', type: 'subagent', name: 'Esperto', config: sub === undefined ? {} : { project: sub } },
      { id: 'fine', type: 'output', name: 'Fine', config: {} },
    ],
    sub === undefined ? [] : [link('testo.text', `sub.${inputId}`), link(`sub.${outputId}`, 'fine.text')],
  )

/** Elenco → Per ogni elemento → Fine. */
const withLoop = (config: Record<string, unknown> = {}): Project =>
  shell(
    [
      { id: 'elenco', type: 'input', name: 'Elenco', config: { question: 'Elenco?' } },
      { id: 'ciclo', type: 'loop', name: 'Per ogni frutto', config: { project: assistant(), split: 'line', parallel: false, maxItems: 20, ...config } },
      { id: 'fine', type: 'output', name: 'Fine', config: {} },
    ],
    [link('elenco.text', 'ciclo.text'), link('ciclo.text', 'fine.text')],
  )

function run(project: Project, answer: string, overrides: Partial<RunHost> = {}) {
  const events: RunEvent[] = []
  const calls: ModelCall[] = []
  const host: RunHost = {
    askInput: async () => answer,
    chat: async (call) => {
      calls.push(call)
      return { text: `R:${call.messages.at(-1)!.content}` }
    },
    emit: (event) => events.push(event),
    ...overrides,
  }
  return runProject(project, host).then((outcome) => ({
    outcome,
    calls,
    events,
    output: events.flatMap((e) => (e.type === 'output' ? [e.text] : [])).at(-1),
    steps: events.flatMap((e) => (e.type === 'step' ? [[e.moduleId, e.via].filter(Boolean).join(' › ')] : [])),
  }))
}

describe('Sotto-agente', () => {
  it('ha per porte gli Ingressi e le Uscite del progetto incluso', () => {
    const p = withSub(assistant())
    const def = definitionOf(builtinModules, p.modules[1])!
    expect(def.inputs.map((x) => [x.id, x.label.it, x.required])).toEqual([['domanda', 'Domanda', true]])
    expect(def.outputs.map((x) => [x.id, x.label.it])).toEqual([['risposta', 'Risposta']])
    expect(validate(p, builtinModules)).toEqual([])
    const empty = withSub(undefined)
    expect(definitionOf(builtinModules, empty.modules[1])!.inputs).toEqual([])
    const unlinked = { ...p, connections: [] }
    expect(connectionOptions(unlinked, builtinModules, 'sub').map((o) => `${o.from.module}.${o.from.port}>${o.to.module}.${o.to.port}`)).toEqual([
      'testo.text>sub.domanda',
      'sub.risposta>fine.text',
    ])
  })

  it('segnala un progetto mancante o non utilizzabile', () => {
    const codes = (p: Project) => validate(p, builtinModules).filter((x) => x.moduleId === 'sub').map((x) => `${x.code}:${x.fieldId ?? x.portId}`)
    expect(codes(withSub(undefined))).toEqual(['missing-field:project'])
    const broken = assistant()
    broken.modules.find((m) => m.id === 'modello')!.config.model = ''
    expect(codes(withSub(broken))).toEqual(['sub-invalid:project'])
    expect(codes(withSub({ format: 'altro' }))).toContain('sub-invalid:project')
    const noOutput = assistant()
    noOutput.modules = noOutput.modules.filter((m) => m.type !== 'output')
    noOutput.connections = noOutput.connections.filter((c) => c.to.module !== 'risposta')
    expect(codes(withSub(noOutput))).toContain('sub-invalid:project')
  })

  it('esegue il progetto incluso con ciò che riceve e ne restituisce l’Uscita', async () => {
    const r = await run(withSub(assistant()), 'Ciao')
    expect(r.outcome).toBe('done')
    expect(r.calls).toHaveLength(1)
    expect(r.output).toBe('R:Ciao')
    // I passi interni arrivano a nome del modulo esterno, con il nome del modulo interno.
    expect(r.steps).toEqual(['testo', 'sub › Domanda', 'sub › Istruzioni', 'sub › Modello', 'sub › Risposta', 'sub', 'fine'])
  })

  it('le strade interne non scelte lasciano ferma l’uscita, e gli errori interni dicono dove', async () => {
    const yes = await run(withSub(example('solo-domande.arnia.json'), 'testo'), 'Come stai?')
    expect(yes.output).toBe('R:Rispondi alla domanda in una sola frase.\n\nCome stai?'.replace(/^R:.*\n\n/, 'R:'))
    const failing = await run(withSub(assistant()), 'Ciao', {
      chat: async () => Promise.reject({ code: 'unreachable', message: '' }),
    })
    expect(failing.outcome).toBe('error')
    expect(failing.events.at(-1)).toMatchObject({ type: 'error', code: 'module', moduleId: 'sub', via: 'Modello', cause: { code: 'unreachable' } })
  })

  it('gli strumenti di un progetto incluso agiscono a nome del modulo esterno', async () => {
    const inner = shell(
      [
        { id: 'domanda', type: 'input', name: 'Domanda', config: { question: '?' } },
        { id: 'agente', type: 'agent', name: 'Agente', config: { profile: 'ollama', model: 'm', readFiles: true, folder: 'C:\\x', confirmWrites: 'always' } },
        { id: 'risposta', type: 'output', name: 'Risposta', config: {} },
      ],
      [link('domanda.text', 'agente.prompt'), link('agente.text', 'risposta.text')],
    )
    const asked: [string, ToolRequest][] = []
    let turn = 0
    const r = await run(withSub(inner), 'Leggi', {
      chat: async () => (turn++ === 0 ? { text: '', toolCalls: [{ id: 'c', name: 'read_file', arguments: '{"path":"a.txt"}' }] } : { text: 'Letto.' }),
      callTool: async (moduleId, request) => {
        asked.push([moduleId, request])
        return 'contenuto'
      },
    })
    expect(r.output).toBe('Letto.')
    expect(asked).toEqual([['sub', { name: 'read_file', args: { path: 'a.txt' }, folder: 'C:\\x', path: ['sub', 'agente'], inner: true, site: 'sub/agente#2' }]])
    expect(r.events.find((e) => e.type === 'tool')).toMatchObject({ moduleId: 'sub', via: 'Agente', ok: true })
  })

  it('un’approvazione da un progetto incluso dice nome e tipo del modulo interno', async () => {
    const inner = shell(
      [
        { id: 'domanda', type: 'input', name: 'Domanda', config: { question: '?' } },
        { id: 'controllo', type: 'approval', name: 'Controllo', config: { message: 'Va bene?', allowEdit: false } },
        { id: 'risposta', type: 'output', name: 'Risposta', config: {} },
      ],
      [link('domanda.text', 'controllo.text'), link('controllo.approved', 'risposta.text')],
    )
    const asked: [string, ReviewRequest][] = []
    await run(withSub(inner), 'Testo', {
      review: async (moduleId, request) => {
        asked.push([moduleId, request])
        return { approved: true, text: request.text }
      },
    })
    expect(asked).toHaveLength(1)
    expect(asked[0][0]).toBe('sub')
    expect(asked[0][1].via).toBe('Controllo')
    expect(asked[0][1].viaType).toBe('approval')
  })

  it('un’approvazione due livelli sotto o dentro un ciclo manda il nome interno e il percorso a parte', async () => {
    const approving = shell(
      [
        { id: 'domanda', type: 'input', name: 'Domanda', config: { question: '?' } },
        { id: 'controllo', type: 'approval', name: 'Prima › poi', config: { message: 'Va bene?', allowEdit: false } },
        { id: 'risposta', type: 'output', name: 'Risposta', config: {} },
      ],
      [link('domanda.text', 'controllo.text'), link('controllo.approved', 'risposta.text')],
    )
    const middle = shell(
      [
        { id: 'domanda', type: 'input', name: 'Domanda', config: { question: '?' } },
        { id: 'mezzo', type: 'subagent', name: 'Mezzo', config: { project: approving } },
        { id: 'risposta', type: 'output', name: 'Risposta', config: {} },
      ],
      [link('domanda.text', 'mezzo.domanda'), link('mezzo.risposta', 'risposta.text')],
    )
    const asked: ReviewRequest[] = []
    const review = async (_moduleId: string, request: ReviewRequest) => {
      asked.push(request)
      return { approved: true, text: request.text }
    }
    await run(withSub(middle), 'Testo', { review })
    expect(asked[0]).toMatchObject({ viaName: 'Prima › poi', viaPath: 'Mezzo', viaType: 'approval' })

    asked.length = 0
    await run(withLoop({ project: approving }), 'mela\npera', { review })
    expect(asked.map((r) => [r.viaName, r.viaPath])).toEqual([
      ['Prima › poi', '1'],
      ['Prima › poi', '2'],
    ])
  })

  it('rifiuta troppi progetti uno dentro l’altro', async () => {
    let p = withSub(assistant())
    for (let i = 0; i < 6; i++) {
      p = shell(
        [
          { id: 'domanda', type: 'input', name: 'Domanda', config: { question: '?' } },
          { id: 'sub', type: 'subagent', name: 'Dentro', config: { project: p } },
          { id: 'risposta', type: 'output', name: 'Risposta', config: {} },
        ],
        [link('domanda.text', `sub.${i === 0 ? 'testo' : 'domanda'}`), link(`sub.${i === 0 ? 'fine' : 'risposta'}`, 'risposta.text')],
      )
    }
    expect(validate(p, builtinModules).map((x) => x.code)).toContain('sub-invalid')
    const r = await run(p, 'Ciao')
    expect(r.outcome).toBe('error')
    expect(r.events.at(-1)).toMatchObject({ type: 'error', code: 'nested', moduleId: 'sub' })
  })
})

describe('Per ogni elemento', () => {
  it('riconosce gli elementi dell’elenco', () => {
    expect(itemsOf({ split: 'line' }, ' mela \n\npera\r\nuva\n')).toEqual(['mela', 'pera', 'uva'])
    expect(itemsOf({ split: 'comma' }, 'mela, pera,,uva')).toEqual(['mela', 'pera', 'uva'])
    expect(itemsOf({ split: 'paragraph' }, 'primo\nancora primo\n\nsecondo')).toEqual(['primo\nancora primo', 'secondo'])
  })

  it('esegue il progetto incluso una volta per elemento e unisce i risultati nell’ordine', async () => {
    const r = await run(withLoop(), 'mela\npera\nuva')
    expect(r.outcome).toBe('done')
    expect(r.calls.map((c) => c.messages.at(-1)!.content)).toEqual(['mela', 'pera', 'uva'])
    expect(r.output).toBe('R:mela\n\nR:pera\n\nR:uva')
    expect(r.steps.filter((s) => s.includes('Modello'))).toEqual(['ciclo › 1 › Modello', 'ciclo › 2 › Modello', 'ciclo › 3 › Modello'])
  })

  it('insieme: al massimo tre alla volta, risultati comunque in ordine', async () => {
    let active = 0
    let peak = 0
    const r = await run(withLoop({ parallel: true }), 'a\nb\nc\nd\ne', {
      chat: async (call) => {
        active += 1
        peak = Math.max(peak, active)
        const item = call.messages.at(-1)!.content
        // I primi finiscono per ultimi: l'ordine dei risultati non deve dipendere dai tempi.
        await new Promise((resolve) => setTimeout(resolve, item === 'a' ? 40 : 5))
        active -= 1
        return { text: item.toUpperCase() }
      },
    })
    expect(r.output).toBe('A\n\nB\n\nC\n\nD\n\nE')
    expect(peak).toBe(3)
  })

  it('si ferma prima di cominciare se l’elenco è troppo lungo, e al primo errore', async () => {
    const long = await run(withLoop({ maxItems: 2 }), 'a\nb\nc')
    expect(long.calls).toHaveLength(0)
    expect(long.events.at(-1)).toEqual({ type: 'error', code: 'too-many-items', moduleId: 'ciclo' })

    let n = 0
    const failing = await run(withLoop(), 'a\nb\nc', {
      chat: async () => {
        n += 1
        if (n === 2) throw { code: 'http', message: 'guasto' }
        return { text: 'ok' }
      },
    })
    expect(n).toBe(2)
    expect(failing.events.at(-1)).toMatchObject({ type: 'error', code: 'module', moduleId: 'ciclo', via: '2 › Modello' })
  })

  it('vuole un progetto con un solo Ingresso', () => {
    expect(validate(withLoop(), builtinModules)).toEqual([])
    const two = assistant()
    two.modules.push({ id: 'altra', type: 'input', name: 'Altra', config: { question: '?' } })
    expect(validate(withLoop({ project: two }), builtinModules).map((x) => x.code)).toEqual(['sub-invalid'])
  })
})

describe('progetti inclusi nell’interfaccia', () => {
  const status = () => {
    // Le notizie urgenti (un'esecuzione interrotta) hanno un canale loro; l'altro resta vuoto.
    const urgent = document.querySelector('[data-channel="urgent"]')?.textContent?.trim()
    return urgent || screen.getAllByRole('status').at(-1)!.textContent!.trim()
  }
  const services = (overrides: Partial<LocalServices> = {}) => motoreLocale({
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
    listServers: async () => [],
    saveServer: async () => ({ ok: false, code: 'bad-name' }),
    removeServer: async () => {},
    discoverServer: async (id) => ({ ok: false, code: 'unknown-server', message: id }),
    setToolPolicy: async () => null,
      notify: () => {},
    chooseFolder: async () => null,
    readProjectFile: async () => ({ path: 'C:\\p\\assistente.arnia.json', text: file('assistente.arnia.json') }),
    runTool: async () => '',
    getSettings: async () => DEFAULT_SETTINGS,
    setSettings: async (patch) => ({ ...DEFAULT_SETTINGS, ...patch }),
    listProfiles: async () => [
      { id: 'ollama', name: 'Ollama, sul computer', baseUrl: 'http://localhost:11434/v1', local: true, hasKey: false, builtin: true },
    ],
    saveProfile: async () => ({ ok: false, code: 'not-found' }),
    removeProfile: async () => {},
    listModels: async () => ({ ok: true, models: ['llama3.2'] }),
    chat: async (call) => ({ text: `R:${call.messages.at(-1)!.content.split('\n\n').at(-1)}` }),
    ...overrides,
  })
  const problems = () => within(screen.getByRole('region', { name: 'Problemi' })).queryAllByRole('button').map((b) => b.textContent)

  it('si sceglie il progetto da file; le sue porte compaiono in "Collega a"', async () => {
    const user = userEvent.setup()
    render(<App lang="it" initial={withSub(undefined)} services={services()} />)
    await user.keyboard('{ArrowDown}')
    expect(problems()).toEqual(['Esperto: il campo Progetto incluso è vuoto.', 'Fine: nessun modulo gli consegna Testo.'])
    const properties = screen.getByRole('region', { name: 'Proprietà' })
    const field = within(properties).getByLabelText<HTMLInputElement>('Progetto incluso (obbligatorio)')
    expect(field.readOnly).toBe(true)
    await user.click(within(properties).getByRole('button', { name: 'Scegli il progetto' }))
    await waitFor(() => expect(status()).toBe('Incluso il progetto Assistente, con 4 moduli.'))
    expect(field.value).toBe('Assistente')
    expect(problems()).toEqual(['Esperto: nessun modulo gli consegna Domanda.', 'Fine: nessun modulo gli consegna Testo.'])

    screen.getAllByRole('treeitem')[1].focus()
    await user.keyboard('{Control>}l{/Control}')
    const dialog = screen.getByRole('dialog', { name: 'Collega Esperto' })
    expect(within(dialog).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Riceve Domanda da Testo, che consegna Testo',
      'Consegna Risposta a Fine, che lo riceve come Testo',
    ])
  })

  it('un progetto incluso con cartelle nei Documenti arriva senza, e lo si dice', async () => {
    const user = userEvent.setup()
    const withFolders = JSON.stringify({ ...JSON.parse(file('assistente.arnia.json')), documents: { folders: [{ path: '/fatture', recursive: true }] } })
    render(<App lang="it" initial={withSub(undefined)} services={services({ readProjectFile: async () => ({ path: 'x', text: withFolders }) })} />)
    await user.keyboard('{ArrowDown}')
    await user.click(screen.getByRole('button', { name: 'Scegli il progetto' }))
    await waitFor(() =>
      expect(status()).toBe(
        'Incluso il progetto Assistente, con 4 moduli. Le cartelle dei suoi Documenti non sono state incluse: qui si usano i Documenti di questo progetto.',
      ),
    )
    expect(problems()).toEqual(['Esperto: nessun modulo gli consegna Domanda.', 'Fine: nessun modulo gli consegna Testo.'])
  })

  it('un progetto incluso con il codice di un altro progetto vivo riceve un codice nuovo, e lo si dice', async () => {
    const user = userEvent.setup()
    const read = async () => ({ path: 'x', text: file('assistente.arnia.json'), identity: { project: 'Mio', modules: [{ name: 'Interno', kind: 'subagent' as const }, { name: 'Ogni riga', kind: 'loop' as const }] } })
    render(<App lang="it" initial={withSub(undefined)} services={services({ readProjectFile: read })} />)
    await user.keyboard('{ArrowDown}')
    await user.click(screen.getByRole('button', { name: 'Scegli il progetto' }))
    await waitFor(() =>
      expect(status()).toBe(
        'Incluso il progetto Assistente, con 4 moduli. Il Sotto-agente «Esperto» aveva il codice di un tuo progetto. Gli ho dato un codice nuovo: non vede i ricordi né i file di quel progetto. Il Sotto-agente «Interno» aveva il codice di un tuo progetto. Gli ho dato un codice nuovo: non vede i ricordi né i file di quel progetto. Il ciclo Per ogni elemento «Ogni riga» aveva il codice di un tuo progetto. Gli ho dato un codice nuovo: non vede i ricordi né i file di quel progetto.',
      ),
    )
  })

  it('un file che non è un progetto viene rifiutato con una spiegazione', async () => {
    const user = userEvent.setup()
    render(
      <App lang="it" initial={withSub(undefined)} services={services({ readProjectFile: async () => ({ path: 'x', text: '{"a":1}' }) })} />,
    )
    await user.keyboard('{ArrowDown}')
    await user.click(screen.getByRole('button', { name: 'Scegli il progetto' }))
    await waitFor(() => expect(status()).toBe('Questo file non è un progetto di Arnia che si può includere. Scegline un altro.'))
    expect(problems()).toEqual(['Esperto: il campo Progetto incluso è vuoto.', 'Fine: nessun modulo gli consegna Testo.'])
  })

  it('durante il ciclo il Registro dice a quale elemento e a quale modulo interno si riferisce ogni passo', async () => {
    const user = userEvent.setup()
    render(<App lang="it" initial={withLoop()} services={services()} />)
    await user.keyboard('{F5}')
    await screen.findByRole('dialog', { description: /^Da Elenco,/ })
    await user.keyboard('mela, pera{Enter}')
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Fine: R:mela, pera'))
    const log = screen.getByRole('region', { name: 'Registro' })
    expect(log.textContent).toContain('Per ogni frutto sta lavorando.')
    const steps = [...log.querySelectorAll('ol.steps li')].map((li) => li.textContent)
    expect(steps).toContain('Per ogni frutto › 1 › Domanda. Ha prodotto: mela, pera')
    expect(steps.find((s) => s.startsWith('Per ogni frutto. '))).toContain('Per ogni frutto. Ha ricevuto: mela, pera Ha prodotto: R:mela, pera')
  })

  it('le strade scelte dentro un progetto incluso hanno il loro nome', async () => {
    const user = userEvent.setup()
    render(<App lang="it" initial={withSub(example('solo-domande.arnia.json'), 'testo')} services={services()} />)
    await user.keyboard('{F5}')
    await screen.findByRole('dialog', { description: /^Da Testo,/ })
    await user.keyboard('Buongiorno{Enter}')
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Fine: Buongiorno'))
    const steps = [...screen.getByRole('region', { name: 'Registro' }).querySelectorAll('ol.steps li')].map((li) => li.textContent)
    expect(steps).toContain('Esperto › È una domanda?. Ha ricevuto: Buongiorno Strada scelta: No.')
    expect(steps).toContain('Esperto › Modello. Non eseguito: era su una strada non scelta.')
  })

  it('un errore dentro il progetto incluso dice dove è successo', async () => {
    const user = userEvent.setup()
    render(
      <App lang="it" initial={withSub(assistant())} services={services({ chat: async () => Promise.reject({ code: 'unreachable', message: '' }) })} />,
    )
    await user.keyboard('{F5}')
    await screen.findByRole('dialog', { description: /^Da Testo,/ })
    await user.keyboard('Ciao{Enter}')
    await waitFor(() =>
      expect(status()).toBe('Esecuzione interrotta. Esperto › Modello: il servizio non risponde. Controlla che il programma sia avviato.'),
    )
  })
})
