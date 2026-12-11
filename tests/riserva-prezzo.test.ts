// @vitest-environment node
// Il prezzo della riserva (decisione 7 della tappa 3, voce 3.13): con `backupPriceIn` e `backupPriceOut` la spesa
// della riserva in rete si conta, vale per il limite del progetto e per i limiti del giorno e del mese di
// un'automazione; senza prezzo la riserva in rete, sotto un limite, non parte, come ogni chiamata senza prezzo.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { replayChat } from '../src/engine/replay'
import { dayKey, spendGuard } from '../src/engine/spend'
import { openStore, type Store } from '../src/engine/store'
import { runProject, type ModelCall, type RunEvent, type RunHost } from '../src/shared/engine'
import { validate } from '../src/shared/graph'
import { builtinModules, priceOf, pricesOf } from '../src/shared/modules'
import { unpricedBackups } from '../src/shared/policy'
import { loadProject, type Project } from '../src/shared/project'

const project = (config: Record<string, unknown> = {}, maxCostUsd: number | null = null): Project => {
  const raw = JSON.parse(readFileSync(join(__dirname, '..', 'examples', 'assistente.arnia.json'), 'utf8'))
  const loaded = loadProject(raw)
  if (!loaded.ok) throw new Error('esempio non valido')
  const p = loaded.project
  const model = p.modules.find((m) => m.id === 'modello')!
  model.config = { profile: 'rete', model: 'grande', priceIn: 1, priceOut: 1, ...config }
  p.permissions.maxCostUsd = maxCostUsd
  return p
}

// Una riserva in rete: un altro servizio a chiave.
const NET_BACKUP = { backupProfile: 'altra-rete', backupModel: 'medio' }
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

const fromBackup = (call: ModelCall) => (call.profile === 'rete' ? down() : 'Dalla riserva')

describe('la spesa della riserva', () => {
  it('sulla riserva il motore usa i prezzi della riserva, non quelli del principale', async () => {
    const run = host(fromBackup)
    const p = project({ ...NET_BACKUP, priceIn: 100, priceOut: 100, backupPriceIn: 2, backupPriceOut: 4 })
    expect(await runProject(p, run.h)).toBe('done')
    const backupCall = run.calls.find((c) => c.profile === 'altra-rete')!
    expect(backupCall).toMatchObject({ priceIn: 2, priceOut: 4 })
    expect(run.calls.find((c) => c.profile === 'rete')).toMatchObject({ priceIn: 100, priceOut: 100 })
    // 1000 token inviati a 2 $ e 1000 ricevuti a 4 $ per milione; il principale non ha risposto e non costa.
    expect(run.of('usage')[0].total.cost).toBeCloseTo(0.006, 10)
  })

  it('basta uno dei due prezzi della riserva: l’altro conta zero', async () => {
    const run = host(fromBackup)
    expect(await runProject(project({ ...NET_BACKUP, backupPriceOut: 3 }), run.h)).toBe('done')
    expect(run.of('usage')[0].total.cost).toBeCloseTo(0.003, 10)
  })

  it('senza prezzo della riserva la sua spesa resta sconosciuta, come prima', async () => {
    const run = host(fromBackup)
    expect(await runProject(project(NET_BACKUP), run.h)).toBe('done')
    expect(run.of('usage')[0].total.cost).toBeNull()
  })

  it('una riserva sul computer resta gratuita anche con un prezzo scritto', async () => {
    const run = host(fromBackup)
    const p = project({ backupProfile: 'ollama', backupModel: 'piccolo', backupPriceIn: 5, backupPriceOut: 5 })
    expect(await runProject(p, run.h)).toBe('done')
    expect(run.of('usage')[0].total).toMatchObject({ cost: 0 })
  })
})

