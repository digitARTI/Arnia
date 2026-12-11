// Il preload espone le automazioni (pacchetto U): ogni funzione porta al suo canale e a nessun altro.
import { vi } from 'vitest'

const calls: { kind: string; channel: string; args: unknown[] }[] = []
const listeners = new Map<string, ((event: unknown, message: unknown) => void)[]>()
let exposed: Record<string, (...args: unknown[]) => unknown> = {}

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (_name: string, api: Record<string, (...args: unknown[]) => unknown>) => {
      exposed = api
    },
  },
  ipcRenderer: {
    invoke: (channel: string, ...args: unknown[]) => {
      calls.push({ kind: 'invoke', channel, args })
      return Promise.resolve({ ok: true })
    },
    send: (channel: string, ...args: unknown[]) => calls.push({ kind: 'send', channel, args }),
    on: (channel: string, listener: (event: unknown, message: unknown) => void) => {
      listeners.set(channel, [...(listeners.get(channel) ?? []), listener])
    },
    removeListener: (channel: string, listener: unknown) => {
      listeners.set(
        channel,
        (listeners.get(channel) ?? []).filter((l) => l !== listener),
      )
    },
  },
}))

beforeAll(async () => {
  await import('../src/preload/index')
})
beforeEach(() => {
  calls.length = 0
})

const invoked = async (name: string, ...args: unknown[]) => {
  await exposed[name](...args)
  return calls.at(-1)
}

describe('preload delle automazioni', () => {
  it('le funzioni del pacchetto S portano ai canali già registrati nel principale', async () => {
    expect(await invoked('activateAutomation', { id: 'a' })).toEqual({ kind: 'invoke', channel: 'automation:activate', args: [{ id: 'a' }] })
    expect(await invoked('setAutomationEffects', { id: 'a', on: false })).toEqual({ kind: 'invoke', channel: 'automation:effects', args: [{ id: 'a', on: false }] })
    expect(await invoked('forgetAutomation', 'a')).toEqual({ kind: 'invoke', channel: 'automation:forget', args: ['a'] })
    expect(await invoked('listConfirms')).toEqual({ kind: 'invoke', channel: 'confirms:list', args: [] })
    expect(await invoked('askConfirm', 'c1')).toEqual({ kind: 'invoke', channel: 'confirms:ask', args: ['c1'] })
    expect(await invoked('answerPending', { pendingId: 'p', answer: 'x' })).toEqual({ kind: 'invoke', channel: 'pending:answer', args: [{ pendingId: 'p', answer: 'x' }] })
  })

  it('l’avvio all’accesso e "Togli automazioni" portano ai canali del pacchetto Y', async () => {
    expect(await invoked('getLoginItem')).toEqual({ kind: 'invoke', channel: 'system:login', args: [] })
    expect(await invoked('setLoginItem', true)).toEqual({ kind: 'invoke', channel: 'system:login-set', args: [true] })
    expect(await invoked('cleanupAutomations')).toEqual({ kind: 'invoke', channel: 'system:cleanup', args: [] })
  })

  it('i canali nuovi hanno nomi stabili, scritti in docs/tappa-3-U.md per i collegamenti', async () => {
    expect((await invoked('listAutomations'))?.channel).toBe('automations:list')
    expect((await invoked('saveAutomationOptions', { id: 'a' }))?.channel).toBe('automation:options')
    expect(await invoked('setAutomationEnabled', 'a', true)).toMatchObject({ channel: 'automation:enabled', args: [{ id: 'a', on: true }] })
    expect(await invoked('runAutomationNow', 'a')).toMatchObject({ channel: 'automation:run-now', args: ['a'] })
    expect(await invoked('pauseAutomations', true)).toMatchObject({ channel: 'automations:pause', args: [true] })
    expect((await invoked('stopAll'))?.channel).toBe('runs:stop-all')
    expect(await invoked('queryHistory', { filter: {}, limit: 50 })).toMatchObject({ channel: 'history:query', args: [{ filter: {}, limit: 50 }] })
    expect(await invoked('getRun', 'r1')).toMatchObject({ channel: 'history:run', args: ['r1'] })
    expect(await invoked('rerun', 'r1')).toMatchObject({ channel: 'history:rerun', args: ['r1'] })
    expect((await invoked('listPending'))?.channel).toBe('pending:list')
    exposed.openPanel({ view: 'pending' })
    expect(calls.at(-1)).toEqual({ kind: 'send', channel: 'panel:open', args: [{ view: 'pending' }] })
  })

  it('gli inneschi: la chiave del webhook e gli account email hanno i loro canali e nessun altro', async () => {
    expect(await invoked('webhookSecret', 'w')).toEqual({ kind: 'invoke', channel: 'webhook:secret', args: ['w'] })
    expect(await invoked('renewWebhookSecret', 'w')).toEqual({ kind: 'invoke', channel: 'webhook:renew', args: ['w'] })
    expect(await invoked('listMailAccounts')).toEqual({ kind: 'invoke', channel: 'mail:accounts', args: [] })
    const input = { kind: 'gmail', address: 'a@gmail.com', password: 'x' }
    expect(await invoked('saveMailAccount', input)).toEqual({ kind: 'invoke', channel: 'mail:save', args: [input] })
    expect(await invoked('testMailAccount', 'm')).toEqual({ kind: 'invoke', channel: 'mail:test', args: ['m'] })
    expect(await invoked('removeMailAccount', 'm')).toEqual({ kind: 'invoke', channel: 'mail:remove', args: ['m'] })
  })

  it('ascolta le notizie del principale e smette quando richiesto', () => {
    const seen: unknown[] = []
    const stop = exposed.onPendingCount((n: unknown) => seen.push(n)) as () => void
    exposed.onAutomationsChanged(() => seen.push('changed'))
    exposed.onPanelTarget((target: unknown) => seen.push(target))
    for (const l of listeners.get('pending:count') ?? []) l({}, 3)
    for (const l of listeners.get('automations:changed') ?? []) l({}, undefined)
    for (const l of listeners.get('panel:target') ?? []) l({}, { view: 'history' })
    expect(seen).toEqual([3, 'changed', { view: 'history' }])
    stop()
    for (const l of listeners.get('pending:count') ?? []) l({}, 4)
    expect(seen).toHaveLength(3)
  })

  it('le impostazioni cambiate in un’altra finestra arrivano con settings:changed', () => {
    const seen: unknown[] = []
    const stop = exposed.onSettingsChanged((s: unknown) => seen.push(s)) as () => void
    for (const l of listeners.get('settings:changed') ?? []) l({}, { lang: 'en' })
    stop()
    for (const l of listeners.get('settings:changed') ?? []) l({}, { lang: 'it' })
    expect(seen).toEqual([{ lang: 'en' }])
  })

  it('i server letti dal motore durante un’esecuzione arrivano con mcp:server', () => {
    const seen: unknown[] = []
    exposed.onServerSeen((m: unknown) => seen.push(m))
    for (const l of listeners.get('mcp:server') ?? []) l({}, { projectId: 'p', server: { id: 's' } })
    expect(seen).toEqual([{ projectId: 'p', server: { id: 's' } }])
  })

  it('nessuna funzione porta alle risposte delle conferme né al cancello', () => {
    const names = Object.keys(exposed).join(' ')
    expect(names).not.toMatch(/gate|confirmAnswer/i)
  })
})
