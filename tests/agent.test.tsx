import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../src/renderer/src/App'
import { motoreLocale, type LocalServices } from './fixtures/motore-locale'
import { runProject, type ModelCall, type RunEvent, type RunHost, type ToolRequest } from '../src/shared/engine'
import { validate } from '../src/shared/graph'
import { builtinModules } from '../src/shared/modules'
import { streamChat, type ChatResult } from '../src/shared/openai'
import { loadProject, type Project } from '../src/shared/project'
import { DEFAULT_SETTINGS } from '../src/shared/settings'

const FOLDER = 'C:\\lavoro'

function project(config: Record<string, unknown> = {}): Project {
  const loaded = loadProject({
    format: 'arnia.project',
    version: 1,
    id: 'con-strumenti',
    name: 'Con strumenti',
    description: '',
    modules: [
      { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Che cosa devo fare?' } },
      {
        id: 'agente',
        type: 'agent',
        name: 'Agente',
        config: {
          profile: 'ollama',
          model: 'llama3.2',
          readFiles: true,
          writeFiles: true,
          web: false,
          folder: FOLDER,
          confirmWrites: 'ask',
          maxTurns: 8,
          instructionsAs: 'system',
          ...config,
        },
      },
      { id: 'risposta', type: 'output', name: 'Risposta', config: { format: 'plain' } },
    ],
    connections: [
      { from: { module: 'domanda', port: 'text' }, to: { module: 'agente', port: 'prompt' } },
      { from: { module: 'agente', port: 'text' }, to: { module: 'risposta', port: 'text' } },
    ],
    permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
  })
  if (!loaded.ok) throw new Error(loaded.details.join('; '))
  return loaded.project
}

const call = (id: string, name: string, args: unknown) => ({ id, name, arguments: typeof args === 'string' ? args : JSON.stringify(args) })

/** Un modello finto che dà le risposte nell'ordine indicato. */
function script(answers: ChatResult[]) {
  const calls: ModelCall[] = []
  const chat = async (c: ModelCall) => {
    calls.push(structuredClone(c))
    return answers[calls.length - 1] ?? { text: 'fine' }
  }
  return { chat, calls }
}

describe('modulo Agente nel motore', () => {
  function host(answers: ChatResult[], callTool?: RunHost['callTool']) {
    const events: RunEvent[] = []
    const requests: ToolRequest[] = []
    const model = script(answers)
    const h: RunHost = {
      askInput: async () => 'Che cosa c’è nella lista?',
      chat: model.chat,
      emit: (event) => events.push(event),
      callTool:
        callTool ??
        (async (_id, request) => {
          requests.push(request)
          return 'pane\nlatte'
        }),
    }
    return { h, events, requests, calls: model.calls }
  }

  it('usa uno strumento, ne passa il risultato al modello e dà la risposta finale', async () => {
    const { h, events, requests, calls } = host([
      { text: '', toolCalls: [call('c1', 'read_file', { path: 'lista.txt' })] },
      { text: 'Nella lista ci sono pane e latte.' },
    ])
    expect(await runProject(project(), h)).toBe('done')
    expect(requests).toEqual([{ name: 'read_file', args: { path: 'lista.txt' }, folder: FOLDER, path: ['agente'], inner: false, site: 'agente#2' }])
    expect(calls[0].tools?.map((tool) => tool.name)).toEqual(['list_files', 'read_file', 'search_files', 'write_file'])
    expect(calls[0].messages[0].content).toMatch(/^You can use tools\./)
    expect(calls[1].messages.slice(2)).toEqual([
      { role: 'assistant', content: '', toolCalls: [call('c1', 'read_file', { path: 'lista.txt' })] },
      { role: 'tool', content: 'pane\nlatte', toolCallId: 'c1' },
    ])
    expect(events.filter((e) => e.type === 'tool-start' || e.type === 'tool')).toEqual([
      { type: 'tool-start', moduleId: 'agente', name: 'read_file', args: { path: 'lista.txt' } },
      { type: 'tool', moduleId: 'agente', name: 'read_file', args: { path: 'lista.txt' }, result: 'pane\nlatte', ok: true },
    ])
    expect(events.find((e) => e.type === 'output')).toMatchObject({ text: 'Nella lista ci sono pane e latte.' })
  })

  it('offre solo gli strumenti consentiti e rifiuta gli altri', async () => {
    const { h, requests, calls } = host(
      [{ text: '', toolCalls: [call('c1', 'write_file', { path: 'a.txt', content: 'x' }), call('c2', 'read_file', '{rotto')] }, { text: 'ok' }],
    )
    expect(await runProject(project({ writeFiles: false }), h)).toBe('done')
    expect(calls[0].tools?.map((tool) => tool.name)).toEqual(['list_files', 'read_file', 'search_files'])
    expect(requests).toEqual([])
    expect(calls[1].messages.filter((m) => m.role === 'tool').map((m) => m.content)).toEqual([
      'Error: the tool "write_file" is not available.',
      'Error: the arguments are not a valid JSON object.',
    ])
  })

  it('senza strumenti si comporta come un modello', async () => {
    const { h, calls } = host([{ text: 'Ciao' }])
    expect(await runProject(project({ readFiles: false, writeFiles: false }), h)).toBe('done')
    expect(calls[0].tools).toBeUndefined()
    expect(calls[0].messages).toEqual([{ role: 'user', content: 'Che cosa c’è nella lista?' }])
  })

  it('un errore dello strumento torna al modello; uno grave ferma tutto', async () => {
    const failing = host([{ text: '', toolCalls: [call('c1', 'read_file', { path: 'x' })] }, { text: 'Non trovo il file.' }], async () => {
      throw new Error('File not found: x')
    })
    expect(await runProject(project(), failing.h)).toBe('done')
    expect(failing.calls[1].messages.at(-1)).toEqual({ role: 'tool', content: 'Error: File not found: x', toolCallId: 'c1' })
    expect(failing.events.find((e) => e.type === 'tool')).toMatchObject({ ok: false })

    const fatal = host([{ text: '', toolCalls: [call('c1', 'read_file', { path: 'x' })] }], async () => {
      throw { code: 'folder-not-approved', message: '', fatal: true }
    })
    expect(await runProject(project(), fatal.h)).toBe('error')
    expect(fatal.events.at(-1)).toMatchObject({ type: 'error', code: 'module', moduleId: 'agente', cause: { code: 'folder-not-approved' } })
  })

  it('si ferma al numero massimo di giri', async () => {
    const again = { text: '', toolCalls: [call('c', 'list_files', {})] }
    const { h, events, calls } = host([again, again, again, again])
    expect(await runProject(project({ maxTurns: 3 }), h)).toBe('error')
    expect(calls).toHaveLength(3)
    expect(events.at(-1)).toEqual({ type: 'error', code: 'max-steps', moduleId: 'agente' })
  })

  it('la cartella è obbligatoria solo se l’agente usa i file', () => {
    const codes = (config: Record<string, unknown>) => validate(project(config), builtinModules).map((p) => `${p.code}:${p.fieldId}`)
    expect(codes({})).toEqual([])
    expect(codes({ folder: '' })).toEqual(['missing-field:folder'])
    expect(codes({ folder: '', readFiles: false, writeFiles: false, web: true })).toEqual([])
  })
})

describe('strumenti nel connettore', () => {
  const sse = (chunks: unknown[]) =>
    (async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)))
      return new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n')
    }) as unknown as typeof fetch
  const sent: Record<string, unknown>[] = []
  const delta = (tool_calls: unknown[]) => ({ choices: [{ delta: { tool_calls } }] })

  it('invia strumenti e messaggi nella forma del protocollo', async () => {
    sent.length = 0
    await streamChat(
      {
        baseUrl: 'http://x/v1',
        model: 'm',
        tools: [{ name: 'read_file', description: 'd', parameters: { type: 'object' } }],
        messages: [
          { role: 'user', content: 'leggi' },
          { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'read_file', arguments: '' }] },
          { role: 'tool', content: 'testo', toolCallId: 'c1' },
        ],
      },
      () => {},
      undefined,
      sse([{ choices: [{ delta: { content: 'ok' } }] }]),
    )
    expect(sent[0].tools).toEqual([{ type: 'function', function: { name: 'read_file', description: 'd', parameters: { type: 'object' } } }])
    expect(sent[0].messages).toEqual([
      { role: 'user', content: 'leggi' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: 'testo' },
    ])
  })

  it('ricompone una richiesta arrivata a pezzi', async () => {
    const result = await streamChat(
      { baseUrl: 'http://x/v1', model: 'm', messages: [] },
      () => {},
      undefined,
      sse([
        delta([{ index: 0, id: 'a', function: { name: 'read_file', arguments: '' } }]),
        delta([{ index: 0, function: { arguments: '{"path":' } }]),
        delta([{ index: 0, function: { arguments: '"a.txt"}' } }]),
        delta([{ index: 1, id: 'b', function: { name: 'list_files', arguments: '{}' } }]),
      ]),
    )
    expect(result.toolCalls).toEqual([
      { id: 'a', name: 'read_file', arguments: '{"path":"a.txt"}' },
      { id: 'b', name: 'list_files', arguments: '{}' },
    ])
  })

  it('tiene distinte due richieste intere con lo stesso indice, e dà un identificativo a chi non lo ha', async () => {
    const result = await streamChat(
      { baseUrl: 'http://x/v1', model: 'm', messages: [] },
      () => {},
      undefined,
      sse([
        delta([{ index: 0, id: 'a', function: { name: 'read_file', arguments: '{"path":"a"}' } }]),
        delta([{ index: 0, id: 'b', function: { name: 'read_file', arguments: '{"path":"b"}' } }]),
      ]),
    )
    expect(result.toolCalls?.map((c) => c.id)).toEqual(['a', 'b'])
    const anonymous = await streamChat(
      { baseUrl: 'http://x/v1', model: 'm', messages: [] },
      () => {},
      undefined,
      sse([delta([{ function: { name: 'list_files', arguments: '{}' } }])]),
    )
    expect(anonymous.toolCalls).toEqual([{ id: 'call_1', name: 'list_files', arguments: '{}' }])
  })
})

