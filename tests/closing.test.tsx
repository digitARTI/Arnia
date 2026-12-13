import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { App } from '../src/renderer/src/App'
import type { Draft } from '../src/renderer/src/services'
import { motoreLocale, type LocalServices } from './fixtures/motore-locale'
import { accelerator, conflictOf, keysFromEvent, matchesCommand } from '../src/shared/commands'
import type { ModelCall } from '../src/shared/engine'
import { testModel } from '../src/shared/modeltest'
import { serializeProject } from '../src/shared/project'
import { DEFAULT_SETTINGS, mergeSettings, type Settings } from '../src/shared/settings'
import { templates } from '../src/shared/templates'

const status = () => {
  // Le notizie urgenti (un'esecuzione interrotta) hanno un canale loro; l'altro resta vuoto.
  const urgent = document.querySelector('[data-channel="urgent"]')?.textContent?.trim()
  return urgent || screen.getAllByRole('status').at(-1)!.textContent!.trim()
}
const logZone = () => screen.getByRole('region', { name: 'Registro' })
const key = (k: string, mods: object = {}) => ({ key: k, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods })

function fake(overrides: Partial<LocalServices> = {}) {
  const state = { drafts: [] as (Draft | null)[], settings: [] as Partial<Settings>[], calls: [] as ModelCall[] }
  const services = motoreLocale({
    openProject: async () => null,
    beginRun: async () => ({ ok: true, runId: 'esecuzione-1', projectId: 'p', dropped: [] }),
    endRun: () => {},
    recentProjects: async () => [],
    openRecent: async () => null,
    saveProject: async (path) => path ?? 'C:\\p\\mio.arnia.json',
    confirmDiscard: async () => 'discard',
    setDirty: () => {},
    closeWindow: () => {},
    onMenuCommand: () => () => {},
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
    setDraft: (draft) => state.drafts.push(draft),
    getSettings: async () => DEFAULT_SETTINGS,
    setSettings: async (patch) => {
      state.settings.push(patch)
      return { ...DEFAULT_SETTINGS, ...patch }
    },
    listProfiles: async () => [
      { id: 'ollama', name: 'Ollama, sul computer', baseUrl: 'http://localhost:11434/v1', local: true, hasKey: false, builtin: true },
    ],
    saveProfile: async () => ({ ok: false, code: 'not-found' }),
    removeProfile: async () => {},
    listModels: async () => ({ ok: true, models: ['llama3.2'] }),
    chat: async (call, onDelta) => {
      state.calls.push(call)
      onDelta('Buongiorno')
      return { text: 'Buongiorno' }
    },
    ...overrides,
  })
  return { services, state }
}

describe('salvataggio automatico', () => {
  it('mette al sicuro le modifiche e toglie la bozza dopo il salvataggio', async () => {
    const user = userEvent.setup()
    const { services, state } = fake()
    render(<App lang="it" services={services} />)
    expect(state.drafts.at(-1)).toBeNull()
    await user.keyboard('{Control>}d{/Control}')
    await waitFor(() => expect(state.drafts.at(-1)?.text).toContain('Domanda 2'), { timeout: 4000 })
    expect(state.drafts.at(-1)?.path).toBeNull()
    await user.keyboard('{Control>}s{/Control}')
    await waitFor(() => expect(state.drafts.at(-1)).toBeNull())
  })

  it('all’avvio recupera la bozza, lo dice e la considera non salvata', async () => {
    const project = { ...templates('it')[1].project, name: 'Mio riassunto' }
    const { services } = fake()
    render(<App lang="it" services={services} draft={{ path: 'C:\\p\\mio.arnia.json', text: serializeProject(project) }} />)
    await waitFor(() =>
      expect(status()).toBe('Recuperato Mio riassunto, con le modifiche non salvate dell’ultima volta. Salvalo per tenerle.'),
    )
    expect(document.title).toBe('• Mio riassunto — Arnia')
  })

  it('una bozza rovinata non impedisce l’avvio', () => {
    render(<App lang="it" draft={{ path: null, text: '{rotto' }} />)
    expect(document.title).toBe('Assistente — Arnia')
  })
})

