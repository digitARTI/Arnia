// @vitest-environment node
// La riserva dei moduli Modello e Agente (voce 3.13, docs/tappa-3.md riga H): dopo i tentativi falliti, o al
// limite di spesa se la persona lo sceglie, la chiamata passa a un altro servizio e il Registro lo dice.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { replayChat } from '../src/engine/replay'
import { profilesOf } from '../src/main/handlers/runs'
import { openStore, type Store } from '../src/engine/store'
import { runProject, type ModelCall, type RunEvent, type RunHost } from '../src/shared/engine'
import { validate } from '../src/shared/graph'
import { builtinModules, fieldNeeded } from '../src/shared/modules'
import { unpricedBackups } from '../src/shared/policy'
import { powerLines, powersOf } from '../src/shared/powers'
import { loadProject, type Project } from '../src/shared/project'

const project = (config: Record<string, unknown> = {}, maxCostUsd: number | null = null): Project => {
  const raw = JSON.parse(readFileSync(join(__dirname, '..', 'examples', 'assistente.arnia.json'), 'utf8'))
  const loaded = loadProject(raw)
  if (!loaded.ok) throw new Error('esempio non valido')
  const p = loaded.project
  const model = p.modules.find((m) => m.id === 'modello')!
  model.config = { profile: 'rete', model: 'grande', ...config }
  p.permissions.maxCostUsd = maxCostUsd
  return p
}

const BACKUP = { backupProfile: 'ollama', backupModel: 'piccolo' }
const down = () => Object.assign(new Error('Il servizio non risponde'), { code: 'http', status: 503 })

function host(answer: (call: ModelCall) => string | Error, overrides: Partial<RunHost> = {}) {
  const events: RunEvent[] = []
  const calls: ModelCall[] = []
  const h: RunHost = {
    askInput: async () => 'Ciao',
    chat: async (call) => {
      calls.push(call)
      const next = answer(call)
      if (next instanceof Error) throw next
      return { text: next, usage: { inputTokens: 1000, outputTokens: 1000 } }
    },
    emit: (event) => events.push(event),
    local: (profile) => profile === 'ollama',
    retryDelayMs: 1,
    ...overrides,
  }
  return { h, events, calls, of: <T extends RunEvent['type']>(type: T) => events.filter((e): e is Extract<RunEvent, { type: T }> => e.type === type) }
}

describe('riserva dopo i tentativi falliti', () => {
  it('finiti i tentativi passa alla riserva, lo dice con un evento fallback e usa la sua risposta', async () => {
    const run = host((call) => (call.profile === 'rete' ? down() : 'Dalla riserva'))
    expect(await runProject(project({ ...BACKUP, retries: 1 }), run.h)).toBe('done')
    expect(run.calls.map((c) => `${c.profile}/${c.model}@${c.site}`)).toEqual(['rete/grande@modello#1', 'rete/grande@modello#2', 'ollama/piccolo@modello#3'])
    const [fallback] = run.of('fallback')
    expect(fallback).toMatchObject({ moduleId: 'modello', profile: 'ollama', model: 'piccolo', reason: 'failed', failure: { code: 'module', attempts: 2 } })
    // L'evento arriva prima della chiamata alla riserva e dopo l'ultimo tentativo.
    expect(run.events.findIndex((e) => e.type === 'fallback')).toBeGreaterThan(run.events.findIndex((e) => e.type === 'retry'))
    expect(run.of('output')[0].text).toBe('Dalla riserva')
  })

  it('senza riserva scelta tutto resta come prima: errore dopo i tentativi', async () => {
    const run = host(() => down())
    expect(await runProject(project({ retries: 1 }), run.h)).toBe('error')
    expect(run.of('fallback')).toEqual([])
    expect(run.calls).toHaveLength(2)
  })

  it('un servizio senza modello di riserva non conta come riserva', async () => {
    const run = host(() => down())
    expect(await runProject(project({ backupProfile: 'ollama' }), run.h)).toBe('error')
    expect(run.of('fallback')).toEqual([])
  })

  it('la riserva ha anche lei i suoi tentativi; se non riesce, vale "Se alla fine non riesce"', async () => {
    const run = host(() => down())
    expect(await runProject(project({ ...BACKUP, retries: 1 }), run.h)).toBe('error')
    expect(run.calls.map((c) => c.profile)).toEqual(['rete', 'rete', 'ollama', 'ollama'])
    expect(run.of('fallback')).toHaveLength(1)
    expect(run.of('error')[0]).toMatchObject({ code: 'module', moduleId: 'modello' })

    const routed = host(() => down())
    const p = project({ ...BACKUP, onError: 'fallback' })
    expect(await runProject(p, routed.h)).toBe('done')
    expect(routed.calls.map((c) => c.profile)).toEqual(['rete', 'ollama'])
    expect(routed.of('step').find((s) => s.moduleId === 'modello')).toMatchObject({ route: 'error' })
  })

  it('una ripresa che non corrisponde, o una persona che ferma, non passano alla riserva', async () => {
    const diverged = host(() => Object.assign(new Error('diversa'), { code: 'replay-diverged' }))
    expect(await runProject(project(BACKUP), diverged.h)).toBe('error')
    expect(diverged.of('fallback')).toEqual([])
    expect(diverged.calls).toHaveLength(1)
  })

  it('anche un errore che non passa da solo, come una chiave rifiutata, porta alla riserva', async () => {
    const run = host((call) => (call.profile === 'rete' ? Object.assign(new Error('chiave'), { code: 'http', status: 401 }) : 'ok'))
    expect(await runProject(project(BACKUP), run.h)).toBe('done')
    expect(run.of('fallback')).toHaveLength(1)
  })

  it('le istruzioni si uniscono alla richiesta secondo il servizio di riserva', async () => {
    const run = host((call) => (call.profile === 'rete' ? down() : 'ok'), { joinsInstructions: (profile) => profile === 'ollama' })
    await runProject(project(BACKUP), run.h)
    expect(run.calls[0].messages.map((m) => m.role)).toEqual(['system', 'user'])
    expect(run.calls[1].messages.map((m) => m.role)).toEqual(['user'])
  })
})

