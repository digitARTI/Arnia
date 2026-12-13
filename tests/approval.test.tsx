import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { App } from '../src/renderer/src/App'
import { motoreLocale } from './fixtures/motore-locale'
import { runProject, type ReviewRequest, type RunEvent, type RunHost } from '../src/shared/engine'
import { validate } from '../src/shared/graph'
import { builtinModules } from '../src/shared/modules'
import { loadProject, type Project } from '../src/shared/project'
import { DEFAULT_SETTINGS } from '../src/shared/settings'

const permissions = { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 }
const link = (from: string, to: string) => {
  const [a, b] = [from.split('.'), to.split('.')]
  return { from: { module: a[0], port: a[1] }, to: { module: b[0], port: b[1] } }
}
const make = (id: string, name: string, modules: Project['modules'], connections: Project['connections']): Project => ({
  format: 'arnia.project',
  version: 1,
  id,
  name,
  description: '',
  modules,
  connections,
  permissions,
})

/** Testo → Controllo → Invia (approvato) oppure Scartato (rifiutato). */
const checked = (config: Record<string, unknown> = {}): Project =>
  make(
    'controllo',
    'Con controllo',
    [
      { id: 'testo', type: 'input', name: 'Testo', config: { question: 'Testo?' } },
      { id: 'controllo', type: 'approval', name: 'Controllo', config: { message: 'Va bene così?', allowEdit: true, notify: true, ...config } },
      { id: 'invia', type: 'output', name: 'Invia', config: {} },
      { id: 'scartato', type: 'output', name: 'Scartato', config: {} },
    ],
    [link('testo.text', 'controllo.text'), link('controllo.approved', 'invia.text'), link('controllo.rejected', 'scartato.text')],
  )

/** Elenco → Per ogni riga (Riga → Controllo → Fatto) → Fine. */
const looped = (parallel: boolean): Project => {
  const inner = make(
    'riga',
    'Una riga',
    [
      { id: 'riga', type: 'input', name: 'Riga', config: { question: 'Riga?' } },
      { id: 'controllo', type: 'approval', name: 'Controllo', config: { message: '', allowEdit: true } },
      { id: 'fatto', type: 'output', name: 'Fatto', config: {} },
    ],
    [link('riga.text', 'controllo.text'), link('controllo.approved', 'fatto.text')],
  )
  return make(
    'righe',
    'Righe',
    [
      { id: 'elenco', type: 'input', name: 'Elenco', config: { question: 'Elenco?' } },
      { id: 'ciclo', type: 'loop', name: 'Per ogni riga', config: { project: inner, split: 'comma', parallel, maxItems: 20 } },
      { id: 'fine', type: 'output', name: 'Fine', config: {} },
    ],
    [link('elenco.text', 'ciclo.text'), link('ciclo.text', 'fine.text')],
  )
}

function run(project: Project, review: RunHost['review'], answer = 'Gentile cliente') {
  const events: RunEvent[] = []
  const asked: { moduleId: string; request: ReviewRequest }[] = []
  const host: RunHost = {
    askInput: async () => answer,
    chat: async () => ({ text: '' }),
    emit: (event) => events.push(event),
    review: review && ((moduleId, request, signal) => (asked.push({ moduleId, request }), review(moduleId, request, signal))),
  }
  return runProject(project, host).then((outcome) => ({
    outcome,
    events,
    asked,
    outputs: events.filter((e) => e.type === 'output').map((e) => e.type === 'output' && `${e.moduleId}: ${e.text}`),
    skipped: events.filter((e) => e.type === 'skipped').map((e) => e.type === 'skipped' && e.moduleId),
    step: events.find((e) => e.type === 'step' && e.moduleId === 'controllo'),
  }))
}

