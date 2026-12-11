// @vitest-environment node
// Il processo del motore, vero, avviato con child_process.fork in Node (docs/tappa-3.md, 9.2):
// un finto processo principale risponde a secret.get, tool.run e mcp.tools; il modello è il finto di e2e.
import { fork, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { avviaFintoModello, FILE_SCRITTO, RISPOSTA, type FintoModello } from '../e2e/support/finto-modello'
import { PROTOCOL_VERSION } from '../src/shared/protocol'
import { agentProject } from './fixtures/motore-r'

const v = PROTOCOL_VERSION
const root = resolve(__dirname, '..')
const example = JSON.parse(readFileSync(join(root, 'examples', 'assistente.arnia.json'), 'utf8')) as Record<string, unknown>
let bundle = ''
let model: FintoModello

beforeAll(async () => {
  const outDir = mkdtempSync(join(tmpdir(), 'arnia-motore-build-'))
  await build({
    configFile: false,
    logLevel: 'silent',
    root,
    ssr: { noExternal: true },
    build: { ssr: join(root, 'src/engine/index.ts'), outDir, emptyOutDir: true, rollupOptions: { output: { format: 'cjs', entryFileNames: 'engine.cjs' } } },
  })
  bundle = join(outDir, 'engine.cjs')
  model = await avviaFintoModello()
}, 60_000)
afterAll(async () => {
  await model?.chiudi()
})

type Message = Record<string, unknown> & { type: string }

/** Un finto processo principale: risponde alle richieste del motore e raccoglie ciò che riceve. */
class FakeMain {
  child: ChildProcess
  received: Message[] = []
  private next = 1
  private waiting = new Map<number, (body: unknown) => void>()
  private listeners: ((m: Message) => void)[] = []
  tools: Record<string, unknown>[] = []
  /** Che cosa fare di uno strumento: se manca, risponde "fatto". */
  onTool: ((m: Message) => void) | null = null

  constructor(userData: string) {
    this.child = fork(bundle, [], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
    this.child.on('message', (raw) => {
      const m = raw as Message
      this.received.push(m)
      if (m.type === 'reply') this.waiting.get(m.re as number)?.(m.body)
      else if (m.type === 'secret.get') this.reply(m, { ok: true, value: '' })
      else if (m.type === 'tool.run') {
        this.tools.push(m.request as Record<string, unknown>)
        if (this.onTool) this.onTool(m)
        else this.reply(m, { ok: true, text: 'fatto' })
      } else if (m.type === 'mcp.tools') this.reply(m, { ok: true, tools: [] })
      else if (m.type === 'gate.begin') this.reply(m, { ok: true })
      for (const listener of this.listeners) listener(m)
    })
    void userData
  }

  send(message: Record<string, unknown>): void {
    this.child.send({ v, ...message })
  }

  reply(m: Message, body: unknown): void {
    this.send({ type: 'reply', re: m.id, body })
  }

  request(message: Record<string, unknown>): Promise<unknown> {
    const id = this.next++
    return new Promise((resolve) => {
      this.waiting.set(id, resolve)
      this.send({ ...message, id })
    })
  }

  until(test: (m: Message) => boolean, timeout = 10_000): Promise<Message> {
    const found = this.received.find(test)
    if (found) return Promise.resolve(found)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('messaggio non arrivato')), timeout)
      this.listeners.push((m) => {
        if (test(m)) {
          clearTimeout(timer)
          resolve(m)
        }
      })
    })
  }

  hello(userData: string): Promise<unknown> {
    return this.request({ type: 'hello', userData, lang: 'it', settings: {}, profiles: [{ id: 'ollama', baseUrl: model.baseUrl, local: true }], mcpServers: [] })
  }

  kill(): Promise<void> {
    return new Promise((resolve) => {
      if (this.child.exitCode !== null) return resolve()
      this.child.once('exit', () => resolve())
      this.child.kill('SIGKILL')
    })
  }
}

const start = (main: FakeMain, runId: string, mode = { step: false, resume: false }) =>
  main.request({ type: 'run.start', runId, project: example, kind: 'manual', mode, lang: 'it' })

