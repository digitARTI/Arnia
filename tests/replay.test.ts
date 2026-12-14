// @vitest-environment node
// Ripetizione delle chiamate ai modelli e diario degli effetti (docs/tappa-3.md, 4.1 e 4.2), uno per uno,
// sopra un archivio in memoria.
import { resolve } from 'node:path'
import { argsHash, hasSideEffects, journalTool, verifyOf, DONE_BY_PERSON } from '../src/engine/journal'
import { MAX_RECORDED_CHARS, replayChat, requestHash } from '../src/engine/replay'
import { openStore, type Store } from '../src/engine/store'
import { runProject, type ModelCall, type RunHost, type RunMemory, type ToolRequest } from '../src/shared/engine'
import { loadProject } from '../src/shared/project'
import { moduleOfSite } from '../src/engine/engine'
import { unknownQuestion } from '../src/engine/recovery'
import type { EffectRow } from '../src/engine/store'
import type { ChatMessage, ChatResult } from '../src/shared/openai'

const RUN = 'r1'
let store: Store
let clock = 1_000

beforeEach(() => {
  store = openStore(':memory:').store!
  const hash = store.saveSnapshot({ id: 'p', name: 'P' })
  store.insertRun({ id: RUN, kind: 'manual', snapshotHash: hash, projectName: 'P', at: 1 })
  clock = Date.UTC(2026, 11, 11, 10)
})
afterEach(() => store.close())

const call = (over: Partial<ModelCall> = {}): ModelCall => ({ profile: 'rete', model: 'm', messages: [{ role: 'user', content: 'Ciao' }], site: 'modello#1', priceIn: 1, priceOut: 1, ...over })
const signal = () => new AbortController().signal

function chatter(results: (ChatResult | Error)[]) {
  const calls: ModelCall[] = []
  return {
    calls,
    chat: async (c: ModelCall) => {
      calls.push(c)
      const next = results[calls.length - 1] ?? results.at(-1)!
      if (next instanceof Error) throw Object.assign(next, { code: 'http', status: 500 })
      return next
    },
  }
}

const deps = (over = {}) => ({ store, runId: RUN, automationId: null, now: () => clock, local: () => false, ...over })

