// @vitest-environment node
// Voce 10 delle rifiniture del motore: "Salva bozza email" dopo un arresto. Il diario registra il Message-ID prima di
// salvare; alla ripresa il motore cerca la bozza nella cartella Bozze e, se c'è, non chiede alla persona e non la rifà.
import { buildDraft, findDraft, saveDraft } from '../src/engine/mail/draft'
import type { MailSession, MailSource } from '../src/engine/mail/source'
import { argsHash, draftIdOf, DONE_BY_CHECK, journalTool, verifyOf, type Verify } from '../src/engine/journal'
import { fileVerifier } from '../src/engine/recovery'
import { openStore, type Store } from '../src/engine/store'
import { runEngineTool } from '../src/engine/tools'
import type { ToolRequest } from '../src/shared/engine'
import type { MailLogin } from '../src/shared/mail'

const LOGIN: MailLogin = { host: 'imap.gmail.com', port: 993, security: 'tls', user: 'io@gmail.com', password: 'segreta' }

/** Una casella finta con la ricerca per Message-ID (SEARCH HEADER, per sottostringa). */
class Box implements MailSource {
  appended: string[] = []
  examined: string[] = []
  search = true
  down = false
  async open(): Promise<MailSession> {
    if (this.down) throw Object.assign(new Error('rete'), { code: 'ECONNREFUSED' })
    const session: MailSession = {
      canIdle: false,
      folders: async () => [
        { path: 'INBOX', name: 'INBOX' },
        { path: 'Bozze', name: 'Bozze', specialUse: '\\Drafts' },
      ],
      examine: async (folder) => (this.examined.push(folder), { uidValidity: '1', uidNext: this.appended.length + 1 }),
      newer: async () => [],
      read: async () => [],
      waitForNews: async () => false,
      append: async (_folder, raw) => {
        this.appended.push(Buffer.from(raw).toString('utf8'))
      },
      close: async () => {},
    }
    if (this.search) {
      session.withMessageId = async (id) =>
        this.appended.flatMap((raw, i) => (raw.split('\r\n').some((l) => l.toLowerCase().startsWith('message-id:') && l.includes(id)) ? [i + 1] : []))
    }
    return session
  }
}

const DRAFT: ToolRequest = { name: 'save_draft', args: { to: 'mario@esempio.it', subject: 'Re', text: 'Grazie.' }, folder: '', path: ['bozza'], site: 'bozza#1' }

describe('il Message-ID della bozza', () => {
  it('il diario dà a ogni intento un Message-ID nuovo; il controllo all’avvio non lo decide', () => {
    const a = verifyOf(DRAFT) as Extract<Verify, { kind: 'draft' }>
    const b = verifyOf(DRAFT) as Extract<Verify, { kind: 'draft' }>
    expect(a.kind).toBe('draft')
    expect(a.id).not.toBe(b.id)
    expect(verifyOf({ ...DRAFT, server: 'srv' })).toBeNull()
    expect(fileVerifier(a)).toBe('unknown')
  })

  it('la bozza porta il Message-ID dato; uno non valido la rifiuta', () => {
    const raw = buildDraft({ to: [], subject: 'S', text: 'T' }, 'io@gmail.com', new Date(0), 'abcdef12-3456')!
    expect(raw).toContain('Message-ID: <abcdef12-3456@gmail.com>')
    expect(buildDraft({ to: [], subject: 'S', text: 'T' }, 'io@gmail.com', new Date(0), 'a>b\r\nBcc: x@y.it')).toBeNull()
  })

  it('lo strumento usa il Message-ID che gli dà il motore', async () => {
    const box = new Box()
    await runEngineTool(DRAFT, { mail: { source: box, login: async () => LOGIN }, draftId: 'e0a1b2c3-d4e5' })
    expect(box.appended[0]).toContain('Message-ID: <e0a1b2c3-d4e5@gmail.com>')
  })
})

describe('findDraft', () => {
  it('trovata, mancante, o non si può sapere', async () => {
    const box = new Box()
    await saveDraft(box, LOGIN, { to: [], subject: 'S', text: 'T' }, undefined, 'aaaaaaaa-1111')
    expect(await findDraft(box, LOGIN, 'aaaaaaaa-1111')).toBe('found')
    expect(box.examined).toEqual(['Bozze'])
    expect(await findDraft(box, LOGIN, 'bbbbbbbb-2222')).toBe('missing')
    // Un identificativo non valido non arriva mai al server.
    expect(await findDraft(box, LOGIN, 'x" OR ALL')).toBe('unknown')
    box.search = false
    expect(await findDraft(box, LOGIN, 'aaaaaaaa-1111')).toBe('unknown')
    box.search = true
    box.down = true
    expect(await findDraft(box, LOGIN, 'aaaaaaaa-1111')).toBe('unknown')
  })
})

describe('alla ripresa, nel diario', () => {
  const RUN = 'r1'
  let store: Store
  beforeEach(() => {
    store = openStore(':memory:').store!
    const hash = store.saveSnapshot({ id: 'p', name: 'P' })
    store.insertRun({ id: RUN, kind: 'automation', snapshotHash: hash, projectName: 'P', at: 1 })
  })
  afterEach(() => store.close())

  /** Un salvataggio rimasto a metà: l'intento con il suo Message-ID, poi l'arresto. */
  function halfway(id = 'cccccccc-3333') {
    store.effectIntent({ runId: RUN, site: 'bozza#1', tool: 'save_draft', server: null, argsHash: argsHash(DRAFT), args: DRAFT.args, verify: { kind: 'draft', id }, at: 1 })
    store.effectDecide(RUN, 'bozza#1', 'unknown', 'verify', 2)
  }

  function journal(found: 'done' | 'unknown') {
    const asked: string[] = []
    const executed: ToolRequest[] = []
    const checked: Verify[] = []
    const tool = journalTool(
      {
        store,
        runId: RUN,
        now: () => 3,
        askUnknown: async (row) => (asked.push(row.site), 'redo'),
        stop: () => {},
        check: async (verify) => (checked.push(verify), found),
      },
      async (r) => (executed.push(r), 'Draft saved in Bozze. It was not sent.'),
    )
    return { tool, asked, executed, checked }
  }

  it('la bozza trovata nella cartella Bozze è fatta: niente domanda, niente seconda bozza', async () => {
    halfway()
    const j = journal('done')
    expect(await j.tool(DRAFT, new AbortController().signal)).toBe(DONE_BY_CHECK)
    expect(j.checked).toEqual([{ kind: 'draft', id: 'cccccccc-3333' }])
    expect(j.asked).toEqual([])
    expect(j.executed).toEqual([])
    expect(store.effectOf(RUN, 'bozza#1')).toMatchObject({ status: 'done', decided_by: 'verify' })
  })

  it('non trovata (o non si sa): si chiede alla persona come prima; "Rifalla" usa un Message-ID nuovo', async () => {
    halfway()
    const j = journal('unknown')
    await j.tool(DRAFT, new AbortController().signal)
    expect(j.asked).toEqual(['bozza#1'])
    expect(j.executed).toHaveLength(1)
    const id = draftIdOf(store, RUN, 'bozza#1')
    expect(id).toBeTruthy()
    expect(id).not.toBe('cccccccc-3333')
  })
})
