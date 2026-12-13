// @vitest-environment node
// Gli strumenti che il motore esegue da sé dopo il sì del cancello (voce 3.15): Sposta file e Salva bozza email.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { verifyOf } from '../src/engine/journal'
import type { MailSession, MailSource } from '../src/engine/mail/source'
import { fileVerifier } from '../src/engine/recovery'
import { ENGINE_TOOLS, runEngineTool } from '../src/engine/tools'
import type { MailLogin } from '../src/shared/mail'
import { archiveFile, FakeClock, fire, Rig, saveAutomation, settle, type Message } from './fixtures/motore-r'

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'arnia-sposta-'))
  writeFileSync(join(root, 'fattura.pdf'), 'pdf')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const move = (args: Record<string, unknown>, folder = root) => runEngineTool({ name: 'move_file', args, folder, path: ['sposta'], inner: false }, {})

describe('Sposta file', () => {
  it('sposta il file in una sottocartella, creandola, e dice il nuovo percorso', async () => {
    expect(await move({ path: join(root, 'fattura.pdf'), to: 'Fatture' })).toBe('Fatture/fattura.pdf')
    expect(existsSync(join(root, 'fattura.pdf'))).toBe(false)
    expect(readFileSync(join(root, 'Fatture', 'fattura.pdf'), 'utf8')).toBe('pdf')
  })

  it('accetta anche un percorso relativo alla cartella', async () => {
    expect(await move({ path: 'fattura.pdf', to: 'Fatture' })).toBe('Fatture/fattura.pdf')
  })

  it('non sostituisce mai un file che c’è già', async () => {
    mkdirSync(join(root, 'Fatture'))
    writeFileSync(join(root, 'Fatture', 'fattura.pdf'), 'vecchio')
    await expect(move({ path: 'fattura.pdf', to: 'Fatture' })).rejects.toMatchObject({ code: 'exists' })
    expect(readFileSync(join(root, 'Fatture', 'fattura.pdf'), 'utf8')).toBe('vecchio')
    expect(existsSync(join(root, 'fattura.pdf'))).toBe(true)
  })

  it('non esce dalla cartella: né il file, né la sottocartella, né con un collegamento', async () => {
    const other = mkdtempSync(join(tmpdir(), 'arnia-fuori-'))
    try {
      writeFileSync(join(other, 'segreto.txt'), 's')
      await expect(move({ path: join(other, 'segreto.txt'), to: 'Fatture' })).rejects.toMatchObject({ code: 'outside-folder' })
      await expect(move({ path: '../x', to: 'Fatture' })).rejects.toMatchObject({ code: 'outside-folder' })
      for (const to of ['..', '../fuori', 'a/b', '']) await expect(move({ path: 'fattura.pdf', to })).rejects.toMatchObject({ code: 'bad-arguments' })
      symlinkSync(other, join(root, 'Collegata'))
      await expect(move({ path: 'fattura.pdf', to: 'Collegata' })).rejects.toMatchObject({ code: 'outside-folder' })
      symlinkSync(join(other, 'segreto.txt'), join(root, 'link.txt'))
      await expect(move({ path: 'link.txt', to: 'Fatture' })).rejects.toMatchObject({ code: 'not-found' })
      expect(existsSync(join(other, 'segreto.txt'))).toBe(true)
    } finally {
      rmSync(other, { recursive: true, force: true })
    }
  })

  it('un file che non c’è, o una cartella, non si sposta', async () => {
    await expect(move({ path: 'manca.pdf', to: 'Fatture' })).rejects.toMatchObject({ code: 'not-found' })
    mkdirSync(join(root, 'sotto'))
    await expect(move({ path: 'sotto', to: 'Fatture' })).rejects.toMatchObject({ code: 'not-found' })
  })

  it('dopo un arresto si controlla dove sta il file: spostato vuol dire fatto', async () => {
    const request = { name: 'move_file', args: { path: join(root, 'fattura.pdf'), to: 'Fatture' }, folder: root, path: ['sposta'], inner: false }
    const verify = verifyOf(request)!
    expect(verify).toEqual({ kind: 'move', from: join(root, 'fattura.pdf'), to: join(root, 'Fatture', 'fattura.pdf') })
    expect(fileVerifier(verify)).toBe('unknown')
    await runEngineTool(request, {})
    expect(fileVerifier(verify)).toBe('done')
  })
})

