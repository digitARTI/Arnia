import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { App } from '../src/renderer/src/App'
import { motoreLocale } from './fixtures/motore-locale'
import { runProject, type ModelCall, type RunEvent, type RunHost } from '../src/shared/engine'
import { connectionOptions, validate } from '../src/shared/graph'
import { builtinModules, conditionHolds, routeOf } from '../src/shared/modules'
import { loadProject, type Project } from '../src/shared/project'
import { DEFAULT_SETTINGS } from '../src/shared/settings'

const example = (): Project => {
  const loaded = loadProject(JSON.parse(readFileSync(join(__dirname, '..', 'examples', 'solo-domande.arnia.json'), 'utf8')))
  if (!loaded.ok) throw new Error('esempio non valido')
  return loaded.project
}

const permissions = { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 }
const link = (from: string, to: string) => {
  const [a, b] = [from.split('.'), to.split('.')]
  return { from: { module: a[0], port: a[1] }, to: { module: b[0], port: b[1] } }
}

/** Testo → Smista → tre Uscite. */
const routed = (): Project => ({
  format: 'arnia.project',
  version: 1,
  id: 'smistamento',
  name: 'Smistamento',
  description: '',
  modules: [
    { id: 'testo', type: 'input', name: 'Testo', config: { question: 'Testo?' } },
    { id: 'smista', type: 'router', name: 'Smista', config: { first: 'fattura, pagamento', second: 'reclamo' } },
    { id: 'conti', type: 'output', name: 'Conti', config: {} },
    { id: 'reclami', type: 'output', name: 'Reclami', config: {} },
    { id: 'altro', type: 'output', name: 'Altro', config: {} },
  ],
  connections: [
    link('testo.text', 'smista.text'),
    link('smista.first', 'conti.text'),
    link('smista.second', 'reclami.text'),
    link('smista.other', 'altro.text'),
  ],
  permissions,
})

function run(project: Project, answer: string) {
  const events: RunEvent[] = []
  const calls: ModelCall[] = []
  const host: RunHost = {
    askInput: async () => answer,
    chat: async (call) => {
      calls.push(call)
      return { text: 'Sono le tre.' }
    },
    emit: (event) => events.push(event),
  }
  return runProject(project, host).then((outcome) => ({
    outcome,
    calls,
    events,
    outputs: events.filter((e) => e.type === 'output').map((e) => e.type === 'output' && `${e.moduleId}: ${e.text}`),
    skipped: events.filter((e) => e.type === 'skipped').map((e) => e.type === 'skipped' && e.moduleId),
  }))
}

describe('Condizione e Smista: le regole', () => {
  it('la condizione non guarda maiuscole né spazi attorno e accetta alternative', () => {
    expect(conditionHolds({ test: 'contains', value: 'Urgente' }, 'è URGENTE!')).toBe(true)
    expect(conditionHolds({ test: 'contains', value: 'rosso, blu' }, 'cielo blu')).toBe(true)
    expect(conditionHolds({ test: 'contains', value: 'rosso, blu' }, 'prato verde')).toBe(false)
    expect(conditionHolds({ test: 'notContains', value: 'rosso, blu' }, 'prato verde')).toBe(true)
    expect(conditionHolds({ test: 'equals', value: 'sì' }, '  Sì ')).toBe(true)
    expect(conditionHolds({ test: 'equals', value: 'sì' }, 'sì, certo')).toBe(false)
    expect(conditionHolds({ test: 'startsWith', value: 'no' }, 'No, grazie')).toBe(true)
    expect(conditionHolds({ test: 'empty' }, '   ')).toBe(true)
    expect(conditionHolds({ test: 'notEmpty' }, ' x ')).toBe(true)
  })

  it('lo smistamento guarda prima la prima strada', () => {
    const config = { first: 'fattura, pagamento', second: 'reclamo' }
    expect(routeOf(config, 'Reclamo sul PAGAMENTO')).toBe('first')
    expect(routeOf(config, 'Un reclamo')).toBe('second')
    expect(routeOf(config, 'Saluti')).toBe('other')
    expect(routeOf({ first: 'a', second: '' }, 'zzz')).toBe('other')
  })

  it('le parole sono obbligatorie solo se la prova le usa', () => {
    const codes = (config: Record<string, unknown>) => {
      const p = example()
      p.modules.find((m) => m.id === 'condizione')!.config = config
      return validate(p, builtinModules).map((x) => `${x.code}:${x.fieldId}`)
    }
    expect(codes({ test: 'contains', value: '?' })).toEqual([])
    expect(codes({ test: 'contains', value: '' })).toEqual(['missing-field:value'])
    expect(codes({ test: 'empty', value: '' })).toEqual([])
  })

  it('"Collega a" propone ciascuna uscita, e un ingresso multiplo resta libero', () => {
    const p = example()
    const fromCondition = connectionOptions(p, builtinModules, 'condizione').filter((o) => o.from.module === 'condizione')
    // Le due uscite sono già collegate; restano liberi gli ingressi che accettano più testi.
    expect(fromCondition.map((o) => `${o.from.port}>${o.to.module}.${o.to.port}`)).toEqual([
      'yes>modello.instructions',
      'no>modello.instructions',
      'yes>unisci.texts',
    ])
  })
})