describe('Approvazione umana nel motore', () => {
  it('il progetto è valido e si rilegge dal file', () => {
    expect(validate(checked(), builtinModules)).toEqual([])
    expect(loadProject(JSON.parse(JSON.stringify(checked()))).ok).toBe(true)
  })

  it('approvato: il testo prosegue sulla strada "Approvato" e l’altra non viene eseguita', async () => {
    const r = await run(checked(), async (_id, request) => ({ approved: true, text: request.text }))
    expect(r.outcome).toBe('done')
    expect(r.asked).toEqual([
      { moduleId: 'controllo', request: { message: 'Va bene così?', text: 'Gentile cliente', allowEdit: true, notify: true, site: 'controllo#1' } },
    ])
    expect(r.outputs).toEqual(['invia: Gentile cliente'])
    expect(r.skipped).toEqual(['scartato'])
    expect(r.step).toMatchObject({ route: 'approved', edited: false, produced: '' })
  })

  it('corretto: prosegue il testo della persona', async () => {
    const r = await run(checked(), async () => ({ approved: true, text: 'Gentile signora' }))
    expect(r.outputs).toEqual(['invia: Gentile signora'])
    expect(r.step).toMatchObject({ route: 'approved', edited: true, produced: 'Gentile signora' })
  })

  it('se correggere non è permesso, una correzione non passa', async () => {
    const r = await run(checked({ allowEdit: false }), async () => ({ approved: true, text: 'Altro testo' }))
    expect(r.asked[0].request.allowEdit).toBe(false)
    expect(r.outputs).toEqual(['invia: Gentile cliente'])
  })

  it('rifiutato: il testo com’era va sulla strada "Rifiutato"', async () => {
    const r = await run(checked(), async () => ({ approved: false, text: 'ignorato' }))
    expect(r.outcome).toBe('done')
    expect(r.outputs).toEqual(['scartato: Gentile cliente'])
    expect(r.skipped).toEqual(['invia'])
    expect(r.step).toMatchObject({ route: 'rejected', edited: false })
  })

  it('se la persona ferma, l’esecuzione si ferma e nessuna Uscita riceve nulla', async () => {
    const r = await run(checked(), async () => null)
    expect(r.outcome).toBe('stopped')
    expect(r.outputs).toEqual([])
  })

  it('senza nessuno che possa approvare l’esecuzione dà errore, non prosegue', async () => {
    const r = await run(checked(), undefined)
    expect(r.outcome).toBe('error')
    expect(r.outputs).toEqual([])
    expect(r.events.find((e) => e.type === 'error')).toMatchObject({ code: 'module', moduleId: 'controllo' })
  })

  it('l’attesa della persona non consuma il tempo massimo del progetto', async () => {
    const p = checked()
    p.permissions = { ...permissions, maxMinutes: 0.001 } // 60 millesimi di secondo
    const r = await run(p, async (_id, request) => {
      await new Promise((resolve) => setTimeout(resolve, 200))
      return { approved: true, text: request.text }
    })
    expect(r.outcome).toBe('done')
    expect(r.outputs).toEqual(['invia: Gentile cliente'])
  })

  it('da un progetto incluso la richiesta arriva a nome del modulo esterno e dice da dove viene', async () => {
    const r = await run(looped(false), async (_id, request) => ({ approved: request.text !== 'due', text: request.text.toUpperCase() }), 'uno, due, tre')
    expect(r.asked.map((a) => `${a.moduleId} | ${a.request.via} | ${a.request.text}`)).toEqual([
      'ciclo | 1 › Controllo | uno',
      'ciclo | 2 › Controllo | due',
      'ciclo | 3 › Controllo | tre',
    ])
    // L'elemento rifiutato non raggiunge la sua Uscita.
    expect(r.outputs).toEqual(['fine: UNO\n\n\n\nTRE'])
  })
})

