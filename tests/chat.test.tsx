import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { App } from '../src/renderer/src/App'
import { motoreLocale, type LocalServices } from './fixtures/motore-locale'
import { runProject, type ModelCall, type RunHost } from '../src/shared/engine'
import type { ChatMessage } from '../src/shared/openai'
import { loadProject, type Project } from '../src/shared/project'
import { DEFAULT_SETTINGS } from '../src/shared/settings'

const assistant = (): Project => {
  const loaded = loadProject(JSON.parse(readFileSync(join(__dirname, '..', 'examples', 'assistente.arnia.json'), 'utf8')))
  if (!loaded.ok) throw new Error('esempio non valido')
  return loaded.project
}
const INSTRUCTIONS = 'Sei un assistente cortese. Rispondi in modo chiaro e breve.'

describe('memoria della conversazione nel motore', () => {
  function turns(extra: Partial<RunHost> = {}) {
    const calls: ModelCall[] = []
    const memory = new Map<string, ChatMessage[]>()
    const say = async (project: Project, message: string) => {
      const outputs: string[] = []
      await runProject(project, {
        askInput: async () => message,
        chat: async (call) => {
          calls.push(structuredClone(call))
          return { text: `R${calls.length}` }
        },
        emit: (event) => {
          if (event.type === 'output') outputs.push(event.text)
        },
        memory,
        ...extra,
      })
      return outputs.at(-1)
    }
    return { say, calls, memory }
  }

  it('al secondo messaggio il modello riceve anche lo scambio precedente', async () => {
    const { say, calls } = turns()
    expect(await say(assistant(), 'Mi chiamo Marta')).toBe('R1')
    expect(await say(assistant(), 'Come mi chiamo?')).toBe('R2')
    expect(calls[0].messages).toEqual([
      { role: 'system', content: INSTRUCTIONS },
      { role: 'user', content: 'Mi chiamo Marta' },
    ])
    expect(calls[1].messages).toEqual([
      { role: 'system', content: INSTRUCTIONS },
      { role: 'user', content: 'Mi chiamo Marta' },
      { role: 'assistant', content: 'R1' },
      { role: 'user', content: 'Come mi chiamo?' },
    ])
  })

  it('con le istruzioni unite alla richiesta, la storia viene prima e resta pulita', async () => {
    const { say, calls } = turns({ joinsInstructions: () => true })
    await say(assistant(), 'Uno')
    await say(assistant(), 'Due')
    expect(calls[1].messages).toEqual([
      { role: 'user', content: 'Uno' },
      { role: 'assistant', content: 'R1' },
      { role: 'user', content: `${INSTRUCTIONS}\n\nDue` },
    ])
  })

  it('ricorda al massimo dieci scambi, e senza memoria ogni esecuzione parte da zero', async () => {
    const { say, calls, memory } = turns()
    for (let i = 1; i <= 12; i++) await say(assistant(), `m${i}`)
    expect(memory.get('modello')).toHaveLength(20)
    expect(calls[11].messages).toHaveLength(22)
    expect(calls[11].messages[1]).toEqual({ role: 'user', content: 'm2' })

    const fresh: ModelCall[] = []
    for (const message of ['a', 'b']) {
      await runProject(assistant(), {
        askInput: async () => message,
        chat: async (call) => {
          fresh.push(call)
          return { text: 'x' }
        },
        emit: () => {},
      })
    }
    expect(fresh[1].messages).toHaveLength(2)
  })

  it('i moduli di un progetto incluso hanno una memoria propria', async () => {
    const outer: Project = {
      ...assistant(),
      id: 'esterno',
      modules: [
        { id: 'testo', type: 'input', name: 'Testo', config: { question: '?' } },
        { id: 'sub', type: 'subagent', name: 'Esperto', config: { project: assistant() } },
        { id: 'fine', type: 'output', name: 'Fine', config: {} },
      ],
      connections: [
        { from: { module: 'testo', port: 'text' }, to: { module: 'sub', port: 'domanda' } },
        { from: { module: 'sub', port: 'risposta' }, to: { module: 'fine', port: 'text' } },
      ],
    }
    const { say, calls, memory } = turns()
    await say(outer, 'Uno')
    await say(outer, 'Due')
    expect([...memory.keys()]).toEqual(['sub//modello'])
    expect(calls[1].messages.map((m) => m.content)).toEqual([INSTRUCTIONS, 'Uno', 'R1', 'Due'])
  })
})

