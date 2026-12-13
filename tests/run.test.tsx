import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../src/renderer/src/App'
import { DEFAULT_SETTINGS } from '../src/shared/settings'
import { motoreLocale, type LocalServices } from './fixtures/motore-locale'
import type { ModelCall } from '../src/shared/engine'
import { loadProject } from '../src/shared/project'

const status = () => {
  // Le notizie urgenti (un'esecuzione interrotta) hanno un canale loro; l'altro resta vuoto.
  const urgent = document.querySelector('[data-channel="urgent"]')?.textContent?.trim()
  return urgent || screen.getAllByRole('status').at(-1)!.textContent!.trim()
}
const logZone = () => screen.getByRole('region', { name: 'Registro' })
const focusItem = (index: number) => act(() => screen.getAllByRole('treeitem')[index].focus())

function fake(overrides: Partial<LocalServices> = {}) {
  const state = {
    saved: [] as { path: string | null; text: string }[],
    dirty: [] as (string | null)[],
    calls: [] as ModelCall[],
    closed: 0,
    menu: null as ((id: string) => void) | null,
  }
  const services = motoreLocale({
    openProject: async () => null,
    beginRun: async () => ({ ok: true, runId: 'esecuzione-1', projectId: 'p', dropped: [] }),
    endRun: () => {},
    recentProjects: async () => [],
    openRecent: async () => null,
    saveProject: async (path, text) => {
      state.saved.push({ path, text })
      return path ?? 'C:\\progetti\\mio.arnia.json'
    },
    confirmDiscard: async () => 'discard',
    setDirty: (name) => state.dirty.push(name),
    closeWindow: () => {
      state.closed += 1
    },
    onMenuCommand: (handler) => {
      state.menu = handler
      return () => {
        state.menu = null
      }
    },
    getDraft: async () => null,
    readProjectFile: async () => null,
      listServers: async () => [],
      saveServer: async () => ({ ok: false, code: 'bad-name' }),
      removeServer: async () => {},
      discoverServer: async (id) => ({ ok: false, code: 'unknown-server', message: id }),
      setToolPolicy: async () => null,
      notify: () => {},
    chooseFolder: async () => null,
    runTool: async () => '',
    setDraft: () => {},
    getSettings: async () => DEFAULT_SETTINGS,
    setSettings: async (patch) => ({ ...DEFAULT_SETTINGS, ...patch }),
    listProfiles: async () => [
      { id: 'ollama', name: 'Ollama, sul computer', baseUrl: 'http://localhost:11434/v1', local: true, hasKey: false, builtin: true },
      { id: 'lmstudio', name: 'LM Studio, sul computer', baseUrl: 'http://localhost:1234/v1', local: true, hasKey: false, builtin: true },
    ],
    saveProfile: async () => ({ ok: false, code: 'not-found' }),
    removeProfile: async () => {},
    listModels: async () => ({ ok: true, models: ['llama3.2:latest', 'altro'] }),
    chat: async (call, onDelta) => {
      state.calls.push(call)
      onDelta('Buon')
      onDelta('giorno')
      return { text: 'Buongiorno' }
    },
    ...overrides,
  })
  return { services, state }
}

