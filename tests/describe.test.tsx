import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../src/renderer/src/App'
import type { Services } from '../src/renderer/src/services'
import { motoreLocale, type LocalServices } from './fixtures/motore-locale'
import { buildProject, planPrompt, readPlan, type Plan } from '../src/shared/describe'
import { runProject, type ModelCall, type RunHost } from '../src/shared/engine'
import { validate } from '../src/shared/graph'
import { builtinModules } from '../src/shared/modules'
import { powersOf } from '../src/shared/powers'
import { loadProject, serializeProject } from '../src/shared/project'
import { DEFAULT_SETTINGS } from '../src/shared/settings'
import { emptyProject } from '../src/renderer/src/util'

const base: Plan = {
  name: 'Assistente resi',
  question: 'Che cosa ti serve?',
  instructions: 'Rispondi sui resi.',
  readFiles: false,
  writeFiles: false,
  web: false,
  documents: false,
  approval: false,
  conditionWords: '',
  otherwise: '',
}
const using = { profile: 'ollama', model: 'm' }
const problems = (plan: Plan) => validate(buildProject(plan, 'it', using), builtinModules).map((p) => `${p.code}:${p.moduleId}.${p.fieldId ?? p.portId}`)

describe('lettura delle scelte del modello', () => {
  it('legge sì e no scritti in vari modi, anche tra altre parole', () => {
    const plan = readPlan(
      'Ecco il progetto:\n{"name": "Resi", "question": "Che cosa chiedi?", "instructions": "Rispondi.", "reads_files": "sì", "writes_files": "no", "reads_web": "Yes", "uses_documents": true, "asks_approval": "si, sempre", "condition_words": "", "otherwise_instructions": ""}',
    )
    expect(plan).toEqual({ ...base, name: 'Resi', question: 'Che cosa chiedi?', instructions: 'Rispondi.', readFiles: true, web: true, documents: true, approval: true })
  })

  it('i campi che mancano valgono no; senza istruzioni non c’è progetto', () => {
    expect(readPlan('{"instructions": "Fai."}')).toEqual({ ...base, name: '', question: '', instructions: 'Fai.' })
    expect(readPlan('{"name": "x"}')).toBeNull()
    expect(readPlan('non lo so')).toBeNull()
    expect(readPlan('[1, 2]')).toBeNull()
    expect(readPlan('{rotto')).toBeNull()
  })

  it('una condizione vale solo se ci sono le parole e le istruzioni per l’altra strada', () => {
    expect(readPlan('{"instructions": "a", "condition_words": "reso", "otherwise_instructions": ""}')?.conditionWords).toBe('')
    expect(readPlan('{"instructions": "a", "condition_words": "reso, rimborso", "otherwise_instructions": "b"}')).toMatchObject({
      conditionWords: 'reso, rimborso',
      otherwise: 'b',
    })
  })

  it('le istruzioni al modello esistono nelle due lingue e nominano tutti i campi', () => {
    for (const lang of ['it', 'en'] as const) {
      for (const field of ['name', 'question', 'instructions', 'reads_files', 'writes_files', 'reads_web', 'uses_documents', 'asks_approval', 'condition_words', 'otherwise_instructions']) {
        expect(planPrompt(lang)).toContain(`${field}:`)
      }
    }
  })
})

