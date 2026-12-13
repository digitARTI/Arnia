// Le automazioni dalla finestra del progetto (docs/tappa-3.md, 7.1): il menu e le scorciatoie aprono il pannello,
// "Nuova automazione" apre il modulo con il progetto aperto, "Ferma tutto" parla nel canale urgente,
// e un'approvazione nuova si annuncia una volta con il tasto per raggiungerla.
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../src/renderer/src/App'
import type { Services } from '../src/renderer/src/services'
import { DEFAULT_SETTINGS } from '../src/shared/settings'
import type { PendingItem } from '../src/renderer/src/automations/api'
import { fakeAutomations, type FakeState } from './fixtures/automazioni-finte'
import { fuoco, urgente } from './fixtures/pagina'

function setup(init: Partial<FakeState> = {}) {
  const { services: automations, state } = fakeAutomations(init)
  const menu: ((id: string) => void)[] = []
  const known: Partial<Services> = {
    recentProjects: async () => [],
    listProfiles: async () => [],
    listServers: async () => [],
    getDraft: async () => null,
    listModels: async () => ({ ok: true, models: [] }),
    onMenuCommand: (handler) => {
      menu.push(handler)
      return () => undefined
    },
    setDirty: () => {},
    setDraft: () => {},
    getSettings: async () => DEFAULT_SETTINGS,
    setSettings: async () => DEFAULT_SETTINGS,
    automations,
  }
  const services = new Proxy(known, {
    get: (target, key: string) => (key in target ? target[key as keyof Services] : async () => null),
  }) as Services
  render(<App lang="it" services={services} />)
  const command = (id: string) => act(() => menu.forEach((h) => h(id)))
  return { state, services: automations, command, user: userEvent.setup() }
}

const urgent = urgente
const polite = () => screen.getAllByRole('status').at(-1)?.textContent ?? ''

