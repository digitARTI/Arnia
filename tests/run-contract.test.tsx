// Il contratto con il processo principale: ogni esecuzione si registra prima di cominciare e si chiude alla fine;
// all'apertura le impostazioni sconosciute si tolgono, e un progetto ricevuto mostra subito che cosa può fare.
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { App } from '../src/renderer/src/App'
import { errorReason } from '../src/renderer/src/run/words'
import { translator } from '../src/renderer/src/i18n'
import type { OpenedFile } from '../src/renderer/src/services'
import { motoreLocale } from './fixtures/motore-locale'
import { loadProject, serializeProject, type Project } from '../src/shared/project'
import { DEFAULT_SETTINGS } from '../src/shared/settings'

const permissions = { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 }

/** Domanda → Risposta, con un caso di prova. */
function echo(extra: Partial<Project> = {}): Project {
  const loaded = loadProject({
    format: 'arnia.project',
    version: 1,
    id: 'eco',
    name: 'Eco',
    description: '',
    modules: [
      { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Che cosa?' } },
      { id: 'risposta', type: 'output', name: 'Risposta', config: { format: 'plain' } },
    ],
    connections: [{ from: { module: 'domanda', port: 'text' }, to: { module: 'risposta', port: 'text' } }],
    permissions,
    tests: [{ name: 'Saluto', inputs: { domanda: 'ciao' }, contains: 'ciao', excludes: '' }],
    ...extra,
  })
  if (!loaded.ok) throw new Error(loaded.details.join('; '))
  return loaded.project
}

/** Un Agente che usa un servizio in rete, dentro un Per ogni elemento, in un progetto con limite di spesa. */
function capped(): Project {
  const inner = {
    format: 'arnia.project',
    version: 1,
    id: 'riga',
    name: 'Una riga',
    description: '',
    modules: [
      { id: 'riga', type: 'input', name: 'Riga', config: { question: 'Riga?' } },
      { id: 'modello', type: 'model', name: 'Riassunto', config: { profile: 'openai', model: 'gpt', prompt: '{{riga}}' } },
      { id: 'fatto', type: 'output', name: 'Fatto', config: {} },
    ],
    connections: [
      { from: { module: 'riga', port: 'text' }, to: { module: 'modello', port: 'prompt' } },
      { from: { module: 'modello', port: 'text' }, to: { module: 'fatto', port: 'text' } },
    ],
    permissions,
  }
  const loaded = loadProject({
    format: 'arnia.project',
    version: 1,
    id: 'righe',
    name: 'Righe',
    description: '',
    modules: [
      { id: 'elenco', type: 'input', name: 'Elenco', config: { question: 'Elenco?' } },
      { id: 'ciclo', type: 'loop', name: 'Per ogni riga', config: { project: inner, split: 'comma', parallel: false, maxItems: 20 } },
      { id: 'fine', type: 'output', name: 'Fine', config: {} },
    ],
    connections: [
      { from: { module: 'elenco', port: 'text' }, to: { module: 'ciclo', port: 'text' } },
      { from: { module: 'ciclo', port: 'text' }, to: { module: 'fine', port: 'text' } },
    ],
    permissions: { ...permissions, maxCostUsd: 1 },
  })
  if (!loaded.ok) throw new Error(loaded.details.join('; '))
  return loaded.project
}

function fake(opened: OpenedFile | null = null) {
  const state = {
    begun: [] as { id: string; path: string | null }[],
    ended: [] as string[],
    menu: null as ((id: string) => void) | null,
  }
  const services = motoreLocale({
    openProject: async () => opened,
    beginRun: async (project, path) => {
      state.begun.push({ id: project.id, path })
      return { ok: true, runId: `esecuzione-${state.begun.length}`, projectId: project.id, dropped: [] }
    },
    endRun: (runId) => void state.ended.push(runId),
    recentProjects: async () => [],
    openRecent: async () => null,
    saveProject: async (path) => path,
    confirmDiscard: async () => 'discard',
    setDirty: () => {},
    closeWindow: () => {},
    onMenuCommand: (handler) => {
      state.menu = handler
      return () => {}
    },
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
      { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', local: false, hasKey: true, builtin: true },
    ],
    saveProfile: async () => ({ ok: false, code: 'not-found' }),
    removeProfile: async () => {},
    listModels: async () => ({ ok: true, models: [] }),
    chat: async () => ({ text: '' }),
  })
  return { services, state }
}

const status = () => {
  const urgent = document.querySelector('[data-channel="urgent"]')?.textContent?.trim()
  return urgent || screen.getAllByRole('status').at(-1)!.textContent!.trim()
}

describe('ogni esecuzione si registra nel processo principale', () => {
  it('F5, passo per passo, ripresa e "da questo modulo": una registrazione ciascuna, chiusa alla fine', async () => {
    const user = userEvent.setup()
    const { services, state } = fake()
    render(<App lang="it" initial={echo()} services={services} />)
    const answer = async (text: string) => {
      await screen.findByRole('dialog', { description: /^Da Domanda,/ })
      await user.keyboard(`${text}{Enter}`)
    }

    await user.keyboard('{F5}')
    await answer('uno')
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Risposta: uno'))
    expect(state.begun).toEqual([{ id: 'eco', path: null }])
    expect(state.ended).toEqual(['esecuzione-1'])

    act(() => state.menu!('runStep'))
    await screen.findByRole('dialog', { name: 'Passo per passo: Domanda' })
    await user.keyboard('{Enter}')
    await answer('due')
    await screen.findByRole('dialog', { name: 'Passo per passo: Risposta' })
    await user.keyboard('{Enter}')
    await waitFor(() => expect(state.ended).toEqual(['esecuzione-1', 'esecuzione-2']))

    act(() => state.menu!('resume'))
    await waitFor(() => expect(state.ended).toHaveLength(3))

    act(() => state.menu!('runFrom'))
    await answer('tre')
    await waitFor(() => expect(state.ended).toHaveLength(4))
    expect(state.begun).toHaveLength(4)
    expect(state.ended).toEqual(['esecuzione-1', 'esecuzione-2', 'esecuzione-3', 'esecuzione-4'])
  })

  it('la Conversazione registra ogni giro, e i casi di prova ogni caso', async () => {
    const user = userEvent.setup()
    const { services, state } = fake()
    render(<App lang="it" initial={echo()} services={services} />)
    act(() => state.menu!('chat'))
    const chat = await screen.findByRole('dialog', { name: 'Conversazione con Eco' })
    for (const text of ['primo', 'secondo']) {
      await user.type(within(chat).getByRole('textbox', { name: 'Messaggio' }), `${text}{Enter}`)
      await waitFor(() => expect(state.ended).toHaveLength(text === 'primo' ? 1 : 2))
    }
    expect(state.begun).toEqual([
      { id: 'eco', path: null },
      { id: 'eco', path: null },
    ])
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    act(() => state.menu!('runTests'))
    await waitFor(() => expect(status()).toBe('Casi di prova: tutti superati, 1 su 1.'))
    expect(state.begun).toHaveLength(3)
    expect(state.ended).toEqual(['esecuzione-1', 'esecuzione-2', 'esecuzione-3'])
  })

  it('il file da cui il progetto è stato aperto va con la registrazione', async () => {
    const user = userEvent.setup()
    const { services, state } = fake({ path: '/progetti/eco.arnia.json', text: serializeProject(echo()), origin: 'this-computer' })
    render(<App lang="it" services={services} />)
    act(() => state.menu!('open'))
    await waitFor(() => expect(status()).toMatch(/^Progetto Eco aperto\./))
    expect(screen.queryByRole('dialog')).toBeNull()
    act(() => state.menu!('run'))
    await screen.findByRole('dialog', { description: /^Da Domanda,/ })
    await user.keyboard('x{Enter}')
    await waitFor(() => expect(state.ended).toHaveLength(1))
    expect(state.begun).toEqual([{ id: 'eco', path: '/progetti/eco.arnia.json' }])
  })

  it('una conversazione non confermata dice che il messaggio non è partito', async () => {
    const user = userEvent.setup()
    const { services, state } = fake()
    services.beginRun = async () => ({ ok: false, code: 'no-consent' })
    render(<App lang="it" initial={echo()} services={services} />)
    act(() => state.menu!('chat'))
    const chat = await screen.findByRole('dialog', { name: 'Conversazione con Eco' })
    await user.type(within(chat).getByRole('textbox', { name: 'Messaggio' }), 'ciao{Enter}')
    await waitFor(() => expect(chat.textContent).toContain('Esecuzione annullata: il progetto non è stato confermato.'))
  })
})

describe('all’apertura', () => {
  it('un progetto ricevuto mostra da solo che cosa può fare, con il focus sulla finestra', async () => {
    const { services, state } = fake({ path: '/scaricati/eco.arnia.json', text: serializeProject(echo()), origin: 'received' })
    render(<App lang="it" services={services} />)
    act(() => state.menu!('open'))
    const dialog = await screen.findByRole('dialog', { name: 'Che cosa può fare Eco' })
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Che cosa può fare Eco'))
    const guide = document.activeElement as HTMLElement
    expect(guide.querySelector('p')?.textContent).toBe(
      'Questo progetto non è stato creato su questo computer. Prima di eseguirlo, leggi che cosa può fare.',
    )
    expect((await axe.run(dialog, { rules: { 'color-contrast': { enabled: false } } })).violations.map((v) => v.id)).toEqual([])
    // Aperta dal menu, la stessa finestra non ha la frase in cima.
    await userEvent.setup().keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    act(() => state.menu!('powers'))
    const again = await screen.findByRole('dialog', { name: 'Che cosa può fare Eco' })
    expect(again.textContent).not.toContain('non è stato creato su questo computer')
  })

  it('le impostazioni che il tipo di un modulo non dichiara si tolgono, e lo si dice', async () => {
    const raw = JSON.parse(serializeProject(echo())) as { modules: { config: Record<string, unknown> }[] }
    raw.modules[1].config.confirmWrites = 'always'
    const { services, state } = fake({ path: '/progetti/eco.arnia.json', text: JSON.stringify(raw), origin: 'this-computer' })
    render(<App lang="it" services={services} />)
    act(() => state.menu!('open'))
    await waitFor(() =>
      expect(status()).toBe('Progetto Eco aperto. 2 moduli, 0 problemi. Ignorate impostazioni sconosciute in: Risposta (confirmWrites).'),
    )
    // Il progetto ripulito non conta come modificato.
    expect(document.title).toBe('Eco — Arnia')
  })
})

describe('limite di spesa e servizi senza prezzo', () => {
  it('l’elenco Problemi segnala il modulo incluso senza prezzo, e l’esecuzione non parte', async () => {
    const user = userEvent.setup()
    const { services, state } = fake()
    render(<App lang="it" initial={capped()} services={services} />)
    const problems = within(screen.getByRole('region', { name: 'Problemi' }))
    await waitFor(() =>
      expect(problems.getAllByRole('button').map((b) => b.textContent)).toEqual([
        'Per ogni riga › Riassunto: il progetto ha un limite di spesa, ma questo modulo usa un servizio in rete senza prezzo. Scrivi il prezzo nella scheda Costi e riserva, oppure togli il limite.',
      ]),
    )
    await user.keyboard('{F5}')
    await waitFor(() => expect(status()).toBe('Il progetto ha 1 problema. Correggilo nella zona Problemi, poi esegui.'))
    expect(state.begun).toEqual([])
  })

  it('l’errore del motore con causa "no-price" ha il suo testo', () => {
    const t = translator('it')
    const text = errorReason({ type: 'error', code: 'max-cost', moduleId: 'ciclo', cause: 'no-price', via: '1 › Riassunto' }, () => ({ name: 'Per ogni riga', type: 'loop' }), t)
    expect(text).toBe(
      'Per ogni riga › 1 › Riassunto: il progetto ha un limite di spesa, ma questo modulo usa un servizio in rete senza prezzo. Scrivi il prezzo nella scheda Costi e riserva, oppure togli il limite.',
    )
    expect(translator('en')('run.error.no-price', { module: 'X' })).toMatch(/^X: the project has a spending limit/)
  })
})
