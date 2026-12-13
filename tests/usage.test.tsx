import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../src/renderer/src/App'
import { motoreLocale } from './fixtures/motore-locale'
import { runProject, type RunEvent, type RunHost, type Usage } from '../src/shared/engine'
import type { ChatResult } from '../src/shared/openai'
import type { Project } from '../src/shared/project'
import { DEFAULT_SETTINGS } from '../src/shared/settings'

const link = (from: string, to: string) => {
  const [a, b] = [from.split('.'), to.split('.')]
  return { from: { module: a[0], port: a[1] }, to: { module: b[0], port: b[1] } }
}
const make = (name: string, modules: Project['modules'], connections: Project['connections'], maxCostUsd: number | null = null): Project => ({
  format: 'arnia.project',
  version: 2,
  id: name.toLowerCase(),
  name,
  description: '',
  modules,
  connections,
  permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd, maxMinutes: 10 },
})
/** Domanda → Modello → Risposta, con un servizio a chiave. */
const plain = (config: Record<string, unknown> = {}, maxCostUsd: number | null = null, profile = 'remoto'): Project =>
  make(
    'Semplice',
    [
      { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Domanda?' } },
      { id: 'modello', type: 'model', name: 'Modello', config: { profile, model: 'm', instructionsAs: 'system', ...config } },
      { id: 'risposta', type: 'output', name: 'Risposta', config: {} },
    ],
    [link('domanda.text', 'modello.prompt'), link('modello.text', 'risposta.text')],
    maxCostUsd,
  )
/** Domanda → Primo → Secondo → Risposta. */
const chain = (maxCostUsd: number | null, second: Record<string, unknown> = {}): Project =>
  make(
    'Catena',
    [
      { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Domanda?' } },
      { id: 'primo', type: 'model', name: 'Primo', config: { profile: 'remoto', model: 'm', priceIn: 1, priceOut: 2 } },
      { id: 'secondo', type: 'model', name: 'Secondo', config: { profile: 'remoto', model: 'm', priceIn: 1, priceOut: 2, ...second } },
      { id: 'risposta', type: 'output', name: 'Risposta', config: {} },
    ],
    [link('domanda.text', 'primo.prompt'), link('primo.text', 'secondo.prompt'), link('secondo.text', 'risposta.text')],
    maxCostUsd,
  )

const counted = (inputTokens: number, outputTokens: number): RunHost['chat'] => async () => ({ text: 'Ecco', usage: { inputTokens, outputTokens } })
async function run(project: Project, chat: RunHost['chat'], more: Partial<RunHost> = {}) {
  const events: RunEvent[] = []
  const outcome = await runProject(project, {
    askInput: async () => 'Ciao',
    chat,
    emit: (event) => events.push(event),
    local: (profile) => profile === 'ollama',
    retryDelayMs: 0,
    ...more,
  })
  const usage = events.find((e) => e.type === 'usage')
  return { outcome, events, total: usage?.type === 'usage' ? usage.total : null }
}

describe('conteggio dell’utilizzo', () => {
  it('conta i token detti dal servizio e calcola la spesa dal prezzo scritto nel modulo', async () => {
    const r = await run(plain({ priceIn: 3, priceOut: 15 }), counted(1000, 200))
    // 1000 × 3 + 200 × 15 = 6000 milionesimi di dollaro.
    expect(r.total).toEqual({ calls: 1, inputTokens: 1000, outputTokens: 200, cost: 0.006, measured: true })
    const step = r.events.find((e) => e.type === 'step' && e.moduleId === 'modello')
    expect(step).toMatchObject({ usage: r.total })
    expect(r.events.at(-1)).toEqual({ type: 'done' })
    expect(r.events.at(-2)).toMatchObject({ type: 'usage', maxCostUsd: null })
  })

  it('senza prezzo la spesa non è nota; con un solo prezzo conta quello', async () => {
    expect((await run(plain(), counted(1000, 200))).total?.cost).toBeNull()
    expect((await run(plain({ priceOut: 10 }), counted(1000, 200))).total?.cost).toBeCloseTo(0.002)
    expect((await run(plain({ priceIn: -1 }), counted(1000, 200))).total?.cost).toBeNull()
  })

  it('un modello sul computer non costa, qualunque prezzo sia scritto', async () => {
    const r = await run(plain({ priceIn: 3, priceOut: 15 }, null, 'ollama'), counted(1000, 200))
    expect(r.total).toMatchObject({ cost: 0, inputTokens: 1000 })
  })

  it('se il servizio non dice i token li stima dalla lunghezza dei testi, e lo segnala', async () => {
    const r = await run(plain({ priceIn: 1, priceOut: 1 }), async () => ({ text: 'x'.repeat(40) }))
    // «Ciao» è lungo 4 caratteri: un token; la risposta 40: dieci.
    expect(r.total).toEqual({ calls: 1, inputTokens: 1, outputTokens: 10, cost: 11 / 1_000_000, measured: false })
  })

  it('somma i moduli: basta un modulo senza prezzo perché il totale della spesa non sia noto', async () => {
    const both = await run(chain(null), counted(100, 50))
    expect(both.total).toEqual({ calls: 2, inputTokens: 200, outputTokens: 100, cost: 0.0004, measured: true })
    const one = await run(chain(null, { priceIn: '', priceOut: '' }), counted(100, 50))
    expect(one.total?.cost).toBeNull()
  })

  it('conta ogni richiesta di un agente che usa strumenti', async () => {
    const replies: ChatResult[] = [
      { text: '', toolCalls: [{ id: '1', name: 'fetch_url', arguments: '{"url":"https://a.example"}' }], usage: { inputTokens: 100, outputTokens: 10 } },
      { text: 'Fatto', usage: { inputTokens: 300, outputTokens: 20 } },
    ]
    let turn = 0
    const project = make(
      'Agente',
      [
        { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Domanda?' } },
        { id: 'agente', type: 'agent', name: 'Agente', config: { profile: 'remoto', model: 'm', web: true, priceIn: 1, priceOut: 1 } },
        { id: 'risposta', type: 'output', name: 'Risposta', config: {} },
      ],
      [link('domanda.text', 'agente.prompt'), link('agente.text', 'risposta.text')],
    )
    const r = await run(project, async () => replies[turn++], { callTool: async () => 'pagina' })
    expect(r.total).toMatchObject({ calls: 2, inputTokens: 400, outputTokens: 30, measured: true })
    expect(r.total?.cost).toBeCloseTo(0.00043, 10)
  })

  it('ciò che spende un progetto incluso conta per il modulo che lo contiene', async () => {
    const outer = make(
      'Fuori',
      [
        { id: 'testo', type: 'input', name: 'Testo', config: { question: 'Testo?' } },
        { id: 'sotto', type: 'subagent', name: 'Sotto', config: { project: plain({ priceIn: 1, priceOut: 1 }) } },
        { id: 'fine', type: 'output', name: 'Fine', config: {} },
      ],
      [link('testo.text', 'sotto.domanda'), link('sotto.risposta', 'fine.text')],
    )
    const r = await run(outer, counted(1000, 1000))
    expect(r.total).toEqual({ calls: 1, inputTokens: 1000, outputTokens: 1000, cost: 0.002, measured: true })
    expect(r.events.filter((e) => e.type === 'usage')).toHaveLength(1)
    expect(r.events.find((e) => e.type === 'step' && e.moduleId === 'sotto' && !e.via)).toMatchObject({ usage: r.total })
  })

  it('una esecuzione senza modelli non dice nulla sull’utilizzo', async () => {
    const project = make(
      'Eco',
      [
        { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Domanda?' } },
        { id: 'risposta', type: 'output', name: 'Risposta', config: {} },
      ],
      [link('domanda.text', 'risposta.text')],
    )
    expect((await run(project, counted(1, 1))).total).toBeNull()
  })
})

describe('limite di spesa', () => {
  it('ferma l’esecuzione dopo la richiesta che lo supera, e dice quanto è stato speso', async () => {
    // Ogni richiesta costa 0,0002 dollari: la prima supera già un limite di 0,0001.
    const r = await run(chain(0.0001), counted(100, 50))
    expect(r.outcome).toBe('error')
    expect(r.events.at(-1)).toMatchObject({ type: 'error', code: 'max-cost', moduleId: 'primo' })
    expect(r.events.at(-2)).toMatchObject({ type: 'usage', total: { calls: 1, cost: 0.0002 }, maxCostUsd: 0.0001 })
    expect(r.events.some((e) => e.type === 'module-start' && e.moduleId === 'secondo')).toBe(false)
  })

  it('si ferma al modulo che fa superare il limite, non prima', async () => {
    const r = await run(chain(0.0003), counted(100, 50))
    expect(r.events.at(-1)).toMatchObject({ type: 'error', code: 'max-cost', moduleId: 'secondo' })
    expect((await run(chain(0.0004), counted(100, 50))).outcome).toBe('done')
  })

  it('non riprova e non prende la strada "Se fallisce"', async () => {
    let calls = 0
    const project = plain({ priceIn: 1, priceOut: 2, retries: 3, onError: 'fallback' }, 0.0001)
    const r = await run(project, async () => (calls++, { text: 'Ecco', usage: { inputTokens: 100, outputTokens: 50 } }))
    expect(calls).toBe(1)
    expect(r.events.some((e) => e.type === 'retry')).toBe(false)
    expect(r.events.at(-1)).toMatchObject({ type: 'error', code: 'max-cost' })
  })

  it('conta anche la spesa dei progetti inclusi', async () => {
    const outer = make(
      'Fuori',
      [
        { id: 'testo', type: 'input', name: 'Testo', config: { question: 'Testo?' } },
        { id: 'sotto', type: 'subagent', name: 'Sotto', config: { project: plain({ priceIn: 1, priceOut: 1 }) } },
        { id: 'fine', type: 'output', name: 'Fine', config: {} },
      ],
      [link('testo.text', 'sotto.domanda'), link('sotto.risposta', 'fine.text')],
      0.001,
    )
    const r = await run(outer, counted(1000, 1000))
    expect(r.events.at(-1)).toMatchObject({ type: 'error', code: 'max-cost', moduleId: 'sotto' })
  })

  it('senza prezzi, con un limite, un servizio in rete non parte: la spesa non si potrebbe contare', async () => {
    const r = await run(plain({}, 0.000001), counted(100000, 100000))
    expect(r.outcome).toBe('error')
    expect(r.events.at(-1)).toMatchObject({ type: 'error', code: 'max-cost', cause: 'no-price' })
  })
})

describe('utilizzo e limiti nell’interfaccia', () => {
  const status = () => {
    // Le notizie urgenti (un'esecuzione interrotta) hanno un canale loro; l'altro resta vuoto.
    const urgent = document.querySelector('[data-channel="urgent"]')?.textContent?.trim()
    return urgent || screen.getAllByRole('status').at(-1)!.textContent!.trim()
  }
  const steps = () => [...screen.getByRole('region', { name: 'Registro' }).querySelectorAll('ol.steps li')].map((li) => li.textContent)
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
      { id: 'remoto', name: 'Servizio remoto', baseUrl: 'https://api.example.com/v1', local: false, hasKey: true, builtin: false },
    ],
    saveProfile: async () => ({ ok: false, code: 'not-found' }),
    removeProfile: async () => {},
    listModels: async () => ({ ok: true, models: ['m'] }),
    chat,
  })
  const open = async (project: Project, chat: RunHost['chat']) => {
    const user = userEvent.setup()
    render(<App lang="it" initial={project} services={services(chat)} />)
    await new Promise((resolve) => setTimeout(resolve, 50))
    return user
  }
  const ask = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.keyboard('{F5}')
    await screen.findByRole('dialog', { description: /^Da Domanda,/ })
    await user.keyboard('Ciao{Enter}')
  }
  const limits = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    await user.keyboard('{Control>}{Shift>}p{/Shift}{/Control}')
    await user.keyboard('limiti del{Enter}')
    return screen.findByRole('dialog', { name: `Limiti di ${name}` })
  }

  it('il problema del prezzo mancante porta al campo del prezzo', async () => {
    const user = await open(plain({}, 0.5), counted(1, 1))
    await user.click(screen.getByRole('treeitem', { name: /^Modello\./ }))
    const properties = screen.getByRole('form', { name: /Modello/ })
    await user.click(within(properties).getByRole('button', { name: /limite di spesa/ }))
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('[data-field="priceIn"]')))
  })

  it('il Registro dice token e spesa del modulo e dell’esecuzione', async () => {
    const user = await open(plain({ priceIn: 3, priceOut: 15 }), counted(1200, 200))
    await ask(user)
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Risposta: Ecco'))
    const told = 'Utilizzo: 1 richiesta al modello, 1.200 token inviati, 200 ricevuti. Spesa: 0,0066 dollari.'
    expect(steps()).toContain(`Modello. Ha ricevuto: Ciao Ha prodotto: Ecco ${told}`)
    expect(steps().at(-1)).toBe(`Utilizzo dell’esecuzione. ${told}`)
  })

  it('senza prezzo dice che la spesa non è calcolata', async () => {
    const user = await open(plain(), counted(10, 5))
    await ask(user)
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Risposta: Ecco'))
    expect(steps().at(-1)).toBe(
      'Utilizzo dell’esecuzione. Utilizzo: 1 richiesta al modello, 10 token inviati, 5 ricevuti. Spesa non calcolata: nel modulo manca il prezzo.',
    )
  })

  it('i limiti si cambiano con un comando, si annullano, e fermano l’esecuzione che spende troppo', async () => {
    const user = await open(plain({ priceIn: 3, priceOut: 15 }), counted(1200, 200))
    const dialog = await limits(user, 'Semplice')
    const [stepsField, minutes, cost] = within(dialog).getAllByRole('textbox') as HTMLInputElement[]
    expect([stepsField.value, minutes.value, cost.value]).toEqual(['20', '10', ''])
    expect(document.activeElement).toBe(stepsField)
    expect(within(dialog).getByLabelText('Spesa massima per esecuzione, in dollari')).toBe(cost)
    await user.clear(stepsField)
    await user.type(stepsField, '8')
    await user.type(cost, '0,005{Enter}')
    await waitFor(() => expect(status()).toBe('Limiti aggiornati: 8 richieste, 10 minuti, spesa massima 0,005 dollari.'))

    await ask(user)
    await waitFor(() =>
      expect(status()).toBe(
        'Esecuzione interrotta. Modello: superato il limite di spesa del progetto. Puoi cambiarlo con il comando Limiti del progetto.',
      ),
    )
    expect(steps().at(-2)).toBe(
      'Utilizzo dell’esecuzione. Utilizzo: 1 richiesta al modello, 1.200 token inviati, 200 ricevuti. Spesa: 0,0066 dollari. Limite di spesa: 0,005 dollari.',
    )

    // Il cambio dei limiti è una modifica come le altre: si annulla.
    await user.keyboard('{Control>}z{/Control}')
    const again = await limits(user, 'Semplice')
    expect((within(again).getAllByRole('textbox') as HTMLInputElement[]).map((f) => f.value)).toEqual(['20', '10', ''])
  })

  it('rifiuta valori che non sono numeri maggiori di zero, senza cambiare nulla', async () => {
    const user = await open(plain(), counted(1, 1))
    const dialog = await limits(user, 'Semplice')
    const [stepsField] = within(dialog).getAllByRole('textbox') as HTMLInputElement[]
    await user.clear(stepsField)
    await user.type(stepsField, 'tanti{Enter}')
    await waitFor(() => expect(status()).toBe('Valori non validi: servono numeri maggiori di zero. Non è cambiato nulla.'))
    const again = await limits(user, 'Semplice')
    expect((within(again).getAllByRole('textbox') as HTMLInputElement[])[0].value).toBe('20')
  })
})

// Usage è esportato perché l'interfaccia lo descrive: qui basta che il tipo resti coerente.
const _shape: Usage = { calls: 0, inputTokens: 0, outputTokens: 0, cost: null, measured: true }
void _shape
