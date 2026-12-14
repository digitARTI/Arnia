import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../src/renderer/src/App'
import type { OpenedFile } from '../src/renderer/src/services'
import { motoreLocale } from './fixtures/motore-locale'
import { serializeProject } from '../src/shared/project'
import { DEFAULT_SETTINGS } from '../src/shared/settings'
import { templates } from '../src/shared/templates'

const status = () => {
  // Le notizie urgenti (un'esecuzione interrotta) hanno un canale loro; l'altro resta vuoto.
  const urgent = document.querySelector('[data-channel="urgent"]')?.textContent?.trim()
  return urgent || screen.getAllByRole('status').at(-1)!.textContent!.trim()
}
const labels = () => screen.getAllByRole('treeitem').map((i) => i.getAttribute('aria-label'))
const RECENT = '{Control>}{Shift>}o{/Shift}{/Control}'

function fake(recent: string[], open: (path: string) => OpenedFile | null) {
  return motoreLocale({
    openProject: async () => null,
    beginRun: async () => ({ ok: true, runId: 'esecuzione-1', projectId: 'p', dropped: [] }),
    endRun: () => {},
    recentProjects: async () => recent,
    openRecent: async (path) => open(path),
    saveProject: async () => null,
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
    setDraft: () => {},
    getSettings: async () => DEFAULT_SETTINGS,
    setSettings: async () => DEFAULT_SETTINGS,
    listProfiles: async () => [],
    saveProfile: async () => ({ ok: false, code: 'not-found' }),
    removeProfile: async () => {},
    listModels: async () => ({ ok: true, models: [] }),
    chat: async () => ({ text: '' }),
  })
}

describe('progetti recenti', () => {
  it('elenca file e cartella e apre quello scelto', async () => {
    const user = userEvent.setup()
    const text = serializeProject(templates('it')[2].project)
    const services = fake(['C:\\lavoro\\agenti\\traduzione.arnia.json', '/home/ada/riassunto.arnia.json'], (path) => ({ path, text }))
    render(<App lang="it" services={services} />)
    await user.keyboard(RECENT)
    const dialog = await screen.findByRole('dialog', { name: 'Progetti recenti' })
    expect(within(dialog).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'traduzione.arnia.json, nella cartella agenti',
      'riassunto.arnia.json, nella cartella ada',
    ])
    await user.keyboard('{Enter}')
    await waitFor(() => expect(status()).toBe('Progetto Traduzione aperto. 4 moduli, 1 problema.'))
    expect(document.title).toBe('Traduzione — Arnia')
  })

  it('dice se non ce ne sono o se il file non esiste più', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<App lang="it" services={fake([], () => null)} />)
    await user.keyboard(RECENT)
    await waitFor(() => expect(status()).toBe('Nessun progetto recente.'))
    expect(screen.queryByRole('dialog')).toBeNull()
    unmount()

    render(<App lang="it" services={fake(['C:\\x\\perso.arnia.json'], (path) => ({ path, text: null, missing: true }))} />)
    await user.keyboard(RECENT)
    await screen.findByRole('dialog', { name: 'Progetti recenti' })
    await user.keyboard('{Enter}')
    await waitFor(() => expect(status()).toBe('Il file perso.arnia.json non esiste più ed è stato tolto dai recenti.'))
    expect(document.title).toBe('Assistente — Arnia')
  })
})

