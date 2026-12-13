import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../src/renderer/src/App'
import type { Services } from '../src/renderer/src/services'
import { motoreLocale } from './fixtures/motore-locale'
import { runProject, type ModelCall, type RunEvent, type RunHost, type ToolRequest } from '../src/shared/engine'
import { validate } from '../src/shared/graph'
import type { KnowledgeRequest, KnowledgeResult } from '../src/shared/knowledge'
import { builtinModules } from '../src/shared/modules'
import { powersOf } from '../src/shared/powers'
import { loadProject, type Project } from '../src/shared/project'
import { DEFAULT_SETTINGS } from '../src/shared/settings'

const FOLDER = 'C:\\Documenti'
const link = (from: string, to: string) => {
  const [a, b] = [from.split('.'), to.split('.')]
  return { from: { module: a[0], port: a[1] }, to: { module: b[0], port: b[1] } }
}

/** Domanda → Conoscenza → Modello (con le Istruzioni) → Risposta. */
const project = (config: Record<string, unknown> = {}): Project => ({
  format: 'arnia.project',
  version: 2,
  id: 'documenti',
  name: 'Risponde dai documenti',
  description: '',
  modules: [
    { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Domanda?' } },
    { id: 'regole', type: 'instructions', name: 'Regole', config: { text: 'Rispondi solo con ciò che trovi nei documenti.' } },
    { id: 'documenti', type: 'knowledge', name: 'Documenti', config: { folder: FOLDER, mode: 'search', maxChars: 6000, ...config } },
    { id: 'modello', type: 'model', name: 'Modello', config: { profile: 'ollama', model: 'llama3.2', instructionsAs: 'system' } },
    { id: 'risposta', type: 'output', name: 'Risposta', config: {} },
  ],
  connections: [
    link('domanda.text', 'documenti.query'),
    link('domanda.text', 'modello.prompt'),
    link('regole.text', 'modello.instructions'),
    link('documenti.text', 'modello.instructions'),
    link('modello.text', 'risposta.text'),
  ],
  permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
})

const found = (over: Partial<KnowledgeResult> = {}): KnowledgeResult => ({
  text: '<document name="orari.txt" part="1/1">\nIl sabato è aperto la mattina.\n</document>',
  files: 4,
  passages: 1,
  used: ['orari.txt'],
  tooLarge: [],
  tooLargeCount: 0,
  notText: [],
  notTextCount: 0,
  truncated: false,
  cut: false,
  ...over,
})

describe('Conoscenza nel motore', () => {
  async function run(p: Project, knowledge?: RunHost['knowledge']) {
    const events: RunEvent[] = []
    const calls: ModelCall[] = []
    const asked: KnowledgeRequest[] = []
    const outcome = await runProject(p, {
      askInput: async () => 'Siete aperti il sabato?',
      chat: async (call) => (calls.push(call), { text: 'Sì, la mattina.' }),
      emit: (event) => events.push(event),
      knowledge: knowledge && ((id, request, signal) => (asked.push(request), knowledge(id, request, signal))),
    })
    return { outcome, events, calls, asked }
  }

  it('il progetto è valido, si rilegge dal file e dichiara che legge la cartella', () => {
    expect(validate(project(), builtinModules)).toEqual([])
    expect(loadProject(JSON.parse(JSON.stringify(project()))).ok).toBe(true)
    expect(validate(project({ folder: '' }), builtinModules).map((x) => `${x.code}:${x.fieldId}`)).toEqual(['missing-field:folder'])
    expect(powersOf(project()).filter((p) => p.kind === 'read')).toEqual([{ module: 'Documenti', type: 'knowledge', inner: false, kind: 'read', folder: FOLDER }])
  })

  it('chiede i brani per la domanda e li unisce alle istruzioni del modello', async () => {
    const r = await run(project(), async () => found())
    expect(r.outcome).toBe('done')
    expect(r.asked).toEqual([{ source: 'folder', folder: FOLDER, query: 'Siete aperti il sabato?', mode: 'search', maxChars: 6000, path: ['documenti'], site: 'documenti#1' }])
    expect(r.calls[0].messages).toEqual([
      {
        role: 'system',
        content:
          'Rispondi solo con ciò che trovi nei documenti.\n\n<document name="orari.txt" part="1/1">\nIl sabato è aperto la mattina.\n</document>',
      },
      { role: 'user', content: 'Siete aperti il sabato?' },
    ])
    const step = r.events.find((e) => e.type === 'step' && e.moduleId === 'documenti')
    expect(step).toMatchObject({ received: ['Siete aperti il sabato?'], knowledge: { files: 4, passages: 1, mode: 'search', maxChars: 6000 } })
    expect(step && 'knowledge' in step && step.knowledge).not.toHaveProperty('text')
  })

  it('se non trova nulla al modello restano le sole istruzioni', async () => {
    const r = await run(project({ mode: 'all', maxChars: 50 }), async () => found({ text: '', passages: 0, used: [] }))
    expect(r.asked[0]).toMatchObject({ mode: 'all', maxChars: 6000 })
    expect(r.calls[0].messages[0]).toEqual({ role: 'system', content: 'Rispondi solo con ciò che trovi nei documenti.' })
  })

  it('se la cartella non si può leggere l’esecuzione si ferma, e il modello non viene interrogato', async () => {
    const refused = await run(project(), async () => {
      throw { code: 'folder-not-approved', message: '' }
    })
    expect(refused.outcome).toBe('error')
    expect(refused.calls).toEqual([])
    expect(refused.events.find((e) => e.type === 'error')).toMatchObject({ code: 'module', moduleId: 'documenti' })
    expect((await run(project(), undefined)).outcome).toBe('error')
  })
})

describe('Conoscenza nell’interfaccia', () => {
  const status = () => {
    // Le notizie urgenti (un'esecuzione interrotta) hanno un canale loro; l'altro resta vuoto.
    const urgent = document.querySelector('[data-channel="urgent"]')?.textContent?.trim()
    return urgent || screen.getAllByRole('status').at(-1)!.textContent!.trim()
  }
  const steps = () => [...screen.getByRole('region', { name: 'Registro' }).querySelectorAll('ol.steps li')].map((li) => li.textContent)
  const log = () => [...screen.getByRole('region', { name: 'Registro' }).querySelectorAll('ol.log li')].map((li) => li.textContent)
  function fake(answer: () => Promise<string>) {
    const tools: ToolRequest[] = []
    const prompts: ModelCall[] = []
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
      readProjectFile: async () => null,
      listServers: async () => [],
      saveServer: async () => ({ ok: false, code: 'bad-name' }),
      removeServer: async () => {},
      discoverServer: async (id) => ({ ok: false, code: 'unknown-server', message: id }),
      setToolPolicy: async () => null,
      notify: () => {},
      chooseFolder: async () => null,
      runTool: async (request) => (tools.push(request), answer()),
      getSettings: async () => DEFAULT_SETTINGS,
      setSettings: async (patch) => ({ ...DEFAULT_SETTINGS, ...patch }),
      listProfiles: async () => [
        { id: 'ollama', name: 'Ollama, sul computer', baseUrl: 'http://localhost:11434/v1', local: true, hasKey: false, builtin: true },
      ],
      saveProfile: async () => ({ ok: false, code: 'not-found' }),
      removeProfile: async () => {},
      listModels: async () => ({ ok: true, models: ['llama3.2'] }),
      chat: async (call) => (prompts.push(call), { text: 'Sì, la mattina.' }),
    })
    return { services, tools, prompts }
  }
  const start = async (services: Services, p = project()) => {
    const user = userEvent.setup()
    render(<App lang="it" initial={p} services={services} />)
    await user.keyboard('{F5}')
    await screen.findByRole('dialog', { description: /^Da Domanda,/ })
    await user.keyboard('Siete aperti il sabato?{Enter}')
  }

  it('la Libreria offre il modulo e la Struttura mostra i due testi che arrivano al modello', () => {
    render(<App lang="it" initial={project()} />)
    expect(screen.getAllByRole('option').map((o) => o.textContent).join(' | ')).toMatch(/Conoscenza/)
    const labels = screen.getAllByRole('treeitem').map((item) => item.getAttribute('aria-label')).join(' | ')
    expect(labels).toMatch(/Documenti\. Conoscenza\. consegna a: Modello/)
  })

  it('un modulo di prima, senza «Dove cercare», mostra «Una cartella» senza scriverlo nel progetto', async () => {
    const p = project()
    render(<App lang="it" initial={p} />)
    const item = screen.getAllByRole('treeitem').find((i) => i.getAttribute('aria-label')?.startsWith('Documenti.'))!
    item.focus()
    const props = await screen.findByRole('region', { name: 'Proprietà' })
    const where = (await within(props).findByLabelText(/Dove cercare/)) as HTMLSelectElement
    expect(where.value).toBe('folder')
    expect([...where.options].map((o) => o.textContent)).toEqual(['I documenti del progetto', 'Una cartella'])
    expect(within(props).getByLabelText(/Cartella dei documenti/)).toBeTruthy()
    expect(p.modules.find((m) => m.id === 'documenti')!.config).not.toHaveProperty('source')
  })

  it('dice quanti documenti ha letto e da quali vengono i brani', async () => {
    const { services, tools, prompts } = fake(async () => JSON.stringify(found()))
    await start(services)
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Risposta: Sì, la mattina.'))
    // Percorso e identificativo stanno fuori dagli argomenti, con l'esecuzione registrata: il processo principale li controlla.
    expect(tools).toEqual([
      {
        name: 'knowledge',
        args: { source: 'folder', query: 'Siete aperti il sabato?', mode: 'search', maxChars: 6000 },
        folder: FOLDER,
        path: ['documenti'],
        inner: false,
        site: 'documenti#1',
        runId: 'esecuzione-1',
      },
    ])
    expect(log()).toContain('Documenti: documenti letti: 4. Brani passati: 1, da orari.txt.')
    expect(steps().find((s) => s?.startsWith('Documenti.'))).toMatch(/Documenti letti: 4\. Brani passati: 1, da orari\.txt\.$/)
    expect(prompts[0].messages.map((m) => m.content).join('\n')).toContain('Il sabato è aperto la mattina.')
  })

  it('comunica i limiti: file saltati, cartella troppo piena, testo tagliato', async () => {
    const { services } = fake(async () =>
      JSON.stringify(
        found({ tooLarge: ['manuale.txt'], tooLargeCount: 3, notText: ['foto.jpg', 'contratto.pdf'], notTextCount: 2, truncated: true, cut: true }),
      ),
    )
    await start(services)
    await waitFor(() => expect(status()).toMatch(/^Esecuzione terminata/))
    expect(log()).toContain(
      'Documenti: documenti letti: 4. Brani passati: 1, da orari.txt. Saltati perché più grandi di 1 MB: 3, cioè manuale.txt, e altri. Saltati perché non sono file di testo: 2, cioè foto.jpg, contratto.pdf. La cartella ha troppi documenti: alcuni non sono stati letti. Una parte del testo utile è rimasta fuori dal limite di 6000 caratteri.',
    )
  })

  it('dice quando nessun brano riguarda la domanda, quando la cartella è vuota e quando passa tutto', async () => {
    const cases: [Partial<KnowledgeResult>, Record<string, unknown>, string][] = [
      [{ text: '', passages: 0, used: [] }, {}, 'Documenti: documenti letti: 4. Nessun brano riguarda la domanda.'],
      [{ text: '', passages: 0, used: [], files: 0 }, {}, 'Documenti: nella cartella non ci sono documenti di testo.'],
      [{ passages: 2, used: ['a.txt', 'b.txt'] }, { mode: 'all' }, 'Documenti: documenti passati: 2 su 4.'],
    ]
    for (const [result, config, sentence] of cases) {
      const { services } = fake(async () => JSON.stringify(found(result)))
      await start(services, project(config))
      await waitFor(() => expect(status()).toMatch(/^Esecuzione terminata/))
      expect(log()).toContain(sentence)
      document.body.innerHTML = ''
    }
  })

  it('una cartella non scelta su questo computer, o sparita, ferma l’esecuzione con una spiegazione', async () => {
    const refused = fake(async () => {
      throw { code: 'folder-not-approved', message: '' }
    })
    await start(refused.services)
    await waitFor(() => expect(status()).toMatch(/^Esecuzione interrotta/))
    expect(status()).toMatch(/Documenti/)
    expect(refused.prompts).toEqual([])
    document.body.innerHTML = ''
    const gone = fake(async () => {
      throw { code: 'not-found', message: 'The folder of the documents no longer exists.' }
    })
    await start(gone.services)
    await waitFor(() =>
      expect(status()).toBe('Esecuzione interrotta. Documenti: la cartella dei documenti non esiste più. Sceglila di nuovo nelle Proprietà.'),
    )
  })
})