describe('Approvazione umana nell’interfaccia', () => {
  const status = () => {
    // Le notizie urgenti (un'esecuzione interrotta) hanno un canale loro; l'altro resta vuoto.
    const urgent = document.querySelector('[data-channel="urgent"]')?.textContent?.trim()
    return urgent || screen.getAllByRole('status').at(-1)!.textContent!.trim()
  }
  const steps = () => [...screen.getByRole('region', { name: 'Registro' }).querySelectorAll('ol.steps li')].map((li) => li.textContent)
  const services = (notices: string[] = []) => motoreLocale({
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
    notify: (title, body) => void notices.push(`${title} | ${body}`),
    chooseFolder: async () => null,
    runTool: async () => '',
    getSettings: async () => DEFAULT_SETTINGS,
    setSettings: async (patch) => ({ ...DEFAULT_SETTINGS, ...patch }),
    listProfiles: async () => [],
    saveProfile: async () => ({ ok: false, code: 'not-found' }),
    removeProfile: async () => {},
    listModels: async () => ({ ok: true, models: [] }),
    chat: async () => ({ text: '' }),
  })
  const start = async (project: Project, answer: string, notices?: string[]) => {
    const user = userEvent.setup()
    render(<App lang="it" initial={project} services={services(notices)} />)
    await user.keyboard('{F5}')
    await screen.findByRole('dialog', { description: new RegExp(`^Da ${project.modules[0].name},`) })
    await user.keyboard(`${answer}{Enter}`)
    return user
  }

  it('la Libreria offre il modulo e la Struttura dice dove portano le due strade', () => {
    render(<App lang="it" initial={checked()} />)
    expect(screen.getAllByRole('option').map((o) => o.textContent).join(' | ')).toMatch(/Approvazione umana/)
    const labels = screen.getAllByRole('treeitem').map((item) => item.getAttribute('aria-label'))
    expect(labels.join(' | ')).toMatch(/Controllo\. Approvazione umana\. strada Approvato: consegna a Invia; strada Rifiutato: consegna a Scartato/)
    // Sotto il modulo che decide, la pastiglia della strada che si vede fa parte anche del nome che si sente
    // (chi comanda Arnia con la voce dice le parole che vede).
    expect(labels).toContain('Strada Approvato. Invia. Risposta. qui finisce')
    expect(labels).toContain('Strada Rifiutato. Scartato. Risposta. qui finisce')
  })

  it('la finestra mostra domanda e testo, il focus va sul testo, e una correzione prosegue', async () => {
    const notices: string[] = []
    const user = await start(checked(), 'Gentile cliente', notices)
    // Il titolo è la domanda del modulo; il modulo stesso è la descrizione della finestra.
    const dialog = await screen.findByRole('dialog', { name: 'Va bene così?', description: 'Da Controllo, Approvazione umana.' })
    const box = within(dialog).getByRole('textbox', { name: 'Testo da controllare. Puoi correggerlo.' }) as HTMLTextAreaElement
    expect(document.activeElement).toBe(box)
    expect(box.value).toBe('Gentile cliente')
    const described = box.getAttribute('aria-describedby')!.split(' ').map((id) => document.getElementById(id)!.textContent!.trim())
    expect(described).toEqual(['Ctrl+Invio approva. Esc rifiuta.'])
    expect(within(dialog).getAllByRole('button').map((b) => b.textContent)).toEqual(['Approva', 'Rifiuta', "Ferma l'esecuzione"])
    expect(notices).toEqual(['Arnia: Controllo aspetta la tua approvazione | Va bene così?'])
    const results = await axe.run(dialog, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations).toEqual([])

    // Il cursore parte dall'inizio del testo: lo porto in fondo prima di scrivere.
    box.setSelectionRange(box.value.length, box.value.length)
    await user.keyboard(', buongiorno{Control>}{Enter}{/Control}')
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Invia: Gentile cliente, buongiorno'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(steps()).toContain(
      'Controllo. Ha ricevuto: Gentile cliente Ha prodotto: Gentile cliente, buongiorno Strada scelta: Approvato. Testo corretto prima di approvarlo.',
    )
    expect(steps()).toContain('Scartato. Non eseguito: era su una strada non scelta.')
  })

  it('Ctrl+Invio approva da qualunque punto della finestra, non solo dal testo', async () => {
    const user = await start(checked(), 'Gentile cliente')
    const dialog = await screen.findByRole('dialog', { description: /^Da Controllo,/ })
    await user.tab()
    await user.tab()
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Rifiuta' }))
    await user.keyboard('{Control>}{Enter}{/Control}')
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Invia: Gentile cliente'))
  })

  it('il pulsante Approva lascia passare il testo com’è', async () => {
    const user = await start(checked(), 'Gentile cliente')
    const dialog = await screen.findByRole('dialog', { description: /^Da Controllo,/ })
    await user.click(within(dialog).getByRole('button', { name: 'Approva' }))
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Invia: Gentile cliente'))
    expect(steps()).toContain('Controllo. Ha ricevuto: Gentile cliente Strada scelta: Approvato.')
  })

  it('Esc rifiuta: prosegue la strada "Rifiutato", con il testo com’era', async () => {
    const user = await start(checked(), 'Gentile cliente')
    await screen.findByRole('dialog', { description: /^Da Controllo,/ })
    await user.keyboard(' xxx{Escape}')
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Scartato: Gentile cliente'))
    expect(steps()).toContain('Controllo. Ha ricevuto: Gentile cliente Strada scelta: Rifiutato.')
  })

  it('se correggere non è permesso il testo si legge soltanto', async () => {
    const user = await start(checked({ allowEdit: false, message: '', notify: false }), 'Gentile cliente')
    const dialog = await screen.findByRole('dialog', { description: /^Da Controllo,/ })
    const box = within(dialog).getByRole('textbox', { name: 'Testo da controllare' }) as HTMLTextAreaElement
    expect(box.readOnly).toBe(true)
    expect(dialog.textContent).toContain('Controlla questo testo prima che il progetto vada avanti.')
    await user.keyboard('xxx{Control>}{Enter}{/Control}')
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Invia: Gentile cliente'))
  })

  it('senza notifica richiesta, nessuna notifica', async () => {
    const notices: string[] = []
    await start(checked({ notify: false }), 'Gentile cliente', notices)
    await screen.findByRole('dialog', { description: /^Da Controllo,/ })
    expect(notices).toEqual([])
  })

  it('"Ferma l’esecuzione" ferma tutto', async () => {
    const user = await start(checked(), 'Gentile cliente')
    const dialog = await screen.findByRole('dialog', { description: /^Da Controllo,/ })
    await user.click(within(dialog).getByRole('button', { name: "Ferma l'esecuzione" }))
    await waitFor(() => expect(status()).toBe('Esecuzione fermata.'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('con più elementi eseguiti insieme le richieste arrivano una alla volta', async () => {
    const user = await start(looped(true), 'uno, due')
    const seen: string[] = []
    for (let i = 0; i < 2; i++) {
      const dialog = await screen.findByRole('dialog', { name: 'Controlla questo testo prima che il progetto vada avanti.', description: /^Da Controllo, Approvazione umana, in Per ogni riga › [12]\.$/ })
      expect(screen.getAllByRole('dialog')).toHaveLength(1)
      const box = within(dialog).getByRole('textbox') as HTMLTextAreaElement
      seen.push(box.value)
      box.setSelectionRange(box.value.length, box.value.length)
      await user.keyboard('!{Control>}{Enter}{/Control}')
      await waitFor(() => expect(document.querySelector<HTMLTextAreaElement>('[role=dialog] textarea')?.value).not.toBe(box.value))
    }
    expect(seen.sort()).toEqual(['due', 'uno'])
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Fine: uno!\n\ndue!'))
  })
})
