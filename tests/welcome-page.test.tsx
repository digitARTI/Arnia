import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { serializeProject } from '../src/shared/project'
import { DEFAULT_SETTINGS, type Settings } from '../src/shared/settings'
import { translator } from '../src/renderer/src/i18n'
import { WelcomePage } from '../src/renderer/src/pages/WelcomePage'
import type { OpenedFile, Services } from '../src/renderer/src/services'
import { initialProject } from '../src/renderer/src/util'
import { fakeShellServices } from './fixtures/shell-services'

function setup(extra: Partial<Services> = {}, files: Record<string, string> = {}, again = false) {
  const fake = fakeShellServices({ onboarded: again }, files, extra)
  const done: (OpenedFile | null)[] = []
  const announced: string[] = []
  const changed: Partial<Settings>[] = []
  function Host() {
    const [settings, setSettings] = useState<Settings>({ ...DEFAULT_SETTINGS, lang: 'it', onboarded: again })
    const lang = settings.lang === 'system' ? 'it' : settings.lang
    return (
      <WelcomePage
        t={translator(lang)}
        lang={lang}
        settings={settings}
        services={fake.services}
        announce={(text) => announced.push(text)}
        onChange={(patch) => {
          changed.push(patch)
          setSettings((s) => ({ ...s, ...patch }))
        }}
        onDone={(opened) => done.push(opened)}
        again={again}
      />
    )
  }
  render(<Host />)
  return { ...fake, done, announced, changed }
}

const title = () => screen.getByRole('heading', { level: 1 })
const next = async (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: /^(Avanti|Next)$/ }))