describe('ricerca nella Libreria', () => {
  const library = () => screen.getByRole('region', { name: 'Moduli' })
  const options = () => within(library()).queryAllByRole('option').map((o) => o.querySelector('.option-name')?.textContent)

  it('F6 porta sull’elenco, non sul campo di ricerca', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    await user.keyboard('{Shift>}{F6}{/Shift}')
    expect(document.activeElement?.getAttribute('role')).toBe('option')
  })

  it('filtra, dice quanti risultati ci sono e aggiunge con Invio o dall’elenco', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    const search = within(library()).getByLabelText('Cerca un modulo')
    await user.click(search)
    await user.keyboard('sotto')
    // Prima il modulo che si chiama così, poi quelli che lo citano nella descrizione.
    expect(options()).toEqual(['Sotto-agente', 'Sposta file'])
    // Il conteggio arriva quando si smette di scrivere.
    await waitFor(() => expect(within(library()).getByRole('status').textContent).toBe('2 risultati'))
    await user.keyboard('{Enter}')
    expect(status()).toMatch(/^Modulo Sotto-agente aggiunto/)

    await user.click(search)
    await user.clear(search)
    await user.keyboard('zzz')
    expect(options()).toEqual([])
    await waitFor(() => expect(within(library()).getByRole('status').textContent).toBe('Nessun modulo trovato.'))
    await user.keyboard('{Escape}')
    // I tipi di modulo della Libreria, con Salva file, Sposta file e Salva bozza email (3.15), Ricordi e Salva nella memoria.
    expect(options()).toHaveLength(18)
    expect(within(library()).getByRole('status').textContent).toBe('')

    // Dalla ricerca all'aggiunta in quattro tasti: tre lettere, poi Freccia giù e Invio.
    await user.keyboard('ist{ArrowDown}')
    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Istruzioni\./)
    await user.keyboard('{Enter}')
    expect(status()).toMatch(/^Modulo Istruzioni 2 aggiunto/)
  })
})

describe('dettaglio degli annunci', () => {
  const withLevel = (verbosity: 'brief' | 'detailed') =>
    render(<App lang="it" settings={{ ...DEFAULT_SETTINGS, verbosity }} />)

  it('breve: voci e annunci ridotti all’essenziale', async () => {
    const user = userEvent.setup()
    withLevel('brief')
    expect(labels()).toEqual(['Domanda', 'Modello', 'Risposta', 'Istruzioni', 'consegna anche a Modello, già sopra'])
    act(() => screen.getAllByRole('treeitem')[1].focus())
    await user.keyboard('{Delete}')
    expect(status()).toBe('Eliminato Modello.')
    expect(labels()).toContain('Risposta. 1 problema')
  })

  it('dettagliato: ogni modulo dice anche la famiglia e il suo contenuto', () => {
    withLevel('detailed')
    expect(labels()[0]).toBe('Domanda, parte. Che cosa vuoi chiedere?. consegna a: Modello')
    expect(labels()[1]).toBe('Modello, pensa. llama3.2, ollama. consegna a: Risposta')
  })

  it('si cambia dalle Impostazioni e vale subito', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    await user.keyboard('{Control>},{/Control}')
    await user.click(screen.getByRole('tab', { name: 'Lettura e annunci' }))
    await user.selectOptions(screen.getByLabelText('Dettaglio degli annunci'), 'brief')
    expect(status()).toBe('Annunci brevi.')
    await user.keyboard('{Escape}')
    expect(labels()[0]).toBe('Domanda')
  })

  it('all’apertura il numero dei problemi è lo stesso della barra di stato, prezzi mancanti compresi', async () => {
    const user = userEvent.setup()
    const base = templates('it')[2].project
    const capped = {
      ...base,
      permissions: { ...base.permissions, maxCostUsd: 1 },
      modules: [
        { id: 'd', type: 'input', name: 'Domanda', config: { question: 'Che cosa?' } },
        { id: 'm', type: 'model', name: 'Modello', config: { profile: 'rete', model: 'x' } },
        { id: 'r', type: 'output', name: 'Risposta', config: { format: 'plain' } },
      ],
      connections: [
        { from: { module: 'd', port: 'text' }, to: { module: 'm', port: 'prompt' } },
        { from: { module: 'm', port: 'text' }, to: { module: 'r', port: 'text' } },
      ],
    }
    const text = serializeProject(capped)
    const services = { ...fake(['/p/prezzo.arnia.json'], (path) => ({ path, text })), listProfiles: async () => [{ id: 'rete', name: 'Rete', baseUrl: 'https://x', local: false, hasKey: true, builtin: false }] }
    render(<App lang="it" services={services} />)
    await new Promise((resolve) => setTimeout(resolve, 30))
    await user.keyboard(RECENT)
    await screen.findByRole('dialog', { name: 'Progetti recenti' })
    await user.keyboard('{Enter}')
    await waitFor(() => expect(status()).toBe('Progetto Traduzione aperto. 3 moduli, 1 problema.'))
    expect(screen.getByRole('group', { name: 'Barra di stato' }).textContent).toContain('1 problema')
  })
})