describe('salvare e aprire', () => {
  it('salva con Ctrl+S, segna le modifiche e riusa lo stesso file', async () => {
    const user = userEvent.setup()
    const { services, state } = fake()
    render(<App lang="it" services={services} />)
    expect(document.title).toBe('Assistente — Arnia')
    expect(state.dirty.at(-1)).toBeNull()

    focusItem(2)
    await user.keyboard('{Delete}')
    expect(document.title).toBe('• Assistente — Arnia')
    expect(state.dirty.at(-1)).toBe('Assistente')

    await user.keyboard('{Control>}s{/Control}')
    await waitFor(() => expect(status()).toBe('Progetto salvato in mio.arnia.json.'))
    expect(state.saved[0].path).toBeNull()
    expect(loadProject(JSON.parse(state.saved[0].text))).toMatchObject({ ok: true })
    expect(document.title).toBe('Assistente — Arnia')

    await user.keyboard('{Control>}z{/Control}{Control>}s{/Control}')
    await waitFor(() => expect(state.saved).toHaveLength(2))
    expect(state.saved[1].path).toBe('C:\\progetti\\mio.arnia.json')
  })

  it('annullare fino all’ultimo salvataggio toglie il segno di modifica', async () => {
    const user = userEvent.setup()
    const { services } = fake()
    render(<App lang="it" services={services} />)
    focusItem(2)
    await user.keyboard('{Delete}{Control>}z{/Control}')
    expect(document.title).toBe('Assistente — Arnia')
  })

  it('apre un progetto e dice quanti moduli e problemi ha', async () => {
    const user = userEvent.setup()
    const text = JSON.stringify({
      format: 'arnia.project',
      version: 1,
      id: 'prova',
      name: 'Prova',
      description: '',
      modules: [{ id: 'uscita', type: 'output', name: 'Uscita', config: {} }],
      connections: [],
      permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
    })
    const { services } = fake({ openProject: async () => ({ path: 'C:\\p\\prova.arnia.json', text }) })
    render(<App lang="it" services={services} />)
    await user.keyboard('{Control>}o{/Control}')
    await waitFor(() => expect(status()).toBe('Progetto Prova aperto. 1 moduli, 1 problema.'))
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Uscita. Risposta. qui finisce. 1 problema')
    expect(document.title).toBe('Prova — Arnia')
  })

  it('rifiuta un file che non è un progetto e lascia tutto com’era', async () => {
    const user = userEvent.setup()
    const { services } = fake({ openProject: async () => ({ path: 'x.json', text: '{"a":1}' }) })
    render(<App lang="it" services={services} />)
    await user.keyboard('{Control>}o{/Control}')
    await waitFor(() => expect(status()).toBe('Questo file non è un progetto di Arnia.'))
    expect(screen.getAllByRole('treeitem')).toHaveLength(5)
  })

  it('con modifiche non salvate chiede prima di creare un progetto nuovo', async () => {
    const user = userEvent.setup()
    const confirmDiscard = vi.fn(async () => 'cancel' as const)
    const { services } = fake({ confirmDiscard })
    render(<App lang="it" services={services} />)
    focusItem(2)
    await user.keyboard('{Delete}{Control>}n{/Control}')
    await waitFor(() => expect(confirmDiscard).toHaveBeenCalledWith('Assistente'))
    expect(screen.getAllByRole('treeitem')).toHaveLength(4)
  })

  it('il menu nativo esegue i comandi e "salva e chiudi" chiude dopo il salvataggio', async () => {
    const { services, state } = fake()
    render(<App lang="it" services={services} />)
    act(() => state.menu!('palette'))
    expect(screen.getByRole('dialog', { name: 'Tutti i comandi' })).toBeTruthy()
    act(() => state.menu!('saveAndClose'))
    expect(state.saved).toHaveLength(0)
    await userEvent.setup().keyboard('{Escape}')
    act(() => state.menu!('saveAndClose'))
    await waitFor(() => expect(state.closed).toBe(1))
    expect(state.saved).toHaveLength(1)
  })
})

describe('scegliere servizio e modello', () => {
  it('elenca i servizi e i modelli installati, tenendo il valore del progetto', async () => {
    const user = userEvent.setup()
    const { services } = fake()
    render(<App lang="it" services={services} />)
    focusItem(1)
    const service = screen.getByLabelText<HTMLSelectElement>('Servizio (obbligatorio)')
    expect([...service.options].map((o) => o.textContent)).toEqual(['Ollama, sul computer', 'LM Studio, sul computer'])
    const model = screen.getByLabelText<HTMLSelectElement>('Modello (obbligatorio)')
    await waitFor(() => expect([...model.options].map((o) => o.value)).toEqual(['llama3.2', 'llama3.2:latest', 'altro']))
    await user.selectOptions(model, 'altro')
    expect(screen.getByLabelText<HTMLSelectElement>('Modello (obbligatorio)').value).toBe('altro')
  })

  it('dice nel campo se il servizio non risponde', async () => {
    const { services } = fake({ listModels: async () => ({ ok: false, code: 'unreachable', message: '' }) })
    render(<App lang="it" services={services} />)
    focusItem(1)
    const model = screen.getByLabelText('Modello (obbligatorio)')
    await waitFor(() =>
      expect(document.getElementById(model.getAttribute('aria-describedby')!)?.textContent).toContain(
        'Il servizio non risponde.',
      ),
    )
  })
})