describe('ripetizione delle chiamate ai modelli', () => {
  it('la prima volta chiama e registra, la seconda restituisce ciò che era registrato senza rete', async () => {
    const model = chatter([{ text: 'Buongiorno', usage: { inputTokens: 1000, outputTokens: 1000 } }])
    const chat = replayChat(deps(), model.chat)
    const deltas: string[] = []
    expect(await chat(call(), (d) => deltas.push(d), signal())).toMatchObject({ text: 'Buongiorno' })
    expect(await chat(call(), (d) => deltas.push(d), signal())).toMatchObject({ text: 'Buongiorno' })
    expect(model.calls).toHaveLength(1)
    // Il testo ripetuto arriva come un solo spezzone.
    expect(deltas).toEqual(['Buongiorno'])
    // Risultato e spesa insieme: 2000 token a 1 dollaro per milione.
    expect(store.spendBetween('', '2026-12-11', '2026-12-11')).toEqual({ calls: 1, cost: 0.002, unpriced: 0 })
    expect(store.runOf(RUN)).toMatchObject({ calls: 1, cost_usd: 0.002 })
  })

  it('anche un errore si registra e si ripete: un tentativo fallito non sposta gli identificativi', async () => {
    const model = chatter([new Error('guasto'), { text: 'ok' }])
    const chat = replayChat(deps(), model.chat)
    await expect(chat(call(), () => {}, signal())).rejects.toMatchObject({ message: 'guasto' })
    await expect(chat(call(), () => {}, signal())).rejects.toMatchObject({ code: 'http', status: 500, message: 'guasto' })
    expect(model.calls).toHaveLength(1)
  })

  it('con una richiesta diversa nello stesso punto la ripresa non è possibile', async () => {
    const chat = replayChat(deps(), chatter([{ text: 'a' }]).chat)
    await chat(call(), () => {}, signal())
    await expect(chat(call({ messages: [{ role: 'user', content: 'Altro' }] }), () => {}, signal())).rejects.toMatchObject({ code: 'replay-diverged' })
    expect(requestHash(call())).not.toBe(requestHash(call({ temperature: 0.2 })))
    // Il prezzo e il punto non fanno parte della richiesta.
    expect(requestHash(call())).toBe(requestHash(call({ site: 'altro#9', priceIn: 5 })))
  })

  it('una chiamata fermata dalla persona non si registra: alla ripresa si rifà', async () => {
    const controller = new AbortController()
    const chat = replayChat(deps(), async () => {
      controller.abort()
      throw new Error('fermata')
    })
    await expect(chat(call(), () => {}, controller.signal)).rejects.toThrow('fermata')
    expect(store.llmCall(RUN, 'modello#1')).toBeNull()
  })

  it('una risposta troppo lunga si salva troncata e alla ripresa ferma', async () => {
    const chat = replayChat(deps(), chatter([{ text: 'x'.repeat(MAX_RECORDED_CHARS + 10) }]).chat)
    expect((await chat(call(), () => {}, signal())).text).toHaveLength(MAX_RECORDED_CHARS + 10)
    await expect(chat(call(), () => {}, signal())).rejects.toMatchObject({ code: 'replay-diverged' })
  })

  it('il limite di spesa blocca la chiamata in rete prima che parta, non quella sul computer', async () => {
    const model = chatter([{ text: 'a' }])
    const guard = () => 'day-cap' as const
    await expect(replayChat(deps({ guard }), model.chat)(call(), () => {}, signal())).rejects.toMatchObject({ code: 'max-cost', cause: 'day-cap' })
    expect(model.calls).toHaveLength(0)
    // Il blocco si registra: alla ripresa, anche senza più il limite, quel punto dà lo stesso esito (3.13).
    await expect(replayChat(deps(), model.chat)(call(), () => {}, signal())).rejects.toMatchObject({ code: 'max-cost', cause: 'day-cap' })
    expect(model.calls).toHaveLength(0)
    await replayChat(deps({ guard, local: () => true }), model.chat)(call({ site: 'modello#2' }), () => {}, signal())
    expect(model.calls).toHaveLength(1)
    // Sul computer non costa nulla.
    expect(store.spendBetween('', '2026-12-11', '2026-12-11').cost).toBe(0)
  })

  it('senza un punto la chiamata passa senza registrare', async () => {
    const model = chatter([{ text: 'a' }])
    await replayChat(deps(), model.chat)(call({ site: undefined }), () => {}, signal())
    expect(store.llmCall(RUN, 'modello#1')).toBeNull()
  })
})

const write = (over: Partial<ToolRequest> = {}): ToolRequest => ({
  name: 'write_file',
  args: { path: 'a.txt', content: 'ciao' },
  folder: '/tmp/lavoro',
  path: ['agente'],
  site: 'agente#2',
  ...over,
})

function journal(answer: 'redo' | 'done' | 'stop' | null = 'redo') {
  let stopped = false
  const executed: ToolRequest[] = []
  const asked: string[] = []
  let behaviour: (r: ToolRequest) => Promise<string> = async (r) => `Written ${String(r.args.path)}`
  const tool = journalTool(
    {
      store,
      runId: RUN,
      now: () => clock,
      askUnknown: async (row) => (asked.push(row.site), answer),
      stop: () => {
        stopped = true
      },
    },
    async (r) => {
      // L'intento è già su disco quando lo strumento parte.
      if (hasSideEffects(r)) expect(store.effectOf(RUN, r.site!)?.status).toBe('intent')
      executed.push(r)
      return behaviour(r)
    },
  )
  return { tool, executed, asked, stopped: () => stopped, set: (b: typeof behaviour) => (behaviour = b) }
}