describe('modulo Agente nell’interfaccia', () => {
  const status = () => {
    // Le notizie urgenti (un'esecuzione interrotta) hanno un canale loro; l'altro resta vuoto.
    const urgent = document.querySelector('[data-channel="urgent"]')?.textContent?.trim()
    return urgent || screen.getAllByRole('status').at(-1)!.textContent!.trim()
  }

  function fake(answers: ChatResult[], overrides: Partial<LocalServices> = {}) {
    const model = script(answers)
    const state = {
      tools: [] as ToolRequest[],
      calls: model.calls,
      folders: [] as string[],
      begun: [] as { project: Project; path: string | null }[],
      ended: [] as string[],
      notices: [] as string[],
    }
    const services = motoreLocale({
      openProject: async () => null,
      beginRun: async (project, path) => {
        state.begun.push({ project, path })
        return { ok: true, runId: `esecuzione-${state.begun.length}`, projectId: project.id, dropped: [] }
      },
      endRun: (runId) => void state.ended.push(runId),
      recentProjects: async () => [],
      openRecent: async () => null,
      saveProject: async (path) => path,
      confirmDiscard: async () => 'discard',
      setDirty: () => {},
      closeWindow: () => {},
      onMenuCommand: () => () => {},
      getDraft: async () => null,
      setDraft: () => {},
      getSettings: async () => DEFAULT_SETTINGS,
      setSettings: async (patch) => ({ ...DEFAULT_SETTINGS, ...patch }),
      listProfiles: async () => [
        { id: 'ollama', name: 'Ollama, sul computer', baseUrl: 'http://localhost:11434/v1', local: true, hasKey: false, builtin: true },
      ],
      saveProfile: async () => ({ ok: false, code: 'not-found' }),
      removeProfile: async () => {},
      listModels: async () => ({ ok: true, models: ['llama3.2'] }),
      chat: model.chat,
      readProjectFile: async () => null,
      listServers: async () => [],
      saveServer: async () => ({ ok: false, code: 'bad-name' }),
      removeServer: async () => {},
      discoverServer: async (id) => ({ ok: false, code: 'unknown-server', message: id }),
      setToolPolicy: async () => null,
      notify: (title, body) => void state.notices.push(`${title} | ${body}`),
      chooseFolder: async (projectId) => {
        state.folders.push(projectId)
        return 'D:\\documenti'
      },
      runTool: async (request) => {
        state.tools.push(request)
        return 'Written nota.txt (4 characters).'
      },
      ...overrides,
    })
    return { services, state }
  }

  const start = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.keyboard('{F5}')
    await screen.findByRole('dialog', { description: /^Da Domanda,/ })
    await user.keyboard('Scrivi una nota{Enter}')
  }
  const writes = [{ text: '', toolCalls: [call('c1', 'write_file', { path: 'nota.txt', content: 'Ciao' })] }, { text: 'Fatto.' }]

  it('registra l’esecuzione, passa la richiesta con il suo codice e non apre una sua finestra di permesso', async () => {
    const user = userEvent.setup()
    const { services, state } = fake(writes)
    render(<App lang="it" initial={project()} services={services} />)
    await start(user)
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Risposta: Fatto.'))
    // La conferma la chiede il processo principale con una finestra di sistema: l'interfaccia non chiede una seconda volta.
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(state.begun).toEqual([{ project: project(), path: null }])
    expect(state.tools).toEqual([
      { name: 'write_file', args: { path: 'nota.txt', content: 'Ciao' }, folder: FOLDER, path: ['agente'], inner: false, site: 'agente#2', runId: 'esecuzione-1' },
    ])
    expect(state.ended).toEqual(['esecuzione-1'])
    // La notifica del permesso la manda il processo principale insieme alla sua finestra di sistema
    // (src/main/confirm.ts), solo quando chiede davvero: l'interfaccia non ne manda.
    expect(state.notices).toEqual([])
    const log = screen.getByRole('region', { name: 'Registro' })
    expect(log.textContent).toContain('Agente: vuole scrivere il file nota.txt.')
    expect(log.textContent).toContain('Agente: file nota.txt scritto.')
    expect([...log.querySelectorAll('ol.steps li')].map((li) => li.textContent)).toEqual([
      'Domanda. Ha prodotto: Scrivi una nota',
      'Agente, strumento Scrivi un file. Ha ricevuto: path: nota.txt, content: Ciao Ha prodotto: Written nota.txt (4 characters).',
      'Agente. Ha ricevuto: Scrivi una nota Ha prodotto: Fatto. Utilizzo: 2 richieste al modello, 118 token inviati, 2 ricevuti, stimati perché il servizio non li indica. Nessuna spesa: il modello è sul computer.',
      'Risposta. Ha ricevuto: Fatto.',
      'Utilizzo dell’esecuzione. Utilizzo: 2 richieste al modello, 118 token inviati, 2 ricevuti, stimati perché il servizio non li indica. Nessuna spesa: il modello è sul computer.',
    ])
  })

  it('se la persona rifiuta nella finestra di sistema, lo si dice e il modello lo viene a sapere', async () => {
    const user = userEvent.setup()
    const { services, state } = fake(writes, {
      runTool: async () => Promise.reject({ code: 'refused', message: 'The user refused. Do not try again.' }),
    })
    render(<App lang="it" initial={project()} services={services} />)
    await start(user)
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Risposta: Fatto.'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(state.calls[1].messages.at(-1)).toEqual({
      role: 'tool',
      content: 'Error: The user refused to let you write this file. Do not try again.',
      toolCallId: 'c1',
    })
    const log = screen.getByRole('region', { name: 'Registro' }).textContent
    expect(log).toContain('Agente: scrittura rifiutata.')
    // Il rifiuto è già detto con parole sue: non anche come strumento non riuscito.
    expect(log).not.toContain('lo strumento non è riuscito')
  })

  it('uno strumento non consentito torna al modello come errore, e l’esecuzione prosegue', async () => {
    const user = userEvent.setup()
    const { services, state } = fake([{ text: '', toolCalls: [call('c1', 'read_file', { path: 'a.txt' })] }, { text: 'Non posso.' }], {
      runTool: async () => Promise.reject({ code: 'outside-limits', message: 'The project limits do not allow this tool or folder.' }),
    })
    render(<App lang="it" initial={project()} services={services} />)
    await start(user)
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Risposta: Non posso.'))
    expect(state.calls[1].messages.at(-1)).toMatchObject({ role: 'tool', content: 'Error: The project limits do not allow this tool or folder.' })
    expect(screen.getByRole('region', { name: 'Registro' }).textContent).toContain(
      'Agente: lo strumento non è riuscito. The project limits do not allow this tool or folder.',
    )
  })

  it('un errore di programma del processo principale ferma l’esecuzione, e la chiude', async () => {
    const user = userEvent.setup()
    const { services, state } = fake([{ text: '', toolCalls: [call('c1', 'read_file', { path: 'a.txt' })] }], {
      runTool: async () => Promise.reject({ code: 'unknown-run', message: 'This run is not registered.' }),
    })
    render(<App lang="it" initial={project()} services={services} />)
    await start(user)
    await waitFor(() =>
      expect(status()).toBe('Esecuzione interrotta. Agente: errore interno di Arnia (unknown-run). Riprova; se succede ancora, segnalalo.'),
    )
    expect(state.ended).toEqual(['esecuzione-1'])
  })

  it('se la persona non conferma un progetto ricevuto, l’esecuzione non parte', async () => {
    const user = userEvent.setup()
    let asked = 0
    const { services, state } = fake(writes, { beginRun: async () => (asked++, { ok: false, code: 'no-consent' }) })
    render(<App lang="it" initial={project()} services={services} />)
    await user.keyboard('{F5}')
    await waitFor(() => expect(status()).toBe('Esecuzione annullata: il progetto non è stato confermato.'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(state.calls).toEqual([])
    expect(state.tools).toEqual([])
    // Si può riprovare: l'esecuzione rifiutata non resta aperta.
    await user.keyboard('{F5}')
    await waitFor(() => expect(asked).toBe(2))
    expect(status()).not.toMatch(/già un’esecuzione/)
  })

  it('un progetto che il processo principale non accetta non parte', async () => {
    const user = userEvent.setup()
    const { services, state } = fake(writes, { beginRun: async () => ({ ok: false, code: 'invalid' }) })
    render(<App lang="it" initial={project()} services={services} />)
    await user.keyboard('{F5}')
    await waitFor(() => expect(status()).toBe('Esecuzione annullata: il progetto non è valido. Controlla l’elenco Problemi.'))
    expect(state.calls).toEqual([])
  })

  it('con "Scrivi senza chiedere" non chiede', async () => {
    const user = userEvent.setup()
    const { services, state } = fake(writes)
    render(<App lang="it" initial={project({ confirmWrites: 'always' })} services={services} />)
    await start(user)
    await waitFor(() => expect(status()).toBe('Esecuzione terminata. Risposta: Fatto.'))
    expect(state.tools).toHaveLength(1)
  })

  it('una cartella non autorizzata per questo progetto ferma l’esecuzione con una spiegazione', async () => {
    const user = userEvent.setup()
    const { services } = fake([{ text: '', toolCalls: [call('c1', 'read_file', { path: 'a.txt' })] }], {
      runTool: async () => Promise.reject({ code: 'folder-not-approved', message: '' }),
    })
    render(<App lang="it" initial={project()} services={services} />)
    await start(user)
    await waitFor(() =>
      expect(status()).toBe(
        'Esecuzione interrotta. Agente: la cartella di lavoro non è stata scelta per questo progetto. Sceglila di nuovo nelle Proprietà.',
      ),
    )
  })

  it('dice quando il modello non sa usare gli strumenti', async () => {
    const user = userEvent.setup()
    const { services } = fake([], {
      chat: async () => Promise.reject({ code: 'http', status: 400, message: 'registry.ollama.ai/library/gemma3 does not support tools' }),
    })
    render(<App lang="it" initial={project()} services={services} />)
    await start(user)
    await waitFor(() => expect(status()).toMatch(/^Esecuzione interrotta\. Agente: il modello scelto non sa usare gli strumenti\./))
  })

  it('la cartella di lavoro si sceglie con la finestra di sistema e diventa obbligatoria con i file', async () => {
    const user = userEvent.setup()
    const { services, state } = fake([])
    render(<App lang="it" initial={project({ folder: '', readFiles: false, writeFiles: false })} services={services} />)
    // Senza problemi la zona Problemi non c'è.
    const problems = () => { const zone = screen.queryByRole('region', { name: 'Problemi' }); return zone ? within(zone).queryAllByRole('button') : [] }
    await user.keyboard('{ArrowDown}')
    const properties = screen.getByRole('region', { name: 'Proprietà' })
    expect(problems()).toHaveLength(0)
    await user.click(within(properties).getByRole('tab', { name: 'Cosa può usare' }))
    await user.click(within(properties).getByLabelText('Può leggere i file della cartella di lavoro'))
    expect(problems()).toHaveLength(1)
    const field = within(properties).getByLabelText<HTMLInputElement>('Cartella di lavoro (obbligatorio)')
    expect(field.readOnly).toBe(true)
    await user.click(within(properties).getByRole('button', { name: 'Scegli la cartella' }))
    await waitFor(() => expect(field.value).toBe('D:\\documenti'))
    // La cartella vale solo per questo progetto.
    expect(state.folders).toEqual(['con-strumenti'])
    expect(problems()).toHaveLength(0)
  })
})