describe('dalle scelte al progetto', () => {
  it('ogni combinazione di scelte dà un progetto valido, a cui manca al più una cartella', () => {
    const flags = ['readFiles', 'writeFiles', 'web', 'documents', 'approval', 'condition'] as const
    for (let mask = 0; mask < 1 << flags.length; mask++) {
      const on = (flag: (typeof flags)[number]) => (mask & (1 << flags.indexOf(flag))) !== 0
      const plan: Plan = {
        ...base,
        readFiles: on('readFiles'),
        writeFiles: on('writeFiles'),
        web: on('web'),
        documents: on('documents'),
        approval: on('approval'),
        conditionWords: on('condition') ? 'reso' : '',
        otherwise: on('condition') ? 'Rispondi in generale.' : '',
      }
      for (const lang of ['it', 'en'] as const) {
        const project = buildProject(plan, lang, using)
        expect(loadProject(JSON.parse(serializeProject(project)))).toMatchObject({ ok: true })
      }
      // I documenti stanno nei Documenti del progetto (`source: 'project'`): non manca una cartella.
      const expected = [...(plan.readFiles || plan.writeFiles ? ['missing-field:agente.folder'] : [])]
      expect(problems(plan).sort()).toEqual(expected.sort())
    }
  })

  it('il progetto può fare solo ciò che le scelte dicono', () => {
    const powers = (plan: Plan) =>
      powersOf(buildProject(plan, 'it', using))
        .filter((p) => p.kind !== 'model')
        .map((p) => (p.kind === 'write' ? `write:${p.asks ? 'chiede' : 'senza chiedere'}` : p.kind))
    expect(powers(base)).toEqual([])
    expect(powers({ ...base, web: true })).toEqual(['web'])
    expect(powers({ ...base, writeFiles: true })).toEqual(['read', 'write:chiede'])
    expect(powers({ ...base, documents: true, approval: true }).sort()).toEqual(['read', 'review'])
  })

  it('un agente con strumenti e una condizione: la richiesta prende la strada giusta', async () => {
    const project = buildProject({ ...base, web: true, conditionWords: 'reso', otherwise: 'Rispondi in generale.' }, 'it', using)
    expect(project.modules.map((m) => m.type)).toEqual(['input', 'instructions', 'agent', 'condition', 'instructions', 'model', 'merge', 'output'])
    expect(validate(project, builtinModules)).toEqual([])
    const ask = async (question: string) => {
      const calls: ModelCall[] = []
      let out = ''
      await runProject(project, {
        askInput: async () => question,
        chat: async (call) => (calls.push(call), { text: `risposta a ${call.messages[0].content}` }),
        emit: (e) => {
          if (e.type === 'output') out = e.text
        },
      })
      return { calls, out }
    }
    const yes = await ask('Vorrei fare un reso')
    expect(yes.calls).toHaveLength(1)
    expect(yes.calls[0].tools?.map((t) => t.name)).toEqual(['fetch_url'])
    expect(yes.out).toContain('Rispondi sui resi.')
    const no = await ask('Che ore sono?')
    expect(no.calls[0].tools).toBeUndefined()
    expect(no.out).toBe('risposta a Rispondi in generale.')
  })

  it('senza nome né domanda usa parole sue, e l’identificativo è sempre valido', () => {
    const project = buildProject({ ...base, name: '', question: '' }, 'it', using)
    expect(project).toMatchObject({ name: 'Nuovo agente', id: 'nuovo-agente' })
    expect(project.modules[0].config.question).toBe('Che cosa vuoi chiedere?')
    expect(buildProject({ ...base, name: '   Città & Più!!   ' }, 'it', using).id).toBe('citta-piu')
    expect(loadProject(JSON.parse(serializeProject(buildProject({ ...base, name: '???' }, 'it', using))))).toMatchObject({ ok: true })
  })
})

