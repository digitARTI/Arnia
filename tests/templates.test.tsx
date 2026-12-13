import { powersOf } from '../src/shared/powers'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { App } from '../src/renderer/src/App'
import { DEFAULT_SETTINGS } from '../src/shared/settings'
import { motoreLocale } from './fixtures/motore-locale'
import { validate } from '../src/shared/graph'
import { layout, NODE } from '../src/shared/layout'
import { builtinModules } from '../src/shared/modules'
import { loadProject, serializeProject, type Project } from '../src/shared/project'
import { templates } from '../src/shared/templates'

const status = () => {
  // Le notizie urgenti (un'esecuzione interrotta) hanno un canale loro; l'altro resta vuoto.
  const urgent = document.querySelector('[data-channel="urgent"]')?.textContent?.trim()
  return urgent || screen.getAllByRole('status').at(-1)!.textContent!.trim()
}
const TEMPLATE = '{Control>}{Shift>}n{/Shift}{/Control}'
const DIAGRAM = '{Control>}{Shift>}d{/Shift}{/Control}'

function fake(models: string[]) {
  return motoreLocale({
    openProject: async () => null,
    beginRun: async () => ({ ok: true, runId: 'esecuzione-1', projectId: 'p', dropped: [] }),
    endRun: () => {},
    recentProjects: async () => [],
    openRecent: async () => null,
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
    setSettings: async (patch) => ({ ...DEFAULT_SETTINGS, ...patch }),
    listProfiles: async () => [
      { id: 'ollama', name: 'Ollama, sul computer', baseUrl: 'http://localhost:11434/v1', local: true, hasKey: false, builtin: true },
    ],
    saveProfile: async () => ({ ok: false, code: 'not-found' }),
    removeProfile: async () => {},
    listModels: async () => (models.length ? { ok: true, models } : { ok: false, code: 'unreachable', message: '' }),
    chat: async (_call, onDelta) => {
      onDelta('Fatto')
      return { text: 'Fatto' }
    },
  })
}

