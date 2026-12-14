// L'avviso del codice nuovo all'apertura: detto dall'annunciatore, scritto nel Registro, e il progetto ha modifiche.
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../src/renderer/src/App'
import type { OpenedFile } from '../src/renderer/src/services'
import { motoreLocale } from './fixtures/motore-locale'
import { serializeProject } from '../src/shared/project'
import { DEFAULT_SETTINGS } from '../src/shared/settings'
import { templates } from '../src/shared/templates'

const status = () => screen.getAllByRole('status').at(-1)!.textContent!.trim()
const RECENT = '{Control>}{Shift>}o{/Shift}{/Control}'

function fake(opened: OpenedFile, dirty: (string | null)[]) {
  return motoreLocale({
    openProject: async () => null,
    beginRun: async () => ({ ok: true, runId: 'esecuzione-1', projectId: 'p', dropped: [] }),
    endRun: () => {},
    recentProjects: async () => [opened.path],
    openRecent: async () => opened,
    saveProject: async () => null,
    confirmDiscard: async () => 'discard',
    setDirty: (name) => void dirty.push(name),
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

describe('un progetto aperto con il codice di un altro progetto', () => {
  it('lo dice con l’annunciatore e nel Registro, e il progetto risulta modificato', async () => {
    const user = userEvent.setup()
    const text = serializeProject(templates('it')[2].project)
    const dirty: (string | null)[] = []
    const opened = { path: '/scaricati/traduzione.arnia.json', text, identity: { project: 'Il mio traduttore', modules: [] } }
    render(<App lang="it" services={fake(opened, dirty)} />)
    await user.keyboard(RECENT)
    await screen.findByRole('dialog', { name: 'Progetti recenti' })
    await user.keyboard('{Enter}')
    const notice =
      'Questo progetto aveva lo stesso codice di un altro tuo progetto, «Il mio traduttore». Gli ho dato un codice nuovo: ricordi, file caricati e cartelle autorizzate di «Il mio traduttore» restano solo suoi.'
    await waitFor(() => expect(status()).toBe(`Progetto Traduzione aperto. 4 moduli, 1 problema. ${notice}`))
    expect(screen.getByRole('region', { name: 'Registro' }).textContent).toContain(notice)
    expect(dirty.at(-1)).toBe('Traduzione')
  })

  it('senza codici cambiati il progetto aperto non ha modifiche', async () => {
    const user = userEvent.setup()
    const dirty: (string | null)[] = []
    render(<App lang="it" services={fake({ path: '/p/traduzione.arnia.json', text: serializeProject(templates('it')[2].project) }, dirty)} />)
    await user.keyboard(RECENT)
    await screen.findByRole('dialog', { name: 'Progetti recenti' })
    await user.keyboard('{Enter}')
    await waitFor(() => expect(status()).toBe('Progetto Traduzione aperto. 4 moduli, 1 problema.'))
    expect(dirty.at(-1)).toBeNull()
  })
})
