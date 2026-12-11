// Un'impostazione cambiata in una finestra arriva alle altre (fonte U, "Limiti onesti"): il principale manda
// `settings:changed` a tutte le finestre aperte, e l'editor, il pannello e la sezione Automazioni si aggiornano.
import { act, render, screen } from '@testing-library/react'
import { App } from '../src/renderer/src/App'
import { AutomationSettings } from '../src/renderer/src/automations/AutomationSettings'
import { translator } from '../src/renderer/src/i18n'
import { Panel, type PanelServices } from '../src/renderer/src/panel/Panel'
import { bridgeServices, serverSeenOf } from '../src/renderer/src/services'
import { DEFAULT_SETTINGS, type Settings } from '../src/shared/settings'
import { fakeAutomations, NOW } from './fixtures/automazioni-finte'

/** Un ascoltatore finto di `settings:changed`: la prova lo chiama come farebbe il principale. */
function channel() {
  let handler: ((settings: Settings) => void) | null = null
  return {
    onSettingsChanged: (h: (settings: Settings) => void) => {
      handler = h
      return () => {
        handler = null
      }
    },
    send: (settings: Settings) => act(() => handler?.(settings)),
    listening: () => handler !== null,
  }
}

afterEach(() => {
  delete (globalThis as { arnia?: unknown }).arnia
  delete document.documentElement.dataset.theme
})

describe('impostazioni tra finestre', () => {
  it('il ponte passa solo impostazioni valide, già completate', () => {
    let listener: ((message: unknown) => void) | null = null
    ;(globalThis as { arnia?: unknown }).arnia = {
      chat: () => Promise.resolve({ ok: true }),
      onRunEvent: () => () => {},
      onRunAsk: () => () => {},
      onRunEnded: () => () => {},
      onSettingsChanged: (h: (message: unknown) => void) => {
        listener = h
        return () => {}
      },
    }
    const seen: Settings[] = []
    bridgeServices()!.onSettingsChanged!((s) => seen.push(s))
    listener!({ lang: 'en', theme: 'nonna' })
    listener!('rotto')
    expect(seen).toEqual([{ ...DEFAULT_SETTINGS, lang: 'en' }])
  })

  it('senza il canale il ponte non lo offre', () => {
    ;(globalThis as { arnia?: unknown }).arnia = { chat: () => Promise.resolve({ ok: true }), onRunEvent: () => () => {}, onRunAsk: () => () => {}, onRunEnded: () => () => {} }
    expect(bridgeServices()!.onSettingsChanged).toBeUndefined()
  })

  it('l’editor cambia lingua e tema quando cambiano nel pannello', () => {
    const fake = channel()
    const services = {
      setSettings: async () => DEFAULT_SETTINGS,
      setDirty: () => {},
      setDraft: () => {},
      onMenuCommand: () => () => {},
      listProfiles: async () => [],
      listServers: async () => [],
      listModels: async () => ({ ok: true as const, models: [] }),
      onSettingsChanged: fake.onSettingsChanged,
    }
    const view = render(<App lang="it" services={services as never} settings={{ ...DEFAULT_SETTINGS, lang: 'it' }} />)
    expect(screen.getByRole('region', { name: 'Struttura' })).toBeTruthy()
    fake.send({ ...DEFAULT_SETTINGS, lang: 'en', theme: 'dark' })
    expect(screen.getByRole('region', { name: 'Structure' })).toBeTruthy()
    expect(document.documentElement.dataset.theme).toBe('dark')
    view.unmount()
    expect(fake.listening()).toBe(false)
  })

  it('il pannello cambia lingua e tema quando cambiano nell’editor', () => {
    const fake = channel()
    const { services: automations } = fakeAutomations()
    const services: PanelServices = {
      automations,
      setSettings: async () => DEFAULT_SETTINGS,
      openProject: async () => null,
      openRecent: async () => null,
      onMenuCommand: () => () => undefined,
      onSettingsChanged: fake.onSettingsChanged,
    }
    render(<Panel lang="it" settings={DEFAULT_SETTINGS} services={services} now={() => NOW} timeZone="Europe/Rome" />)
    expect(screen.getByRole('heading', { level: 1, name: 'Automazioni' })).toBeTruthy()
    fake.send({ ...DEFAULT_SETTINGS, lang: 'en', theme: 'light' })
    expect(screen.getByRole('heading', { level: 1, name: 'Automations' })).toBeTruthy()
    expect(document.documentElement.dataset.theme).toBe('light')
  })

  it('la porta dei webhook si aggiorna se cambia altrove, ma non sotto le dita di chi la sta scrivendo', () => {
    const { services } = fakeAutomations()
    const props = { t: translator('it'), automations: services, onChange: () => {}, announce: () => {} }
    const view = render(<AutomationSettings {...props} settings={DEFAULT_SETTINGS} />)
    const porta = screen.getByRole('textbox', { name: 'Porta dei webhook' }) as HTMLInputElement
    view.rerender(<AutomationSettings {...props} settings={{ ...DEFAULT_SETTINGS, webhookPort: 48000 }} />)
    expect(porta.value).toBe('48000')
    act(() => porta.focus())
    view.rerender(<AutomationSettings {...props} settings={{ ...DEFAULT_SETTINGS, webhookPort: 49000 }} />)
    expect(porta.value).toBe('48000')
  })
})

describe('server letti durante un’esecuzione', () => {
  it('passa solo un messaggio con il progetto e un server con codice, nome e strumenti', () => {
    const server = { id: 's', name: 'S', kind: 'stdio', target: 'x', hasToken: false, tools: [{ name: 't', policy: 'ask' }] }
    expect(serverSeenOf({ projectId: 'p', server })).toEqual({ projectId: 'p', server })
    expect(serverSeenOf({ projectId: 'p', server: { ...server, tools: [1] } })).toBeNull()
    expect(serverSeenOf({ server })).toBeNull()
    expect(serverSeenOf('boh')).toBeNull()
  })
})