describe('template', () => {
  it.each(['it', 'en'] as const)('sono progetti validi a cui manca solo ciò che dipende dal computer (%s)', (lang) => {
    const list = templates(lang)
    expect(list.map((x) => x.id)).toEqual([
      'assistente',
      'riassunto',
      'traduzione',
      'documenti',
      'pagine-web',
      'cartella',
      'bozza',
      'riepilogo-giornaliero',
      'smistamento-cartella',
      'risposta-email',
    ])
    const missing = (id: string) =>
      validate(list.find((x) => x.id === id)!.project, builtinModules).map((p) => `${p.code}:${p.moduleId}.${p.fieldId}`)
    for (const template of list) {
      expect(loadProject(JSON.parse(serializeProject(template.project)))).toMatchObject({ ok: true })
      expect(template.description.length).toBeGreaterThan(20)
      // Ogni modulo indicato come "da completare con un modello" esiste e usa un modello.
      for (const id of template.modelModules) {
        expect(['model', 'agent']).toContain(template.project.modules.find((m) => m.id === id)?.type)
      }
    }
    for (const id of ['assistente', 'riassunto', 'traduzione', 'bozza']) expect(missing(id)).toEqual(['missing-field:modello.model'])
    // Risponde dai tuoi documenti cerca nei Documenti del progetto: nessuna cartella da scegliere.
    expect(missing('documenti')).toEqual(['missing-field:modello.model'])
    expect(missing('pagine-web')).toEqual(['missing-field:agente.model'])
    expect(missing('cartella')).toEqual(['missing-field:agente.model', 'missing-field:agente.folder'])
    // I template di automazione: mancano il modello e la cartella, che la persona sceglie sul suo computer.
    expect(missing('riepilogo-giornaliero')).toEqual(['missing-field:documenti.folder', 'missing-field:modello.model', 'missing-field:salva.folder'])
    expect(missing('smistamento-cartella')).toEqual(['missing-field:modello.model', 'missing-field:sposta.folder'])
    expect(missing('risposta-email')).toEqual(['missing-field:modello.model'])
    // Solo loro portano un innesco, e ogni Ingresso del progetto riceve un campo dell'innesco.
    expect(list.filter((x) => x.automation).map((x) => x.id)).toEqual(['riepilogo-giornaliero', 'smistamento-cartella', 'risposta-email'])
    for (const template of list.filter((x) => x.automation)) {
      const inputs = template.project.modules.filter((m) => m.type === 'input').map((m) => m.id)
      expect(Object.keys(template.automation!.inputs).sort()).toEqual(inputs.sort())
    }
  })

  it('i template dichiarano ciò che possono fare, e non possono fare altro', () => {
    const powers = (id: string) =>
      powersOf(templates('it').find((x) => x.id === id)!.project)
        .filter((p) => p.kind !== 'model')
        .map((p) => (p.kind === 'write' ? `write:${p.asks ? 'chiede' : 'senza chiedere'}` : p.kind))
    expect(powers('assistente')).toEqual([])
    expect(powers('documenti')).toEqual(['read'])
    expect(powers('pagine-web')).toEqual(['web'])
    expect(powers('cartella')).toEqual(['read', 'write:chiede'])
    expect(powers('bozza')).toEqual(['review'])
    expect(powers('riepilogo-giornaliero')).toEqual(['read', 'review', 'write:chiede'])
    expect(powers('smistamento-cartella')).toEqual(['move'])
    expect(powers('risposta-email')).toEqual(['review', 'draft'])
  })

  it('con un template che vuole una cartella dice che cosa resta da fare, senza invitare a eseguire', async () => {
    const user = userEvent.setup()
    render(<App lang="it" services={fake(['mistral'])} />)
    await user.keyboard(`${TEMPLATE}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{Enter}`)
    await waitFor(() =>
      expect(status()).toBe(
        'Creato Assistente che lavora in una cartella dal template, con 4 moduli. Modello scelto: mistral. Resta una cosa da completare, nella zona Problemi.',
      ),
    )
    expect(within(screen.getByRole('region', { name: 'Problemi' })).getAllByRole('button')).toHaveLength(1)
  })

  it('il modello scelto va a tutti i moduli che ne hanno bisogno, anche a un Agente', async () => {
    const user = userEvent.setup()
    render(<App lang="it" services={fake(['mistral'])} />)
    await user.keyboard(`${TEMPLATE}{End}{ArrowUp}{ArrowUp}{ArrowUp}{Enter}`)
    await waitFor(() =>
      expect(status()).toBe('Creato Bozza da approvare dal template, con 6 moduli. Modello scelto: mistral. Premi F5 per eseguirlo.'),
    )
    await user.keyboard('{F5}')
    await screen.findByRole('dialog', { description: /^Da Domanda,/ })
    await user.keyboard('Un invito{Enter}')
    const review = await screen.findByRole('dialog', { description: /^Da Controllo,/ })
    expect((within(review).getByRole('textbox') as HTMLTextAreaElement).value).toBe('Fatto')
    await user.keyboard('{Control>}{Enter}{/Control}')
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Testo approvato: Fatto'))
  })

  it('dal template all’esecuzione: scelta, modello già impostato, F5', async () => {
    const user = userEvent.setup()
    render(<App lang="it" services={fake(['mistral', 'altro'])} />)
    await user.keyboard(TEMPLATE)
    const dialog = screen.getByRole('dialog', { name: 'Da quale template vuoi partire?' })
    expect(within(dialog).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Assistente. Risponde a una domanda seguendo le istruzioni che gli dai.',
      'Riassunto di un testo. Riassume in pochi punti il testo che incolli.',
      'Traduzione. Traduce in inglese il testo che incolli. Per un’altra lingua, cambia le istruzioni.',
      'Risponde dai tuoi documenti. Cerca la risposta nei documenti del progetto: i file che carichi e le cartelle che colleghi nella sezione Documenti, anche PDF, Word e scansioni. Legge solo quelli, non scrive nulla e tutto resta su questo computer.',
      'Risponde da pagine web, con le fonti. Legge le pagine web che indichi e risponde elencando le fonti. Gli indirizzi che apre escono dal computer. Non ha un motore di ricerca: gli indirizzi li dai tu.',
      'Assistente che lavora in una cartella. Legge e scrive file di testo in una cartella che scegli tu, e solo lì. Prima di ogni scrittura ti chiede il permesso.',
      'Bozza da approvare. Scrive una bozza e si ferma per fartela approvare o correggere prima di consegnarla. Non tocca file e non usa la rete oltre al modello.',
      'Riepilogo giornaliero. Automazione a orario: nei giorni feriali alle 8:30 legge i file di testo di una cartella, scrive un riepilogo e te lo fa approvare. Poi lo salva in quella cartella, chiedendo il permesso. Non usa la rete oltre al modello.',
      'Smistamento di una cartella. Automazione su cartella: quando arriva un file nuovo, un modello legge il testo e lo sposta in Fatture, Documenti o Da guardare, dentro la stessa cartella. Chiede il permesso prima di ogni spostamento e non sostituisce mai un file.',
      'Risposta a email in bozza. Automazione su nuova email: un modello scrive una risposta, tu la approvi o la correggi, e Arnia la salva tra le bozze della stessa casella, chiedendo il permesso. Non manda mai niente: la mandi tu.',
    ])
    await user.keyboard('{ArrowDown}{Enter}')
    await waitFor(() =>
      expect(status()).toBe(
        'Creato Riassunto di un testo dal template, con 4 moduli. Modello scelto: mistral. Premi F5 per eseguirlo.',
      ),
    )
    expect(document.title).toBe('Riassunto di un testo — Arnia')
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Domanda. consegna a: Modello')
    expect(screen.queryByRole('region', { name: 'Problemi' })).toBeNull()
    expect(document.querySelector('footer.status-bar')?.textContent).toContain('Nessun problema')

    await user.keyboard('{F5}')
    const question = await screen.findByRole('dialog', { description: /^Da Domanda,/ })
    expect(question.getAttribute('aria-labelledby') && document.getElementById(question.getAttribute('aria-labelledby')!)?.textContent).toBe('Incolla il testo da riassumere.')
    expect(within(question).getByLabelText('La tua risposta')).toBeTruthy()
    await user.keyboard('Un testo{Enter}')
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Risposta: Fatto'))
  })

  it('un template di automazione dice come attivarla', async () => {
    const user = userEvent.setup()
    render(<App lang="it" services={fake(['mistral'])} />)
    await user.keyboard(`${TEMPLATE}{End}{Enter}`)
    await waitFor(() =>
      expect(status()).toBe(
        'Creato Risposta a email in bozza dal template, con 9 moduli. Modello scelto: mistral. Premi F5 per eseguirlo. È un’automazione: per attivarla scegli Nuova automazione da questo progetto, nel menu Automazioni. Il suo innesco è già pronto.',
      ),
    )
  })

  it('se nessun modello è disponibile lo dice e lo segnala tra i problemi', async () => {
    const user = userEvent.setup()
    render(<App lang="it" services={fake([])} />)
    await user.keyboard(`${TEMPLATE}{ArrowDown}{ArrowDown}{Enter}`)
    await waitFor(() =>
      expect(status()).toBe(
        'Creato Traduzione dal template, con 4 moduli. Prima di eseguire, scegli il modello nelle Proprietà del modulo Modello.',
      ),
    )
    expect(within(screen.getByRole('region', { name: 'Problemi' })).getAllByRole('button')).toHaveLength(1)
  })
})