describe('strade nel motore', () => {
  it('sulla strada "Se sì" interroga il modello', async () => {
    const r = await run(example(), 'Che ore sono?')
    expect(r.outcome).toBe('done')
    expect(r.calls).toHaveLength(1)
    expect(r.skipped).toEqual([])
    expect(r.outputs).toEqual(['risposta: Sono le tre.'])
    expect(r.events.find((e) => e.type === 'step' && e.moduleId === 'condizione')).toMatchObject({ route: 'yes' })
  })

  it('sulla strada "Se no" il modello non viene eseguito e il testo passa com’è', async () => {
    const r = await run(example(), 'Buongiorno')
    expect(r.outcome).toBe('done')
    expect(r.calls).toHaveLength(0)
    expect(r.skipped).toEqual(['modello'])
    expect(r.outputs).toEqual(['risposta: Buongiorno'])
  })

  it('Smista manda il testo a una sola delle tre strade', async () => {
    expect((await run(routed(), 'Ho pagato la fattura')).outputs).toEqual(['conti: Ho pagato la fattura'])
    const second = await run(routed(), 'Voglio fare un reclamo')
    expect(second.outputs).toEqual(['reclami: Voglio fare un reclamo'])
    expect(second.skipped).toEqual(['conti', 'altro'])
    expect((await run(routed(), 'Saluti')).outputs).toEqual(['altro: Saluti'])
  })

  it('chi sta dopo un modulo non eseguito non viene eseguito; Unisci mette insieme ciò che arriva', async () => {
    const p = routed()
    p.modules.push(
      { id: 'nota', type: 'instructions', name: 'Nota', config: { text: 'Da archiviare.' } },
      { id: 'unisci', type: 'merge', name: 'Unisci', config: { separator: 'line' } },
      { id: 'fine', type: 'output', name: 'Fine', config: {} },
    )
    p.modules = p.modules.filter((m) => m.id !== 'conti' && m.id !== 'altro')
    p.connections = [
      link('testo.text', 'smista.text'),
      link('smista.first', 'unisci.texts'),
      link('nota.text', 'unisci.texts'),
      link('smista.second', 'reclami.text'),
      link('unisci.text', 'fine.text'),
    ]
    expect((await run(p, 'Una fattura')).outputs).toEqual(['fine: Una fattura\nDa archiviare.'])
    // Sulla seconda strada a Unisci arriva solo la nota.
    expect((await run(p, 'Un reclamo')).outputs).toEqual(['reclami: Un reclamo', 'fine: Da archiviare.'])
  })
})

describe('strade nell’interfaccia', () => {
  const status = () => {
    // Le notizie urgenti (un'esecuzione interrotta) hanno un canale loro; l'altro resta vuoto.
    const urgent = document.querySelector('[data-channel="urgent"]')?.textContent?.trim()
    return urgent || screen.getAllByRole('status').at(-1)!.textContent!.trim()
  }
  const services = () => motoreLocale({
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
    listModels: async () => ({ ok: true, models: ['llama3.2:latest'] }),
    chat: async () => ({ text: 'Sono le tre.' }),
  })

  it('la Struttura dice dove porta ciascuna strada', () => {
    render(<App lang="it" initial={example()} />)
    const labels = screen.getAllByRole('treeitem').map((item) => item.getAttribute('aria-label'))
    expect(labels).toContain('È una domanda?. Condizione. strada Sì: consegna a Modello; strada No: consegna a Unisci')
    // La strada da cui si arriva fa parte del nome, come la sua pastiglia a vista.
    expect(labels).toContain('Strada No. consegna anche a Unisci, già sopra')
  })

  it('"Scollega" nomina l’uscita', async () => {
    const user = userEvent.setup()
    render(<App lang="it" initial={example()} />)
    await user.keyboard('{ArrowDown}')
    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^È una domanda\?/)
    await user.keyboard('{Control>}{Shift>}p{/Shift}{/Control}')
    await user.keyboard('scollega{Enter}')
    const dialog = screen.getByRole('dialog', { name: 'Scollega È una domanda?' })
    expect(within(dialog).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Riceve da Testo: Testo',
      'Strada Sì: consegna a Modello, che lo riceve come Richiesta',
      'Strada No: consegna a Unisci, che lo riceve come Testi',
    ])
  })

  it('il Registro dice quale strada è stata scelta e che cosa non è stato eseguito', async () => {
    const user = userEvent.setup()
    render(<App lang="it" initial={example()} services={services()} />)
    await user.keyboard('{F5}')
    await screen.findByRole('dialog', { description: /^Da Testo,/ })
    await user.keyboard('Buongiorno{Enter}')
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Risposta: Buongiorno'))
    const steps = [...screen.getByRole('region', { name: 'Registro' }).querySelectorAll('ol.steps li')].map((li) => li.textContent)
    expect(steps).toContain('È una domanda?. Ha ricevuto: Buongiorno Strada scelta: No.')
    expect(steps).toContain('Modello. Non eseguito: era su una strada non scelta.')
    expect(steps).toContain('Unisci. Ha ricevuto: Buongiorno Ha prodotto: Buongiorno')
  })

  it('se la strada scelta non porta a un’Uscita, lo dice', async () => {
    const user = userEvent.setup()
    const p = routed()
    p.connections = p.connections.filter((c) => c.from.port !== 'other')
    p.modules = p.modules.filter((m) => m.id !== 'altro')
    render(<App lang="it" initial={p} services={services()} />)
    await user.keyboard('{F5}')
    await screen.findByRole('dialog', { description: /^Da Testo,/ })
    await user.keyboard('Saluti{Enter}')
    await waitFor(() =>
      expect(status()).toBe(
        'Esecuzione terminata, ma nessuna Risposta ha ricevuto un testo: la strada scelta non arriva a un modulo Risposta.',
      ),
    )
  })
})