describe('automazioni dalla finestra del progetto', () => {
  it('Ctrl+Maiusc+U apre il pannello; la cronologia e le approvazioni dal menu', async () => {
    const { state, user, command } = setup()
    await user.keyboard('{Control>}{Shift>}u{/Shift}{/Control}')
    command('history')
    command('approvals')
    const opened = state.calls.filter((c) => c.name === 'openPanel').map((c) => c.args[0])
    expect(opened).toEqual([{ view: 'automations' }, { view: 'history' }, { view: 'pending' }])
  })

  it('"Nuova automazione" apre il modulo con il progetto aperto', async () => {
    const { command } = setup()
    command('newAutomation')
    expect(await screen.findByRole('dialog', { name: /^Nuova automazione da / })).toBeTruthy()
    expect(fuoco()).toBe(screen.getByRole('textbox', { name: 'Nome' }))
  })

  it('la finestra prende il fuoco nello stesso momento in cui compare, non un istante dopo', async () => {
    const { command } = setup()
    let atOpen: Element | null | undefined
    const observer = new MutationObserver(() => {
      if (atOpen === undefined && document.querySelector('[role=dialog]')) atOpen = document.activeElement
    })
    observer.observe(document.body, { childList: true, subtree: true })
    command('newAutomation')
    await screen.findByRole('dialog', { name: /^Nuova automazione da / })
    observer.disconnect()
    // Un tasto premuto appena la finestra si vede va già nel campo Nome.
    expect(atOpen).toBe(screen.getByRole('textbox', { name: 'Nome' }))
  })

  it('"Ferma tutto" dice quante esecuzioni ha fermato, nel canale urgente', async () => {
    const { command, state } = setup({ answers: { stopAll: { stopped: 2 } } })
    command('stopAll')
    await waitFor(() => expect(urgent()).toMatch(/^Fermate 2 esecuzioni\./))
    expect(state.calls.some((c) => c.name === 'stopAll')).toBe(true)
  })

  it('pausa e ripresa si dicono', async () => {
    const { command } = setup()
    command('pauseAutomations')
    await waitFor(() => expect(polite()).toBe('Automazioni in pausa.'))
  })

  const item = (over: Partial<PendingItem>): PendingItem => ({ id: 'q1', runId: 'r1', automationId: 'a1', site: 'm#review', kind: 'review', question: {}, createdAt: 0, expiresAt: null, ...over })

  it('la domanda di un’esecuzione a mano non si annuncia come approvazione: è già aperta nella finestra', async () => {
    const { state } = setup()
    await waitFor(() => expect(state.emit.count).toBeTruthy())
    state.pending = [item({ automationId: null, kind: 'input', site: 'm#input' })]
    act(() => state.emit.count?.(1))
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(polite()).not.toMatch(/approvazione/)
    // Poi arriva quella di un'automazione: questa sì.
    state.pending = [...state.pending, item({ id: 'q2' })]
    act(() => state.emit.count?.(2))
    await waitFor(() => expect(polite()).toBe('Un’approvazione aspetta. Ctrl+Maiusc+J apre la coda.'))
  })

  it('un’approvazione che aspettava già quando si apre il progetto non si annuncia come nuova', async () => {
    const { state } = setup({ pending: [item({ id: 'vecchia' })] })
    await waitFor(() => expect(state.emit.count).toBeTruthy())
    await waitFor(() => expect(state.calls.some((c) => c.name === 'listPending')).toBe(true))
    // Un'esecuzione a mano fa una domanda: il conteggio cambia, ma niente di nuovo arriva dalle automazioni.
    state.pending = [...state.pending, item({ id: 'domanda', automationId: null, kind: 'input' })]
    act(() => state.emit.count?.(2))
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(polite()).not.toMatch(/approvazion/)
  })

  it('una lettura della coda che non riesce non fa riannunciare le approvazioni già dette', async () => {
    const { state, services } = setup()
    await waitFor(() => expect(state.emit.count).toBeTruthy())
    const region = screen.getAllByRole('status').at(-1)!
    let times = 0
    const observer = new MutationObserver(() => {
      if (/approvazione aspetta/.test(region.textContent ?? '')) times++
    })
    observer.observe(region, { childList: true, subtree: true, characterData: true })
    state.pending = [item({})]
    act(() => state.emit.count?.(1))
    await waitFor(() => expect(times).toBe(1))
    const original = services.listPending
    services.listPending = async () => {
      throw new Error('motore occupato')
    }
    act(() => state.emit.count?.(1))
    await new Promise((resolve) => setTimeout(resolve, 60))
    services.listPending = original
    act(() => state.emit.count?.(1))
    await new Promise((resolve) => setTimeout(resolve, 100))
    observer.disconnect()
    expect(times).toBe(1)
  })

  it('una conferma in coda si conta una volta, anche se il motore la tiene anche fra le sue domande', async () => {
    const { state } = setup()
    await waitFor(() => expect(state.emit.count).toBeTruthy())
    state.pending = [item({ id: 'c1', kind: 'confirm' })]
    state.confirms = [{ id: 'c1', runId: 'r1', automationId: 'a1', kind: 'write', module: 'm', target: '/x', at: 0 }]
    act(() => state.emit.count?.(1))
    await waitFor(() => expect(polite()).toBe('Un’approvazione aspetta. Ctrl+Maiusc+J apre la coda.'))
  })

  it('un’approvazione nuova si annuncia una volta, con il tasto', async () => {
    const { state } = setup()
    await waitFor(() => expect(state.emit.count).toBeTruthy())
    state.pending = [item({})]
    act(() => state.emit.count?.(1))
    await waitFor(() => expect(polite()).toBe('Un’approvazione aspetta. Ctrl+Maiusc+J apre la coda.'))
    act(() => state.emit.count?.(0))
    expect(polite()).toBe('Un’approvazione aspetta. Ctrl+Maiusc+J apre la coda.')
  })
})
