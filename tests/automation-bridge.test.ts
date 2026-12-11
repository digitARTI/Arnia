// Il ponte dell'interfaccia verso le automazioni: forme sicure anche quando il principale risponde male o non c'è.
import { bridgeServices } from '../src/renderer/src/services'

type Fake = Record<string, (...args: unknown[]) => unknown>

function withBridge(extra: Fake) {
  const calls: { name: string; args: unknown[] }[] = []
  const base: Fake = { chat: () => Promise.resolve({ ok: true }), onRunEvent: () => () => {}, onRunAsk: () => () => {}, onRunEnded: () => () => {} }
  const all = { ...base, ...extra }
  const bridge = new Proxy(all, {
    get: (target, key: string) => {
      const fn = target[key]
      if (!fn) return undefined
      return (...args: unknown[]) => {
        calls.push({ name: key, args })
        return fn(...args)
      }
    },
  })
  ;(globalThis as { arnia?: unknown }).arnia = bridge
  const services = bridgeServices()
  return { auto: services!.automations!, calls }
}

afterEach(() => {
  delete (globalThis as { arnia?: unknown }).arnia
})

describe('ponte delle automazioni', () => {
  it('un elenco rovinato, un motore che non risponde o un canale che manca: "non disponibile", non "nessuna automazione"', async () => {
    const none = { items: [], paused: false, unavailable: true }
    expect(await withBridge({ listAutomations: () => Promise.resolve('boh') }).auto.list()).toEqual(none)
    expect(await withBridge({ listAutomations: () => Promise.resolve({ ok: false, code: 'engine-stopped' }) }).auto.list()).toEqual(none)
    expect(await withBridge({ listAutomations: () => Promise.reject(new Error('No handler registered')) }).auto.list()).toEqual(none)
    expect(await withBridge({}).auto.list()).toEqual(none)
    expect(await withBridge({ listAutomations: () => Promise.resolve({ items: [], paused: false }) }).auto.list()).toEqual({ items: [], paused: false })
    const ok = await withBridge({ listAutomations: () => Promise.resolve({ items: [{ id: 'a', name: 'A' }, 'x', { name: 'senza codice' }], paused: true }) }).auto.list()
    expect(ok.paused).toBe(true)
    expect(ok.items.map((i) => i.id)).toEqual(['a'])
  })

  it('la cartella dell’innesco si sceglie per il progetto; la chiave del webhook si legge e si rinnova', async () => {
    const { auto, calls } = withBridge({
      chooseFolder: () => Promise.resolve('/Utenti/anna/Fatture'),
      webhookSecret: () => Promise.resolve('chiave'),
      renewWebhookSecret: () => Promise.resolve(null),
    })
    expect(await auto.chooseFolder('p1')).toBe('/Utenti/anna/Fatture')
    expect(calls.at(-1)).toEqual({ name: 'chooseFolder', args: ['p1'] })
    expect(await auto.webhookSecret('w')).toBe('chiave')
    expect(await auto.renewWebhookSecret('w')).toBeNull()
    expect(await withBridge({ chooseFolder: () => Promise.resolve({ ok: false }) }).auto.chooseFolder('p1')).toBeNull()
    expect(await withBridge({ chooseFolder: () => Promise.resolve('') }).auto.chooseFolder('p1')).toBeNull()
    expect(await withBridge({ chooseFolder: () => Promise.resolve(null) }).auto.chooseFolder('p1')).toBeNull()
    expect(await withBridge({}).auto.webhookSecret('w')).toBeNull()
    expect(await withBridge({ webhookSecret: () => Promise.resolve(42) }).auto.webhookSecret('w')).toBeNull()
  })

  it('le azioni senza principale rispondono "non disponibile", mai un’eccezione', async () => {
    const { auto } = withBridge({})
    expect(await auto.setEnabled('a', true)).toEqual({ ok: false, code: 'unavailable' })
    expect(await auto.runNow('a')).toEqual({ ok: false, code: 'unavailable' })
    expect(await auto.stopAll()).toEqual({ stopped: 0 })
    expect(await auto.listPending()).toEqual([])
    expect(await auto.listConfirms()).toEqual([])
    expect(await auto.askConfirm('c')).toEqual({ ok: false })
    expect(await auto.queryHistory({})).toEqual({ rows: [], next: null })
    expect(await auto.getRun('r')).toEqual({ ok: false, code: 'unavailable' })
    expect(await auto.getLogin()).toEqual({ on: false, status: 'unavailable' })
  })

  it('la cronologia passa filtro, pagina e quantità; "a mano" lo filtra il motore', async () => {
    const rows = [{ id: 'r2', automation_id: null, status: 'done', queued_at: 1 }]
    const { auto, calls } = withBridge({ queryHistory: () => Promise.resolve({ rows, next: 'n' }) })
    const page = await auto.queryHistory({ manual: true, status: 'done' }, 'c', 50)
    expect(calls.at(-1)).toEqual({ name: 'queryHistory', args: [{ filter: { manual: true, status: 'done' }, cursor: 'c', limit: 50 }] })
    expect(page.rows.map((r) => r.id)).toEqual(['r2'])
    expect(page.next).toBe('n')
  })

  it('le scelte e le risposte vanno al principale con la loro forma', async () => {
    const { auto, calls } = withBridge({
      setAutomationEnabled: () => Promise.resolve({ ok: true }),
      answerPending: () => Promise.resolve({ ok: false, code: 'refused' }),
      setAutomationEffects: () => Promise.resolve({ ok: true }),
      activateAutomation: () => Promise.resolve({ ok: true, ledger: 'x' }),
      stopAll: () => Promise.resolve({ stopped: 3 }),
    })
    expect(await auto.setEnabled('a', false)).toEqual({ ok: true })
    expect(calls.at(-1)).toEqual({ name: 'setAutomationEnabled', args: ['a', false] })
    expect(await auto.answerPending('p', { approved: true, text: 'ciao' })).toEqual({ ok: false, code: 'refused' })
    expect(calls.at(-1)).toEqual({ name: 'answerPending', args: [{ pendingId: 'p', answer: { approved: true, text: 'ciao' } }] })
    await auto.setEffects('a', false)
    expect(calls.at(-1)).toEqual({ name: 'setAutomationEffects', args: [{ id: 'a', on: false }] })
    // Contratto dei collegamenti: l'innesco va con i suoi campi accanto a kind, le scelte in options.
    const options = { sourcePath: null, concurrency: 'queue' as const }
    expect(
      await auto.activate({ id: 'a', name: 'A', trigger: { kind: 'schedule', config: { repeat: 'daily', times: ['08:30'] } }, project: {}, options }),
    ).toEqual({ ok: true })
    expect(calls.at(-1)).toEqual({
      name: 'activateAutomation',
      args: [{ id: 'a', name: 'A', trigger: { kind: 'schedule', repeat: 'daily', times: ['08:30'] }, project: {}, options }],
    })
    expect(await auto.stopAll()).toEqual({ stopped: 3 })
  })
})