const project = (modules: string[], links: [string, string][]): Project => ({
  format: 'arnia.project',
  version: 2,
  id: 'p',
  name: 'P',
  description: '',
  modules: modules.map((id) => ({ id, type: 'instructions', name: id, config: {} })),
  connections: links.map(([from, to]) => ({ from: { module: from, port: 'text' }, to: { module: to, port: 'x' } })),
  permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
})

describe('disposizione del diagramma', () => {
  const place = (p: Project) => Object.fromEntries(layout(p).nodes.map((n) => [n.id, [n.column, n.row]]))

  it('mette ogni modulo dopo quelli da cui riceve, senza sovrapposizioni', () => {
    const p = project(['a', 'b', 'c', 'd', 'e'], [['a', 'c'], ['b', 'c'], ['c', 'd'], ['a', 'd'], ['c', 'e']])
    expect(place(p)).toEqual({ a: [0, 0], b: [0, 1], c: [1, 0], d: [2, 0], e: [2, 1] })
    const plan = layout(p)
    expect(new Set(plan.nodes.map((n) => `${n.x},${n.y}`)).size).toBe(5)
    expect(plan.edges).toHaveLength(5)
    expect(plan.width).toBe(NODE.margin * 2 + 3 * NODE.width + 2 * NODE.gapX)
    expect(plan.height).toBe(NODE.margin * 2 + 2 * NODE.height + NODE.gapY)
  })

  it('regge progetti vuoti, cicli e collegamenti rotti', () => {
    expect(layout(project([], []))).toMatchObject({ nodes: [], edges: [] })
    const cyclic = layout(project(['a', 'b'], [['a', 'b'], ['b', 'a'], ['a', 'manca']]))
    expect(cyclic.nodes).toHaveLength(2)
    expect(cyclic.edges).toHaveLength(2)
    expect(new Set(cyclic.nodes.map((n) => `${n.x},${n.y}`)).size).toBe(2)
  })
})

