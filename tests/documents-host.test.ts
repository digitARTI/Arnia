// @vitest-environment node
// Il processo dei documenti visto dal principale, con un figlio finto (come engine-host.test.ts): avvio pigro,
// richieste e risposte, riavvio con attesa crescente che riapre i progetti, messaggi non validi, chiusura.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DocumentsHost } from '../src/main/documents-host'
import type { EngineChild } from '../src/main/engine-host'
import type { IndexStatus } from '../src/documents/indexer'
import type { KnowledgeResult } from '../src/shared/knowledge'

const status: IndexStatus = {
  ready: 2,
  reading: 1,
  skipped: 0,
  total: 3,
  paused: false,
  needsVectors: false,
  current: 'a.pdf',
  truncated: false,
  ocrUnavailable: false,
}

const found: KnowledgeResult = {
  text: '<document name="a.pdf">\n[a.pdf, pagina 1]\nTesto\n</document>',
  files: 2,
  passages: 1,
  used: ['a.pdf'],
  tooLarge: [],
  tooLargeCount: 0,
  notText: [],
  notTextCount: 0,
  truncated: false,
  cut: false,
  reading: 1,
  vectors: 'sqlite-vec',
}

class FakeChild implements EngineChild {
  sent: Record<string, unknown>[] = []
  killed = false
  /** Le risposte da dare, per tipo; `undefined`: nessuna risposta. */
  answers: Record<string, unknown> = {
    hello: { ok: true },
    'project.open': {},
    'project.close': {},
    search: found,
    status,
    skipped: [{ name: 'b.doc', reason: 'unsupported' }],
    extract: 'testo estratto',
    pause: {},
    resume: {},
    rebuild: {},
    shutdown: {},
  }
  private handlers: { message: ((m: unknown) => void)[]; exit: ((code: number) => void)[] } = { message: [], exit: [] }
  postMessage(message: unknown): void {
    const m = message as Record<string, unknown>
    this.sent.push(m)
    const type = m.type as string
    if (type in this.answers && this.answers[type] !== undefined) {
      queueMicrotask(() => this.emit({ type: 'reply', re: m.id, ok: true, body: this.answers[type] }))
    }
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
  types(): string[] {
    return this.sent.map((m) => m.type as string)
  }
}

function setup(make: () => FakeChild = () => new FakeChild()) {
  const children: FakeChild[] = []
  const statuses: { projectId: string; status: IndexStatus }[] = []
  const logs: { level: string; text: string }[] = []
  const host = new DocumentsHost({
    spawn: () => {
      const child = make()
      children.push(child)
      return child
    },
    hello: () => ({ userData: '/dati', resources: '/risorse', lang: 'it' }),
    onStatus: (projectId, s) => void statuses.push({ projectId, status: s }),
    onLog: (level, text) => void logs.push({ level, text }),
  })
  return { host, children, statuses, logs }
}

const ask = { query: 'quando scade?', mode: 'search' as const, maxChars: 4000 }

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('il processo dei documenti visto dal principale', () => {
  it('non parte finché non serve', async () => {
    const { host, children } = setup()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(children).toHaveLength(0)
    await host.stop()
    expect(children).toHaveLength(0)
  })

  it('apre un progetto e cerca', async () => {
    const { host, children } = setup()
    await host.open('p1', [{ kind: 'folder', path: '/cartella', recursive: true }, { kind: 'uploads' }])
    expect(children).toHaveLength(1)
    expect(children[0].sent[0]).toMatchObject({ type: 'hello', userData: '/dati', resources: '/risorse', lang: 'it' })
    expect(children[0].sent[1]).toMatchObject({
      type: 'project.open',
      projectId: 'p1',
      sources: [{ kind: 'folder', path: '/cartella', recursive: true }, { kind: 'uploads' }],
    })
    expect(await host.search('p1', ask)).toEqual(found)
    expect(children[0].sent.at(-1)).toMatchObject({ type: 'search', projectId: 'p1', query: 'quando scade?', mode: 'search', maxChars: 4000 })
    expect(await host.status('p1')).toEqual(status)
    expect(await host.skipped('p1')).toEqual([{ name: 'b.doc', reason: 'unsupported' }])
    expect(await host.extract('/cartella/a.pdf', 20)).toBe('testo estratto')
    expect(children[0].sent.at(-1)).toMatchObject({ type: 'extract', path: '/cartella/a.pdf', maxOcrPages: 20 })
  })

  it('una risposta di errore del figlio fa fallire la richiesta con il suo codice', async () => {
    const { host, children } = setup()
    await host.open('p1', [{ kind: 'uploads' }])
    children[0].answers.search = undefined
    const pending = host.search('p2', ask)
    const sent = children[0].sent.at(-1)!
    children[0].emit({ type: 'reply', re: sent.id, ok: false, code: 'not-available' })
    await expect(pending).rejects.toMatchObject({ code: 'not-available' })
  })

  it('consegna gli stati e le righe del registro', async () => {
    const { host, children, statuses, logs } = setup()
    await host.open('p1', [{ kind: 'uploads' }])
    children[0].emit({ type: 'status.changed', projectId: 'p1', status })
    children[0].emit({ type: 'log', level: 'warn', text: 'documenti: «a.pdf» non letto: damaged' })
    expect(statuses).toEqual([{ projectId: 'p1', status }])
    expect(logs).toEqual([{ level: 'warn', text: 'documenti: «a.pdf» non letto: damaged' }])
  })

  it('dopo un arresto riparte e riprende la coda', async () => {
    const { host, children } = setup()
    await host.open('p1', [{ kind: 'uploads' }])
    await host.open('p2', [{ kind: 'folder', path: '/altra', recursive: false }])
    await host.pause('p2')
    await host.open('p3', [{ kind: 'uploads' }])
    await host.close('p3')
    children[0].answers.search = undefined
    const pending = host.search('p1', ask)
    children[0].exit(1)
    await expect(pending).rejects.toMatchObject({ code: 'documents-stopped' })
    expect(children).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(children).toHaveLength(2)
    // I progetti aperti si riaprono (quello chiuso no), e la pausa resta.
    expect(children[1].types()).toEqual(['hello', 'project.open', 'project.open', 'pause'])
    expect(children[1].sent[1]).toMatchObject({ projectId: 'p1', sources: [{ kind: 'uploads' }] })
    expect(children[1].sent[2]).toMatchObject({ projectId: 'p2', sources: [{ kind: 'folder', path: '/altra', recursive: false }] })
    expect(children[1].sent[3]).toMatchObject({ projectId: 'p2' })
    expect(await host.search('p1', ask)).toEqual(found)
    // Il secondo arresto aspetta il doppio.
    children[1].exit(1)
    await vi.advanceTimersByTimeAsync(1_999)
    expect(children).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(children).toHaveLength(3)
  })

  it('mentre aspetta il riavvio una richiesta fallisce subito, con un errore chiaro', async () => {
    const { host, children } = setup()
    await host.open('p1', [{ kind: 'uploads' }])
    children[0].exit(1)
    await expect(host.search('p1', ask)).rejects.toMatchObject({ code: 'documents-stopped' })
  })

  it('oltre 5 arresti in 10 minuti smette', async () => {
    const { host, children } = setup()
    await host.open('p1', [{ kind: 'uploads' }])
    for (let i = 0; i < 6; i++) {
      children.at(-1)!.exit(1)
      await vi.advanceTimersByTimeAsync(60_000)
    }
    const count = children.length
    await vi.advanceTimersByTimeAsync(600_000)
    expect(children).toHaveLength(count)
    await expect(host.search('p1', ask)).rejects.toMatchObject({ code: 'documents-unavailable' })
  })

  it('un messaggio non valido del figlio si ignora e si annota', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { host, children, statuses } = setup()
    await host.open('p1', [{ kind: 'uploads' }])
    children[0].emit({ type: 'status.changed', projectId: 'p1', status: { ready: 'tanti' } })
    children[0].emit({ type: 'boh' })
    children[0].emit('testo')
    expect(statuses).toEqual([])
    expect(error).toHaveBeenCalledTimes(3)
    expect(String(error.mock.calls[0][0])).toContain('messaggio non valido dal processo dei documenti')
    // Una risposta di forma sbagliata fa fallire la richiesta, non passa.
    children[0].answers.status = { ready: 'tanti' }
    await expect(host.status('p1')).rejects.toMatchObject({ code: 'bad-message' })
  })

  it('una ricerca annullata non aspetta la risposta', async () => {
    const { host, children } = setup()
    await host.open('p1', [{ kind: 'uploads' }])
    children[0].answers.search = undefined
    const controller = new AbortController()
    const pending = host.search('p1', ask, controller.signal)
    controller.abort()
    await expect(pending).rejects.toMatchObject({ code: 'aborted' })
  })

  it('stop chiude in tempo', async () => {
    const { host, children } = setup()
    await host.open('p1', [{ kind: 'uploads' }])
    // Il figlio non risponde a shutdown: dopo 5 secondi si termina comunque.
    children[0].answers.shutdown = undefined
    let done = false
    const stopping = host.stop().then(() => (done = true))
    await vi.advanceTimersByTimeAsync(4_999)
    expect(done).toBe(false)
    expect(children[0].killed).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await stopping
    expect(children[0].killed).toBe(true)
    expect(children[0].types()).toContain('shutdown')
    await vi.advanceTimersByTimeAsync(120_000)
    expect(children).toHaveLength(1)
    await expect(host.search('p1', ask)).rejects.toMatchObject({ code: 'documents-stopped' })
  })

  it('stop con un figlio sano chiude subito e non lo riavvia', async () => {
    const { host, children } = setup()
    await host.open('p1', [{ kind: 'uploads' }])
    await host.stop()
    expect(children[0].killed).toBe(true)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(children).toHaveLength(1)
  })
})
