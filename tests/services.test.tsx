import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkUrl, ProfileStore, type SystemCrypto } from '../src/main/profiles'
import { App } from '../src/renderer/src/App'
import { DEFAULT_SETTINGS } from '../src/shared/settings'
import type { ProfileInfo } from '../src/renderer/src/services'
import { motoreLocale } from './fixtures/motore-locale'
import type { ModelCall } from '../src/shared/engine'

// Una cifratura finta ma riconoscibile: se la chiave comparisse in chiaro nel file, la prova lo vedrebbe.
const crypto: SystemCrypto = {
  available: () => true,
  encrypt: (text) => Buffer.from(`cifrato:${text}`).toString('base64'),
  decrypt: (data) => {
    const text = Buffer.from(data, 'base64').toString()
    if (!text.startsWith('cifrato:')) throw new Error('non decifrabile')
    return text.slice('cifrato:'.length)
  },
}

describe('archivio dei servizi', () => {
  let dir: string
  let file: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'arnia-'))
    file = join(dir, 'sub', 'services.json')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('parte con i soli programmi sul computer', () => {
    const store = new ProfileStore(file, crypto, 'it')
    expect(store.list().map((p) => [p.id, p.local, p.builtin])).toEqual([
      ['ollama', true, true],
      ['lmstudio', true, true],
    ])
    expect(store.resolve('ollama')).toEqual({ baseUrl: 'http://localhost:11434/v1' })
    expect(store.resolve('boh')).toBeNull()
  })

  it('salva un servizio a chiave senza mai scrivere la chiave in chiaro', () => {
    const store = new ProfileStore(file, crypto, 'it')
    const saved = store.save({ name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1/', key: ' sk-segreta ' })
    expect(saved).toEqual({
      ok: true,
      profile: { id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', local: false, hasKey: true, builtin: false },
    })
    expect(readFileSync(file, 'utf8')).not.toContain('sk-segreta')
    expect(JSON.stringify(store.list())).not.toContain('sk-segreta')
    // Un secondo archivio sullo stesso file ritrova servizio e chiave.
    expect(new ProfileStore(file, crypto, 'en').resolve('openrouter')).toEqual({
      baseUrl: 'https://openrouter.ai/api/v1',
      apiKey: 'sk-segreta',
    })
  })

  it('cambia la chiave, dà identificativi distinti e rimuove', () => {
    const store = new ProfileStore(file, crypto, 'it')
    store.save({ name: 'Mio servizio', baseUrl: 'https://a.example/v1', key: 'uno' })
    const second = store.save({ name: 'Mio servizio', baseUrl: 'https://b.example/v1' })
    expect(second).toMatchObject({ ok: true, profile: { id: 'mio-servizio-2', hasKey: false } })
    expect(store.save({ id: 'mio-servizio', key: 'due' })).toMatchObject({ ok: true, profile: { name: 'Mio servizio' } })
    expect(store.resolve('mio-servizio')?.apiKey).toBe('due')
    store.remove('mio-servizio')
    expect(store.resolve('mio-servizio')).toBeNull()
    expect(store.list()).toHaveLength(3)
    store.remove('ollama')
    expect(store.resolve('ollama')).not.toBeNull()
  })

  it('rifiuta indirizzi non sicuri, nomi vuoti e servizi inesistenti', () => {
    const store = new ProfileStore(file, crypto, 'it')
    expect(store.save({ name: 'X', baseUrl: 'http://esempio.it/v1', key: 'k' })).toEqual({ ok: false, code: 'bad-url' })
    expect(store.save({ name: ' ', baseUrl: 'https://esempio.it/v1' })).toEqual({ ok: false, code: 'bad-name' })
    expect(store.save({ id: 'manca', key: 'k' })).toEqual({ ok: false, code: 'not-found' })
    expect(store.list()).toHaveLength(2)
  })

  it('non salva la chiave se il sistema non può cifrarla', () => {
    const store = new ProfileStore(file, { ...crypto, available: () => false }, 'it')
    expect(store.save({ name: 'X', baseUrl: 'https://esempio.it/v1', key: 'k' })).toEqual({ ok: false, code: 'no-keychain' })
    expect(store.list()).toHaveLength(2)
  })

  it('controlla gli indirizzi', () => {
    expect(checkUrl('https://api.openai.com/v1/')).toBe('https://api.openai.com/v1')
    expect(checkUrl('http://localhost:8080/v1')).toBe('http://localhost:8080/v1')
    expect(checkUrl('http://192.168.1.5/v1')).toBeNull()
    expect(checkUrl('https://utente:segreto@esempio.it/v1')).toBeNull()
    expect(checkUrl('https://esempio.it/v1?chiave=x')).toBeNull()
    expect(checkUrl('file:///c:/x')).toBeNull()
    expect(checkUrl('non un indirizzo')).toBeNull()
  })
})

const status = () => {
  // Le notizie urgenti (un'esecuzione interrotta) hanno un canale loro; l'altro resta vuoto.
  const urgent = document.querySelector('[data-channel="urgent"]')?.textContent?.trim()
  return urgent || screen.getAllByRole('status').at(-1)!.textContent!.trim()
}

function fake() {
  const profiles: ProfileInfo[] = [
    { id: 'ollama', name: 'Ollama, sul computer', baseUrl: 'http://localhost:11434/v1', local: true, hasKey: false, builtin: true },
  ]
  const state = { saved: [] as unknown[], calls: [] as ModelCall[], menu: null as ((id: string) => void) | null }
  const services = motoreLocale({
    openProject: async () => null,
    beginRun: async () => ({ ok: true, runId: 'esecuzione-1', projectId: 'p', dropped: [] }),
    endRun: () => {},
    recentProjects: async () => [],
    openRecent: async () => null,
    saveProject: async () => null,
    confirmDiscard: async () => 'discard',
    setDirty: () => {},
    closeWindow: () => {},
    onMenuCommand: (handler) => {
      state.menu = handler
      return () => {}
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
    listProfiles: async () => [...profiles],
    saveProfile: async (input) => {
      state.saved.push(input)
      if (!input.baseUrl?.startsWith('https://') && !input.id) return { ok: false, code: 'bad-url' }
      const existing = profiles.find((p) => p.id === input.id)
      const profile = existing ?? { id: 'nuovo', name: input.name!, baseUrl: input.baseUrl!, local: false, hasKey: false, builtin: false }
      profile.hasKey = profile.hasKey || !!input.key
      if (!existing) profiles.push(profile)
      return { ok: true, profile }
    },
    removeProfile: async (id) => {
      profiles.splice(profiles.findIndex((p) => p.id === id), 1)
    },
    listModels: async (id) =>
      id === 'nuovo' ? { ok: true, models: ['grande', 'piccolo'] } : { ok: true, models: ['llama3.2'] },
    chat: async (call) => {
      state.calls.push(call)
      return { text: 'Fatto' }
    },
  })
  return { services, state }
}

describe('gestire i servizi AI dalla tastiera', () => {
  it('aggiunge un servizio a chiave, lo prova, lo usa in un agente e avvisa che i dati escono', async () => {
    const user = userEvent.setup()
    const { services, state } = fake()
    render(<App lang="it" services={services} />)
    act(() => state.menu!('services'))

    const list = await screen.findByRole('dialog', { name: 'Servizi AI' })
    await waitFor(() =>
      expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual([
        'Ollama, sul computer. Sul computer',
        'Aggiungi un servizio a chiave',
      ]),
    )
    await user.keyboard('{End}{Enter}')
    const presets = screen.getByRole('dialog', { name: 'Quale servizio vuoi aggiungere?' })
    expect(within(presets).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'OpenAI',
      'Anthropic',
      'Google Gemini',
      'OpenRouter',
      'Altro servizio compatibile',
    ])
    await user.keyboard('{End}{Enter}')

    const form = screen.getByRole('dialog', { name: 'Aggiungi Altro servizio compatibile' })
    const key = within(form).getByLabelText<HTMLInputElement>('Chiave')
    expect(key.type).toBe('password')
    expect(document.activeElement).toBe(within(form).getByLabelText('Nome'))
    await user.keyboard('Mio servizio{Tab}http://esempio.it/v1{Tab}sk-prova{Enter}')
    await waitFor(() => expect(status()).toMatch(/^Indirizzo non valido/))
    expect(screen.getByRole('dialog', { name: 'Aggiungi Altro servizio compatibile' })).toBeTruthy()

    const url = within(form).getByLabelText('Indirizzo')
    await user.clear(url)
    await user.type(url, 'https://esempio.it/v1{Enter}')
    await waitFor(() => expect(status()).toBe('Mio servizio risponde: 2 modelli disponibili.'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(state.saved.at(-1)).toEqual({ name: 'Mio servizio', baseUrl: 'https://esempio.it/v1', key: 'sk-prova' })
    // La chiave è passata al sistema e non resta da nessuna parte nella pagina.
    expect(document.body.innerHTML).not.toContain('sk-prova')

    act(() => screen.getAllByRole('treeitem')[1].focus())
    const service = screen.getByLabelText<HTMLSelectElement>('Servizio (obbligatorio)')
    await waitFor(() => expect([...service.options].map((o) => o.textContent)).toContain('Mio servizio'))
    await user.selectOptions(service, 'nuovo')
    const model = screen.getByLabelText<HTMLSelectElement>('Modello (obbligatorio)')
    await waitFor(() => expect([...model.options].map((o) => o.value)).toContain('grande'))
    await user.selectOptions(model, 'grande')
    expect(screen.getAllByRole('treeitem')[1].getAttribute('aria-label')).toBe(
      'Modello. consegna a: Risposta. I dati escono dal computer',
    )

    await user.keyboard('{F5}')
    await screen.findByRole('dialog', { description: /^Da Domanda,/ })
    await user.keyboard('Ciao{Enter}')
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Risposta: Fatto'))
    expect(state.calls[0]).toMatchObject({ profile: 'nuovo', model: 'grande' })
    expect(within(screen.getByRole('region', { name: 'Registro' })).getByText(
      'Modello sta rispondendo. I dati vanno a Mio servizio.',
    )).toBeTruthy()
  })

  it('un servizio noto non mostra l’indirizzo, che resta quello giusto; si può cambiare a richiesta', async () => {
    const user = userEvent.setup()
    const { services, state } = fake()
    render(<App lang="it" services={services} />)
    act(() => state.menu!('services'))
    const list = await screen.findByRole('dialog', { name: 'Servizi AI' })
    await waitFor(() => expect(within(list).getAllByRole('option')).toHaveLength(2))
    await user.keyboard('{End}{Enter}')
    await user.keyboard('{Home}{Enter}')
    const form = screen.getByRole('dialog', { name: 'Aggiungi OpenAI' })
    expect(within(form).queryByLabelText('Indirizzo')).toBeNull()
    const other = within(form).getByRole('button', { name: 'Usa un indirizzo diverso…', description: 'Ora: https://api.openai.com/v1' })
    await user.click(other)
    const url = within(form).getByLabelText<HTMLInputElement>('Indirizzo')
    expect(url.value).toBe('https://api.openai.com/v1')
    expect(document.activeElement).toBe(url)
    expect(within(form).queryByRole('button', { name: 'Usa un indirizzo diverso…' })).toBeNull()
    await user.type(within(form).getByLabelText('Chiave'), 'sk-prova{Enter}')
    await waitFor(() => expect(state.saved.at(-1)).toEqual({ name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', key: 'sk-prova' }))
  })

  it('cambia la chiave e rimuove un servizio, ma non quelli predefiniti', async () => {
    const user = userEvent.setup()
    const { services, state } = fake()
    await services.saveProfile({ name: 'Mio servizio', baseUrl: 'https://esempio.it/v1' })
    render(<App lang="it" services={services} />)

    act(() => state.menu!('services'))
    const list = await screen.findByRole('dialog', { name: 'Servizi AI' })
    await waitFor(() =>
      expect(within(list).getAllByRole('option')[1].textContent).toBe('Mio servizio. Servizio a chiave, senza chiave'),
    )
    await user.keyboard('{Enter}')
    const local = screen.getByRole('dialog', { name: 'Servizio Ollama, sul computer' })
    expect(within(local).getAllByRole('option').map((o) => o.textContent)).toEqual(['Prova la connessione'])
    await user.keyboard('{Enter}')
    await waitFor(() => expect(status()).toBe('Ollama, sul computer risponde: 1 modello disponibile.'))

    act(() => state.menu!('services'))
    await screen.findByRole('dialog', { name: 'Servizi AI' })
    await user.keyboard('{ArrowDown}{Enter}{ArrowDown}{Enter}')
    await user.keyboard('sk-nuova{Enter}')
    await waitFor(() => expect(state.saved.at(-1)).toEqual({ id: 'nuovo', key: 'sk-nuova' }))
    await waitFor(() => expect(status()).toBe('Mio servizio risponde: 2 modelli disponibili.'))

    act(() => state.menu!('services'))
    const again = await screen.findByRole('dialog', { name: 'Servizi AI' })
    await waitFor(() =>
      expect(within(again).getAllByRole('option')[1].textContent).toBe('Mio servizio. Servizio a chiave, chiave salvata'),
    )
    await user.keyboard('{ArrowDown}{Enter}{End}{Enter}')
    expect(screen.getByRole('dialog', { name: 'Rimuovere Mio servizio?' })).toBeTruthy()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(status()).toBe('Servizio Mio servizio rimosso.'))
    expect(await services.listProfiles()).toHaveLength(1)
  })
})