describe('creazione da descrizione nell’interfaccia', () => {
  const status = () => {
    // Le notizie urgenti (un'esecuzione interrotta) hanno un canale loro; l'altro resta vuoto.
    const urgent = document.querySelector('[data-channel="urgent"]')?.textContent?.trim()
    return urgent || screen.getAllByRole('status').at(-1)!.textContent!.trim()
  }
  const services = (chat: RunHost['chat'], more: Partial<LocalServices> = {}) => motoreLocale({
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
      { id: 'remoto', name: 'Servizio remoto', baseUrl: 'https://api.example.com/v1', local: false, hasKey: true, builtin: false },
      { id: 'ollama', name: 'Ollama, sul computer', baseUrl: 'http://localhost:11434/v1', local: true, hasKey: false, builtin: true },
    ],
    saveProfile: async () => ({ ok: false, code: 'not-found' }),
    removeProfile: async () => {},
    listModels: async (id) => ({ ok: true, models: [id === 'ollama' ? 'llama3.2' : 'grande'] }),
    chat,
    ...more,
  })
  const open = async (s: Services) => {
    const user = userEvent.setup()
    render(<App lang="it" services={s} />)
    await new Promise((resolve) => setTimeout(resolve, 50))
    await user.keyboard('{Control>}{Shift>}p{/Shift}{/Control}')
    await user.keyboard('nuovo da descrizione{Enter}')
    return user
  }
  const reply = JSON.stringify({
    name: 'Assistente resi',
    question: 'Che cosa ti serve?',
    instructions: 'Rispondi sui resi leggendo le pagine indicate.',
    reads_web: 'si',
    asks_approval: 'si',
    condition_words: 'reso',
    otherwise_instructions: 'Rispondi in generale.',
  })

  it('dalla descrizione nasce un progetto valido, aperto nella Struttura, e dice che cosa contiene', async () => {
    const calls: ModelCall[] = []
    const user = await open(services(async (call) => (calls.push(call), { text: reply })))
    const dialog = await screen.findByRole('dialog', { name: 'Descrivi l’agente che vuoi' })
    const box = within(dialog).getByLabelText('Che cosa deve fare l’agente')
    expect(document.activeElement).toBe(box)
    // Sceglie prima il modello sul computer, e lo dice prima che la persona scriva.
    expect(dialog.textContent).toContain('Userò il modello llama3.2 di Ollama, sul computer: la descrizione resta su questo computer.')
    await user.keyboard('Risponde sui resi leggendo le pagine web che indico, e io approvo prima.')
    await user.keyboard('{Control>}{Enter}{/Control}')
    await waitFor(() =>
      expect(status()).toBe(
        'Creato Assistente resi dalla descrizione, con 10 moduli. Contiene: lettura di pagine web; una condizione sulle parole reso; la tua approvazione prima di consegnare. Le istruzioni le ha scritte un modello: rileggile nella Struttura e correggi ciò che non va.',
      ),
    )
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ profile: 'ollama', model: 'llama3.2', json: true })
    expect(calls[0].messages.at(-1)).toEqual({ role: 'user', content: 'Risponde sui resi leggendo le pagine web che indico, e io approvo prima.' })
    expect(document.title).toBe('Assistente resi — Arnia')
    expect(screen.queryByRole('region', { name: 'Problemi' })).toBeNull()
    expect(document.querySelector('footer.status-bar')?.textContent).toContain('Nessun problema')
    expect(document.activeElement?.getAttribute('aria-label')).toContain('Domanda. consegna a: ')
  })

  it('dalla pagina Progetti: la richiesta si apre subito e riempie il progetto vuoto appena creato, con il suo nome', async () => {
    const saved: { path: string | null; text: string }[] = []
    const created: string[] = []
    const empty = { ...emptyProject('Il mio agente'), id: 'p-vuoto123456' }
    const s = services(async () => ({ text: reply }), {
      saveProject: async (path, text) => (saved.push({ path, text }), path),
      projects: {
        create: async (p: { name: string }) => (created.push(p.name), { file: 'x.arnia.json', path: '/Arnia/x.arnia.json' }),
      } as unknown as Services['projects'],
    })
    const user = userEvent.setup()
    render(<App lang="it" services={s} opened={{ path: '/Arnia/il-mio-agente.arnia.json', text: serializeProject(empty), origin: 'this-computer' }} startWith="describe" />)
    const dialog = await screen.findByRole('dialog', { name: 'Descrivi l’agente che vuoi' })
    await user.type(within(dialog).getByLabelText('Che cosa deve fare l’agente'), 'Risponde sui resi.')
    await user.keyboard('{Control>}{Enter}{/Control}')
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(created).toEqual([])
    expect(saved[0].path).toBe('/Arnia/il-mio-agente.arnia.json')
    expect(JSON.parse(saved[0].text)).toMatchObject({ id: 'p-vuoto123456', name: 'Il mio agente' })
    expect(JSON.parse(saved[0].text).modules.length).toBeGreaterThan(1)
    expect(document.title).toBe('Il mio agente — Arnia')
  })

  it('se serve una cartella dice che resta da sceglierla', async () => {
    const user = await open(services(async () => ({ text: '{"name": "Archivio", "instructions": "Riordina.", "writes_files": "si"}' })))
    await screen.findByRole('dialog', { name: 'Descrivi l’agente che vuoi' })
    await user.keyboard('Riordina i miei appunti{Control>}{Enter}{/Control}')
    await waitFor(() => expect(status()).toContain('Contiene: lettura di file; scrittura di file, chiedendo il permesso. Resta una cosa da completare, nella zona Problemi.'))
  })

  it('riprova una volta; se il modello non ci riesce lo dice e non cambia nulla', async () => {
    let calls = 0
    const user = await open(services(async () => (calls++, { text: 'Non ho capito.' })))
    await screen.findByRole('dialog', { name: 'Descrivi l’agente che vuoi' })
    await user.keyboard('Qualcosa{Control>}{Enter}{/Control}')
    await waitFor(() => expect(status()).toContain('Il modello non è riuscito a ricavare un progetto dalla descrizione.'))
    expect(calls).toBe(2)
    expect(document.title).toBe('Assistente — Arnia')
  })

  it('con il solo servizio a chiave avvisa prima che la descrizione esce dal computer', async () => {
    await open(
      services(async () => ({ text: reply }), {
        listModels: async (id) => (id === 'remoto' ? { ok: true, models: ['grande'] } : { ok: false, code: 'unreachable', message: '' }),
      }),
    )
    const dialog = await screen.findByRole('dialog', { name: 'Descrivi l’agente che vuoi' })
    expect(dialog.textContent).toContain('Userò il modello grande di Servizio remoto: la descrizione esce da questo computer.')
  })

  it('senza nessun modello spiega che cosa serve; una descrizione vuota non fa nulla', async () => {
    await open(services(async () => ({ text: reply }), { listModels: async () => ({ ok: false, code: 'unreachable', message: '' }) }))
    await waitFor(() => expect(status()).toContain('Per creare da una descrizione serve un modello.'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('un errore del servizio viene detto, e nulla cambia', async () => {
    const user = await open(
      services(async () => {
        throw { code: 'unreachable', message: 'connessione rifiutata' }
      }),
    )
    await screen.findByRole('dialog', { name: 'Descrivi l’agente che vuoi' })
    await user.keyboard('Qualcosa{Control>}{Enter}{/Control}')
    await waitFor(() => expect(status()).toBe('Non riesco a raggiungere il modello: connessione rifiutata. Non è cambiato nulla.'))
  })
})