describe('la riserva in rete e il limite di spesa del progetto', () => {
  it('senza prezzo non si interroga: il modulo si ferma con max-cost, no-price', async () => {
    const run = host(fromBackup)
    expect(await runProject(project(NET_BACKUP, 1), run.h)).toBe('error')
    expect(run.calls.map((c) => c.profile)).toEqual(['rete'])
    expect(run.of('error')[0]).toMatchObject({ code: 'max-cost', cause: 'no-price' })
  })

  it('con il prezzo parte e la sua spesa conta per il limite', async () => {
    const run = host(fromBackup)
    expect(await runProject(project({ ...NET_BACKUP, backupPriceIn: 1, backupPriceOut: 1 }, 1), run.h)).toBe('done')
    expect(run.calls.map((c) => c.profile)).toEqual(['rete', 'altra-rete'])
    expect(run.of('usage')[0].total.cost).toBeCloseTo(0.002, 10)
  })

  it('una riserva con prezzo che supera il limite ferma l’esecuzione', async () => {
    const run = host(fromBackup)
    expect(await runProject(project({ ...NET_BACKUP, backupPriceIn: 1000, backupPriceOut: 1000 }, 0.5), run.h)).toBe('error')
    expect(run.of('error')[0]).toMatchObject({ code: 'max-cost' })
  })
})

describe('la riserva in rete e i limiti del giorno e del mese di un’automazione', () => {
  let store: Store
  const at = Date.UTC(2026, 11, 11, 12)
  beforeEach(() => {
    store = openStore(':memory:').store!
    const hash = store.saveSnapshot({ id: 'p', name: 'P' })
    store.insertRun({ id: 'r1', kind: 'automation', snapshotHash: hash, projectName: 'P', at: 1 })
  })
  afterEach(() => store.close())

  const automation = { id: 'a1', day_cap_usd: 1, month_cap_usd: null }
  const wired = (network: ModelCall[]) =>
    replayChat(
      { store, runId: 'r1', automationId: 'a1', now: () => at, local: (p) => p === 'ollama', guard: spendGuard(store, automation, () => at) },
      async (call) => {
        network.push(call)
        if (call.profile === 'rete') throw down()
        return { text: 'Dalla riserva', usage: { inputTokens: 1000, outputTokens: 1000 } }
      },
    )

  it('senza prezzo la riserva in rete è rifiutata come ogni chiamata senza prezzo', async () => {
    const network: ModelCall[] = []
    const run = host(() => 'mai', { chat: wired(network) })
    expect(await runProject(project(NET_BACKUP), run.h)).toBe('error')
    expect(network.map((c) => c.profile)).toEqual(['rete'])
    expect(run.of('error')[0]).toMatchObject({ code: 'max-cost', cause: 'no-price' })
    expect(store.spendBetween('a1', dayKey(at), dayKey(at))).toMatchObject({ calls: 0, cost: 0 })
  })

  it('con il prezzo la riserva parte, la sua spesa conta per il limite e la ripresa non la conta due volte', async () => {
    const network: ModelCall[] = []
    const p = project({ ...NET_BACKUP, backupPriceIn: 2, backupPriceOut: 4 })
    const first = host(() => 'mai', { chat: wired(network) })
    expect(await runProject(p, first.h)).toBe('done')
    expect(network.map((c) => c.profile)).toEqual(['rete', 'altra-rete'])
    const spent = store.spendBetween('a1', dayKey(at), dayKey(at))
    expect(spent.calls).toBe(1)
    expect(spent.cost).toBeCloseTo(0.006, 10)
    expect(spent.unpriced).toBe(0)

    // Dopo un arresto la stessa strada si rifà dal registro: nessuna chiamata nuova e nessuna spesa in più.
    const again = host(() => 'mai', { chat: wired(network) })
    expect(await runProject(p, again.h)).toBe('done')
    expect(network).toHaveLength(2)
    expect(store.spendBetween('a1', dayKey(at), dayKey(at)).cost).toBeCloseTo(0.006, 10)
  })

  it('con il limite del giorno già raggiunto, anche la riserva con prezzo si ferma', async () => {
    store.addSpend(dayKey(at), 'a1', 1)
    const network: ModelCall[] = []
    const run = host(() => 'mai', { chat: wired(network) })
    const p = project({ ...NET_BACKUP, backupOnCap: true, backupPriceIn: 2, backupPriceOut: 4 })
    expect(await runProject(p, run.h)).toBe('error')
    expect(network).toEqual([])
    expect(run.of('fallback')).toHaveLength(1)
    expect(run.of('error')[0]).toMatchObject({ code: 'max-cost', cause: 'day-cap' })
  })
})