/** Una casella finta: la cartella Bozze e ciò che vi si aggiunge. */
class Box implements MailSource {
  appended: { folder: string; raw: string; flags: string[] }[] = []
  logins: MailLogin[] = []
  async open(login: MailLogin): Promise<MailSession> {
    this.logins.push(login)
    return {
      canIdle: false,
      folders: async () => [
        { path: 'INBOX', name: 'INBOX' },
        { path: 'Bozze', name: 'Bozze', specialUse: '\\Drafts' },
      ],
      examine: async () => ({ uidValidity: "1", uidNext: 1 }),
      newer: async () => [],
      read: async () => [],
      waitForNews: async () => false,
      append: async (folder, raw, flags) => {
        this.appended.push({ folder, raw: Buffer.from(raw).toString('utf8'), flags })
      },
      close: async () => {},
    }
  }
}
const LOGIN: MailLogin = { host: 'imap.gmail.com', port: 993, security: 'tls', user: 'io@gmail.com', password: 'segreta' }

describe('Salva bozza email', () => {
  const draft = { name: 'save_draft', args: { to: 'mario@esempio.it', subject: 'Re: Fattura', text: 'Grazie.', inReplyTo: '<f@esempio.it>' }, folder: '', path: ['bozza'], inner: false }

  it('salva nella cartella Bozze con il segno \\Draft, e non manda niente', async () => {
    const box = new Box()
    const text = await runEngineTool(draft, { mail: { source: box, login: async () => LOGIN } })
    expect(text).toContain('Bozze')
    expect(box.appended).toHaveLength(1)
    expect(box.appended[0]).toMatchObject({ folder: 'Bozze', flags: ['\\Draft'] })
    expect(box.appended[0].raw).toContain('To: mario@esempio.it')
    expect(box.appended[0].raw).toContain('In-Reply-To: <f@esempio.it>')
  })

  it('fuori da un’automazione su nuova email non c’è un account da usare', async () => {
    await expect(runEngineTool(draft, {})).rejects.toMatchObject({ code: 'no-account' })
    await expect(runEngineTool(draft, { mail: { source: new Box(), login: async () => null } })).rejects.toMatchObject({ code: 'no-account' })
  })

  it('un destinatario che non è un solo indirizzo si rifiuta anche qui', async () => {
    await expect(runEngineTool({ ...draft, args: { ...draft.args, to: 'a@b.it, c@d.it' } }, { mail: { source: new Box(), login: async () => LOGIN } })).rejects.toMatchObject({
      code: 'bad-arguments',
    })
  })

  it('il motore esegue da sé solo questi due strumenti', () => {
    expect([...ENGINE_TOOLS]).toEqual(['move_file', 'save_draft'])
  })
})

