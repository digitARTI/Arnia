// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runProject, type ModelCall, type RunEvent, type RunHost } from '../src/shared/engine'
import { loadProject, type Project } from '../src/shared/project'

const assistant = (priced = true): Project => {
  const loaded = loadProject(JSON.parse(readFileSync(join(__dirname, '..', 'examples', 'assistente.arnia.json'), 'utf8')))
  if (!loaded.ok) throw new Error('esempio non valido')
  const p = loaded.project
  // Un dollaro per ogni token in ingresso: ogni richiesta di prova costa un dollaro.
  if (priced) p.modules.find((m) => m.type === 'model')!.config.priceIn = 1_000_000
  return p
}

const permissions = { folders: [], tools: [], maxSteps: 50, maxCostUsd: null as number | null, maxMinutes: 10 }
const link = (from: string, to: string) => {
  const [a, b] = [from.split('.'), to.split('.')]
  return { from: { module: a[0], port: a[1] }, to: { module: b[0], port: b[1] } }
}
const shell = (modules: Project['modules'], connections: Project['connections'], limits: Partial<typeof permissions> = {}): Project => ({
  format: 'arnia.project',
  version: 1,
  id: 'esterno',
  name: 'Esterno',
  description: '',
  modules,
  connections,
  permissions: { ...permissions, ...limits },
})

const withLoop = (config: Record<string, unknown>, limits: Partial<typeof permissions>, inner = assistant()): Project =>
  shell(
    [
      { id: 'elenco', type: 'input', name: 'Elenco', config: { question: 'Elenco?' } },
      { id: 'ciclo', type: 'loop', name: 'Per ogni', config: { project: inner, split: 'line', maxItems: 20, ...config } },
      { id: 'fine', type: 'output', name: 'Fine', config: {} },
    ],
    [link('elenco.text', 'ciclo.text'), link('ciclo.text', 'fine.text')],
    limits,
  )

const items = (n: number) => Array.from({ length: n }, (_, i) => `elemento ${i + 1}`).join('\n')
const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(new Error('aborted'))
    })
  })

function host(answer: string, overrides: Partial<RunHost> = {}) {
  const events: RunEvent[] = []
  const calls: ModelCall[] = []
  const h: RunHost = {
    askInput: async () => answer,
    chat: async (call, _onDelta, signal) => {
      calls.push(call)
      await wait(10, signal)
      return { text: 'ok', usage: { inputTokens: 1, outputTokens: 0 } }
    },
    emit: (event) => events.push(event),
    ...overrides,
  }
  return { h, events, calls, error: () => events.find((e) => e.type === 'error') }
}

describe('Per ogni elemento in parallelo (F1)', () => {
  it('superato il limite di spesa si ferma tutto, non solo l’elemento che lo supera', async () => {
    const { h, calls, error } = host(items(12))
    expect(await runProject(withLoop({ parallel: true }, { maxCostUsd: 1.5 }), h)).toBe('error')
    expect(error()).toMatchObject({ code: 'max-cost' })
    // Tre alla volta: la prima finisce (1 $) e ne parte una quarta; la seconda supera il limite e ferma tutto.
    // Prima della correzione partivano tutte e dodici.
    expect(calls.length).toBeLessThanOrEqual(4)
  })

  it('un elemento che fallisce ferma anche gli altri', async () => {
    let n = 0
    const { h, calls, error } = host(items(12), {
      chat: async (call, _d, signal) => {
        calls.push(call)
        if (++n === 1) throw Object.assign(new Error('richiesta non valida'), { status: 400 })
        await wait(20, signal)
        return { text: 'ok' }
      },
    })
    expect(await runProject(withLoop({ parallel: true }, {}), h)).toBe('error')
    expect(error()).toMatchObject({ code: 'module' })
    expect(calls.length).toBeLessThanOrEqual(3)
  })
})

describe('limite di richieste con i progetti inclusi (F2)', () => {
  it('conta anche le richieste fatte dentro un Per ogni elemento', async () => {
    const { h, calls, error } = host(items(5))
    expect(await runProject(withLoop({ parallel: false }, { maxSteps: 3 }), h)).toBe('error')
    expect(error()).toMatchObject({ code: 'max-steps' })
    expect(calls).toHaveLength(3)
  })
})

describe('limite di spesa con modelli senza prezzo (punto 6)', () => {
  const remote = { local: () => false }

  it('un modello in rete senza prezzo non parte quando c’è un limite di spesa', async () => {
    const p = assistant(false)
    p.permissions.maxCostUsd = 1
    const { h, calls, error } = host('ciao', remote)
    expect(await runProject(p, h)).toBe('error')
    expect(error()).toMatchObject({ code: 'max-cost', moduleId: 'modello', cause: 'no-price' })
    expect(calls).toHaveLength(0)
  })

  it('vale anche dentro un progetto incluso, se il limite è del progetto esterno', async () => {
    const { h, calls, error } = host(items(2), remote)
    expect(await runProject(withLoop({}, { maxCostUsd: 5 }, assistant(false)), h)).toBe('error')
    expect(error()).toMatchObject({ code: 'max-cost' })
    expect(calls).toHaveLength(0)
  })

  it('un modello sul computer senza prezzo non costa e può partire', async () => {
    const p = assistant(false)
    p.permissions.maxCostUsd = 1
    const { h } = host('ciao', { local: () => true })
    expect(await runProject(p, h)).toBe('done')
  })
})

