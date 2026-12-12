import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../src/renderer/src/App'
import { motoreLocale } from './fixtures/motore-locale'
import { runProject, type RunEvent, type RunHost } from '../src/shared/engine'
import type { Project } from '../src/shared/project'
import { keepable, keptValues, type Checkpoint } from '../src/shared/resume'
import { DEFAULT_SETTINGS } from '../src/shared/settings'

const link = (from: string, to: string) => {
  const [a, b] = [from.split('.'), to.split('.')]
  return { from: { module: a[0], port: a[1] }, to: { module: b[0], port: b[1] } }
}
const make = (name: string, modules: Project['modules'], connections: Project['connections']): Project => ({
  format: 'arnia.project',
  version: 1,
  id: name.toLowerCase(),
  name,
  description: '',
  modules,
  connections,
  permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
})
const model = (id: string, name: string, config: Record<string, unknown> = {}) => ({
  id,
  type: 'model',
  name,
  config: { profile: 'ollama', model: 'm', instructionsAs: 'system', ...config },
})
/** Domanda → Primo → Secondo → Risposta. */
const chain = (second: Record<string, unknown> = {}): Project =>
  make(
    'Catena',
    [
      { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Domanda?' } },
      model('primo', 'Primo'),
      model('secondo', 'Secondo', second),
      { id: 'risposta', type: 'output', name: 'Risposta', config: {} },
    ],
    [link('domanda.text', 'primo.prompt'), link('primo.text', 'secondo.prompt'), link('secondo.text', 'risposta.text')],
  )

/** Risponde «R1», «R2»… e ricorda che cosa gli è stato chiesto. */
const numbered = () => {
  const asked: string[] = []
  const chat: RunHost['chat'] = async (call) => {
    asked.push(call.messages.at(-1)!.content)
    return { text: `R${asked.length}` }
  }
  return { asked, chat }
}
async function run(project: Project, chat: RunHost['chat'], more: Partial<RunHost> = {}) {
  const events: RunEvent[] = []
  let questions = 0
  const outcome = await runProject(project, {
    askInput: async () => (questions++, 'Ciao'),
    chat,
    emit: (event) => events.push(event),
    ...more,
  })
  /** Ciò che resterebbe dell'esecuzione, come lo tiene l'interfaccia. */
  const saved: Checkpoint = { project, done: [], values: {} }
  for (const e of events) {
    if (e.type === 'values') {
      saved.done.push(e.moduleId)
      saved.values[e.moduleId] = e.values
    }
  }
  const output = events.find((e) => e.type === 'output')
  return { outcome, events, saved, questions: () => questions, output: output?.type === 'output' ? output.text : null }
}

describe('passo per passo nel motore', () => {
  it('si ferma prima di ogni modulo e dice che cosa riceverà', async () => {
    const seen: [string, string[]][] = []
    const r = await run(chain(), numbered().chat, { pause: async (id, received) => (seen.push([id, received]), true) })
    expect(r.outcome).toBe('done')
    expect(seen).toEqual([
      ['domanda', []],
      ['primo', ['Ciao']],
      ['secondo', ['R1']],
      ['risposta', ['R2']],
    ])
  })

  it('se la persona ferma, il modulo non parte e l’esecuzione risulta fermata', async () => {
    const { asked, chat } = numbered()
    const r = await run(chain(), chat, { pause: async (id) => id !== 'secondo' })
    expect(r.outcome).toBe('stopped')
    expect(asked).toEqual(['Ciao'])
    expect(r.events.some((e) => e.type === 'module-start' && e.moduleId === 'secondo')).toBe(false)
    expect(r.events.at(-1)).toEqual({ type: 'stopped' })
    expect(r.saved.done).toEqual(['domanda', 'primo'])
  })

  it('non si ferma sui moduli dei progetti inclusi', async () => {
    const outer = make(
      'Fuori',
      [
        { id: 'testo', type: 'input', name: 'Testo', config: { question: 'Testo?' } },
        { id: 'sotto', type: 'subagent', name: 'Sotto', config: { project: chain() } },
        { id: 'fine', type: 'output', name: 'Fine', config: {} },
      ],
      [link('testo.text', 'sotto.domanda'), link('sotto.risposta', 'fine.text')],
    )
    const seen: string[] = []
    await run(outer, numbered().chat, { pause: async (id) => (seen.push(id), true) })
    expect(seen).toEqual(['testo', 'sotto', 'fine'])
  })

  it('l’attesa della persona non consuma il tempo massimo', async () => {
    const project = { ...chain(), permissions: { ...chain().permissions, maxMinutes: 0.001 } }
    const r = await run(project, numbered().chat, { pause: () => new Promise((resolve) => setTimeout(() => resolve(true), 40)) })
    expect(r.outcome).toBe('done')
  })
})

describe('ripresa nel motore', () => {
  it('non rifà i moduli riusciti: niente domanda, niente richiesta al primo modello', async () => {
    const first = await run(chain(), async (call) => {
      if (call.messages.at(-1)!.content === 'R-primo') throw Object.assign(new Error('giù'), { code: 'unreachable' })
      return { text: 'R-primo' }
    })
    expect(first.outcome).toBe('error')
    expect(first.saved.done).toEqual(['domanda', 'primo'])

    const { asked, chat } = numbered()
    const kept = keepable(first.saved, chain())
    const second = await run(chain(), chat, { resume: { done: kept, values: keptValues(first.saved, kept) } })
    expect(second.outcome).toBe('done')
    expect(second.questions()).toBe(0)
    expect(asked).toEqual(['R-primo'])
    expect(second.output).toBe('R1')
    expect(second.events[0]).toEqual({ type: 'resumed', kept: ['domanda', 'primo'] })
    expect(second.events.some((e) => e.type === 'module-start' && e.moduleId === 'primo')).toBe(false)
  })

  it('una strada già scelta resta scelta', async () => {
    const project = make(
      'Bivio',
      [
        { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Domanda?' } },
        { id: 'se', type: 'condition', name: 'Se', config: { test: 'contains', value: 'ciao' } },
        model('si', 'Sì'),
        model('no', 'No'),
        { id: 'risposta', type: 'output', name: 'Risposta', config: {} },
      ],
      [link('domanda.text', 'se.text'), link('se.yes', 'si.prompt'), link('se.no', 'no.prompt'), link('si.text', 'risposta.text'), link('no.text', 'risposta.text')],
    )
    const first = await run(project, numbered().chat, { pause: async (id) => id !== 'si' && id !== 'no' })
    expect(first.saved.done).toEqual(['domanda', 'se'])
    const kept = keepable(first.saved, project)
    const second = await run(project, numbered().chat, { resume: { done: kept, values: keptValues(first.saved, kept) } })
    const started = second.events.filter((e) => e.type === 'module-start').map((e) => e.moduleId)
    expect(started).toHaveLength(2)
    expect(started).toContain('risposta')
    expect(second.events.filter((e) => e.type === 'skipped')).toHaveLength(1)
  })
})

describe('che cosa si può tenere', () => {
  const saved = (): Checkpoint => ({
    project: chain(),
    done: ['domanda', 'primo', 'secondo', 'risposta'],
    values: { domanda: { 'domanda.text': 'Ciao' }, primo: { 'primo.text': 'A' }, secondo: { 'secondo.text': 'B' } },
  })

  it('tutto ciò che è riuscito, tranne le Uscite', () => {
    expect(keepable(saved(), chain())).toEqual(['domanda', 'primo', 'secondo'])
    expect(keptValues(saved(), ['domanda', 'primo'])).toEqual({ 'domanda.text': 'Ciao', 'primo.text': 'A' })
  })

  it('un modulo cambiato si rifà, con tutto ciò che ne dipende', () => {
    expect(keepable(saved(), chain({ temperature: 0.1 }))).toEqual(['domanda', 'primo'])
    const changedFirst = { ...chain(), modules: chain().modules.map((m) => (m.id === 'primo' ? { ...m, config: { ...m.config, model: 'altro' } } : m)) }
    expect(keepable(saved(), changedFirst)).toEqual(['domanda'])
  })

  it('cambiare solo il nome non fa rifare nulla', () => {
    const renamed = { ...chain(), modules: chain().modules.map((m) => ({ ...m, name: `${m.name} bis` })) }
    expect(keepable(saved(), renamed)).toEqual(['domanda', 'primo', 'secondo'])
  })

  it('un collegamento in ingresso cambiato fa rifare il modulo', () => {
    const rewired = { ...chain(), connections: [link('domanda.text', 'primo.prompt'), link('domanda.text', 'secondo.prompt'), link('secondo.text', 'risposta.text')] }
    expect(keepable(saved(), rewired)).toEqual(['domanda', 'primo'])
  })

  it('ripartendo da un modulo si rifanno lui e ciò che ne dipende', () => {
    expect(keepable(saved(), chain(), 'secondo')).toEqual(['domanda', 'primo'])
    expect(keepable(saved(), chain(), 'domanda')).toEqual([])
  })

  it('un modulo nuovo non è tra quelli tenuti, e un flusso che torna su sé stesso non tiene nulla', () => {
    const more = { ...chain(), modules: [...chain().modules, model('terzo', 'Terzo')] }
    expect(keepable(saved(), more)).toEqual(['domanda', 'primo', 'secondo'])
    const looped = { ...chain(), connections: [...chain().connections, link('secondo.text', 'primo.instructions')] }
    expect(keepable(saved(), looped)).toEqual([])
  })
})

describe('passo per passo e ripresa nell’interfaccia', () => {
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
  const stepDialog = (name: string) => screen.findByRole('dialog', { name: `Passo per passo: ${name}` })

  it('F10 si ferma a ogni modulo, dice che cosa riceverà, e Invio lo esegue', async () => {
    const user = await open(chain(), numbered().chat)
    await user.keyboard('{F10}')
    const first = await stepDialog('Domanda')
    expect(first.textContent).toContain('Sta per partire Domanda. Non riceve nulla da altri moduli.')
    expect(document.activeElement?.textContent).toBe('Esegui questo modulo')
    await user.keyboard('{Enter}')
    await screen.findByRole('dialog', { description: /^Da Domanda,/ })
    await user.keyboard('Ciao{Enter}')

    const second = await stepDialog('Primo')
    expect(second.textContent).toContain('Sta per partire Primo, Modello.')
    expect(within(second).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Ciao'])
    await user.keyboard('{Enter}')
    const third = await stepDialog('Secondo')
    expect(within(third).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['R1'])

    // Da qui in poi senza fermarsi.
    await user.click(within(third).getByRole('button', { name: 'Prosegui senza fermarti' }))
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Risposta: R2'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('Esc ferma; poi Ctrl+F5 riprende senza rifare domanda e primo modello', async () => {
    const { asked, chat } = numbered()
    const user = await open(chain(), chat)
    await user.keyboard('{F10}')
    await stepDialog('Domanda')
    await user.keyboard('{Enter}')
    await screen.findByRole('dialog', { description: /^Da Domanda,/ })
    await user.keyboard('Ciao{Enter}')
    await stepDialog('Primo')
    await user.keyboard('{Enter}')
    await stepDialog('Secondo')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(status()).toBe('Esecuzione fermata.'))
    expect(steps().at(-1)).toBe('Ripresa. Per non rifare i moduli già riusciti, usa Riprendi l’esecuzione.')
    expect(asked).toEqual(['Ciao'])

    await user.keyboard('{Control>}{F5}{/Control}')
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Risposta: R2'))
    expect(asked).toEqual(['Ciao', 'R1'])
    expect(steps()[0]).toBe('Ripresa. Non rifatti, con i risultati dell’esecuzione precedente: Domanda, Primo.')
    expect(screen.getByRole('region', { name: 'Registro' }).textContent).toContain('Riprendo. Non rifaccio: Domanda, Primo.')
  })

  it('dopo un errore si corregge il modulo e si riprende: il resto non si rifà', async () => {
    const asked: string[] = []
    const user = await open(chain({ model: 'rotto' }), async (call) => {
      asked.push(`${call.model}:${call.messages.at(-1)!.content}`)
      if (call.model === 'rotto') throw Object.assign(new Error('giù'), { code: 'unreachable' })
      return { text: `ok ${call.model}` }
    })
    await user.keyboard('{F5}')
    await screen.findByRole('dialog', { description: /^Da Domanda,/ })
    await user.keyboard('Ciao{Enter}')
    await waitFor(() => expect(status()).toContain('Esecuzione interrotta. Secondo: il servizio non risponde.'))

    // Corregge il secondo modello: è un cambio a quel modulo, quindi lui si rifà e chi sta prima no.
    await user.keyboard('{ArrowDown}{ArrowDown}')
    const properties = screen.getByRole('region', { name: 'Proprietà' })
    await user.selectOptions(within(properties).getByLabelText(/^Modello/), 'm')
    await user.keyboard('{Control>}{F5}{/Control}')
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Risposta: ok m'))
    expect(asked).toEqual(['m:Ciao', 'rotto:ok m', 'm:ok m'])
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('senza un’esecuzione precedente non c’è nulla da riprendere, e lo dice', async () => {
    const user = await open(chain(), numbered().chat)
    await user.keyboard('{Control>}{F5}{/Control}')
    await waitFor(() => expect(status()).toBe('Niente da riprendere: nessun modulo è riuscito. Esegui il progetto dall’inizio.'))
  })

  it('"Esegui da questo modulo" rifà il modulo selezionato e ciò che ne dipende', async () => {
    const { asked, chat } = numbered()
    const user = await open(chain(), chat)
    await user.keyboard('{F5}')
    await screen.findByRole('dialog', { description: /^Da Domanda,/ })
    await user.keyboard('Ciao{Enter}')
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Risposta: R2'))

    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(document.activeElement?.getAttribute('aria-label')).toContain('Secondo')
    await user.keyboard('{Control>}{Shift>}p{/Shift}{/Control}')
    await user.keyboard('esegui da questo{Enter}')
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Risposta: R3'))
    expect(asked).toEqual(['Ciao', 'R1', 'R1'])
    expect(steps()[0]).toBe('Ripresa. Non rifatti, con i risultati dell’esecuzione precedente: Domanda, Primo.')
  })

  it('aprire un altro progetto dimentica l’esecuzione precedente', async () => {
    const user = await open(chain(), numbered().chat)
    await user.keyboard('{F5}')
    await screen.findByRole('dialog', { description: /^Da Domanda,/ })
    await user.keyboard('Ciao{Enter}')
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Risposta: R2'))
    await user.keyboard('{Control>}{Shift>}n{/Shift}{/Control}{Enter}')
    await waitFor(() => expect(status()).toContain('Creato Assistente'))
    await user.keyboard('{Control>}{F5}{/Control}')
    await waitFor(() => expect(status()).toContain('Niente da riprendere'))
  })
})