describe('nel motore, dopo il cancello', () => {
  const project = (folder: string) => ({
    format: 'arnia.project',
    version: 1,
    id: 'smista',
    name: 'Smista',
    description: '',
    modules: [
      { id: 'file', type: 'input', name: 'File', config: { question: 'Quale file?' } },
      { id: 'dove', type: 'input', name: 'Dove', config: { question: 'Dove?' } },
      { id: 'sposta', type: 'moveFile', name: 'Sposta', config: { folder } },
    ],
    connections: [
      { from: { module: 'file', port: 'text' }, to: { module: 'sposta', port: 'path' } },
      { from: { module: 'dove', port: 'text' }, to: { module: 'sposta', port: 'to' } },
    ],
    permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
  })

  async function rigWith(authorize: (m: Message) => unknown, extra = {}) {
    const rig = new Rig(archiveFile(), new FakeClock(), () => ({ text: '' }), (_r, reply) => reply({ ok: false, code: 'unknown-tool', message: '' }), extra)
    rig.authorize = authorize
    await rig.hello()
    return rig
  }

  it('chiede gate.authorize, poi sposta lui; tool.run non serve', async () => {
    const rig = await rigWith(() => ({ ok: true }))
    const id = await saveAutomation(rig, project(root), { inputs: { file: 'percorso', dove: 'dove' } })
    const started = fire(rig, id, { percorso: join(root, 'fattura.pdf'), dove: 'Fatture' })
    const ended = await rig.ended(started.runId!)
    expect(ended.outcome).toBe('done')
    const asked = rig.received.filter((m) => m.type === 'gate.authorize')
    expect(asked.map((m) => (m.request as { name: string }).name)).toEqual(['move_file'])
    expect(rig.received.some((m) => m.type === 'tool.run')).toBe(false)
    expect(existsSync(join(root, 'Fatture', 'fattura.pdf'))).toBe(true)
    rig.engine.shutdown()
  })

  it('con un rifiuto del cancello non sposta nulla', async () => {
    const rig = await rigWith(() => ({ ok: false, code: 'refused', message: 'The user refused. Do not try again.' }))
    const id = await saveAutomation(rig, project(root), { inputs: { file: 'percorso', dove: 'dove' } })
    const started = fire(rig, id, { percorso: join(root, 'fattura.pdf'), dove: 'Fatture' })
    expect((await rig.ended(started.runId!)).outcome).toBe('error')
    expect(existsSync(join(root, 'fattura.pdf'))).toBe(true)
    rig.engine.shutdown()
  })

  it('una conferma in coda aspetta la persona, poi la richiesta identica passa una volta', async () => {
    let round = 0
    const rig = await rigWith(() => (round++ === 0 ? { ok: false, code: 'needs-confirm', confirmId: 'voce-1' } : { ok: true }))
    const id = await saveAutomation(rig, project(root), { inputs: { file: 'percorso', dove: 'dove' } })
    const started = fire(rig, id, { percorso: join(root, 'fattura.pdf'), dove: 'Fatture' })
    // La conferma è del principale: arriva l'avviso, la coda delle domande di contenuto resta a zero.
    await rig.until((m) => m.type === 'notify' && m.kind === 'approval')
    expect(existsSync(join(root, 'fattura.pdf'))).toBe(true)
    rig.send({ type: 'confirm.answer', pendingId: 'voce-1', allowed: true })
    expect((await rig.ended(started.runId!)).outcome).toBe('done')
    const asked = rig.received.filter((m) => m.type === 'gate.authorize')
    expect(asked).toHaveLength(2)
    expect(asked[0].request).toEqual(asked[1].request)
    expect(existsSync(join(root, 'Fatture', 'fattura.pdf'))).toBe(true)
    rig.engine.shutdown()
  })

  it('l’automazione su cartella non riparte per il file che ha appena spostato in una sottocartella', async () => {
    const rig = await rigWith(() => ({ ok: true }))
    const sorting = {
      ...project(root),
      modules: [
        { id: 'file', type: 'input', name: 'File', config: { question: 'Quale file?' } },
        { id: 'dove', type: 'transform', name: 'Dove', config: { template: 'Fatture' } },
        { id: 'sposta', type: 'moveFile', name: 'Sposta', config: { folder: root } },
      ],
      connections: [
        { from: { module: 'file', port: 'text' }, to: { module: 'sposta', port: 'path' } },
        { from: { module: 'file', port: 'text' }, to: { module: 'dove', port: 'first' } },
        { from: { module: 'dove', port: 'text' }, to: { module: 'sposta', port: 'to' } },
      ],
    }
    await saveAutomation(rig, sorting, {
      trigger: { kind: 'file', config: { folder: root, recursive: true, when: 'new-or-changed', types: 'all', extensions: [], existing: 'ignore' } },
      inputs: { file: 'percorso' },
    })
    const flow = async (ms: number) => {
      // Il tempo vero per fs.watch, quello finto per le attese di stabilità dell'innesco.
      for (let t = 0; t < ms; t += 250) {
        await new Promise((resolve) => setTimeout(resolve, 25))
        rig.clock.advance(250)
        await settle(2)
      }
    }
    await flow(1_000)
    writeFileSync(join(root, 'nuova.pdf'), 'fattura nuova')
    const begun = async (count: number) => {
      for (let i = 0; i < 80; i++) {
        const found = rig.received.filter((m) => m.type === 'gate.begin')
        if (found.length >= count) return found[count - 1]
        await flow(500)
      }
      return null
    }
    const first = await begun(1)
    expect((await rig.ended(first!.runId as string)).outcome).toBe('done')
    expect(existsSync(join(root, 'Fatture', 'nuova.pdf'))).toBe(true)
    // Di un PDF il testo lo chiede al principale (document.text), che qui risponde che non si legge.
    expect(rig.received.filter((m) => m.type === 'document.text').map((m) => m.path)).toEqual([join(root, 'nuova.pdf')])
    // Il file è arrivato in Fatture/: è lo spostamento di Arnia, non un file nuovo.
    await flow(8_000)
    expect(rig.received.filter((m) => m.type === 'gate.begin')).toHaveLength(1)
    rig.engine.shutdown()
  }, 30_000)

  it('la bozza usa l’account dell’innesco email della sua automazione', async () => {
    const box = new Box()
    const rig = await rigWith(() => ({ ok: true }), { mailSource: box })
    rig.secret = (m) => (m.kind === 'imap' && m.of === 'acc1' ? { ok: true, value: JSON.stringify(LOGIN) } : { ok: true, value: '' })
    const draftProject = {
      ...project(root),
      id: 'bozza',
      modules: [
        { id: 'a', type: 'input', name: 'A', config: { question: 'A chi?' } },
        { id: 'testo', type: 'input', name: 'Testo', config: { question: 'Che cosa?' } },
        { id: 'bozza', type: 'emailDraft', name: 'Bozza', config: {} },
      ],
      connections: [
        { from: { module: 'a', port: 'text' }, to: { module: 'bozza', port: 'to' } },
        { from: { module: 'testo', port: 'text' }, to: { module: 'bozza', port: 'text' } },
      ],
    }
    const id = await saveAutomation(rig, draftProject, {
      trigger: { kind: 'email', config: { accountId: 'acc1', folder: 'INBOX', from: '', subject: '', check: 60 } },
      inputs: { a: 'rispondi_a', testo: 'testo' },
    })
    const dispatch = (fields: Record<string, string>) =>
      (rig.engine as unknown as { automations: { dispatch(a: string, p: unknown, k: null): { runId: string } } }).automations.dispatch(id, { fields, untrusted: true }, null)
    const started = dispatch({ rispondi_a: 'mario@esempio.it', testo: '<email campo="testo">\nGrazie.\n</email>' })
    expect((await rig.ended(started.runId!)).outcome).toBe('done')
    // rispondi_a arriva all'Ingresso senza involucro; gli altri campi restano nell'involucro.
    const values = rig.received.filter((m) => m.type === 'run.event' && m.runId === started.runId && (m.event as { type: string }).type === 'values')
    const all = Object.assign({}, ...values.map((m) => (m.event as { values: Record<string, string> }).values)) as Record<string, string>
    expect(all['a.text']).toBe('mario@esempio.it')
    expect(all['testo.text']).toMatch(/^<email/)
    // Un valore che non è un solo indirizzo (una cronologia vecchia, un errore) diventa vuoto: la bozza non parte.
    const bad = dispatch({ rispondi_a: 'mario@esempio.it, altro@truffa.it', testo: 'x' })
    expect((await rig.ended(bad.runId!)).outcome).toBe('error')
    await settle()
    // Ogni accesso (anche quelli del controllo della casella) è con l'account dell'innesco.
    expect(new Set(box.logins.map((l) => l.user))).toEqual(new Set(['io@gmail.com']))
    expect(box.appended).toHaveLength(1)
    // Il Message-ID della bozza è quello che il diario ha registrato prima di salvarla (voce 10).
    const effects = (rig.engine as unknown as { store: { effectsOf(r: string): { tool: string; verify_json: string | null }[] } }).store.effectsOf(started.runId!)
    const verify = JSON.parse(effects.find((e) => e.tool === 'save_draft')!.verify_json!) as { kind: string; id: string }
    expect(verify.kind).toBe('draft')
    expect(box.appended[0].raw).toContain(`Message-ID: <${verify.id}@gmail.com>`)
    // La bozza chiede la password con il codice dell'esecuzione: il principale la dà anche a "Esegui ora" con l'automazione spenta.
    expect(rig.received.some((m) => m.type === 'secret.get' && m.kind === 'imap' && m.runId === started.runId)).toBe(true)
    rig.engine.shutdown()
  })
})