describe('riserva al limite di spesa', () => {
  const capped = () => Object.assign(new Error('limite'), { code: 'max-cost', cause: 'day-cap' })

  it('con la casella accesa, il limite del giorno porta alla riserva', async () => {
    const run = host((call) => (call.profile === 'rete' ? capped() : 'Sul computer'))
    expect(await runProject(project({ ...BACKUP, backupOnCap: true, retries: 2 }), run.h)).toBe('done')
    // Il limite non si ritenta: si passa subito alla riserva.
    expect(run.calls.map((c) => c.profile)).toEqual(['rete', 'ollama'])
    expect(run.of('fallback')[0]).toMatchObject({ reason: 'cap', failure: { code: 'max-cost', cause: 'day-cap' } })
  })

  it('con la casella spenta il limite ferma come prima', async () => {
    const run = host((call) => (call.profile === 'rete' ? capped() : 'Sul computer'))
    expect(await runProject(project(BACKUP), run.h)).toBe('error')
    expect(run.of('error')[0]).toMatchObject({ code: 'max-cost' })
    expect(run.of('fallback')).toEqual([])
  })

  it('il limite del progetto superato passa a una riserva sul computer, che non costa e non lo supera di nuovo', async () => {
    const run = host((call) => (call.profile === 'rete' ? 'Cara' : 'Gratis'))
    const p = project({ ...BACKUP, backupOnCap: true, priceIn: 10, priceOut: 10 }, 0.001)
    expect(await runProject(p, run.h)).toBe('done')
    expect(run.calls.map((c) => c.profile)).toEqual(['rete', 'ollama'])
    expect(run.of('output')[0].text).toBe('Gratis')
    expect(run.of('usage')[0].total).toMatchObject({ calls: 2, cost: 0.02 })
  })

  it('con un limite, una riserva in rete senza prezzo non si interroga', async () => {
    const run = host((call) => (call.profile === 'rete' ? 'Cara' : 'altro'), { local: () => false })
    const p = project({ ...BACKUP, backupProfile: 'altra-rete', backupOnCap: true, priceIn: 10, priceOut: 10 }, 0.001)
    expect(await runProject(p, run.h)).toBe('error')
    expect(run.calls.map((c) => c.profile)).toEqual(['rete'])
    expect(run.of('error')[0]).toMatchObject({ code: 'max-cost', cause: 'no-price' })
  })
})

describe('riserva in un Agente e nei progetti inclusi', () => {
  it("un Agente passa alla riserva per tutti i giri dopo l'errore", async () => {
    const p = project()
    const m = p.modules.find((x) => x.id === 'modello')!
    m.type = 'agent'
    m.config = { profile: 'rete', model: 'grande', ...BACKUP }
    const run = host((call) => (call.profile === 'rete' ? down() : 'fatto'))
    expect(await runProject(p, run.h)).toBe('done')
    expect(run.calls.map((c) => c.profile)).toEqual(['rete', 'ollama'])
  })

  it('il progetto incluso manda fuori il suo evento fallback, con il modulo interno', async () => {
    const inner = project(BACKUP)
    const outer = project()
    const m = outer.modules.find((x) => x.id === 'modello')!
    m.type = 'subagent'
    m.name = 'Aiuto'
    m.config = { project: inner }
    outer.connections = outer.connections.filter((c) => c.to.module !== 'modello' || c.to.port === 'prompt').map((c) =>
      c.to.module === 'modello' ? { ...c, to: { module: 'modello', port: 'domanda' } } : c.from.module === 'modello' ? { ...c, from: { module: 'modello', port: 'risposta' } } : c,
    )
    const run = host((call) => (call.profile === 'rete' ? down() : 'ok'))
    await runProject(outer, run.h)
    expect(run.of('fallback')[0]).toMatchObject({ moduleId: 'modello', via: 'Modello' })
    expect(run.calls.at(-1)!.site).toBe('modello/modello#2')
  })
})