describe('finestra di conversazione', () => {
  const status = () => {
    // Le notizie urgenti (un'esecuzione interrotta) hanno un canale loro; l'altro resta vuoto.
    const urgent = document.querySelector('[data-channel="urgent"]')?.textContent?.trim()
    return urgent || screen.getAllByRole('status').at(-1)!.textContent!.trim()
  }
  function fake(overrides: Partial<LocalServices> = {}) {
    const calls: ModelCall[] = []
    const services = motoreLocale({
      openProject: async () => null,
      beginRun: async () => ({ ok: true, runId: 'esecuzione-1', projectId: 'p', dropped: [] }),
      endRun: () => {},
      recentProjects: async () => [],
      openRecent: async () => null,
      saveProject: async (path) => path,
      confirmDiscard: async () => 'discard',
      setDirty: () => {},
      closeWindow: () => {},
      onMenuCommand: () => () => {},
      getDraft: async () => null,
      setDraft: () => {},
      chooseFolder: async () => null,
      readProjectFile: async () => null,
      listServers: async () => [],
      saveServer: async () => ({ ok: false, code: 'bad-name' }),
      removeServer: async () => {},
      discoverServer: async (id) => ({ ok: false, code: 'unknown-server', message: id }),
      setToolPolicy: async () => null,
      notify: () => {},
      runTool: async () => '',
      getSettings: async () => DEFAULT_SETTINGS,
      setSettings: async (patch) => ({ ...DEFAULT_SETTINGS, ...patch }),
      listProfiles: async () => [
        { id: 'ollama', name: 'Ollama, sul computer', baseUrl: 'http://localhost:11434/v1', local: true, hasKey: false, builtin: true },
      ],
      saveProfile: async () => ({ ok: false, code: 'not-found' }),
      removeProfile: async () => {},
      listModels: async () => ({ ok: true, models: ['llama3.2'] }),
      chat: async (call) => {
        calls.push(structuredClone(call))
        return { text: `Risposta ${calls.length}` }
      },
      ...overrides,
    })
    return { services, calls }
  }
  const OPEN = '{Control>}{Shift>}c{/Shift}{/Control}'
  // Solo i messaggi della finestra: dietro, la Libreria ha le sue voci.
  const lines = () => [...(screen.queryByRole('dialog')?.querySelectorAll('[data-chat-line]') ?? [])].map((o) => o.textContent)

  it('si conversa: i messaggi restano in un elenco da scorrere e l’agente ricorda', async () => {
    const user = userEvent.setup()
    const { services, calls } = fake()
    render(<App lang="it" services={services} />)
    await user.keyboard(OPEN)
    const dialog = screen.getByRole('dialog', { name: 'Conversazione con Assistente' })
    const field = within(dialog).getByLabelText('Messaggio')
    expect(document.activeElement).toBe(field)
    expect(within(dialog).getByText('Ancora nessun messaggio. Scrivi qui sotto e premi Invio.')).toBeTruthy()

    await user.keyboard('Mi chiamo Marta{Enter}')
    await waitFor(() => expect(status()).toBe('Assistente: Risposta 1'))
    expect(lines()).toEqual(['Tu: Mi chiamo Marta', 'Assistente: Risposta 1'])
    expect(document.activeElement).toBe(field)
    expect((field as HTMLTextAreaElement).value).toBe('')

    await user.keyboard('Prima riga{Shift>}{Enter}{/Shift}seconda riga{Enter}')
    await waitFor(() => expect(status()).toBe('Assistente: Risposta 2'))
    expect(lines()).toEqual(['Tu: Mi chiamo Marta', 'Assistente: Risposta 1', 'Tu: Prima riga\nseconda riga', 'Assistente: Risposta 2'])
    // Il modello ha ricevuto lo scambio precedente prima della nuova richiesta.
    expect(calls[1].messages.map((m) => `${m.role}: ${m.content}`)).toEqual([
      'user: Mi chiamo Marta',
      'assistant: Risposta 1',
      `user: ${INSTRUCTIONS}\n\nPrima riga\nseconda riga`,
    ])

    // Maiusc+Tab porta sull'ultimo messaggio; le frecce scorrono uno per volta.
    await user.keyboard('{Shift>}{Tab}{/Shift}')
    expect(document.activeElement?.textContent).toBe('Assistente: Risposta 2')
    await user.keyboard('{ArrowUp}{ArrowUp}')
    expect(document.activeElement?.textContent).toBe('Assistente: Risposta 1')
    await user.keyboard('{Home}')
    expect(document.activeElement?.textContent).toBe('Tu: Mi chiamo Marta')
    await user.keyboard('{End}')
    // Ogni messaggio è un articolo del registro, con la sua posizione; niente "selezionato".
    expect(document.activeElement?.tagName).toBe('ARTICLE')
    expect(document.activeElement?.getAttribute('aria-posinset')).toBe(document.activeElement?.getAttribute('aria-setsize'))
    expect(dialog.querySelector('[role=log]')?.getAttribute('aria-live')).toBe('off')
    const results = await axe.run(dialog, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations.map((v) => v.id)).toEqual([])
  })

  it('chiusa e riaperta la conversazione continua; "Nuova conversazione" dimentica tutto', async () => {
    const user = userEvent.setup()
    const { services, calls } = fake()
    render(<App lang="it" services={services} />)
    await user.keyboard(OPEN)
    await user.keyboard('Uno{Enter}')
    await waitFor(() => expect(lines()).toHaveLength(2))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    await user.keyboard(OPEN)
    expect(lines()).toEqual(['Tu: Uno', 'Assistente: Risposta 1'])

    await user.click(screen.getByRole('button', { name: 'Nuova conversazione' }))
    expect(status()).toBe('Nuova conversazione. I messaggi di prima sono dimenticati.')
    expect(lines()).toEqual([])
    await user.click(screen.getByLabelText('Messaggio'))
    await user.keyboard('Due{Enter}')
    await waitFor(() => expect(lines()).toHaveLength(2))
    expect(calls[1].messages).toHaveLength(1)
  })

  it('un errore compare come nota tra i messaggi, e si può riprovare', async () => {
    const user = userEvent.setup()
    let n = 0
    const { services } = fake({
      chat: async () => {
        n += 1
        if (n === 1) throw { code: 'unreachable', message: '' }
        return { text: 'Eccomi' }
      },
    })
    render(<App lang="it" services={services} />)
    await user.keyboard(OPEN)
    await user.keyboard('Ci sei?{Enter}')
    await waitFor(() => expect(lines()).toHaveLength(2))
    expect(lines()[1]).toBe('Nota: Esecuzione interrotta. Modello: il servizio non risponde. Controlla che il programma sia avviato.')
    await user.keyboard('Ci sei?{Enter}')
    await waitFor(() => expect(lines().at(-1)).toBe('Assistente: Eccomi'))
  })

  it('non si apre se il progetto non è adatto, e dice perché', async () => {
    const user = userEvent.setup()
    const two = assistant()
    two.modules.push({ id: 'altra', type: 'input', name: 'Altra', config: { question: '?' } })
    const { services } = fake()
    render(<App lang="it" initial={two} services={services} />)
    await user.keyboard(OPEN)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(status()).toBe('Per conversare serve un progetto con un solo modulo Domanda e almeno un modulo Risposta.')
  })

  it('se il progetto cambia, la conversazione ricomincia e lo dice', async () => {
    const user = userEvent.setup()
    const { services } = fake()
    render(<App lang="it" services={services} />)
    await user.keyboard(OPEN)
    await user.keyboard('Uno{Enter}')
    await waitFor(() => expect(lines()).toHaveLength(2))
    await user.keyboard('{Escape}')
    await user.keyboard('{F2}')
    await user.keyboard('X{Enter}')
    await user.keyboard(OPEN)
    expect(status()).toBe('Progetto cambiato: la conversazione ricomincia.')
    expect(lines()).toEqual([])
  })
})