describe('il processo del motore', () => {
  it('si avvia, apre l’archivio ed esegue un progetto chiedendo alla persona', async () => {
    const userData = mkdtempSync(join(tmpdir(), 'arnia-motore-'))
    const main = new FakeMain(userData)
    try {
      expect(await main.hello(userData)).toEqual({ schema: 2, recovering: false })
      expect(await main.request({ type: 'ping' })).toEqual({ pong: true })
      const asked = model.richieste.length
      expect(await start(main, 'r1')).toEqual({ ok: true, kept: [] })
      const ask = await main.until((m) => m.type === 'run.ask')
      expect(ask).toMatchObject({ runId: 'r1', kind: 'input', payload: { moduleId: 'domanda' } })
      main.send({ type: 'run.answer', runId: 'r1', askId: ask.askId, answer: 'Di che colore è il cielo?' })
      expect(await main.until((m) => m.type === 'run.ended')).toMatchObject({ runId: 'r1', outcome: 'done' })
      expect(model.richieste.length).toBe(asked + 1)
      const outputs = main.received.filter((m) => m.type === 'run.event' && (m.event as Message).type === 'output')
      expect(outputs.map((m) => (m.event as { text: string }).text)).toEqual([RISPOSTA])
      // Gli eventi si salvano nell'archivio, tranne gli spezzoni di testo.
      const history = (await main.request({ type: 'history.run', runId: 'r1' })) as { ok: boolean; run: { status: string }; events: { type: string }[] }
      expect(history.ok).toBe(true)
      expect(history.run.status).toBe('done')
      expect(history.events.map((e) => e.type)).toContain('output')
      expect(history.events.map((e) => e.type)).not.toContain('delta')
      // Una richiesta non valida riceve bad-message; anche mcp.discover, che non fa più parte del protocollo.
      expect(await main.request({ type: 'run.start', runId: '' })).toEqual({ ok: false, code: 'bad-message' })
      expect(await main.request({ type: 'mcp.discover', server: 'a', fresh: false })).toEqual({ ok: false, code: 'bad-message' })
      // La coda delle domande: quella di r1 ha avuto risposta, nessuna resta aperta.
      expect(await main.request({ type: 'pending.list' })).toEqual({ items: [] })
    } finally {
      await main.kill()
    }
  }, 30_000)

  it('dopo un arresto l’esecuzione a mano è interrotta, e la ripresa non rifà i moduli riusciti', async () => {
    const userData = mkdtempSync(join(tmpdir(), 'arnia-motore-'))
    let main = new FakeMain(userData)
    try {
      await main.hello(userData)
      // Una prima esecuzione completa.
      await start(main, 'r1')
      const ask = await main.until((m) => m.type === 'run.ask')
      main.send({ type: 'run.answer', runId: 'r1', askId: ask.askId, answer: 'Di che colore è il cielo?' })
      await main.until((m) => m.type === 'run.ended')
      // Una seconda, ferma alla domanda, e il motore terminato a forza.
      await start(main, 'r2')
      await main.until((m) => m.type === 'run.ask' && m.runId === 'r2')
      await main.kill()

      main = new FakeMain(userData)
      await main.hello(userData)
      const interrupted = (await main.request({ type: 'history.run', runId: 'r2' })) as { run: { status: string } }
      expect(interrupted.run.status).toBe('interrupted')
      // "Riprendi": l'ultima esecuzione a mano è r2, che non ha concluso nulla: niente da tenere.
      expect(await start(main, 'r3', { step: false, resume: true })).toEqual({ ok: false, code: 'nothing-to-resume' })
    } finally {
      await main.kill()
    }
  }, 30_000)

  it('la ripresa vale anche dopo aver chiuso Arnia: i moduli riusciti non si rifanno', async () => {
    const userData = mkdtempSync(join(tmpdir(), 'arnia-motore-'))
    let main = new FakeMain(userData)
    try {
      await main.hello(userData)
      await start(main, 'r1')
      const ask = await main.until((m) => m.type === 'run.ask')
      main.send({ type: 'run.answer', runId: 'r1', askId: ask.askId, answer: 'Di che colore è il cielo?' })
      await main.until((m) => m.type === 'run.ended')
      // Chiusura pulita, come all'uscita da Arnia.
      expect(await main.request({ type: 'shutdown', reason: 'quit' })).toEqual({ ok: true })
      await main.kill()

      main = new FakeMain(userData)
      await main.hello(userData)
      const before = model.richieste.length
      const started = (await start(main, 'r2', { step: false, resume: true })) as { ok: boolean; kept: string[] }
      expect(started.ok).toBe(true)
      expect(started.kept).toEqual(expect.arrayContaining(['domanda', 'modello']))
      expect(await main.until((m) => m.type === 'run.ended' && m.runId === 'r2')).toMatchObject({ outcome: 'done' })
      // Nessuna domanda alla persona e nessuna richiesta al modello: tutto tenuto.
      expect(main.received.some((m) => m.type === 'run.ask' && m.runId === 'r2')).toBe(false)
      expect(model.richieste.length).toBe(before)
    } finally {
      await main.kill()
    }
  }, 30_000)

  it('Ferma chiude la domanda aperta e l’esecuzione finisce fermata', async () => {
    const userData = mkdtempSync(join(tmpdir(), 'arnia-motore-'))
    const main = new FakeMain(userData)
    try {
      await main.hello(userData)
      await start(main, 'r1')
      await main.until((m) => m.type === 'run.ask')
      main.send({ type: 'run.stop', runId: 'r1' })
      expect(await main.until((m) => m.type === 'run.ended')).toMatchObject({ outcome: 'stopped' })
    } finally {
      await main.kill()
    }
  }, 30_000)
})

