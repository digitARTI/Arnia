import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../src/renderer/src/App'
import { motoreLocale } from './fixtures/motore-locale'
import { retryable, runProject, type ModelCall, type RunEvent, type RunHost } from '../src/shared/engine'
import { validate } from '../src/shared/graph'
import { builtinModules, definitionOf, errorPolicy } from '../src/shared/modules'
import type { ChatResult } from '../src/shared/openai'
import type { Project } from '../src/shared/project'
import { DEFAULT_SETTINGS } from '../src/shared/settings'

const permissions = { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 }
const link = (from: string, to: string) => {
  const [a, b] = [from.split('.'), to.split('.')]
  return { from: { module: a[0], port: a[1] }, to: { module: b[0], port: b[1] } }
}
const make = (name: string, modules: Project['modules'], connections: Project['connections']): Project => ({
  format: 'arnia.project',
  version: 2,
  id: name.toLowerCase().replace(/\W+/g, '-'),
  name,
  description: '',
  modules,
  connections,
  permissions,
})
const model = (id: string, name: string, profile: string, config: Record<string, unknown> = {}): Project['modules'][number] => ({
  id,
  type: 'model',
  name,
  config: { profile, model: 'm', instructionsAs: 'system', ...config },
})

/** Domanda → Modello → Risposta. */
const plain = (config: Record<string, unknown> = {}): Project =>
  make(
    'Semplice',
    [
      { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Domanda?' } },
      model('modello', 'Modello', 'remoto', config),
      { id: 'risposta', type: 'output', name: 'Risposta', config: {} },
    ],
    [link('domanda.text', 'modello.prompt'), link('modello.text', 'risposta.text')],
  )

/** Domanda → Modello (remoto); se fallisce → Riserva (sul computer); le due risposte si riuniscono. */
const backed = (config: Record<string, unknown> = {}): Project =>
  make(
    'Con riserva',
    [
      { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Domanda?' } },
      model('modello', 'Modello', 'remoto', { onError: 'fallback', ...config }),
      model('riserva', 'Riserva', 'ollama'),
      { id: 'unisci', type: 'merge', name: 'Unisci', config: {} },
      { id: 'risposta', type: 'output', name: 'Risposta', config: {} },
    ],
    [
      link('domanda.text', 'modello.prompt'),
      link('modello.error', 'riserva.prompt'),
      link('modello.text', 'unisci.texts'),
      link('riserva.text', 'unisci.texts'),
      link('unisci.text', 'risposta.text'),
    ],
  )

const down = { code: 'unreachable', message: 'no answer' }

/** Un servizio che fallisce le prime `failures` volte per il profilo "remoto", con l'errore dato. */
function flaky(failures: number, error: unknown = down) {
  const calls: ModelCall[] = []
  let failed = 0
  const chat = async (call: ModelCall): Promise<ChatResult> => {
    calls.push(call)
    if (call.profile === 'remoto' && failed < failures) {
      failed += 1
      throw error
    }
    return { text: `Risposta di ${call.profile}` }
  }
  return { calls, chat }
}

async function run(project: Project, chat: RunHost['chat'], overrides: Partial<RunHost> = {}) {
  const events: RunEvent[] = []
  const outcome = await runProject(project, { askInput: async () => 'Ciao', chat, emit: (e) => events.push(e), retryDelayMs: 1, ...overrides })
  return {
    outcome,
    events,
    retries: events.filter((e) => e.type === 'retry').map((e) => e.type === 'retry' && `${e.attempt}/${e.of}`),
    outputs: events.filter((e) => e.type === 'output').map((e) => e.type === 'output' && e.text),
    error: events.find((e) => e.type === 'error'),
    skipped: events.filter((e) => e.type === 'skipped').map((e) => e.type === 'skipped' && e.moduleId),
  }
}

describe('che cosa fare se un modulo non riesce: le regole', () => {
  it('l’uscita "Se fallisce" esiste solo se il modulo la chiede', () => {
    const outputs = (config: Record<string, unknown>) => definitionOf(builtinModules, { type: 'model', config })!.outputs.map((p) => p.id)
    expect(outputs({})).toEqual(['text'])
    expect(outputs({ onError: 'fallback' })).toEqual(['text', 'error'])
    expect(validate(backed(), builtinModules)).toEqual([])
    // Tolta la scelta, il collegamento da "Se fallisce" diventa un problema da correggere.
    expect(validate(backed({ onError: 'stop' }), builtinModules).map((p) => p.code)).toContain('broken-connection')
    for (const type of ['model', 'agent', 'knowledge', 'subagent', 'loop']) {
      expect(builtinModules.get(type)!.fields.map((f) => f.id)).toEqual(expect.arrayContaining(['retries', 'onError']))
    }
    expect(builtinModules.get('condition')!.fields.map((f) => f.id)).not.toContain('retries')
  })

  it('i tentativi stanno tra 0 e 5', () => {
    expect(errorPolicy({})).toEqual({ retries: 0, fallback: false })
    expect(errorPolicy({ retries: 99, onError: 'fallback' })).toEqual({ retries: 5, fallback: true })
    expect(errorPolicy({ retries: -3 }).retries).toBe(0)
    expect(errorPolicy({ retries: 'tre' }).retries).toBe(0)
  })

  it('si riprova solo dopo errori che possono passare da soli', () => {
    const failure = (cause: unknown) => ({ type: 'error' as const, code: 'module' as const, cause })
    expect(retryable(failure({ code: 'unreachable' }))).toBe(true)
    expect(retryable(failure({ code: 'http', status: 503 }))).toBe(true)
    expect(retryable(failure({ code: 'http', status: 429 }))).toBe(true)
    expect(retryable(failure(new Error('rete caduta')))).toBe(true)
    expect(retryable(failure({ code: 'http', status: 401 }))).toBe(false)
    expect(retryable(failure({ code: 'http', status: 400 }))).toBe(false)
    expect(retryable(failure({ code: 'unknown-profile' }))).toBe(false)
    expect(retryable(failure({ code: 'folder-not-approved' }))).toBe(false)
    expect(retryable({ type: 'error', code: 'max-steps' })).toBe(false)
  })
})

describe('riprova', () => {
  it('riprova e riesce', async () => {
    const service = flaky(2)
    const r = await run(plain({ retries: 2 }), service.chat)
    expect(r.outcome).toBe('done')
    expect(service.calls).toHaveLength(3)
    expect(r.retries).toEqual(['2/3', '3/3'])
    expect(r.outputs).toEqual(['Risposta di remoto'])
  })

  it('finiti i tentativi si ferma e dice quanti ne ha fatti', async () => {
    const service = flaky(99)
    const r = await run(plain({ retries: 2 }), service.chat)
    expect(r.outcome).toBe('error')
    expect(service.calls).toHaveLength(3)
    expect(r.error).toMatchObject({ code: 'module', moduleId: 'modello', cause: down, attempts: 3 })
  })

  it('senza tentativi in più, o con un errore che non passa da solo, non riprova', async () => {
    const none = flaky(99)
    expect((await run(plain(), none.chat)).error).not.toHaveProperty('attempts')
    expect(none.calls).toHaveLength(1)
    const refused = flaky(99, { code: 'http', status: 401, message: 'no' })
    const r = await run(plain({ retries: 3 }), refused.chat)
    expect(refused.calls).toHaveLength(1)
    expect(r.retries).toEqual([])
    expect(r.outcome).toBe('error')
  })

  it('fermare l’esecuzione interrompe anche l’attesa tra un tentativo e l’altro', async () => {
    const controller = new AbortController()
    const events: RunEvent[] = []
    const started = Date.now()
    const outcome = await runProject(
      plain({ retries: 3 }),
      {
        askInput: async () => 'Ciao',
        chat: flaky(99).chat,
        retryDelayMs: 60_000,
        emit: (e) => {
          events.push(e)
          if (e.type === 'retry') setTimeout(() => controller.abort(), 20)
        },
      },
      controller.signal,
    )
    expect(outcome).toBe('stopped')
    expect(Date.now() - started).toBeLessThan(5000)
    expect(events.at(-1)).toEqual({ type: 'stopped' })
  })

  it('un modulo di un progetto incluso riprova per conto suo, e lo dice a nome del modulo esterno', async () => {
    const inner = plain({ retries: 1 })
    const outer = make(
      'Fuori',
      [
        { id: 'testo', type: 'input', name: 'Testo', config: { question: 'Testo?' } },
        { id: 'sotto', type: 'subagent', name: 'Sotto', config: { project: inner } },
        { id: 'fine', type: 'output', name: 'Fine', config: {} },
      ],
      [link('testo.text', 'sotto.domanda'), link('sotto.risposta', 'fine.text')],
    )
    const r = await run(outer, flaky(1).chat)
    expect(r.outcome).toBe('done')
    expect(r.events.find((e) => e.type === 'retry')).toMatchObject({ moduleId: 'sotto', via: 'Modello', attempt: 2, of: 2 })
  })
})

describe('strada "Se fallisce"', () => {
  it('se il modulo riesce, la riserva non viene eseguita', async () => {
    const service = flaky(0)
    const r = await run(backed(), service.chat)
    expect(r.outputs).toEqual(['Risposta di remoto'])
    expect(r.skipped).toEqual(['riserva'])
    expect(service.calls.map((c) => c.profile)).toEqual(['remoto'])
  })

  it('se non riesce, ciò che aveva ricevuto va alla riserva e l’esecuzione termina bene', async () => {
    const service = flaky(99)
    const r = await run(backed(), service.chat)
    expect(r.outcome).toBe('done')
    expect(r.error).toBeUndefined()
    expect(service.calls.map((c) => `${c.profile}: ${c.messages.at(-1)!.content}`)).toEqual(['remoto: Ciao', 'ollama: Ciao'])
    expect(r.outputs).toEqual(['Risposta di ollama'])
    const step = r.events.find((e) => e.type === 'step' && e.moduleId === 'modello')
    expect(step).toMatchObject({ route: 'error', received: ['Ciao'], failure: { code: 'module', cause: down } })
  })

  it('prima riprova, poi prende la strada alternativa', async () => {
    const service = flaky(99)
    const r = await run(backed({ retries: 1 }), service.chat)
    expect(service.calls.map((c) => c.profile)).toEqual(['remoto', 'remoto', 'ollama'])
    expect(r.events.find((e) => e.type === 'step' && e.moduleId === 'modello')).toMatchObject({ failure: { attempts: 2 } })
    expect(r.outcome).toBe('done')
  })

  it('vale anche per errori che non passano da soli, come una chiave rifiutata', async () => {
    const service = flaky(99, { code: 'http', status: 401, message: 'no' })
    expect((await run(backed({ retries: 3 }), service.chat)).outputs).toEqual(['Risposta di ollama'])
    expect(service.calls).toHaveLength(2)
  })

  it('vale per il modulo Conoscenza: la domanda prosegue anche se la cartella non si legge', async () => {
    const p = make(
      'Documenti',
      [
        { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Domanda?' } },
        { id: 'documenti', type: 'knowledge', name: 'Documenti', config: { folder: 'C:\\Sparita', onError: 'fallback' } },
        { id: 'trovato', type: 'output', name: 'Trovato', config: {} },
        { id: 'senza', type: 'output', name: 'Senza documenti', config: {} },
      ],
      [link('domanda.text', 'documenti.query'), link('documenti.text', 'trovato.text'), link('documenti.error', 'senza.text')],
    )
    expect(validate(p, builtinModules)).toEqual([])
    const r = await run(p, flaky(0).chat, {
      knowledge: async () => {
        throw { code: 'not-found', message: 'gone' }
      },
    })
    expect(r.outcome).toBe('done')
    expect(r.events.filter((e) => e.type === 'output')).toEqual([{ type: 'output', moduleId: 'senza', text: 'Ciao' }])
  })

  it('fermare l’esecuzione non è un errore: non prende la strada alternativa', async () => {
    const controller = new AbortController()
    const events: RunEvent[] = []
    const outcome = await runProject(
      backed(),
      {
        askInput: async () => 'Ciao',
        chat: async () => {
          controller.abort()
          throw new Error('aborted')
        },
        emit: (e) => events.push(e),
      },
      controller.signal,
    )
    expect(outcome).toBe('stopped')
    expect(events.some((e) => e.type === 'step' && e.moduleId === 'modello')).toBe(false)
  })
})

describe('errori nell’interfaccia', () => {
  const status = () => {
    // Le notizie urgenti (un'esecuzione interrotta) hanno un canale loro; l'altro resta vuoto.
    const urgent = document.querySelector('[data-channel="urgent"]')?.textContent?.trim()
    return urgent || screen.getAllByRole('status').at(-1)!.textContent!.trim()
  }
  const steps = () => [...screen.getByRole('region', { name: 'Registro' }).querySelectorAll('ol.steps li')].map((li) => li.textContent)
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
      { id: 'remoto', name: 'Servizio remoto', baseUrl: 'https://api.example.com/v1', local: false, hasKey: true, builtin: false },
    ],
    saveProfile: async () => ({ ok: false, code: 'not-found' }),
    removeProfile: async () => {},
    listModels: async () => ({ ok: true, models: ['m'] }),
    chat,
  })
  const start = async (project: Project, chat: RunHost['chat']) => {
    const user = userEvent.setup()
    render(<App lang="it" initial={project} services={services(chat)} />)
    await user.keyboard('{F5}')
    await screen.findByRole('dialog', { description: /^Da Domanda,/ })
    await user.keyboard('Ciao{Enter}')
  }
  const why = 'Modello: il servizio non risponde. Controlla che il programma sia avviato.'

  it('dice che riprova, e poi dà la risposta', async () => {
    await start(plain({ retries: 1 }), flaky(1).chat)
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Risposta: Risposta di remoto'), { timeout: 4000 })
    expect(log()).toContain(`Non riuscito. ${why} Riprovo, tentativo 2 di 2.`)
  })

  it('quando si ferma spiega perché e quanti tentativi ha fatto', async () => {
    await start(plain({ retries: 1 }), flaky(99).chat)
    await waitFor(() => expect(status()).toBe(`Esecuzione interrotta. ${why} Tentativi fatti: 2.`), { timeout: 4000 })
  })

  it('la Struttura mostra la strada Non riesce e il Registro dice perché è stata presa', async () => {
    await start(backed(), flaky(99).chat)
    expect(screen.getAllByRole('treeitem').map((item) => item.getAttribute('aria-label')).join(' | ')).toMatch(
      /Modello\. Risposta: consegna a Unisci; strada Non riesce: consegna a Riserva/,
    )
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Risposta: Risposta di ollama'))
    expect(log()).toContain(`Non riuscito. ${why} Proseguo sulla strada Non riesce.`)
    expect(steps()).toContain(`Modello. Ha ricevuto: Ciao Non riuscito: ${why} Strada scelta: Non riesce.`)
  })

  it('con il servizio di riserva lo dice, nel Registro e a voce, e dà la risposta della riserva', async () => {
    await start(plain({ backupProfile: 'ollama', backupModel: 'm' }), flaky(99).chat)
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Risposta: Risposta di ollama'))
    const said = `Modello: il servizio principale non riesce. ${why} Passo alla riserva, Ollama, sul computer, modello m.`
    expect(log()).toContain(said)
    expect(steps()).toContain(`Passa alla riserva. ${said}`)
  })

  it('con un limite di spesa, una riserva in rete compare tra i Problemi', async () => {
    const project = plain({ priceIn: 1, priceOut: 1, backupProfile: 'remoto', backupModel: 'm' })
    project.permissions = { ...project.permissions, maxCostUsd: 1 }
    render(<App lang="it" initial={project} services={services(flaky(0).chat)} />)
    const zone = await screen.findByRole('region', { name: /Problemi/ })
    await waitFor(() => expect(zone.textContent).toContain('Modello: il progetto ha un limite di spesa, ma la riserva è un servizio in rete'))
  })
})
