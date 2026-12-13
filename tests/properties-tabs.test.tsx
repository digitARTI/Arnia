// Le Proprietà dei moduli grandi divise in schede, e i campi che compaiono solo quando servono.
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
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
const project = (maxCostUsd: number | null = null): Project => {
  const base = emptyProject('Schede')
  return {
    ...base,
    permissions: { ...base.permissions, maxCostUsd },
    modules: [
      { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Che cosa?' } },
      { id: 'classifica', type: 'model', name: 'Classifica', config: { profile: 'ollama', model: 'llama3.2' } },
      { id: 'agente', type: 'agent', name: 'Agente', config: { profile: 'openai', model: 'llama3.2' } },
      { id: 'condizione', type: 'condition', name: 'Condizione', config: { test: 'contains', value: 'sì' } },
    ],
    connections: [],
  }
}
const advanced: Settings = { ...DEFAULT_SETTINGS, mode: 'advanced' }
const props = () => screen.getByRole('region', { name: 'Proprietà' })
const select = (name: string) => act(() => screen.getAllByRole('treeitem').find((i) => i.getAttribute('aria-label')?.startsWith(`${name}.`))!.focus())
const tabNames = () => within(props()).queryAllByRole('tab').map((t) => t.textContent)
const chosen = () => within(props()).getAllByRole('tab').find((t) => t.getAttribute('aria-selected') === 'true')?.textContent
const said = () => screen.getAllByRole('status').map((s) => s.textContent).join(' ')
const open = async (settings = advanced, maxCostUsd: number | null = null) => {
  const user = userEvent.setup()
  render(<App lang="it" initial={project(maxCostUsd)} services={fake(settings)} settings={settings} />)
  await new Promise((resolve) => setTimeout(resolve, 30))
  return user
}

describe('le Proprietà a schede', () => {
  it('un Agente in rete ha quattro schede; un Modello sul computer non ha i prezzi', async () => {
    const user = await open()
    select('Agente')
    expect(tabNames()).toEqual(['Modello', 'Cosa può usare', 'Costi e riserva', 'Se non riesce'])
    expect(within(props()).getByRole('tablist').getAttribute('aria-orientation')).toBe('horizontal')
    select('Classifica')
    expect(tabNames()).toEqual(['Modello', 'Costi e riserva', 'Se non riesce'])
    await user.click(within(props()).getByRole('tab', { name: 'Costi e riserva' }))
    expect(within(props()).queryByLabelText(/^Prezzo del testo inviato/)).toBeNull()
    expect(within(props()).getByLabelText(/^Servizio di riserva/)).toBeTruthy()
  })

  it('in modalità semplice un Modello è una colonna, con il pulsante delle impostazioni avanzate', async () => {
    const user = await open(DEFAULT_SETTINGS)
    select('Classifica')
    expect(tabNames()).toEqual([])
    const more = within(props()).getByRole('button', { name: 'Mostra le impostazioni avanzate' })
    expect(more.getAttribute('aria-expanded')).toBe('false')
    await user.click(more)
    expect(tabNames()).toEqual(['Modello', 'Costi e riserva', 'Se non riesce'])
    expect(within(props()).getByRole('button', { name: 'Nascondi le impostazioni avanzate' })).toBeTruthy()
  })

  it('la scheda scelta resta passando a un modulo che la ha, altrimenti si apre la prima', async () => {
    const user = await open()
    select('Agente')
    await user.click(within(props()).getByRole('tab', { name: 'Costi e riserva' }))
    select('Classifica')
    expect(chosen()).toBe('Costi e riserva')
    select('Agente')
    await user.click(within(props()).getByRole('tab', { name: 'Cosa può usare' }))
    select('Classifica')
    expect(chosen()).toBe('Modello')
    expect(document.activeElement).not.toBe(document.body)
  })

  it('un problema in un’altra scheda si legge sul suo nome, e il suo pulsante la apre e porta al campo', async () => {
    const user = await open(advanced, 1)
    select('Agente')
    await waitFor(() => expect(tabNames()).toContain('Costi e riserva, 1 problema'))
    expect(chosen()).toBe('Modello')
    await user.click(within(props()).getByRole('button', { name: /limite di spesa/ }))
    await waitFor(() => expect(document.activeElement?.getAttribute('data-field')).toBe('priceIn'))
    expect(chosen()).toBe('Costi e riserva, 1 problema')
  })

  it('in modalità semplice un problema su un campo avanzato mostra le impostazioni avanzate', async () => {
    await open(DEFAULT_SETTINGS, 1)
    select('Agente')
    await waitFor(() => expect(tabNames()).toContain('Costi e riserva, 1 problema'))
  })

  it('in modalità semplice, scrivere il prezzo che mancava non chiude le impostazioni avanzate né perde il fuoco', async () => {
    const user = await open(DEFAULT_SETTINGS, 1)
    select('Agente')
    await user.click(within(props()).getByRole('tab', { name: 'Costi e riserva, 1 problema' }))
    const price = within(props()).getByLabelText(/^Prezzo del testo inviato/)
    await user.click(price)
    await user.type(price, '3')
    expect(within(props()).getByLabelText(/^Prezzo del testo ricevuto/)).toBeTruthy()
    expect(document.activeElement).toBe(within(props()).getByLabelText(/^Prezzo del testo inviato/))
    // Ora che non c'è più il problema, il pulsante chiude davvero.
    await user.click(within(props()).getByRole('button', { name: 'Nascondi le impostazioni avanzate' }))
    expect(within(props()).queryByLabelText(/^Prezzo del testo ricevuto/)).toBeNull()
    expect(document.activeElement).not.toBe(document.body)
  })

  it('finché c’è un problema su un campo avanzato, non c’è un pulsante che finge di nasconderle', async () => {
    await open(DEFAULT_SETTINGS, 1)
    select('Agente')
    await waitFor(() => expect(tabNames()).toContain('Costi e riserva, 1 problema'))
    expect(within(props()).queryByRole('button', { name: 'Nascondi le impostazioni avanzate' })).toBeNull()
  })

  it('il messaggio del prezzo mancante dice in quale scheda scriverlo', async () => {
    await open(DEFAULT_SETTINGS, 1)
    select('Agente')
    await waitFor(() => expect(within(props()).getByRole('button', { name: /Scrivi il prezzo nella scheda Costi e riserva/ })).toBeTruthy())
  })

  it('scegliere un servizio di riserva fa comparire i suoi campi, lo dice, e il fuoco resta sulla scelta', async () => {
    const user = await open()
    select('Classifica')
    await user.click(within(props()).getByRole('tab', { name: 'Costi e riserva' }))
    const backup = within(props()).getByLabelText(/^Servizio di riserva/)
    await user.selectOptions(backup, 'openai')
    expect(within(props()).getByLabelText(/^Modello di riserva/)).toBeTruthy()
    expect(within(props()).getByLabelText(/^Prezzo della riserva per il testo inviato/)).toBeTruthy()
    await waitFor(() => expect(said()).toContain('Compaiono: Modello di riserva, Prezzo della riserva per il testo inviato'))
    expect(document.activeElement).toBe(backup)
  })

  it('Condizione: scegliere "è vuoto" toglie le parole e lo dice', async () => {
    const user = await open()
    select('Condizione')
    expect(tabNames()).toEqual([])
    await user.selectOptions(within(props()).getByLabelText(/^Il testo/), 'empty')
    expect(within(props()).queryByLabelText(/^Parole/)).toBeNull()
    await waitFor(() => expect(said()).toContain('Non servono più: Parole.'))
  })

  it('andare a un problema di un modulo senza schede non cambia la scheda scelta per gli altri', async () => {
    const user = await open()
    select('Agente')
    await user.click(within(props()).getByRole('tab', { name: 'Cosa può usare' }))
    select('Condizione')
    await user.clear(within(props()).getByLabelText(/^Parole/))
    await user.click(await within(props()).findByRole('button', { name: /Parole/ }))
    select('Agente')
    expect(chosen()).toBe('Cosa può usare')
  })

  it('senza server MCP c’è il pulsante per aggiungerne uno', async () => {
    const user = await open()
    select('Agente')
    await user.click(within(props()).getByRole('tab', { name: 'Cosa può usare' }))
    expect(within(props()).queryByRole('group', { name: 'Server MCP' })).toBeNull()
    await user.click(within(props()).getByRole('button', { name: 'Aggiungi un server…' }))
    expect(await screen.findByRole('dialog', { name: 'Server MCP' })).toBeTruthy()
  })

  it('l’Agente mostra la cartella solo quando legge o scrive file', async () => {
    const user = await open()
    select('Agente')
    await user.click(within(props()).getByRole('tab', { name: 'Cosa può usare' }))
    expect(within(props()).queryByLabelText(/^Cartella di lavoro/)).toBeNull()
    await user.click(within(props()).getByLabelText(/^Può leggere i file/))
    expect(within(props()).getByLabelText(/^Cartella di lavoro/)).toBeTruthy()
  })

  it('le schede non hanno violazioni di accessibilità', async () => {
    await open()
    select('Agente')
    const result = await axe.run(props(), { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } })
    expect(result.violations).toEqual([])
  })
})