// Pacchetto R (docs/tappa-3.md, 9.2): arresti veri del processo, poi la ripresa delle automazioni.
describe('il processo del motore, ripresa delle automazioni', () => {
  /** Il finto principale che scrive davvero il file e conta le scritture. */
  const writing = (main: FakeMain, folder: string, written: string[]) => (m: Message) => {
    const args = (m.request as { args: { path: string; content: string } }).args
    writeFileSync(join(folder, args.path), args.content)
    written.push(args.path)
    main.reply(m, { ok: true, text: `Written ${args.path}` })
  }

  const save = async (main: FakeMain, project: Record<string, unknown>) =>
    ((await main.request({ type: 'automation.save', definition: { name: 'Note', trigger: { kind: 'webhook', config: {} }, enabled: true }, snapshot: project, ledger: 'firma' })) as { id: string }).id

  const answerFirst = async (main: FakeMain, kind: string, answer: unknown) => {
    // Le domande di un'automazione vanno in coda: si aspetta che compaia quella di quel tipo.
    for (let tries = 0; tries < 500; tries++) {
      const list = (await main.request({ type: 'pending.list' })) as { items: { id: string; kind: string }[] }
      const item = list.items.find((i) => i.kind === kind)
      if (item) return main.request({ type: 'pending.answer', pendingId: item.id, answer })
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    throw new Error(`nessuna domanda ${kind} in coda`)
  }

  it('SIGKILL subito dopo l’intento di una scrittura: alla ripresa si chiede, e la scrittura avviene una volta', async () => {
    const userData = mkdtempSync(join(tmpdir(), 'arnia-motore-'))
    const folder = mkdtempSync(join(tmpdir(), 'arnia-lavoro-'))
    const written: string[] = []
    let main = new FakeMain(userData)
    try {
      await main.hello(userData)
      const id = await save(main, agentProject(folder))
      // Il principale riceve la richiesta di scrivere e il motore viene terminato prima che succeda.
      main.onTool = () => {}
      expect(await main.request({ type: 'automation.runNow', automationId: id })).toMatchObject({ ok: true })
      await answerFirst(main, 'input', 'Scrivi una nota')
      await main.until((m) => m.type === 'tool.run')
      await main.kill()
      expect(written).toEqual([])

      main = new FakeMain(userData)
      main.onTool = writing(main, folder, written)
      expect(await main.hello(userData)).toEqual({ schema: 2, recovering: true })
      // Nessun nuovo tentativo da solo: una domanda sull'effetto sconosciuto.
      expect(await answerFirst(main, 'unknown-effect', 'redo')).toEqual({ ok: true })
      expect(await main.until((m) => m.type === 'run.ended')).toMatchObject({ outcome: 'done' })
      expect(written).toEqual([FILE_SCRITTO.path])
      expect(readFileSync(join(folder, FILE_SCRITTO.path), 'utf8')).toBe(FILE_SCRITTO.content)
    } finally {
      await main.kill()
    }
  }, 30_000)

  it('SIGKILL con una domanda aperta dopo la risposta del modello: alla ripresa nessuna richiesta nuova al modello', async () => {
    const userData = mkdtempSync(join(tmpdir(), 'arnia-motore-'))
    const folder = mkdtempSync(join(tmpdir(), 'arnia-lavoro-'))
    const written: string[] = []
    let main = new FakeMain(userData)
    try {
      await main.hello(userData)
      main.onTool = writing(main, folder, written)
      const id = await save(main, agentProject(folder, { approval: true }))
      await main.request({ type: 'automation.runNow', automationId: id })
      await answerFirst(main, 'input', 'Scrivi una nota')
      // L'Approvazione umana aspetta in coda: il modello ha già risposto due volte e il file è scritto.
      await main.until((m) => m.type === 'pending.changed' && m.count === 1 && main.received.some((x) => x.type === 'run.event' && (x.event as Message).type === 'tool'))
      await new Promise((resolve) => setTimeout(resolve, 100))
      const asked = model.richieste.length
      await main.kill()

      main = new FakeMain(userData)
      main.onTool = writing(main, folder, written)
      expect(await main.hello(userData)).toEqual({ schema: 2, recovering: true })
      expect(await answerFirst(main, 'review', { approved: true, text: 'Va bene' })).toEqual({ ok: true })
      expect(await main.until((m) => m.type === 'run.ended')).toMatchObject({ outcome: 'done' })
      expect(model.richieste.length).toBe(asked)
      expect(written).toEqual([FILE_SCRITTO.path])
    } finally {
      await main.kill()
    }
  }, 30_000)
})
