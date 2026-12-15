// L'avviso del codice nuovo all'apertura: detto dall'annunciatore, scritto nel Registro, e il progetto ha modifiche.
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../src/renderer/src/App'
import type { OpenedFile } from '../src/renderer/src/services'
import { motoreLocale } from './fixtures/motore-locale'
import { serializeProject } from '../src/shared/project'
import { DEFAULT_SETTINGS } from '../src/shared/settings'
import { templates } from '../src/shared/templates'
import { translator } from '../src/renderer/src/i18n'
import { identityText } from '../src/renderer/src/util'

const status = () => screen.getAllByRole('status').at(-1)!.textContent!.trim()
const RECENT = '{Control>}{Shift>}o{/Shift}{/Control}'

function fake(opened: OpenedFile, dirty: (string | null)[], saved: string[] = []) {
  return motoreLocale({
    openProject: async () => null,
    beginRun: async () => ({ ok: true, runId: 'esecuzione-1', projectId: 'p', dropped: [] }),
    endRun: () => {},
    recentProjects: async () => [opened.path],
    openRecent: async () => opened,
    saveProject: async (path, text) => {
      saved.push(text)
      return path ?? '/p/salvato.arnia.json'
    },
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

  it('già detto in una sessione precedente: niente avviso, ma il progetto ha ancora modifiche da salvare', async () => {
    const user = userEvent.setup()
    const dirty: (string | null)[] = []
    const opened = { path: '/scaricati/traduzione.arnia.json', text: serializeProject(templates('it')[2].project), identity: { project: 'Mio', modules: [], told: true } }
    render(<App lang="it" services={fake(opened, dirty)} />)
    await user.keyboard(RECENT)
    await screen.findByRole('dialog', { name: 'Progetti recenti' })
    await user.keyboard('{Enter}')
    await waitFor(() => expect(status()).toBe('Progetto Traduzione aperto. 4 moduli, 1 problema.'))
    expect(dirty.at(-1)).toBe('Traduzione')
  })

  it('in inglese, con la parola giusta per Sotto-agente e ciclo', () => {
    const t = translator('en')
    expect(identityText({ project: 'Mine', modules: [{ name: 'Expert', kind: 'subagent' }, { name: 'Each row', kind: 'loop' }] }, t)).toBe(
      'This project had the same code as another of your projects, “Mine”. I gave it a new code: the memories, uploaded files and authorized folders of “Mine” stay with that project only. The Sub-agent “Expert” had the code of one of your projects. I gave it a new code: it can’t see that project’s memories or files. The For each item loop “Each row” had the code of one of your projects. I gave it a new code: it can’t see that project’s memories or files.',
    )
  })

  it('un file ricevuto: una sola frase cortese, dopo che la finestra «Che cosa può fare» ha il fuoco, con l’apertura e l’avviso', async () => {
    vi.useFakeTimers()
    try {
      const text = serializeProject(templates('it')[2].project)
      const opened = { path: '/scaricati/traduzione.arnia.json', text, origin: 'received' as const, identity: { project: 'Il mio traduttore', modules: [] } }
      const notice =
        'Questo progetto aveva lo stesso codice di un altro tuo progetto, «Il mio traduttore». Gli ho dato un codice nuovo: ricordi, file caricati e cartelle autorizzate di «Il mio traduttore» restano solo suoi.'
      const spoken = () => screen.getAllByRole('status').map((r) => r.textContent).join(' ')
      render(<App lang="it" services={fake(opened, [])} opened={opened} />)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
      })
      // La finestra è aperta, con il fuoco dentro, e descritta solo dalla frase del progetto ricevuto (NVDA la legge).
      const dialog = screen.getByRole('dialog', {
        name: 'Che cosa può fare Traduzione',
        description: 'Questo progetto non è stato creato su questo computer. Prima di eseguirlo, leggi che cosa può fare.',
      })
      expect(dialog.contains(document.activeElement)).toBe(true)
      // All'apertura nessun annuncio di stato: i lettori dicono titolo e ruolo della finestra.
      expect(spoken()).not.toContain('Progetto Traduzione aperto')
      await act(async () => {
        await vi.advanceTimersByTimeAsync(300)
      })
      expect(spoken()).not.toContain('Progetto Traduzione aperto')
      await act(async () => {
        await vi.advanceTimersByTimeAsync(400)
      })
      expect(spoken()).toContain(`Progetto Traduzione aperto. 4 moduli, 1 problema. ${notice}`)
      expect(dialog.contains(document.activeElement)).toBe(true)
      // Il Registro tiene l'avviso come voce sua.
      const entries = [...screen.getByRole('region', { name: 'Registro' }).querySelectorAll('li')].map((li) => li.textContent)
      expect(entries).toContain(notice)
    } finally {
      vi.useRealTimers()
    }
  })

  it('il progetto d’esempio dell’editor ha un codice suo: due esempi salvati hanno codici diversi', async () => {
    const user = userEvent.setup()
    const saved: string[] = []
    for (let i = 0; i < 2; i++) {
      const { unmount } = render(<App lang="it" services={fake({ path: '/x', text: null }, [], saved)} />)
      await user.keyboard('{Control>}s{/Control}')
      await waitFor(() => expect(saved).toHaveLength(i + 1))
      unmount()
    }
    const ids = saved.map((text) => JSON.parse(text).id)
    expect(ids[0]).not.toBe('assistente')
    expect(ids[0]).not.toBe(ids[1])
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