describe('strada "Se fallisce" e ripresa (F5)', () => {
  it('un modulo passato sulla strada "Se fallisce" non dice di essere riuscito', async () => {
    const p = assistant()
    p.modules.find((m) => m.type === 'model')!.config.onError = 'fallback'
    const { h, events } = host('ciao', {
      chat: async () => {
        throw Object.assign(new Error('no'), { status: 400 })
      },
    })
    expect(await runProject(p, h)).toBe('done')
    expect(events.some((e) => e.type === 'values' && e.moduleId === 'modello')).toBe(false)
    expect(events.some((e) => e.type === 'step' && e.moduleId === 'modello' && e.route === 'error')).toBe(true)
  })
})

describe('tempo massimo molto lungo (F6)', () => {
  it('un tempo oltre il limite dei timer non scade subito', async () => {
    const p = assistant()
    p.permissions.maxMinutes = 40_000
    const { h } = host('ciao', {
      chat: async () => {
        await wait(30)
        return { text: 'ok' }
      },
    })
    expect(await runProject(p, h)).toBe('done')
  })
})

describe('chi usa uno strumento (punto 1)', () => {
  const agent = (config: Record<string, unknown>): Project => {
    const p = assistant()
    const m = p.modules.find((x) => x.type === 'model')!
    m.type = 'agent'
    m.config = { profile: 'ollama', model: 'm', ...config }
    return p
  }
  const toolTurns = (): Partial<RunHost> => {
    let turn = 0
    return {
      chat: async () =>
        turn++ % 2 === 0 ? { text: '', toolCalls: [{ id: 'c', name: 'write_file', arguments: '{"path":"a.txt","content":"x"}' }] } : { text: 'fatto' },
    }
  }

  it('la richiesta dice il percorso del modulo che agisce e se sta in un progetto incluso', async () => {
    const requests: { moduleId: string; path: string[]; inner: boolean; folder: string }[] = []
    const callTool: RunHost['callTool'] = async (moduleId, request) => {
      requests.push({ moduleId, path: request.path ?? [], inner: request.inner ?? false, folder: request.folder })
      return 'ok'
    }
    const top = agent({ writeFiles: true, folder: '/lavoro' })
    await runProject(top, host('ciao', { ...toolTurns(), callTool }).h)
    expect(requests).toEqual([{ moduleId: 'modello', path: ['modello'], inner: false, folder: '/lavoro' }])

    requests.length = 0
    await runProject(withLoop({}, {}, agent({ writeFiles: true, folder: '/lavoro' })), host('uno\ndue', { ...toolTurns(), callTool }).h)
    expect(requests).toEqual([
      { moduleId: 'ciclo', path: ['ciclo', 'modello'], inner: true, folder: '/lavoro' },
      { moduleId: 'ciclo', path: ['ciclo', 'modello'], inner: true, folder: '/lavoro' },
    ])
  })

  it('anche la Conoscenza dice il percorso del modulo', async () => {
    const p = assistant()
    p.modules.push({ id: 'docs', type: 'knowledge', name: 'Documenti', config: { folder: '/docs' } })
    p.connections.push(link('domanda.text', 'docs.query'))
    const seen: string[][] = []
    await runProject(withLoop({}, {}, p), host('uno', {
      knowledge: async (_id, request) => {
        seen.push(request.path ?? [])
        return { text: '', files: 0, used: [], passages: 0, cut: false, tooLarge: [], tooLargeCount: 0, notText: [], notTextCount: 0, truncated: false }
      },
    }).h)
    expect(seen).toEqual([['ciclo', 'docs']])
  })
})

describe('identificativo deterministico delle chiamate (preparazione alla tappa 3)', () => {
  const agentLoop = () => {
    const p = assistant()
    const m = p.modules.find((x) => x.type === 'model')!
    m.type = 'agent'
    m.config = { profile: 'ollama', model: 'm', readFiles: true, folder: '/f', priceIn: 1 }
    return withLoop({ parallel: true }, {}, p)
  }
  const record = async () => {
    const sites: string[] = []
    const turns = new Map<string, number>()
    await runProject(
      agentLoop(),
      host('uno\ndue', {
        chat: async (call) => {
          sites.push(`chat ${call.site}`)
          const item = (call.site ?? '').split('/')[0]
          const n = (turns.get(item) ?? 0) + 1
          turns.set(item, n)
          await wait(item === 'ciclo[1]' ? 15 : 5)
          return n === 1 ? { text: '', toolCalls: [{ id: 'c', name: 'read_file', arguments: '{"path":"a"}' }] } : { text: 'ok' }
        },
        callTool: async (_id, request) => {
          sites.push(`tool ${request.site}`)
          return 'testo'
        },
      }).h,
    )
    return sites.sort()
  }

  it('ogni chiamata ha un identificativo fatto di modulo, elemento e ordinale, uguale a ogni esecuzione', async () => {
    const first = await record()
    expect(first).toEqual([
      'chat ciclo[1]/modello#1',
      'chat ciclo[1]/modello#3',
      'chat ciclo[2]/modello#1',
      'chat ciclo[2]/modello#3',
      'tool ciclo[1]/modello#2',
      'tool ciclo[2]/modello#2',
    ])
    expect(await record()).toEqual(first)
  })
})