describe('diario degli effetti', () => {
  it('intento prima, esito dopo; alla ripetizione il risultato registrato senza rifare nulla', async () => {
    const j = journal()
    expect(await j.tool(write(), signal())).toBe('Written a.txt')
    expect(store.effectOf(RUN, 'agente#2')).toMatchObject({ status: 'done', side_effect: 1, result: 'Written a.txt' })
    expect(JSON.parse(store.effectOf(RUN, 'agente#2')!.verify_json!)).toMatchObject({ kind: 'file', path: resolve('/tmp/lavoro', 'a.txt') })
    expect(await j.tool(write(), signal())).toBe('Written a.txt')
    expect(j.executed).toHaveLength(1)
  })

  it('anche un errore si ripete, con il suo codice', async () => {
    const j = journal()
    j.set(async () => Promise.reject({ code: 'refused', message: 'no' }))
    await expect(j.tool(write(), signal())).rejects.toMatchObject({ code: 'refused' })
    await expect(j.tool(write(), signal())).rejects.toMatchObject({ code: 'refused', message: 'no' })
    expect(j.executed).toHaveLength(1)
  })

  it('le letture non scrivono un intento, solo l’esito', async () => {
    const j = journal()
    await j.tool(write({ name: 'read_file', args: { path: 'a.txt' }, site: 'agente#3' }), signal())
    expect(store.effectOf(RUN, 'agente#3')).toMatchObject({ status: 'done', side_effect: 0, verify_json: null })
    expect(hasSideEffects({ name: 'knowledge' })).toBe(false)
    expect(hasSideEffects({ name: 'cerca', server: 'srv' })).toBe(true)
  })

  it('argomenti diversi nello stesso punto: la ripresa si ferma senza eseguire', async () => {
    const j = journal()
    await j.tool(write(), signal())
    await expect(j.tool(write({ args: { path: 'b.txt', content: 'x' } }), signal())).rejects.toMatchObject({ code: 'replay-diverged', fatal: true })
    expect(j.executed).toHaveLength(1)
    expect(argsHash(write())).not.toBe(argsHash(write({ folder: '/altra' })))
  })

  it('fermata durante un’azione con effetti: l’intento resta, per la ripresa', async () => {
    const controller = new AbortController()
    const j = journal()
    j.set(async () => {
      controller.abort()
      throw new Error('fermata')
    })
    await expect(j.tool(write(), controller.signal)).rejects.toThrow('fermata')
    expect(store.effectOf(RUN, 'agente#2')?.status).toBe('intent')
  })

  it('un effetto sconosciuto si chiede: Rifalla, Considerala fatta, Ferma', async () => {
    const unknown = () => {
      store.effectIntent({ runId: RUN, site: 'agente#2', tool: 'write_file', server: null, argsHash: argsHash(write()), args: write().args, verify: null, at: 1 })
      store.effectDecide(RUN, 'agente#2', 'unknown', 'engine', 2)
    }
    unknown()
    let j = journal('redo')
    expect(await j.tool(write(), signal())).toBe('Written a.txt')
    expect(j.asked).toEqual(['agente#2'])
    expect(j.executed).toHaveLength(1)

    store.deleteEffect(RUN, 'agente#2')
    unknown()
    j = journal('done')
    expect(await j.tool(write(), signal())).toBe(DONE_BY_PERSON)
    expect(j.executed).toHaveLength(0)
    expect(store.effectOf(RUN, 'agente#2')).toMatchObject({ status: 'done', decided_by: 'person' })

    store.deleteEffect(RUN, 'agente#2')
    unknown()
    j = journal('stop')
    await expect(j.tool(write(), signal())).rejects.toMatchObject({ fatal: true })
    expect(j.stopped()).toBe(true)
    expect(j.executed).toHaveLength(0)
  })

  it('verifica possibile solo per write_file dentro la cartella', () => {
    expect(verifyOf(write())).toMatchObject({ kind: 'file', path: resolve('/tmp/lavoro', 'a.txt') })
    expect(verifyOf(write({ args: { path: '../fuori.txt', content: 'x' } }))).toBeNull()
    expect(verifyOf(write({ folder: 'relativa' }))).toBeNull()
    expect(verifyOf(write({ server: 'srv' }))).toBeNull()
  })
})