describe('riserva e ripresa senza spesa doppia', () => {
  let store: Store
  beforeEach(() => {
    store = openStore(':memory:').store!
    const hash = store.saveSnapshot({ id: 'p', name: 'P' })
    store.insertRun({ id: 'r1', kind: 'automation', snapshotHash: hash, projectName: 'P', at: 1 })
  })
  afterEach(() => store.close())

  it('dopo un arresto la stessa strada si rifà dal registro: niente nuove chiamate, né alla principale né alla riserva', async () => {
    const network: ModelCall[] = []
    const real = async (call: ModelCall) => {
      network.push(call)
      return { text: `da ${call.profile}`, usage: { inputTokens: 10, outputTokens: 10 } }
    }
    let blocked: 'day-cap' | null = 'day-cap'
    const chat = () =>
      replayChat({ store, runId: 'r1', automationId: 'a1', now: () => Date.UTC(2026, 11, 11), local: (p) => p === 'ollama', guard: () => blocked }, real)
    const p = project({ ...BACKUP, backupOnCap: true, priceIn: 1, priceOut: 1 })

    const first = host(() => 'mai', { chat: chat() })
    expect(await runProject(p, first.h)).toBe('done')
    expect(network.map((c) => c.profile)).toEqual(['ollama'])

    // La ripresa arriva il giorno dopo: il limite non c'è più, ma la strada registrata resta quella.
    blocked = null
    const again = host(() => 'mai', { chat: chat() })
    expect(await runProject(p, again.h)).toBe('done')
    expect(network).toHaveLength(1)
    expect(again.of('fallback')).toHaveLength(1)
    expect(again.of('output')[0].text).toBe('da ollama')
  })
})

describe('campi e Problemi', () => {
  it('Modello e Agente hanno i tre campi; il modello di riserva serve solo con un servizio di riserva', () => {
    for (const type of ['model', 'agent']) {
      const ids = builtinModules.get(type)!.fields.map((f) => f.id)
      expect(ids).toEqual(expect.arrayContaining(['backupProfile', 'backupModel', 'backupOnCap']))
    }
    const field = builtinModules.get('model')!.fields.find((f) => f.id === 'backupModel')!
    expect(fieldNeeded(field, {})).toBe(false)
    expect(fieldNeeded(field, { backupProfile: 'ollama' })).toBe(true)
    const p = project({ backupProfile: 'ollama' })
    expect(validate(p, builtinModules)).toEqual([expect.objectContaining({ code: 'missing-field', moduleId: 'modello', fieldId: 'backupModel' })])
  })

  it('con un limite di spesa, una riserva in rete è un problema; sul computer o senza limite no', () => {
    const isLocal = (id: string) => id === 'ollama'
    expect(unpricedBackups(project({ ...BACKUP, backupProfile: 'altra' }, 1), isLocal)).toEqual(['Modello'])
    expect(unpricedBackups(project(BACKUP, 1), isLocal)).toEqual([])
    expect(unpricedBackups(project({ ...BACKUP, backupProfile: 'altra' }), isLocal)).toEqual([])
    expect(unpricedBackups(project(), isLocal)).toEqual([])
  })

  it('il riepilogo "Che cosa può fare" dice anche il servizio di riserva', () => {
    const powers = powersOf(project(BACKUP))
    expect(powers.filter((x) => x.kind === 'model')).toHaveLength(2)
    expect(powerLines(project(BACKUP), 'it')).toContain('Modello: se non riesce, usa il servizio di riserva ollama, modello piccolo.')
    expect(powerLines(project(BACKUP), 'en')).toContain('Modello: if it fails, uses the backup service ollama, model piccolo.')
  })

  it('il principale dà la chiave anche del servizio di riserva, e solo di un Modello o di un Agente', () => {
    expect([...profilesOf(project({ ...BACKUP, backupProfile: 'rete-2' }))]).toEqual(['rete', 'rete-2'])
    const p = project()
    p.modules.find((m) => m.id === 'domanda')!.config.backupProfile = 'estraneo'
    expect([...profilesOf(p)]).toEqual(['rete'])
  })
})
