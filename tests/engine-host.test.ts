// @vitest-environment node
// La vita del motore vista dal processo principale (docs/tappa-3.md, 2.9): avvio, battito, riavvio dopo un arresto.
import { EngineHost, type EngineChild } from '../src/main/engine-host'
import { PROTOCOL_VERSION } from '../src/shared/protocol'

const v = PROTOCOL_VERSION

class FakeChild implements EngineChild {
  sent: Record<string, unknown>[] = []
  killed = false
  private handlers: { message: ((m: unknown) => void)[]; exit: ((code: number) => void)[] } = { message: [], exit: [] }
  /** Risponde da solo a hello e ping, come un motore sano. */
  constructor(public healthy = true) {}
  postMessage(message: unknown): void {
    const m = message as Record<string, unknown>
    this.sent.push(m)
    if (!this.healthy) return
    if (m.type === 'hello') queueMicrotask(() => this.emit({ v, type: 'reply', re: m.id, body: { schema: 1, recovering: false } }))
    if (m.type === 'ping') queueMicrotask(() => this.emit({ v, type: 'reply', re: m.id, body: { pong: true } }))
    if (m.type === 'shutdown') queueMicrotask(() => this.emit({ v, type: 'reply', re: m.id, body: { ok: true } }))
  }
  on(event: 'message' | 'exit', handler: (value: never) => void): void {
    this.handlers[event].push(handler as never)
  }
  kill(): boolean {
    this.killed = true
    this.exit(9)
    return true
  }
  emit(message: unknown): void {
    for (const h of this.handlers.message) h(message)
  }
  exit(code: number): void {
    for (const h of this.handlers.exit) h(code)
  }
}

function setup(make: () => FakeChild = () => new FakeChild()) {
  const children: FakeChild[] = []
  const received: Record<string, unknown>[] = []
  const exits: number[] = []
  let gaveUp = 0
  const host = new EngineHost({
    spawn: () => {
      const child = make()
      children.push(child)
      return child
    },
    hello: () => ({ userData: '/dati', lang: 'it', settings: {}, profiles: [], mcpServers: [] }),
    onMessage: (m) => void received.push(m as Record<string, unknown>),
    onExit: (code) => void exits.push(code),
    onGiveUp: () => void gaveUp++,
  })
  return { host, children, received, exits, gaveUp: () => gaveUp }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('il motore visto dal principale', () => {
  it('all’avvio manda hello e aspetta la risposta', async () => {
    const { host, children } = setup()
    host.start()
    expect(await host.ready()).toEqual({ schema: 1, recovering: false })
    expect(children[0].sent[0]).toMatchObject({ v, type: 'hello', userData: '/dati' })
  })

  it('consegna le risposte alla richiesta giusta e gli altri messaggi al gestore', async () => {
    const { host, children, received } = setup()
    host.start()
    await host.ready()
    const pending = host.request('history.run', { runId: 'r1' })
    const sent = children[0].sent.at(-1)!
    children[0].emit({ v, type: 'reply', re: sent.id, body: { ok: false, code: 'unknown-run' } })
    expect(await pending).toEqual({ ok: false, code: 'unknown-run' })
    children[0].emit({ v, type: 'run.ended', runId: 'r1', outcome: 'done', summary: '' })
    children[0].emit({ v, type: 'run.ended', runId: 'r1', outcome: 'forse', summary: '' })
    expect(received).toEqual([{ v, type: 'run.ended', runId: 'r1', outcome: 'done', summary: '' }])
  })

  it('una risposta di forma sbagliata fa fallire la richiesta, non passa', async () => {
    const { host, children } = setup()
    host.start()
    await host.ready()
    const pending = host.request('run.start', { runId: 'r1', project: {}, kind: 'manual', mode: { step: false, resume: false } })
    const sent = children[0].sent.at(-1)!
    children[0].emit({ v, type: 'reply', re: sent.id, body: { ok: 'forse' } })
    await expect(pending).rejects.toMatchObject({ code: 'bad-message' })
  })

  it('dopo un arresto lo dice, chiude le richieste aperte e lo riavvia con attesa crescente', async () => {
    const { host, children, exits } = setup()
    host.start()
    await host.ready()
    const pending = host.request('history.run', { runId: 'r1' })
    children[0].exit(1)
    await expect(pending).rejects.toMatchObject({ code: 'engine-stopped' })
    expect(exits).toEqual([1])
    expect(children).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(children).toHaveLength(2)
    expect(children[1].sent[0]).toMatchObject({ type: 'hello' })
    // Il secondo arresto aspetta il doppio.
    children[1].exit(1)
    await vi.advanceTimersByTimeAsync(1_999)
    expect(children).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(children).toHaveLength(3)
  })

  it('oltre 5 arresti in 10 minuti smette e lo dice', async () => {
    const { host, children, gaveUp } = setup()
    host.start()
    for (let i = 0; i < 6; i++) {
      children.at(-1)!.exit(1)
      await vi.advanceTimersByTimeAsync(60_000)
    }
    expect(gaveUp()).toBe(1)
    const count = children.length
    await vi.advanceTimersByTimeAsync(600_000)
    expect(children).toHaveLength(count)
  })

  it('se non risponde al battito per 45 secondi lo termina e lo riavvia', async () => {
    let first = true
    const { host, children } = setup(() => {
      const child = new FakeChild(true)
      if (first) {
        first = false
        // Risponde a hello e poi si blocca.
        const post = child.postMessage.bind(child)
        child.postMessage = (m: unknown) => ((m as { type: string }).type === 'ping' ? void child.sent.push(m as Record<string, unknown>) : post(m))
      }
      return child
    })
    host.start()
    await host.ready()
    await vi.advanceTimersByTimeAsync(15_000 + 45_000)
    expect(children[0].killed).toBe(true)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(children).toHaveLength(2)
  })

  it('alla chiusura manda shutdown e non lo riavvia', async () => {
    const { host, children } = setup()
    host.start()
    await host.ready()
    await host.stop('quit')
    expect(children[0].sent.some((m) => m.type === 'shutdown')).toBe(true)
    children[0].exit(0)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(children).toHaveLength(1)
  })
})