describe('prova del modello', () => {
  const chatWith = (answers: string[]) => {
    const calls: ModelCall[] = []
    const chat = async (call: ModelCall) => {
      calls.push(call)
      return { text: answers[calls.length - 1] ?? '' }
    }
    return { chat, calls }
  }
  const target = { profile: 'ollama', model: 'm', joined: true }

  it('riconosce un modello che segue le istruzioni e scrive dati strutturati', async () => {
    const { chat, calls } = chatWith(['Sì', ' ARNIA.', '```json\n{"citta":"Roma","abitanti":2800000}\n```'])
    const times = [1000, 9400]
    const steps: string[] = []
    const result = await testModel(chat, target, new AbortController().signal, (s) => steps.push(s), () => times.shift() ?? 0)
    expect(result).toEqual({ seconds: 8, answers: true, followsInstructions: true, structured: true, tools: false })
    expect(steps).toEqual(['answers', 'instructions', 'structured', 'tools'])
    expect(calls.every((c) => c.messages.length === 1 && c.temperature === 0)).toBe(true)
    expect(calls.map((c) => c.tools?.length ?? 0)).toEqual([0, 0, 0, 1])

    const withTools = async (call: ModelCall) =>
      call.tools ? { text: '', toolCalls: [{ id: 'c', name: 'current_time', arguments: '{}' }] } : { text: 'ARNIA' }
    expect((await testModel(withTools, target, new AbortController().signal)).tools).toBe(true)
    const refusing = async (call: ModelCall) => {
      if (call.tools) throw { code: 'http', message: 'does not support tools' }
      return { text: 'ARNIA' }
    }
    expect(await testModel(refusing, target, new AbortController().signal)).toMatchObject({ answers: true, tools: false })
  })

  it('riconosce un modello che ignora le istruzioni', async () => {
    const { chat, calls } = chatWith(['Certo!', 'La capitale della Francia è Parigi.', 'Roma ha 2800000 abitanti.'])
    const result = await testModel(chat, { ...target, joined: false }, new AbortController().signal)
    expect(result).toMatchObject({ answers: true, followsInstructions: false, structured: false })
    expect(calls[0].messages.map((m) => m.role)).toEqual(['system', 'user'])
  })
})

describe('prova del modello nell’interfaccia', () => {
  it('annuncia un esito leggibile e lo lascia nel Registro', async () => {
    const user = userEvent.setup()
    const answers = ['Sì', 'Parigi', 'non so']
    let n = 0
    const { services } = fake({ chat: async () => ({ text: answers[n++] ?? '' }) })
    render(<App lang="it" services={services} />)
    await user.keyboard('{Control>}{Shift>}p{/Shift}{/Control}')
    await user.keyboard('prova il mod{Enter}')
    await waitFor(() =>
      expect(status()).toBe(
        'Prova di llama3.2 terminata. Prima risposta in 0 secondi. Segue le istruzioni: no. Scrive dati strutturati: no. Usa gli strumenti: no. ' +
          'Risponde, ma non segue le istruzioni: con questo modello i template daranno risultati poco affidabili. ' +
          'Non adatto al modulo Agente: non usa gli strumenti.',
      ),
    )
    expect(logZone().textContent).toContain('Provo llama3.2 su Ollama, sul computer con quattro richieste brevi.')
  })

  it('spiega se il servizio non risponde', async () => {
    const user = userEvent.setup()
    const { services } = fake({ chat: async () => Promise.reject({ code: 'unreachable', message: '' }) })
    render(<App lang="it" services={services} />)
    await user.keyboard('{Control>}{Shift>}p{/Shift}{/Control}')
    await user.keyboard('prova il mod{Enter}')
    await waitFor(() => expect(status()).toMatch(/^Prova interrotta\. Modello: il servizio non risponde/))
  })
})

