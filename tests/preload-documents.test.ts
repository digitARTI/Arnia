// @vitest-environment node
// Il preload espone i Documenti come arnia.documents: ogni funzione porta al suo canale e a nessun altro.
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

describe('preload dei Documenti', () => {
  const documents = () => exposed.documents as unknown as Record<string, (...args: unknown[]) => unknown>
  const call = async (name: string, ...args: unknown[]) => {
    await documents()[name](...args)
    return calls.at(-1)
  }

  it('ogni funzione porta al suo canale con il file del progetto', async () => {
    expect(await call('status', 'a.arnia.json')).toEqual({ kind: 'invoke', channel: 'documents:status', args: ['a.arnia.json'] })
    expect(await call('skipped', 'a.arnia.json')).toEqual({ kind: 'invoke', channel: 'documents:skipped', args: ['a.arnia.json'] })
    expect(await call('addFolder', 'a.arnia.json')).toEqual({ kind: 'invoke', channel: 'documents:addFolder', args: ['a.arnia.json'] })
    expect(await call('authorize', 'a.arnia.json', '/x')).toEqual({ kind: 'invoke', channel: 'documents:authorize', args: ['a.arnia.json', '/x'] })
    expect(await call('removeFolder', 'a.arnia.json', '/x')).toEqual({ kind: 'invoke', channel: 'documents:removeFolder', args: ['a.arnia.json', '/x'] })
    expect(await call('upload', 'a.arnia.json')).toEqual({ kind: 'invoke', channel: 'documents:upload', args: ['a.arnia.json'] })
    expect(await call('removeUpload', 'a.arnia.json', 'n.pdf')).toEqual({ kind: 'invoke', channel: 'documents:removeUpload', args: ['a.arnia.json', 'n.pdf'] })
    expect(await call('pause', 'a.arnia.json')).toEqual({ kind: 'invoke', channel: 'documents:pause', args: ['a.arnia.json'] })
    expect(await call('resume', 'a.arnia.json')).toEqual({ kind: 'invoke', channel: 'documents:resume', args: ['a.arnia.json'] })
    expect(await call('rebuild', 'a.arnia.json')).toEqual({ kind: 'invoke', channel: 'documents:rebuild', args: ['a.arnia.json'] })
  })

  it('gli eventi di stato arrivano a chi ascolta, finché non smette', () => {
    const got: unknown[] = []
    const stop = documents().onStatus((message: unknown) => got.push(message)) as () => void
    const message = { projectFile: 'a.arnia.json', status: { ready: 1 } }
    for (const listener of listeners.get('documents:status') ?? []) listener({}, message)
    stop()
    for (const listener of listeners.get('documents:status') ?? []) listener({}, message)
    expect(got).toEqual([message])
  })
})
