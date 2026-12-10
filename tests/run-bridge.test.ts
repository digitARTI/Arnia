// Il ponte dell'interfaccia verso le esecuzioni (src/renderer/src/services.ts): gli eventi possono arrivare
// prima della risposta a startRun, e non devono perdersi né finire all'esecuzione sbagliata.
import { bridgeServices, type RunWatcher } from '../src/renderer/src/services'
import type { UiRunAsk, UiRunEnded, UiRunEvent } from '../src/shared/protocol'

function fakeBridge() {
  const handlers = { event: [] as ((m: UiRunEvent) => void)[], ask: [] as ((m: UiRunAsk) => void)[], ended: [] as ((m: UiRunEnded) => void)[] }
  let reply: (value: unknown) => void = () => {}
  const sent: unknown[] = []
  const bridge = {
    chat: async () => ({ ok: true, text: '' }),
    startRun: () => new Promise((resolve) => (reply = resolve)),
    onRunEvent: (h: (m: UiRunEvent) => void) => (handlers.event.push(h), () => {}),
    onRunAsk: (h: (m: UiRunAsk) => void) => (handlers.ask.push(h), () => {}),
    onRunEnded: (h: (m: UiRunEnded) => void) => (handlers.ended.push(h), () => {}),
    answerRun: (...args: unknown[]) => sent.push(['answer', ...args]),
    stopRun: (runId: string) => sent.push(['stop', runId]),
  }
  ;(globalThis as { arnia?: unknown }).arnia = bridge
  const services = bridgeServices()!
  return {
    services,
    sent,
    reply: (value: unknown) => reply(value),
    event: (m: UiRunEvent) => handlers.event.forEach((h) => h(m)),
    ask: (m: UiRunAsk) => handlers.ask.forEach((h) => h(m)),
    ended: (m: UiRunEnded) => handlers.ended.forEach((h) => h(m)),
  }
}

const watcher = () => {
  const seen: string[] = []
  const view: RunWatcher = {
    started: (runId, kept) => seen.push(`started ${runId} ${kept.join(',')}`),
    event: (event) => seen.push(`event ${event.type}`),
    ask: (ask) => seen.push(`ask ${ask.kind} ${ask.askId}`),
  }
  return { seen, view }
}

afterEach(() => {
  delete (globalThis as { arnia?: unknown }).arnia
})

describe("il ponte verso le esecuzioni nel motore", () => {
  it("tiene gli eventi arrivati prima della risposta e li consegna dopo la partenza, nell'ordine", async () => {
    const b = fakeBridge()
    const { seen, view } = watcher()
    const run = b.services.startRun({ project: {}, path: null, kind: 'manual', mode: { step: false, resume: false } }, view)
    b.event({ runId: 'r1', event: { type: 'module-start', moduleId: 'a' } })
    b.ask({ runId: 'r1', askId: 'd1', kind: 'input', payload: { moduleId: 'a', question: '?' } })
    // Un'esecuzione di un'altra finestra non arriva qui.
    b.event({ runId: 'altro', event: { type: 'done' } })
    b.reply({ ok: true, runId: 'r1', kept: ['x'] })
    await Promise.resolve()
    await Promise.resolve()
    b.event({ runId: 'r1', event: { type: 'done' } })
    b.ended({ runId: 'r1', outcome: 'done' })
    expect(await run).toEqual({ ok: true, outcome: 'done' })
    expect(seen).toEqual(['started r1 x', 'event module-start', 'ask input d1', 'event done'])
  })

  it('anche la fine può arrivare prima della risposta', async () => {
    const b = fakeBridge()
    const { seen, view } = watcher()
    const run = b.services.startRun({ project: {}, path: null, kind: 'case', mode: { step: false, resume: false } }, view)
    b.ended({ runId: 'r2', outcome: 'error', code: 'engine-stopped' })
    b.reply({ ok: true, runId: 'r2', kept: [] })
    expect(await run).toEqual({ ok: true, outcome: 'error', code: 'engine-stopped' })
    expect(seen).toEqual(['started r2 '])
  })

  it('una partenza rifiutata restituisce il codice; fuori da un avvio gli eventi sconosciuti si scartano', async () => {
    const b = fakeBridge()
    const { seen, view } = watcher()
    b.event({ runId: 'vecchia', event: { type: 'done' } })
    const run = b.services.startRun({ project: {}, path: null, kind: 'manual', mode: { step: false, resume: true } }, view)
    b.reply({ ok: false, code: 'nothing-to-resume' })
    expect(await run).toEqual({ ok: false, code: 'nothing-to-resume' })
    expect(seen).toEqual([])
  })

  it('risposte e Ferma vanno al processo principale con il codice dell’esecuzione', () => {
    const b = fakeBridge()
    b.services.answerRun('r1', 'd1', 'ciao')
    b.services.stopRun('r1')
    expect(b.sent).toEqual([['answer', 'r1', 'd1', 'ciao'], ['stop', 'r1']])
  })
})