describe('passi dell’esecuzione', () => {
  it('il Registro dice che cosa ha ricevuto e prodotto ogni modulo', async () => {
    const user = userEvent.setup()
    const { services } = fake()
    render(<App lang="it" services={services} />)
    await user.keyboard('{F5}')
    await screen.findByRole('dialog', { description: /^Da Domanda,/ })
    await user.keyboard('Ciao{Enter}')
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Risposta: Buongiorno'))
    expect(within(logZone()).getByRole('heading', { name: 'Passi dell’ultima esecuzione' })).toBeTruthy()
    expect([...logZone().querySelectorAll('ol.steps li')].map((li) => li.textContent)).toEqual([
      'Domanda. Ha prodotto: Ciao',
      'Istruzioni. Ha prodotto: Sei un assistente cortese. Rispondi in modo chiaro e breve.',
      'Modello. Ha ricevuto: Sei un assistente cortese. Rispondi in modo chiaro e breve.\n\nCiao Ha prodotto: Buongiorno Utilizzo: 1 richiesta al modello, 17 token inviati, 3 ricevuti, stimati perché il servizio non li indica. Nessuna spesa: il modello è sul computer.',
      'Risposta. Ha ricevuto: Buongiorno',
      'Utilizzo dell’esecuzione. Utilizzo: 1 richiesta al modello, 17 token inviati, 3 ricevuti, stimati perché il servizio non li indica. Nessuna spesa: il modello è sul computer.',
    ])
  })
})

describe('scorciatoie modificabili', () => {
  it('le funzioni: combinazioni valide, conflitti, menu', () => {
    expect(keysFromEvent(key('k', { ctrlKey: true, shiftKey: true }))).toBe('Mod+Shift+K')
    expect(keysFromEvent(key('F9'))).toBe('F9')
    expect(keysFromEvent(key('ArrowUp', { altKey: true }))).toBe('Alt+ArrowUp')
    expect(keysFromEvent(key('k'))).toBeNull()
    expect(keysFromEvent(key('Enter'))).toBeNull()
    expect(keysFromEvent(key('Insert', { ctrlKey: true }))).toBeNull()
    expect(keysFromEvent(key('Shift', { shiftKey: true, ctrlKey: true }))).toBeNull()
    expect(conflictOf('run', 'mod+s')).toBe('save')
    expect(conflictOf('run', 'F9')).toBeNull()
    expect(conflictOf('run', 'Mod+S', { save: 'Mod+Alt+S' })).toBeNull()
    const custom = { run: 'F9' }
    expect(matchesCommand('run', key('F9'), custom)).toBe(true)
    expect(matchesCommand('run', key('F5'), custom)).toBe(false)
    expect(accelerator('run', custom)).toBe('F9')
    expect(mergeSettings(DEFAULT_SETTINGS, { shortcuts: { run: 'F9', 'x y': 'F2', stop: 7 } }).shortcuts).toEqual({ run: 'F9' })
  })

  it('si cambia una scorciatoia, la vecchia smette di valere, e si ripristina', async () => {
    const user = userEvent.setup()
    const { services, state } = fake()
    render(<App lang="it" services={services} />)
    await user.keyboard('{Control>}{Shift>}p{/Shift}{/Control}')
    await user.keyboard('scorciatoie{Enter}')
    const list = screen.getByRole('dialog', { name: 'Scorciatoie' })
    expect(within(list).getByText('Esegui agente, F5')).toBeTruthy()
    expect(within(list).getByText('Prova il modello, nessuna scorciatoia')).toBeTruthy()
    await user.keyboard('esegui{ArrowDown}{Enter}')

    const capture = screen.getByRole('dialog', { name: 'Scorciatoia per Esegui agente' })
    const field = within(capture).getByLabelText<HTMLInputElement>('Premi la nuova combinazione')
    expect(document.activeElement).toBe(field)
    expect(field.value).toBe('F5')
    const results = await axe.run(capture, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations.map((v) => v.id)).toEqual([])

    await user.keyboard('k')
    expect(status()).toMatch(/^Combinazione non valida/)
    await user.keyboard('{Control>}s{/Control}')
    expect(status()).toBe('Ctrl+S è già usata da Salva. Scegline un’altra.')
    await user.keyboard('{F9}')
    expect(status()).toBe('Esegui agente: ora F9.')
    expect(state.settings.at(-1)).toEqual({ shortcuts: { run: 'F9' } })
    expect(within(screen.getByRole('dialog', { name: 'Scorciatoie' })).getByText('Esegui agente, F9, modificata')).toBeTruthy()
    await user.keyboard('{Escape}')

    await user.keyboard('{F5}')
    expect(screen.queryByRole('dialog')).toBeNull()
    await user.keyboard('{F9}')
    expect(await screen.findByRole('dialog', { description: /^Da Domanda,/ })).toBeTruthy()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(status()).toBe('Esecuzione fermata.'))

    await user.keyboard('{Control>}{Shift>}p{/Shift}{/Control}')
    await user.keyboard('scorciatoie{Enter}')
    await user.keyboard('ripristina{Enter}')
    expect(status()).toBe('Tutte le scorciatoie sono tornate quelle predefinite.')
    expect(state.settings.at(-1)).toEqual({ shortcuts: {} })
    await user.keyboard('{F5}')
    expect(await screen.findByRole('dialog', { description: /^Da Domanda,/ })).toBeTruthy()
  })

  it('parte con le scorciatoie salvate', async () => {
    const user = userEvent.setup()
    render(<App lang="it" settings={{ ...DEFAULT_SETTINGS, shortcuts: { palette: 'F8' } }} />)
    await user.keyboard('{F8}')
    expect(screen.getByRole('dialog', { name: 'Tutti i comandi' })).toBeTruthy()
    expect(screen.getByText('Tutti i comandi', { selector: 'h2' })).toBeTruthy()
  })
})

