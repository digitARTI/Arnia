// Le Proprietà con la scheda del modulo in cima, i suoi problemi subito sotto e i campi in più a richiesta.
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../src/renderer/src/App'
import type { ProfileInfo, Services } from '../src/renderer/src/services'
import { emptyProject } from '../src/renderer/src/util'
import { DEFAULT_SETTINGS, type Settings } from '../src/shared/settings'
import type { Project } from '../src/shared/project'

const profile = (id: string, local: boolean): ProfileInfo => ({ id, name: id, baseUrl: '', local, hasKey: !local, builtin: true })
function fake(start: Partial<Settings> = {}) {
  const known: Partial<Services> = {
    recentProjects: async () => [],
    listProfiles: async () => [profile('ollama', true), profile('openai', false)],
    listServers: async () => [],
    getDraft: async () => null,
    listModels: async () => ({ ok: true, models: ['llama3.2'] }),
    onMenuCommand: () => () => {},
    setDirty: () => {},
    setDraft: () => {},
    getSettings: async () => ({ ...DEFAULT_SETTINGS, ...start }),
    setSettings: async (patch) => ({ ...DEFAULT_SETTINGS, ...start, ...(patch as Partial<Settings>) }),
  }
  return new Proxy(known, { get: (target, key: string) => (key in target ? target[key as keyof Services] : async () => null) }) as Services
}
const link = (from: string, fromPort: string, to: string, toPort: string) => ({ from: { module: from, port: fromPort }, to: { module: to, port: toPort } })
const project: Project = {
  ...emptyProject('Scheda'),
  modules: [
    { id: 'domanda', type: 'input', name: 'Domanda', config: { question: '' } },
    { id: 'classifica', type: 'model', name: 'Classifica', config: { profile: 'ollama', model: 'llama3.2' } },
    { id: 'risposta', type: 'output', name: 'Risposta', config: { format: 'plain' } },
  ],
  connections: [link('domanda', 'text', 'classifica', 'prompt'), link('classifica', 'text', 'risposta', 'text')],
}
const props = () => screen.getByRole('region', { name: 'Proprietà' })
const select = (name: string) => act(() => screen.getAllByRole('treeitem').find((i) => i.getAttribute('aria-label')?.startsWith(`${name}.`))!.focus())
const card = () => props().querySelector<HTMLElement>('.module-card')!

describe('le Proprietà con la scheda', () => {
  it('in cima c’è la scheda del modulo, con il nome dato e i segni della configurazione', async () => {
    render(<App lang="it" initial={project} services={fake()} />)
    select('Classifica')
    expect(card().querySelector('.card-name')?.textContent).toBe('Classifica')
    expect(card().querySelector('.card-kind')?.textContent).toBe('Modello · Pensa')
    await waitFor(() => expect(within(card()).getAllByText('Resta sul computer').length).toBeGreaterThan(0))
    // La descrizione lunga del tipo non c'è più: la scheda dice lo stesso in tre righe.
    expect(props().textContent).not.toContain('Manda la richiesta e le istruzioni a un modello')
  })

  it('[RF 1] cambiando servizio il segno cambia subito', async () => {
    const user = userEvent.setup()
    render(<App lang="it" initial={project} services={fake()} />)
    select('Classifica')
    await waitFor(() => expect(within(card()).getAllByText('Resta sul computer').length).toBeGreaterThan(0))
    await user.selectOptions(within(props()).getByLabelText(/^Servizio/), 'openai')
    expect(within(card()).getAllByText('Usa internet o il computer').length).toBeGreaterThan(0)
    expect(within(card()).queryAllByText('Resta sul computer')).toEqual([])
  })

  it('i problemi del modulo sono subito sotto la scheda e portano al campo', async () => {
    const user = userEvent.setup()
    render(<App lang="it" initial={project} services={fake()} />)
    select('Domanda')
    const button = within(props()).getByRole('button', { name: /il campo Domanda da mostrare è vuoto/ })
    expect(button.closest('.module-problems')).toBeTruthy()
    await user.click(button)
    expect(document.activeElement?.getAttribute('data-field')).toBe('question')
  })

  it('in modalità semplice i campi in più si aprono e si chiudono, e restano aperti per quel modulo', async () => {
    const user = userEvent.setup()
    render(<App lang="it" initial={project} services={fake()} />)
    select('Classifica')
    const more = within(props()).getByRole('button', { name: 'Mostra le impostazioni avanzate' })
    expect(more.getAttribute('aria-expanded')).toBe('false')
    expect(within(props()).queryByLabelText(/Variabilità delle risposte/)).toBeNull()
    await user.click(more)
    expect(within(props()).getByLabelText(/Variabilità delle risposte/)).toBeTruthy()
    expect(within(props()).getByRole('button', { name: 'Nascondi le impostazioni avanzate' }).getAttribute('aria-expanded')).toBe('true')
    select('Domanda')
    select('Classifica')
    expect(within(props()).getByLabelText(/Variabilità delle risposte/)).toBeTruthy()
    await user.click(within(props()).getByRole('button', { name: 'Nascondi le impostazioni avanzate' }))
    expect(within(props()).queryByLabelText(/Variabilità delle risposte/)).toBeNull()
  })

  it('in modalità avanzata i campi partono aperti', () => {
    render(<App lang="it" initial={project} services={fake({ mode: 'advanced' })} settings={{ ...DEFAULT_SETTINGS, mode: 'advanced' }} />)
    select('Classifica')
    expect(within(props()).getByLabelText(/Variabilità delle risposte/)).toBeTruthy()
  })
})