describe('eseguire un agente', () => {
  it('con la lettura frase per frase dice ogni frase appena è completa, e alla fine solo il resto', async () => {
    const user = userEvent.setup()
    const { services } = fake({
      chat: async (_call, onDelta) => {
        // Come un servizio vero: i pezzi arrivano a distanza di qualche istante.
        const pause = () => new Promise((resolve) => setTimeout(resolve, 60))
        onDelta('Ciao a ')
        await pause()
        onDelta('te. Come ')
        await pause()
        onDelta('stai? Bene')
        await pause()
        return { text: 'Ciao a te. Come stai? Bene' }
      },
    })
    render(<App lang="it" services={services} settings={{ ...DEFAULT_SETTINGS, speakStream: true }} />)
    const region = screen.getAllByRole('status').at(-1)!
    const heard: string[] = []
    const observer = new MutationObserver(() => {
      const text = region.textContent?.trim()
      if (text && text !== heard.at(-1)) heard.push(text)
    })
    observer.observe(region, { childList: true, subtree: true, characterData: true })
    focusItem(0)
    await user.keyboard('{F5}')
    await screen.findByRole('dialog', { description: /^Da Domanda,/ })
    await user.keyboard('Ciao{Enter}')
    await waitFor(() => expect(status()).toMatch(/Bene Fine della risposta di Risposta\.$/))
    observer.disconnect()
    // Ogni frase si dice una volta sola e nell'ordine; "Bene", che non è una frase finita, solo alla fine.
    // Frasi complete arrivate insieme si dicono in un annuncio solo, e una frase non ancora detta quando la risposta
    // finisce si dice con la fine (sotto carico i pezzi possono arrivare così): è voluto, nessuna si perde.
    const said = heard.filter((text) => text !== 'Esecuzione avviata.').join(' ')
    expect(said.match(/Ciao a te\./g)).toHaveLength(1)
    expect(said.match(/Come stai\?/g)).toHaveLength(1)
    expect(said.match(/Bene/g)).toHaveLength(1)
    expect(said.indexOf('Ciao a te.')).toBeLessThan(said.indexOf('Come stai?'))
    expect(said.indexOf('Come stai?')).toBeLessThan(said.indexOf('Bene'))
    expect(heard.at(-1)).toMatch(/Bene Fine della risposta di Risposta\.$/)
    expect(status()).toMatch(/^(Come stai\? )?Bene Fine della risposta di Risposta\.$/)
    expect(heard.join(' | ')).not.toMatch(/Esecuzione terminata\. Risposta: Ciao a te/)
  })

  it('con la lettura frase per frase, una frase detta subito prima della fine arriva comunque allo screen reader', async () => {
    const user = userEvent.setup()
    const { services } = fake({
      chat: async (_call, onDelta) => {
        // Come un servizio vero: i pezzi arrivano a distanza di qualche istante.
        const pause = () => new Promise((resolve) => setTimeout(resolve, 60))
        onDelta('Ciao a ')
        await pause()
        onDelta('te. Come ')
        await pause()
        onDelta('stai? Bene')
        // Come su una macchina carica: la frase pronta si annuncia, e la risposta finisce subito dopo,
        // prima che la pagina sia ridisegnata.
        await new Promise((resolve) => setTimeout(resolve, 0))
        return { text: 'Ciao a te. Come stai? Bene' }
      },
    })
    render(<App lang="it" services={services} settings={{ ...DEFAULT_SETTINGS, speakStream: true }} />)
    const region = screen.getAllByRole('status').at(-1)!
    const heard: string[] = []
    const observer = new MutationObserver(() => {
      const text = region.textContent?.trim()
      if (text && text !== heard.at(-1)) heard.push(text)
    })
    observer.observe(region, { childList: true, subtree: true, characterData: true })
    focusItem(0)
    await user.keyboard('{F5}')
    await screen.findByRole('dialog', { description: /^Da Domanda,/ })
    await user.keyboard('Ciao{Enter}')
    await waitFor(() => expect(status()).toMatch(/Bene Fine della risposta di Risposta\.$/))
    observer.disconnect()
    // Ogni frase si dice una volta sola e nell'ordine; "Bene", che non è una frase finita, solo alla fine.
    // Frasi complete arrivate insieme si dicono in un annuncio solo, e una frase non ancora detta quando la risposta
    // finisce si dice con la fine (sotto carico i pezzi possono arrivare così): è voluto, nessuna si perde.
    const said = heard.filter((text) => text !== 'Esecuzione avviata.').join(' ')
    expect(said.match(/Ciao a te\./g)).toHaveLength(1)
    expect(said.match(/Come stai\?/g)).toHaveLength(1)
    expect(said.match(/Bene/g)).toHaveLength(1)
    expect(said.indexOf('Ciao a te.')).toBeLessThan(said.indexOf('Come stai?'))
    expect(said.indexOf('Come stai?')).toBeLessThan(said.indexOf('Bene'))
    expect(heard.at(-1)).toMatch(/Bene Fine della risposta di Risposta\.$/)
    expect(status()).toMatch(/^(Come stai\? )?Bene Fine della risposta di Risposta\.$/)
    expect(heard.join(' | ')).not.toMatch(/Esecuzione terminata\. Risposta: Ciao a te/)
  })

  it('chiede il testo, avvisa dell’attesa e annuncia la risposta intera alla fine', async () => {
    const user = userEvent.setup()
    const { services, state } = fake()
    render(<App lang="it" services={services} />)
    focusItem(0)
    await user.keyboard('{F5}')
    const dialog = await screen.findByRole('dialog', { description: /^Da Domanda,/ })
    expect(dialog.querySelector('h2')?.textContent).toBe('Che cosa vuoi chiedere?')
    const input = within(dialog).getByLabelText('La tua risposta')
    expect(document.activeElement).toBe(input)
    await user.keyboard('Ciao{Enter}')
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Risposta: Buongiorno'))
    expect(state.calls[0].messages.at(-1)).toEqual({
      role: 'user',
      content: 'Sei un assistente cortese. Rispondi in modo chiaro e breve.\n\nCiao',
    })
    const entries = [...logZone().querySelectorAll('ol.log li')].map((li) => li.textContent)
    expect(entries).toEqual([
      'Esecuzione avviata.',
      'Modello sta rispondendo. Con un modello sul computer la prima risposta può richiedere fino a un minuto.',
      'Esecuzione terminata. Risposta: Buongiorno',
    ])
    expect(within(logZone()).getByRole('heading', { name: 'Risultato' })).toBeTruthy()
    expect(logZone().querySelector('.result')?.textContent).toBe('Buongiorno')
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Domanda. consegna a: Modello')
  })

  it('non esegue un progetto con problemi', async () => {
    const user = userEvent.setup()
    const { services, state } = fake()
    render(<App lang="it" services={services} />)
    focusItem(0)
    await user.keyboard('{Delete}{F5}')
    expect(status()).toBe('Il progetto ha 1 problema. Correggilo nella zona Problemi, poi esegui.')
    expect(state.calls).toEqual([])
  })

  it('Esc alla domanda ferma l’esecuzione', async () => {
    const user = userEvent.setup()
    const { services, state } = fake()
    render(<App lang="it" services={services} />)
    await user.keyboard('{F5}')
    await screen.findByRole('dialog', { description: /^Da Domanda,/ })
    await user.keyboard('{Escape}')
    await waitFor(() => expect(status()).toBe('Esecuzione fermata.'))
    expect(state.calls).toEqual([])
  })

  it('Maiusc+F5 ferma una risposta in corso e una seconda esecuzione non parte', async () => {
    const user = userEvent.setup()
    const { services } = fake({
      chat: (_call, onDelta, signal) =>
        new Promise((_resolve, reject) => {
          onDelta('Sto pens')
          signal.addEventListener('abort', () => reject({ code: 'aborted', message: '' }))
        }),
    })
    render(<App lang="it" services={services} />)
    await user.keyboard('{F5}')
    await screen.findByRole('dialog', { description: /^Da Domanda,/ })
    await user.keyboard('Ciao{Enter}')
    await waitFor(() => expect(logZone().querySelector('.result')?.textContent).toBe('Sto pens'))
    await user.keyboard('{F5}')
    expect(status()).toBe('C’è già un’esecuzione in corso. Maiusc più F5 la ferma.')
    await user.keyboard('{Shift>}{F5}{/Shift}')
    await waitFor(() => expect(status()).toBe('Esecuzione fermata.'))
    await user.keyboard('{Shift>}{F5}{/Shift}')
    expect(status()).toBe('Nessuna esecuzione in corso.')
  })

  it('spiega l’errore quando il servizio non risponde', async () => {
    const user = userEvent.setup()
    const { services } = fake({ chat: async () => Promise.reject({ code: 'unreachable', message: 'ECONNREFUSED' }) })
    render(<App lang="it" services={services} />)
    await user.keyboard('{F5}')
    await screen.findByRole('dialog', { description: /^Da Domanda,/ })
    await user.keyboard('Ciao{Enter}')
    await waitFor(() =>
      expect(status()).toBe(
        'Esecuzione interrotta. Modello: il servizio non risponde. Controlla che il programma sia avviato.',
      ),
    )
  })
})