describe('la configurazione guidata', () => {
  it('passo 1: la lingua si applica subito; il titolo dice il passo', async () => {
    const user = userEvent.setup()
    const { changed } = setup()
    expect(title().textContent).toBe('Benvenuto in Arnia, passo 1 di 6')
    await user.click(screen.getByRole('radio', { name: 'English' }))
    expect(changed).toContainEqual({ lang: 'en' })
    expect(title().textContent).toBe('Welcome to Arnia, step 1 of 6')
    expect(screen.getByRole('button', { name: 'Next' })).toBeTruthy()
  })

  it('Avanti e Indietro portano il focus sul titolo, che lo screen reader legge una volta sola', async () => {
    const user = userEvent.setup()
    const { announced } = setup()
    await next(user)
    await waitFor(() => expect(document.activeElement).toBe(title()))
    expect(title().textContent).toBe('Come vuoi usare Arnia?, passo 2 di 6')
    // Il titolo a fuoco si legge già: un annuncio uguale lo farebbe ripetere.
    expect(announced).not.toContain('Come vuoi usare Arnia?, passo 2 di 6')
    await user.click(screen.getByRole('button', { name: 'Indietro' }))
    await waitFor(() => expect(document.activeElement).toBe(title()))
    expect(announced).not.toContain('Benvenuto in Arnia, passo 1 di 6')
    expect(screen.queryByRole('button', { name: 'Indietro' })).toBeNull()
  })

  it('passo 2: con uno screen reader acceso propone l’esperienza essenziale e lo dice', async () => {
    const user = userEvent.setup()
    const { changed } = setup({ screenReader: async () => true })
    await next(user)
    expect(await screen.findByText(/Ho visto che usi uno screen reader/)).toBeTruthy()
    const essential = screen.getByRole('radio', { name: /^Essenziale/ }) as HTMLInputElement
    expect(essential.checked).toBe(true)
    expect(changed).toContainEqual({ ui: 'essential' })
  })

  it('passo 2: senza segnale dello screen reader nessuna scelta è proposta', async () => {
    const user = userEvent.setup()
    setup({ screenReader: async () => null })
    await next(user)
    await screen.findByRole('radio', { name: /^Visiva/ })
    expect(screen.queryByText(/Ho visto che usi uno screen reader/)).toBeNull()
    for (const r of screen.getAllByRole('radio')) expect((r as HTMLInputElement).checked).toBe(false)
  })

  it('passo 3: tema e testo si applicano subito', async () => {
    const user = userEvent.setup()
    const { changed } = setup()
    await next(user)
    await next(user)
    await user.click(screen.getByRole('radio', { name: 'Scuro' }))
    await user.click(screen.getByRole('radio', { name: 'Molto grande' }))
    expect(changed).toEqual(expect.arrayContaining([{ theme: 'dark' }, { textSize: 'larger' }]))
  })

  it('passo 4: con Ollama sul computer lo dice, con quanti modelli', async () => {
    const user = userEvent.setup()
    setup({ listModels: async () => ({ ok: true, models: ['llama3.2', 'qwen'] }) })
    for (let i = 0; i < 3; i++) await next(user)
    expect(await screen.findByText('Ollama è sul tuo computer, con 2 modelli. Arnia userà quello: i testi restano qui.')).toBeTruthy()
  })

  it('passo 4: senza Ollama offre la chiave di un servizio online, la salva e la prova', async () => {
    const user = userEvent.setup()
    const saved: unknown[] = []
    const { announced } = setup({
      listModels: async (id: string) => (id === 'ollama' ? { ok: false, code: 'unreachable' } : { ok: true, models: ['grande'] }),
      saveProfile: async (input: unknown) => (saved.push(input), { ok: true, profile: { id: 'openai', name: 'OpenAI', baseUrl: '', local: false, hasKey: true, builtin: false } }),
    } as unknown as Partial<Services>)
    for (let i = 0; i < 3; i++) await next(user)
    await user.click(await screen.findByRole('radio', { name: /^Un servizio online con una chiave/ }))
    await user.selectOptions(screen.getByRole('combobox', { name: 'Servizio' }), 'OpenAI')
    await user.type(screen.getByLabelText(/^Chiave/), 'sk-prova')
    await user.click(screen.getByRole('button', { name: 'Salva e prova' }))
    await waitFor(() => expect(saved).toEqual([{ name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', key: 'sk-prova' }]))
    await waitFor(() => expect(announced.at(-1)).toMatch(/OpenAI/))
    expect(screen.getByRole('radio', { name: /^Lo faccio dopo/ })).toBeTruthy()
  })

  it('passo 5: come è fatto un progetto, le sei famiglie in un elenco', async () => {
    const user = userEvent.setup()
    setup()
    for (let i = 0; i < 4; i++) await next(user)
    expect(title().textContent).toBe('Come è fatto un progetto, passo 5 di 6')
    const list = screen.getByRole('list', { name: 'Le famiglie dei moduli' })
    const items = within(list).getAllByRole('listitem').map((li) => li.textContent)
    expect(items).toHaveLength(6)
    expect(items[0]).toBe('Parte: da dove comincia: una domanda, un orario, un file')
    expect(items[5]).toBe('Componi e riusa: unisce testi, riusa altri progetti')
    await user.click(screen.getByRole('button', { name: 'Salta questo passo' }))
    expect(title().textContent).toBe('Il primo progetto, passo 6 di 6')
  })

  it('Salta la configurazione: segna fatta e va avanti senza progetto', async () => {
    const user = userEvent.setup()
    const { changed, done } = setup()
    await user.click(screen.getByRole('button', { name: 'Salta la configurazione' }))
    expect(changed).toContainEqual({ onboarded: true })
    expect(done).toEqual([null])
  })

  it('passo 6: l’esempio è proposto; Inizia lo crea nella cartella e lo apre', async () => {
    const user = userEvent.setup()
    const { done, files, changed } = setup()
    for (let i = 0; i < 5; i++) await next(user)
    expect((screen.getByRole('radio', { name: /^Apri l’esempio guidato/ }) as HTMLInputElement).checked).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Inizia' }))
    await waitFor(() => expect(done).toHaveLength(1))
    expect(JSON.parse(done[0]?.text ?? '{}').template).toBe('assistente')
    // Un id nuovo: i permessi dati a un esempio non valgono per un altro.
    expect(JSON.parse(done[0]?.text ?? '{}').id).toMatch(/^p-/)
    expect(Object.keys(files)).toEqual(['assistente.arnia.json'])
    expect(changed).toContainEqual({ onboarded: true })
  })

  it('passo 6: un doppio clic su Inizia crea un progetto solo', async () => {
    const user = userEvent.setup()
    const { done, files } = setup({}, {})
    for (let i = 0; i < 5; i++) await next(user)
    await user.click(screen.getByRole('radio', { name: /^Comincia da un progetto vuoto/ }))
    await user.dblClick(screen.getByRole('button', { name: 'Inizia' }))
    await waitFor(() => expect(done).toHaveLength(1))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(Object.keys(files)).toHaveLength(1)
    expect(done).toHaveLength(1)
  })

  it('passo 6: se l’esempio c’è già nella cartella riapre quello, senza un’altra copia', async () => {
    const user = userEvent.setup()
    const files = { 'assistente.arnia.json': serializeProject({ ...initialProject(), id: 'p-esempio00001' }) }
    const { done } = setup({}, files)
    for (let i = 0; i < 5; i++) await next(user)
    await user.click(screen.getByRole('button', { name: 'Inizia' }))
    await waitFor(() => expect(done).toHaveLength(1))
    expect(JSON.parse(done[0]?.text ?? '{}').id).toBe('p-esempio00001')
    expect(Object.keys(files)).toEqual(['assistente.arnia.json'])
  })

  it('passo 6: da un modello, scelto nell’elenco', async () => {
    const user = userEvent.setup()
    const { done } = setup()
    for (let i = 0; i < 5; i++) await next(user)
    await user.click(screen.getByRole('radio', { name: /^Parti da un modello/ }))
    const modelli = screen.getByRole('radiogroup', { name: 'Quale modello?' })
    await user.click(within(modelli).getByRole('radio', { name: /^Riassunto di un testo/ }))
    await user.click(screen.getByRole('button', { name: 'Inizia' }))
    await waitFor(() => expect(done).toHaveLength(1))
    expect(JSON.parse(done[0]?.text ?? '{}').template).toBe('riassunto')
  })

  it('riaperta dal menu Aiuto, l’ultimo passo torna ai progetti senza crearne', async () => {
    const user = userEvent.setup()
    const { done, files } = setup({}, {}, true)
    for (let i = 0; i < 5; i++) await next(user)
    await user.click(screen.getByRole('button', { name: 'Torna ai progetti' }))
    expect(done).toEqual([null])
    expect(Object.keys(files)).toEqual([])
  })
})