describe('zona Diagramma', () => {
  const zone = () => screen.getByRole('region', { name: 'Diagramma' })

  it('descrive il flusso a parole e nasconde il disegno agli screen reader', async () => {
    const { container } = render(<App lang="it" />)
    expect(zone().querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
    expect(zone().querySelector('figcaption')?.textContent).toBe(
      'Diagramma di Assistente: 4 moduli, 3 collegamenti. Domanda consegna a Modello. Istruzioni consegna a Modello. ' +
        'Modello consegna a Risposta. Il diagramma si dispone da solo e segue la Struttura. Per cambiarlo, lavora nella Struttura.',
    )
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations.map((v) => v.id)).toEqual([])
  })

  it('segue le modifiche e la selezione della Struttura', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    const node = (id: string) => zone().querySelector(`[data-module="${id}"]`)!
    expect(node('domanda').getAttribute('class')).toContain('is-selected')
    act(() => screen.getAllByRole('treeitem')[1].focus())
    expect(node('modello').getAttribute('class')).toContain('is-selected')
    expect(node('domanda').getAttribute('class')).not.toContain('is-selected')

    await user.keyboard('{Delete}')
    expect(zone().querySelectorAll('[data-module]')).toHaveLength(3)
    expect(zone().querySelectorAll('.diagram-edge')).toHaveLength(0)
    expect(zone().querySelector('figcaption')?.textContent).toContain('Domanda non è collegato.')
    expect(node('risposta').getAttribute('class')).toContain('has-problem')
    await user.keyboard('{Control>}z{/Control}')
    expect(zone().querySelectorAll('.diagram-edge')).toHaveLength(3)
  })

  it('un clic su un modulo del disegno lo seleziona nella Struttura', () => {
    render(<App lang="it" />)
    fireEvent.click(zone().querySelector('[data-module="risposta"]')!)
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Risposta. qui finisce')
  })

  it('si nasconde e si mostra con un comando, e F6 la salta quando è nascosta', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    await user.keyboard('{Shift>}{F6}{F6}{/Shift}')
    expect(document.activeElement).toBe(zone())
    await user.keyboard(DIAGRAM)
    expect(status()).toBe('Diagramma nascosto.')
    expect(screen.queryByRole('region', { name: 'Diagramma' })).toBeNull()
    expect(document.activeElement?.getAttribute('role')).toBe('treeitem')
    await user.keyboard('{Shift>}{F6}{/Shift}{Shift>}{F6}{/Shift}')
    expect(document.activeElement?.closest('section')?.querySelector('h2')?.textContent).toBe('Registro')
    await user.keyboard(DIAGRAM)
    expect(status()).toBe('Diagramma mostrato.')
    expect(zone()).toBeTruthy()
  })
})