describe('un Ciclo o un Sotto-agente rifatto dopo un errore', () => {
  type Module = { id: string; type: string; name: string; config: Record<string, unknown> }
  const link = (from: string, to: string) => {
    const [a, b] = [from.split('.'), to.split('.')]
    return { from: { module: a[0], port: a[1] }, to: { module: b[0], port: b[1] } }
  }
  const project = (id: string, modules: Module[], connections: ReturnType<typeof link>[]): Record<string, unknown> => ({
    format: 'arnia.project',
    version: 1,
    id,
    name: id,
    description: '',
    modules,
    connections,
    permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
  })
  const input: Module = { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Che cosa?' } }
  const modelOf: Module = { id: 'modello', type: 'model', name: 'Modello', config: { profile: 'ollama', model: 'finto' } }
  const output: Module = { id: 'risposta', type: 'output', name: 'Risposta', config: { format: 'plain' } }
  const inner = () => project('interno', [input, modelOf, output], [link('domanda.text', 'modello.prompt'), link('modello.text', 'risposta.text')])
  const loopOf = (config: Record<string, unknown> = {}) =>
    project('esterno', [input, { id: 'ciclo', type: 'loop', name: 'Ciclo', config: { project: inner(), split: 'line', maxItems: 5, ...config } }, output], [
      link('domanda.text', 'ciclo.text'),
      link('ciclo.text', 'risposta.text'),
    ])
  const subOf = (config: Record<string, unknown> = {}) =>
    project('esterno', [input, { id: 'sub', type: 'subagent', name: 'Sotto-agente', config: { project: inner(), ...config } }, output], [
      link('domanda.text', 'sub.domanda'),
      link('sub.risposta', 'risposta.text'),
    ])

  /** Un modello che non riesce la prima volta che gli si chiede `fails`, e poi risponde con la richiesta in maiuscolo. */
  function flaky(fails: string) {
    const prompts: string[] = []
    let failed = false
    const chat = async (c: ModelCall): Promise<ChatResult> => {
      const prompt = c.messages.at(-1)!.content
      prompts.push(prompt)
      if (prompt === fails && !failed) {
        failed = true
        throw { code: 'http', status: 500, message: 'servizio giù' }
      }
      return { text: prompt.toUpperCase() }
    }
    return { prompts, chat }
  }

  async function run(raw: Record<string, unknown>, answer: string, live: (c: ModelCall) => Promise<ChatResult>, more: Partial<RunHost> = {}) {
    const loaded = loadProject(raw)
    if (!loaded.ok) throw new Error('progetto non valido')
    const outputs: string[] = []
    const outcome = await runProject(loaded.project, {
      askInput: async () => answer,
      chat: replayChat(deps(), (c) => live(c)),
      emit: (event) => {
        if (event.type === 'output') outputs.push(event.text)
      },
      retryDelayMs: 1,
      ...more,
    })
    return { outcome, outputs }
  }
  const nothingLive = async (): Promise<ChatResult> => {
    throw new Error('nessuna chiamata dal vivo alla ripresa')
  }

  it('il ciclo riprova solo l’elemento fallito, con un punto nuovo; gli elementi riusciti non si richiedono', async () => {
    const model = flaky('tre')
    expect(await run(loopOf({ retries: 1 }), 'uno\ndue\ntre', model.chat)).toEqual({ outcome: 'done', outputs: ['UNO\n\nDUE\n\nTRE'] })
    // Il primo giro chiede uno, due, tre (fallisce); il secondo ripete uno e due dal registro e chiede di nuovo tre.
    expect(model.prompts).toEqual(['uno', 'due', 'tre', 'tre'])
    expect(store.llmCall(RUN, 'ciclo[1]/modello#1')).toMatchObject({ status: 'ok' })
    expect(store.llmCall(RUN, 'ciclo[2]/modello#1')).toMatchObject({ status: 'ok' })
    expect(store.llmCall(RUN, 'ciclo[3]/modello#1')).toMatchObject({ status: 'failed' })
    expect(store.llmCall(RUN, 'ciclo[3~1]/modello#1')).toMatchObject({ status: 'ok' })
    // Alla ripresa la stessa sequenza si rifà tutta dal registro: l'errore del primo tentativo, poi la risposta del secondo.
    expect(await run(loopOf({ retries: 1 }), 'uno\ndue\ntre', nothingLive)).toEqual({ outcome: 'done', outputs: ['UNO\n\nDUE\n\nTRE'] })
  })

  it('anche un ciclo in parallelo riprova con un punto nuovo', async () => {
    const model = flaky('due')
    expect(await run(loopOf({ retries: 1, parallel: true }), 'uno\ndue\ntre', model.chat)).toMatchObject({ outcome: 'done', outputs: ['UNO\n\nDUE\n\nTRE'] })
    expect(store.llmCall(RUN, 'ciclo[2]/modello#1')).toMatchObject({ status: 'failed' })
    expect(store.llmCall(RUN, 'ciclo[2~1]/modello#1')).toMatchObject({ status: 'ok' })
    expect(await run(loopOf({ retries: 1, parallel: true }), 'uno\ndue\ntre', nothingLive)).toMatchObject({ outcome: 'done', outputs: ['UNO\n\nDUE\n\nTRE'] })
  })

  /** La memoria di una Conversazione, in una mappa: come l'archivio, ogni scrittura resta subito. */
  const memoryOf = (map: Map<string, ChatMessage[]>): RunMemory => ({ get: (key) => map.get(key), set: (key, messages) => void map.set(key, messages) })
  const exchange = (prompt: string, answer: string): ChatMessage[] => [
    { role: 'user', content: prompt },
    { role: 'assistant', content: answer },
  ]

  it('in una Conversazione il ciclo rifatto vede la memoria del primo tentativo, e la memoria finale è quella di un giro solo', async () => {
    const model = flaky('tre')
    const memory = new Map<string, ChatMessage[]>()
    expect(await run(loopOf({ retries: 1 }), 'uno\ndue\ntre', model.chat, { memory: memoryOf(memory) })).toEqual({ outcome: 'done', outputs: ['UNO\n\nDUE\n\nTRE'] })
    expect(model.prompts).toEqual(['uno', 'due', 'tre', 'tre'])
    expect(Object.fromEntries(memory)).toEqual({ 'ciclo/1/modello': exchange('uno', 'UNO'), 'ciclo/2/modello': exchange('due', 'DUE'), 'ciclo/3/modello': exchange('tre', 'TRE') })
    // La ripresa parte dalla memoria che c'era all'inizio: un ciclo non finito non ha scritto niente.
    const again = new Map<string, ChatMessage[]>()
    expect(await run(loopOf({ retries: 1 }), 'uno\ndue\ntre', nothingLive, { memory: memoryOf(again) })).toEqual({ outcome: 'done', outputs: ['UNO\n\nDUE\n\nTRE'] })
    expect(again).toEqual(memory)
  })

  it('in una Conversazione il sotto-agente rifatto non si porta dietro gli scambi del tentativo fallito', async () => {
    // Due modelli in fila: il primo riesce e ricorda, il secondo non riesce la prima volta.
    const second: Module = { ...modelOf, id: 'secondo', name: 'Secondo' }
    const twice = project('interno', [input, modelOf, second, output], [link('domanda.text', 'modello.prompt'), link('modello.text', 'secondo.prompt'), link('secondo.text', 'risposta.text')])
    const raw = project('esterno', [input, { id: 'sub', type: 'subagent', name: 'Sotto-agente', config: { project: twice, retries: 1 } }, output], [
      link('domanda.text', 'sub.domanda'),
      link('sub.risposta', 'risposta.text'),
    ])
    const model = flaky('CIAO')
    const memory = new Map<string, ChatMessage[]>()
    expect(await run(raw, 'ciao', model.chat, { memory: memoryOf(memory) })).toEqual({ outcome: 'done', outputs: ['CIAO'] })
    expect(model.prompts).toEqual(['ciao', 'CIAO', 'ciao', 'CIAO'])
    expect(Object.fromEntries(memory)).toEqual({ 'sub//modello': exchange('ciao', 'CIAO'), 'sub//secondo': exchange('CIAO', 'CIAO') })
    const again = new Map<string, ChatMessage[]>()
    expect(await run(raw, 'ciao', nothingLive, { memory: memoryOf(again) })).toEqual({ outcome: 'done', outputs: ['CIAO'] })
    expect(again).toEqual(memory)
  })

  it('un ciclo in parallelo fermato a metà di un’azione con effetti: al tentativo dopo si chiede alla persona', async () => {
    // Un elemento non riesce mentre un altro sta scrivendo un file: il ciclo ferma il secondo a metà. Il suo intento
    // resta nel diario e il suo punto non cambia (fermato, non fallito), quindi il tentativo dopo chiede alla persona.
    const save: Module = { id: 'salva', type: 'saveFile', name: 'Salva', config: { fileName: 'a.txt', folder: '/tmp/lavoro' } }
    const writer = project('interno', [input, modelOf, save, output], [link('domanda.text', 'modello.prompt'), link('modello.text', 'salva.text'), link('modello.text', 'risposta.text')])
    const raw = loopOf({ retries: 1, parallel: true, project: writer })
    let writing!: () => void
    const started = new Promise<void>((resolve) => (writing = resolve))
    const prompts: string[] = []
    let failed = false
    const live = async (c: ModelCall): Promise<ChatResult> => {
      const prompt = c.messages.at(-1)!.content
      prompts.push(prompt)
      if (prompt === 'due' && !failed) {
        failed = true
        await started
        throw { code: 'http', status: 500, message: 'servizio giù' }
      }
      return { text: prompt.toUpperCase() }
    }
    const asked: string[] = []
    const written: string[] = []
    let cut = false
    const tool = journalTool(
      { store, runId: RUN, now: () => clock, askUnknown: async (row) => (asked.push(row.site), 'redo'), stop: () => {} },
      async (r, signal) => {
        if (r.args.content === 'UNO' && !cut) {
          cut = true
          writing()
          await new Promise((resolve) => signal.addEventListener('abort', resolve))
          throw new Error('fermata')
        }
        written.push(String(r.args.content))
        return 'Written a.txt'
      },
    )
    expect(await run(raw, 'uno\ndue', live, { callTool: (_m, r, s) => tool(r, s) })).toMatchObject({ outcome: 'done' })
    expect(asked).toEqual(['ciclo[1]/salva#1'])
    expect(written).toEqual(['UNO', 'DUE'])
    expect(store.effectOf(RUN, 'ciclo[1]/salva#1')).toMatchObject({ status: 'done' })
    expect(store.effectOf(RUN, 'ciclo[2~1]/salva#1')).toMatchObject({ status: 'done' })
    expect(prompts).toEqual(['uno', 'due', 'due'])
  })

  it('il sotto-agente riprova con un punto nuovo invece di ripetere l’errore registrato', async () => {
    const model = flaky('ciao')
    expect(await run(subOf({ retries: 1 }), 'ciao', model.chat)).toEqual({ outcome: 'done', outputs: ['CIAO'] })
    expect(model.prompts).toEqual(['ciao', 'ciao'])
    expect(store.llmCall(RUN, 'sub/modello#1')).toMatchObject({ status: 'failed' })
    expect(store.llmCall(RUN, 'sub[~1]/modello#1')).toMatchObject({ status: 'ok' })
    expect(await run(subOf({ retries: 1 }), 'ciao', nothingLive)).toEqual({ outcome: 'done', outputs: ['CIAO'] })
  })

  it('il modulo di un punto con il tentativo resta quello del progetto', () => {
    expect(moduleOfSite('ciclo[3~1]/modello#1')).toBe('ciclo')
    expect(moduleOfSite('sub[~1]/modello#1')).toBe('sub')
    expect(unknownQuestion({ site: 'ciclo[3~1]/salva#1', tool: 'write_file', server: null, args_json: null } as EffectRow).moduleId).toBe('ciclo')
  })
})