describe('campi del prezzo della riserva e Problemi', () => {
  it('Modello e Agente hanno i due campi, numerici e avanzati, tra il modello di riserva e la casella del limite', () => {
    for (const type of ['model', 'agent']) {
      const fields = builtinModules.get(type)!.fields
      const ids = fields.map((f) => f.id)
      expect(ids.indexOf('backupPriceIn')).toBe(ids.indexOf('backupModel') + 1)
      expect(ids.indexOf('backupPriceOut')).toBe(ids.indexOf('backupPriceIn') + 1)
      expect(ids.indexOf('backupOnCap')).toBe(ids.indexOf('backupPriceOut') + 1)
      for (const id of ['backupPriceIn', 'backupPriceOut']) {
        const field = fields.find((f) => f.id === id)!
        expect(field).toMatchObject({ kind: 'number', advanced: true })
        expect(field.required).toBeUndefined()
        expect(field.label.it).toMatch(/dollari per milione di token/)
        expect(field.label.en).toMatch(/dollars per million tokens/)
        expect(field.help.it.length).toBeGreaterThan(0)
        expect(field.help.en.length).toBeGreaterThan(0)
      }
    }
  })

  it('i campi sono facoltativi: senza prezzo il progetto resta valido', () => {
    expect(validate(project(NET_BACKUP), builtinModules)).toEqual([])
    expect(validate(project({ ...NET_BACKUP, backupPriceIn: 1, backupPriceOut: '' }), builtinModules)).toEqual([])
  })

  it('un prezzo vale solo se è un numero finito e non negativo', () => {
    expect(priceOf({ p: 0 }, 'p')).toBe(0)
    expect(priceOf({ p: 2.5 }, 'p')).toBe(2.5)
    for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY, '', '3', null, undefined, true]) expect(priceOf({ p: bad }, 'p')).toBeUndefined()
    expect(pricesOf({ priceIn: 1, priceOut: 2, backupPriceIn: 3, backupPriceOut: -4 }, true)).toEqual({ priceIn: 3, priceOut: undefined })
    expect(pricesOf({ priceIn: 1, priceOut: 2, backupPriceIn: 3 })).toEqual({ priceIn: 1, priceOut: 2 })
  })

  it('backup-no-price compare solo per una riserva in rete senza prezzo, sotto un limite', () => {
    const isLocal = (id: string) => id === 'ollama'
    expect(unpricedBackups(project(NET_BACKUP, 1), isLocal)).toEqual(['Modello'])
    expect(unpricedBackups(project({ ...NET_BACKUP, backupPriceIn: 1, backupPriceOut: 2 }, 1), isLocal)).toEqual([])
    expect(unpricedBackups(project({ ...NET_BACKUP, backupPriceOut: 0 }, 1), isLocal)).toEqual([])
    // Un prezzo non valido non conta: la riserva resta senza prezzo.
    expect(unpricedBackups(project({ ...NET_BACKUP, backupPriceIn: -1, backupPriceOut: '' }, 1), isLocal)).toEqual(['Modello'])
    // Il prezzo del principale non vale per la riserva.
    expect(unpricedBackups(project({ ...NET_BACKUP, priceIn: 5, priceOut: 5 }, 1), isLocal)).toEqual(['Modello'])
    // Anche con il limite di un'automazione (capped).
    expect(unpricedBackups(project(NET_BACKUP), isLocal, true)).toEqual(['Modello'])
    expect(unpricedBackups(project({ ...NET_BACKUP, backupPriceIn: 1 }), isLocal, true)).toEqual([])
  })
})
