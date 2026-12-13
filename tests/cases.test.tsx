import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../src/renderer/src/App'
import { motoreLocale } from './fixtures/motore-locale'
import { judge } from '../src/shared/cases'
import type { RunHost } from '../src/shared/engine'
import { loadProject, serializeProject, type Project } from '../src/shared/project'
import { DEFAULT_SETTINGS } from '../src/shared/settings'

const link = (from: string, to: string) => {
  const [a, b] = [from.split('.'), to.split('.')]
  return { from: { module: a[0], port: a[1] }, to: { module: b[0], port: b[1] } }
}
const project = (tests?: Project['tests']): Project => ({
  format: 'arnia.project',
  version: 2,
  id: 'negozio',
  name: 'Negozio',
  description: '',
  modules: [
    { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Domanda?' } },
    { id: 'modello', type: 'model', name: 'Modello', config: { profile: 'ollama', model: 'm' } },
    { id: 'risposta', type: 'output', name: 'Risposta', config: {} },
  ],
  connections: [link('domanda.text', 'modello.prompt'), link('modello.text', 'risposta.text')],
  permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
  ...(tests ? { tests } : {}),
})
const two: NonNullable<Project['tests']> = [
  { name: 'Resi', inputs: { domanda: 'Entro quando posso rendere?' }, contains: '30 giorni', excludes: '' },
  { name: 'Orari', inputs: { domanda: 'Siete aperti la domenica?' }, contains: 'chiuso, domenica', excludes: 'forse' },
]

describe('giudizio di un caso', () => {
  it('servono tutte le parole richieste; maiuscole e accenti non contano', () => {
    expect(judge({ contains: 'Città, 30 GIORNI', excludes: '' }, 'In citta hai 30 giorni.')).toEqual({ passed: true, missing: [], unwanted: [], empty: false })
    expect(judge({ contains: 'reso, rimborso', excludes: '' }, 'Il reso è gratuito.')).toMatchObject({ passed: false, missing: ['rimborso'] })
  })

  it('le parole vietate fanno fallire il caso', () => {
    expect(judge({ contains: '', excludes: 'forse; non so' }, 'Non so dirlo.')).toMatchObject({ passed: false, unwanted: ['non so'] })
  })

  it('senza richieste basta una risposta, ma una risposta vuota non passa', () => {
    expect(judge({ contains: '', excludes: '' }, 'Qualcosa').passed).toBe(true)
    expect(judge({ contains: '', excludes: '' }, '  ')).toMatchObject({ passed: false, empty: true })
  })
})

describe('casi di prova nel file del progetto', () => {
  it('si salvano e si rileggono; un caso scritto male non è accettato', () => {
    expect(loadProject(JSON.parse(serializeProject(project(two))))).toMatchObject({ ok: true, project: { tests: two } })
    expect(loadProject(JSON.parse(serializeProject(project())))).toMatchObject({ ok: true })
    expect(loadProject({ ...project(), tests: [{ name: 'x' }] })).toMatchObject({ ok: false })
  })
})

describe('casi di prova nell’interfaccia', () => {
  const status = () => {
    // Le notizie urgenti (un'esecuzione interrotta) hanno un canale loro; l'altro resta vuoto.
    const urgent = document.querySelector('[data-channel="urgent"]')?.textContent?.trim()
    return urgent || screen.getAllByRole('status').at(-1)!.textContent!.trim()
  }
  const log = () => [...screen.getByRole('region', { name: 'Registro' }).querySelectorAll('ol.log li')].map((li) => li.textContent)
  const services = (chat: RunHost['chat']) => motoreLocale({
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
    readProjectFile: async () => null,
    listServers: async () => [],
    saveServer: async () => ({ ok: false, code: 'bad-name' }),
    removeServer: async () => {},
    discoverServer: async (id) => ({ ok: false, code: 'unknown-server', message: id }),
    setToolPolicy: async () => null,
    notify: () => {},
    chooseFolder: async () => null,
    runTool: async () => '',
    getSettings: async () => DEFAULT_SETTINGS,
    setSettings: async (patch) => ({ ...DEFAULT_SETTINGS, ...patch }),
    listProfiles: async () => [
      { id: 'ollama', name: 'Ollama, sul computer', baseUrl: 'http://localhost:11434/v1', local: true, hasKey: false, builtin: true },
    ],
    saveProfile: async () => ({ ok: false, code: 'not-found' }),
    removeProfile: async () => {},
    listModels: async () => ({ ok: true, models: ['m'] }),
    chat,
  })
  /** Risponde secondo la domanda: sui resi bene, sugli orari male. */
  const shop: RunHost['chat'] = async (call) => ({
    text: /rendere/.test(call.messages.at(-1)!.content) ? 'Hai 30 giorni dall’acquisto.' : 'Forse siamo aperti.',
  })
  const open = async (p: Project, chat: RunHost['chat'] = shop) => {
    const user = userEvent.setup()
    render(<App lang="it" initial={p} services={services(chat)} />)
    await new Promise((resolve) => setTimeout(resolve, 50))
    return user
  }
  const RUN_ALL = '{Control>}{Shift>}t{/Shift}{/Control}'
  const cases = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.keyboard('{Control>}{Shift>}p{/Shift}{/Control}')
    await user.keyboard('casi di prova{Enter}')
    return screen.findByRole('dialog', { name: 'Casi di prova di Negozio' })
  }
  const options = (dialog: HTMLElement) => within(dialog).getAllByRole('option').map((o) => o.textContent)

  it('esegue tutti i casi senza chiedere nulla, dice l’esito di ognuno e apre il riepilogo', async () => {
    const user = await open(project(two))
    await user.keyboard(RUN_ALL)
    await waitFor(() => expect(status()).toBe('Casi di prova: superati 1 su 2. Non superati: Orari.'))
    expect(log()).toEqual(
      expect.arrayContaining([
        'Eseguo 2 casi di prova.',
        'Caso 1 di 2, Resi: superato.',
        'Caso 2 di 2, Orari: non superato. Nella risposta manca: chiuso, domenica. La risposta contiene parole escluse: forse.',
      ]),
    )
    const results = await screen.findByRole('dialog', { name: 'Esito dei casi di prova' })
    expect(within(results).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Resi. Superato.  Risposta: Hai 30 giorni dall’acquisto.',
      'Orari. Non superato. Nella risposta manca: chiuso, domenica. La risposta contiene parole escluse: forse. Risposta: Forse siamo aperti.',
    ])
    await user.keyboard('{Escape}')

    // L'elenco ricorda l'ultimo esito di ogni caso.
    expect(options(await cases(user))).toEqual([
      'Esegui tutti i casi',
      'Nuovo caso',
      'Resi. Superato.',
      'Orari. Non superato. Nella risposta manca: chiuso, domenica. La risposta contiene parole escluse: forse.',
    ])
  })

  it('quando tutti passano lo dice in una frase', async () => {
    const user = await open(project([two[0]]))
    await user.keyboard(RUN_ALL)
    await waitFor(() => expect(status()).toBe('Casi di prova: tutti superati, 1 su 1.'))
  })

  it('un nuovo caso parte da ciò che è stato scritto nell’ultima esecuzione, e si salva nel progetto', async () => {
    const user = await open(project())
    await user.keyboard(RUN_ALL)
    await waitFor(() => expect(status()).toBe('Il progetto non ha ancora casi di prova. Aggiungine uno con il comando Casi di prova.'))

    await user.keyboard('{F5}')
    await screen.findByRole('dialog', { description: /^Da Domanda,/ })
    await user.keyboard('Entro quando posso rendere?{Enter}')
    await waitFor(() => expect(status()).toContain('Esecuzione terminata.'))

    const list = await cases(user)
    expect(options(list)).toEqual(['Nuovo caso'])
    await user.keyboard('{Enter}')
    const form = await screen.findByRole('dialog', { name: 'Nuovo caso di prova' })
    expect((within(form).getByLabelText('Che cosa scrivere a Domanda') as HTMLInputElement).value).toBe('Entro quando posso rendere?')
    expect(document.activeElement).toBe(within(form).getByLabelText(/^Nome del caso/))
    await user.keyboard('Resi')
    await user.type(within(form).getByLabelText('La risposta deve contenere'), '30 giorni{Enter}')
    await waitFor(() => expect(status()).toBe('Caso Resi salvato. I casi di prova sono 1.'))
    expect(options(await screen.findByRole('dialog', { name: 'Casi di prova di Negozio' }))).toEqual(['Esegui tutti i casi', 'Nuovo caso', 'Resi. Mai eseguito.'])

    // Esegue tutti dall'elenco.
    await user.keyboard('{Home}{Enter}')
    await waitFor(() => expect(status()).toBe('Casi di prova: tutti superati, 1 su 1.'))
    await user.keyboard('{Escape}')
    expect(document.title).toContain('Negozio')
    // Aggiungere un caso è una modifica al progetto: si annulla.
    await user.keyboard('{Control>}z{/Control}')
    expect(options(await cases(user))).toEqual(['Nuovo caso'])
  })

  it('un caso si esegue da solo, si modifica e si elimina', async () => {
    const user = await open(project(two))
    await cases(user)
    await user.keyboard('{End}{Enter}')
    const menu = await screen.findByRole('dialog', { name: 'Caso Orari' })
    expect(options(menu)).toEqual(['Esegui solo questo caso', 'Modifica', 'Elimina'])
    await user.keyboard('{ArrowDown}{Enter}')
    const form = await screen.findByRole('dialog', { name: 'Modifica il caso Orari' })
    const contains = within(form).getByLabelText('La risposta deve contenere') as HTMLInputElement
    expect(contains.value).toBe('chiuso, domenica')
    await user.clear(contains)
    await user.type(contains, 'aperti')
    const excludes = within(form).getByLabelText('La risposta non deve contenere')
    await user.clear(excludes)
    await user.keyboard('{Enter}')
    await waitFor(() => expect(status()).toBe('Caso Orari salvato. I casi di prova sono 2.'))

    await user.keyboard('{End}{Enter}')
    await screen.findByRole('dialog', { name: 'Caso Orari' })
    await user.keyboard('{Enter}')
    await waitFor(() => expect(status()).toBe('Casi di prova: tutti superati, 1 su 1.'))
    await user.keyboard('{Escape}')

    await cases(user)
    await user.keyboard('{End}{Enter}')
    await screen.findByRole('dialog', { name: 'Caso Orari' })
    await user.keyboard('{End}{Enter}')
    await waitFor(() => expect(status()).toBe('Caso Orari eliminato.'))
    expect(options(await screen.findByRole('dialog', { name: 'Casi di prova di Negozio' }))).toEqual(['Esegui tutti i casi', 'Nuovo caso', 'Resi. Mai eseguito.'])
  })

  it('se l’esecuzione di un caso si interrompe, il caso non è superato e dice perché', async () => {
    const user = await open(project([two[0]]), async () => {
      throw Object.assign(new Error('giù'), { code: 'unreachable' })
    })
    await user.keyboard(RUN_ALL)
    await waitFor(() => expect(status()).toBe('Casi di prova: superati 0 su 1. Non superati: Resi.'))
    expect(log()).toContain(
      'Caso 1 di 1, Resi: non superato. L’esecuzione si è interrotta. Modello: il servizio non risponde. Controlla che il programma sia avviato.',
    )
  })

  it('con problemi aperti i casi non partono, e lo dice', async () => {
    const broken = { ...project(two), connections: [link('domanda.text', 'modello.prompt')] }
    const user = await open(broken)
    await user.keyboard(RUN_ALL)
    await waitFor(() => expect(status()).toContain('problem'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