describe('tema, dimensione del testo e guida', () => {
  it('tema e dimensione valgono subito', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    await user.keyboard('{Control>},{/Control}')
    await user.click(screen.getByRole('tab', { name: 'Aspetto' }))
    await user.selectOptions(screen.getByLabelText('Tema'), 'dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(status()).toBe('Impostazione cambiata.')
    await user.selectOptions(screen.getByLabelText('Dimensione del testo'), 'larger')
    expect(document.documentElement.style.fontSize).toBe('150%')
    await user.selectOptions(screen.getByLabelText('Tema'), 'system')
    expect(document.documentElement.dataset.theme).toBeUndefined()
    await user.selectOptions(screen.getByLabelText('Dimensione del testo'), 'normal')
  })

  it('F1 apre la guida, che si legge e si chiude', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    await user.keyboard('{F1}')
    const guide = screen.getByRole('dialog', { name: 'Guida rapida' })
    // Una scheda per parte; il fuoco parte dalla prima.
    expect(within(guide).getAllByRole('tab').map((h) => h.textContent)).toEqual([
      'Come è fatta la finestra',
      'Costruire un agente',
      'Eseguire',
      'Modelli e servizi',
      'File e impostazioni',
    ])
    expect(document.activeElement).toBe(within(guide).getByRole('tab', { name: 'Come è fatta la finestra' }))
    expect(within(guide).getByRole('heading', { level: 3 }).textContent).toBe('Come è fatta la finestra')
    const results = await axe.run(guide, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations.map((v) => v.id)).toEqual([])
    fireEvent.click(within(guide).getByRole('button', { name: 'Chiudi' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('una finestra aperta dall’elenco dei comandi, chiudendosi, riporta il focus dov’era', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    act(() => screen.getAllByRole('treeitem')[1].focus())
    await user.keyboard('{Control>}{Shift>}p{/Shift}{/Control}')
    await user.keyboard('guida{Enter}')
    expect(screen.getByRole('dialog', { name: 'Guida rapida' })).toBeTruthy()
    await user.keyboard('{Escape}')
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Modello. consegna a: Risposta')
    await user.keyboard('{Control>}{Shift>}p{/Shift}{/Control}')
    await user.keyboard('impostazioni{Enter}{Escape}')
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Modello. consegna a: Risposta')
  })

  it('dopo aver annullato un’aggiunta il focus torna al modulo da cui si era partiti', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    act(() => screen.getAllByRole('treeitem')[1].focus())
    await user.keyboard('{Control>}{Shift>}a{/Shift}{/Control}')
    await user.keyboard('risp{Enter}')
    expect(status()).toBe('Modulo Risposta 2 aggiunto e collegato a Modello.')
    await user.keyboard('{Control>}z{/Control}')
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Modello. consegna a: Risposta')
  })
})
