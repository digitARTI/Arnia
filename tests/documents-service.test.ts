// @vitest-environment node
// Il processo dei documenti dall'interno: i messaggi del principale con archivi veri in una cartella temporanea,
// embedder e OCR finti, un orologio che corre (così l'attesa dei 2 s dei file fermi non rallenta le prove).
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Embedder } from '../src/documents/embedder'
import { extract as realExtract } from '../src/documents/extract'
import type { Ocr } from '../src/documents/ocr'
import { createDocumentsService, type DocumentsService } from '../src/documents/service'
import { parseFromDocuments, type FromDocuments } from '../src/shared/documents-protocol'
import { cartellaTemporanea } from './fixtures/cartelle'

const fixture = (name: string) => join(__dirname, 'fixtures', 'documenti', name)

const DIMS = 4

function fakeEmbedder(): Embedder {
  // Ogni testo punta verso una dimensione scelta dalla sua lunghezza: basta che ci siano vettori.
  const vec = (text: string) => {
    const v = new Float32Array(DIMS)
    v[text.length % DIMS] = 1
    return v
  }
  return {
    model: { id: 'finto', dims: DIMS },
    async passages(texts) {
      return texts.map(vec)
    },
    async query(text) {
      return vec(text)
    },
  }
}

const fakeOcr = (): Ocr => ({ read: async () => [], close() {} })

const services: DocumentsService[] = []
afterEach(async () => {
  for (const service of services.splice(0)) await service.close()
})

function setup(
  opts: {
    embedder?: () => Promise<Embedder>
    idleMs?: number
    loadVec?: () => { ok: boolean; error?: string }
    extract?: typeof realExtract
    ocr?: Ocr
  } = {},
) {
  const userData = cartellaTemporanea('arnia-processo-documenti-')
  const sent: FromDocuments[] = []
  let t = 0
  let nextId = 1
  const service = createDocumentsService({
    send: (m) => void sent.push(m),
    createEmbedder: opts.embedder ?? (async () => fakeEmbedder()),
    createOcr: opts.ocr ? () => opts.ocr! : fakeOcr,
    extract: opts.extract,
    model: { id: 'finto', dims: DIMS },
    loadVec: opts.loadVec,
    // Il tempo corre di un secondo a ogni lettura; i timer partono subito.
    clock: { now: () => (t += 1000), setTimeout: ((fn: () => void) => setTimeout(fn, 0)) as typeof setTimeout, clearTimeout },
    idleMs: opts.idleMs,
  })
  services.push(service)
  /** Manda una richiesta e aspetta la sua risposta. */
  const request = async (type: string, body: Record<string, unknown> = {}) => {
    const id = nextId++
    await service.handle({ type, id, ...body })
    const reply = sent.find((m) => m.type === 'reply' && m.re === id)
    if (!reply || reply.type !== 'reply') throw new Error(`nessuna risposta a ${type}`)
    return reply
  }
  const hello = () => request('hello', { userData, resources: join(userData, 'risorse'), lang: 'it' })
  const uploads = (projectId: string) => join(userData, 'documenti', projectId, 'caricati')
  /** Aspetta che il progetto abbia letto tutto. */
  const settled = async (projectId: string, ready: number) => {
    for (let i = 0; i < 200; i++) {
      const reply = await request('status', { projectId })
      if (reply.ok && (reply.body as { ready: number; reading: number }).ready >= ready && (reply.body as { reading: number }).reading === 0) return
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    throw new Error('la lettura non finisce')
  }
  return { service, sent, request, hello, userData, uploads, settled }
}

describe('il processo dei documenti', () => {
  it('prima di hello non risponde alle richieste', async () => {
    const { request } = setup()
    expect(await request('status', { projectId: 'p1' })).toMatchObject({ ok: false, code: 'not-ready' })
  })

  it('una richiesta non valida riceve bad-message', async () => {
    const { request, hello } = setup()
    await hello()
    expect(await request('search', { projectId: '../fuori', query: 'x', mode: 'search', maxChars: 100 })).toMatchObject({
      ok: false,
      code: 'bad-message',
    })
  })

  it('apre un progetto, legge i caricati e una cartella collegata, e cerca', async () => {
    const { request, hello, uploads, userData, settled } = setup()
    await hello()
    mkdirSync(uploads('p1'), { recursive: true })
    writeFileSync(join(uploads('p1'), 'contratto.txt'), 'Il contratto di locazione scade a marzo.')
    const folder = join(userData, 'cartella')
    mkdirSync(folder)
    writeFileSync(join(folder, 'ricetta.txt'), 'Ricetta della torta di mele.')
    const opened = await request('project.open', { projectId: 'p1', sources: [{ kind: 'uploads' }, { kind: 'folder', path: folder, recursive: true }] })
    expect(opened).toMatchObject({ ok: true })
    expect(existsSync(join(userData, 'documenti', 'p1', 'archivio.sqlite'))).toBe(true)
    await settled('p1', 2)
    const found = await request('search', { projectId: 'p1', query: 'locazione', mode: 'search', maxChars: 4000, roots: [uploads('p1'), folder] })
    // Il significato porta sempre i più vicini: il documento trovato per parole viene prima.
    expect(found).toMatchObject({ ok: true, body: { files: 2, reading: 0 } })
    expect((found as { body: { used: string[] } }).body.used[0]).toBe('contratto.txt')
    expect((found as { body: { text: string } }).body.text).toContain('[contratto.txt]\nIl contratto di locazione scade a marzo.')
    const torta = await request('search', { projectId: 'p1', query: 'torta', mode: 'search', maxChars: 4000, roots: [uploads('p1'), folder] })
    expect((torta as { body: { used: string[] } }).body.used[0]).toBe('ricetta.txt')
  })

  it('cerca solo nelle fonti date dal principale: una cartella collegata dopo non entra', async () => {
    const { request, hello, uploads, userData, settled } = setup()
    await hello()
    mkdirSync(uploads('p1'), { recursive: true })
    writeFileSync(join(uploads('p1'), 'nota.txt'), 'Nota caricata sulla locazione del magazzino.')
    const approvata = join(userData, 'fatture')
    const dopo = join(userData, 'cartelle-cliniche')
    mkdirSync(approvata)
    mkdirSync(dopo)
    writeFileSync(join(approvata, 'fattura.txt'), 'Fattura della locazione di marzo.')
    writeFileSync(join(dopo, 'referto.txt'), 'Referto riservato sulla locazione del ginocchio.')
    await request('project.open', {
      projectId: 'p1',
      sources: [{ kind: 'uploads' }, { kind: 'folder', path: approvata, recursive: true }, { kind: 'folder', path: dopo, recursive: true }],
    })
    await settled('p1', 3)
    const body = async (mode: 'search' | 'all', roots: string[]) => {
      const reply = await request('search', { projectId: 'p1', query: 'locazione', mode, maxChars: 4000, roots })
      expect(reply.ok).toBe(true)
      return (reply as { body: { text: string; used: string[]; files: number } }).body
    }
    for (const mode of ['search', 'all'] as const) {
      const found = await body(mode, [approvata, uploads('p1')])
      expect(found.used.sort()).toEqual(['fattura.txt', 'nota.txt'])
      expect(found.text).not.toContain('Referto')
      expect(found.files).toBe(2)
      const none = await body(mode, [])
      expect(none.used).toEqual([])
      expect(none.text).toBe('')
      expect(none.files).toBe(0)
    }
  })

  it('cerca in un progetto chiuso usando il suo archivio; in uno mai aperto risponde not-available', async () => {
    const { request, hello, uploads, settled, service } = setup()
    await hello()
    mkdirSync(uploads('p1'), { recursive: true })
    writeFileSync(join(uploads('p1'), 'contratto.txt'), 'Il contratto di locazione scade a marzo.')
    await request('project.open', { projectId: 'p1', sources: [{ kind: 'uploads' }] })
    await settled('p1', 1)
    await request('project.close', { projectId: 'p1' })
    expect(service.openProjects()).toEqual([])
    const found = await request('search', { projectId: 'p1', query: 'locazione', mode: 'search', maxChars: 4000, roots: [uploads('p1')] })
    expect(found).toMatchObject({ ok: true, body: { used: ['contratto.txt'] } })
    expect(await request('search', { projectId: 'p2', query: 'x', mode: 'search', maxChars: 100, roots: [] })).toMatchObject({ ok: false, code: 'not-available' })
  })

  it('un archivio aperto su richiesta si chiude dopo un tempo senza uso', async () => {
    const { request, hello, uploads, settled, service } = setup({ idleMs: 50 })
    await hello()
    mkdirSync(uploads('p1'), { recursive: true })
    writeFileSync(join(uploads('p1'), 'contratto.txt'), 'Il contratto di locazione scade a marzo.')
    await request('project.open', { projectId: 'p1', sources: [{ kind: 'uploads' }] })
    await settled('p1', 1)
    await request('project.close', { projectId: 'p1' })
    await request('search', { projectId: 'p1', query: 'locazione', mode: 'search', maxChars: 4000, roots: [uploads('p1')] })
    expect(service.openProjects()).toEqual(['p1'])
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(service.openProjects()).toEqual([])
  })

  it('un archivio aperto su richiesta non si chiude mentre sta leggendo: aspetta la fine', async () => {
    let gate: (() => void) | null = null
    let held = false
    const extract: typeof realExtract = async (path, opts) => {
      // Al secondo giro (Rileggi tutto) la lettura resta ferma finché la prova non la lascia andare.
      if (held) await new Promise<void>((resolve) => (gate = resolve))
      return realExtract(path, opts)
    }
    const { request, hello, uploads, settled, service } = setup({ idleMs: 30, extract })
    await hello()
    mkdirSync(uploads('p1'), { recursive: true })
    writeFileSync(join(uploads('p1'), 'contratto.txt'), 'Il contratto di locazione scade a marzo.')
    await request('project.open', { projectId: 'p1', sources: [{ kind: 'uploads' }] })
    await settled('p1', 1)
    await request('project.close', { projectId: 'p1' })
    held = true
    // Su richiesta, solo per cercare; poi «Rileggi tutto» lo rimette in lettura.
    expect(await request('rebuild', { projectId: 'p1' })).toMatchObject({ ok: true })
    for (let i = 0; i < 100 && !gate; i++) await new Promise((resolve) => setTimeout(resolve, 5))
    expect(gate).not.toBeNull()
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(service.openProjects()).toEqual(['p1'])
    gate!()
    for (let i = 0; i < 100 && service.openProjects().length > 0; i++) await new Promise((resolve) => setTimeout(resolve, 10))
    expect(service.openProjects()).toEqual([])
  })

  it('un archivio aperto su richiesta con documenti rimasti in attesa, ma senza lettura in corso, si chiude', async () => {
    const { request, hello, uploads, service } = setup({ idleMs: 30 })
    await hello()
    mkdirSync(uploads('p1'), { recursive: true })
    writeFileSync(join(uploads('p1'), 'contratto.txt'), 'Il contratto di locazione scade a marzo.')
    // In pausa dall'inizio: il confronto con le cartelle segna il documento da leggere, ma nessuno lo legge.
    await request('pause', { projectId: 'p1' })
    await request('project.open', { projectId: 'p1', sources: [{ kind: 'uploads' }] })
    for (let i = 0; i < 100; i++) {
      const reply = await request('status', { projectId: 'p1' })
      if (reply.ok && (reply.body as { reading: number }).reading > 0) break
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    await request('project.close', { projectId: 'p1' })
    // Riaperto solo per cercare: la riga in attesa resta, ma una lettura non parte (né deve tenerlo aperto).
    const found = await request('search', { projectId: 'p1', query: 'locazione', mode: 'search', maxChars: 4000, roots: [uploads('p1')] })
    expect(found).toMatchObject({ ok: true, body: { reading: 1 } })
    expect(service.openProjects()).toEqual(['p1'])
    for (let i = 0; i < 100 && service.openProjects().length > 0; i++) await new Promise((resolve) => setTimeout(resolve, 10))
    expect(service.openProjects()).toEqual([])
  })

  it('senza modello lo annota una volta e cerca per parole', async () => {
    const { request, hello, uploads, settled, sent } = setup({
      embedder: async () => {
        throw new Error('modello mancante')
      },
      loadVec: () => ({ ok: false, error: 'niente sqlite-vec' }),
    })
    await hello()
    for (const id of ['p1', 'p2']) {
      mkdirSync(uploads(id), { recursive: true })
      writeFileSync(join(uploads(id), 'contratto.txt'), 'Il contratto di locazione scade a marzo.')
      await request('project.open', { projectId: id, sources: [{ kind: 'uploads' }] })
      await settled(id, 1)
    }
    const found = await request('search', { projectId: 'p1', query: 'locazione', mode: 'search', maxChars: 4000, roots: [uploads('p1')] })
    expect(found).toMatchObject({ ok: true, body: { used: ['contratto.txt'], vectors: 'assenti' } })
    const logs = sent.filter((m) => m.type === 'log')
    expect(logs.filter((m) => m.type === 'log' && m.text.includes('modello mancante'))).toHaveLength(1)
    expect(logs.filter((m) => m.type === 'log' && m.text.includes('niente sqlite-vec'))).toHaveLength(1)
    // Il registro non porta mai la domanda né il contenuto dei file.
    expect(logs.some((m) => m.type === 'log' && /locazione|marzo/.test(m.text))).toBe(false)
  })

  it('lo stato dice come cerca per significato: in memoria senza sqlite-vec, solo parole senza modello', async () => {
    const lenta = setup({ loadVec: () => ({ ok: false, error: 'niente sqlite-vec' }) })
    await lenta.hello()
    mkdirSync(lenta.uploads('p1'), { recursive: true })
    writeFileSync(join(lenta.uploads('p1'), 'contratto.txt'), 'Il contratto di locazione scade a marzo.')
    await lenta.request('project.open', { projectId: 'p1', sources: [{ kind: 'uploads' }] })
    await lenta.settled('p1', 1)
    expect(await lenta.request('status', { projectId: 'p1' })).toMatchObject({ ok: true, body: { vectors: 'memoria' } })
    // Anche gli stati mandati da soli lo dicono, e passano la convalida del protocollo.
    const changed = lenta.sent.filter((m) => m.type === 'status.changed')
    expect(changed.length).toBeGreaterThan(0)
    for (const m of changed) {
      expect(m.type === 'status.changed' && m.status.vectors).toBe('memoria')
      expect(parseFromDocuments(m).ok).toBe(true)
    }
    const senza = setup({
      embedder: async () => {
        throw new Error('modello mancante')
      },
      loadVec: () => ({ ok: false, error: 'niente sqlite-vec' }),
    })
    await senza.hello()
    mkdirSync(senza.uploads('p2'), { recursive: true })
    writeFileSync(join(senza.uploads('p2'), 'contratto.txt'), 'Il contratto di locazione scade a marzo.')
    await senza.request('project.open', { projectId: 'p2', sources: [{ kind: 'uploads' }] })
    await senza.settled('p2', 1)
    expect(await senza.request('status', { projectId: 'p2' })).toMatchObject({ ok: true, body: { vectors: 'assenti' } })
  })

  it('manda gli stati della lettura al principale', async () => {
    const { request, hello, uploads, settled, sent } = setup()
    await hello()
    mkdirSync(uploads('p1'), { recursive: true })
    writeFileSync(join(uploads('p1'), 'contratto.txt'), 'Il contratto di locazione scade a marzo.')
    await request('project.open', { projectId: 'p1', sources: [{ kind: 'uploads' }] })
    await settled('p1', 1)
    expect(sent.some((m) => m.type === 'status.changed' && m.projectId === 'p1')).toBe(true)
  })

  it('extract restituisce il testo di un documento senza toccare gli archivi, null se non si legge', async () => {
    const { request, hello, userData } = setup()
    await hello()
    const file = join(userData, 'nota.txt')
    writeFileSync(file, 'Una nota da leggere.')
    expect(await request('extract', { path: file, maxOcrPages: 5 })).toMatchObject({ ok: true, body: { text: 'Una nota da leggere.', unread: 0 } })
    expect(await request('extract', { path: join(userData, 'manca.pdf'), maxOcrPages: 5 })).toMatchObject({ ok: true, body: { text: null, unread: 0 } })
    expect(existsSync(join(userData, 'documenti'))).toBe(false)
  })

  it('pausa e ripresa arrivano alla lettura', async () => {
    const { request, hello } = setup()
    await hello()
    await request('project.open', { projectId: 'p1', sources: [{ kind: 'uploads' }] })
    await request('pause', { projectId: 'p1' })
    expect(await request('status', { projectId: 'p1' })).toMatchObject({ ok: true, body: { paused: true } })
    await request('resume', { projectId: 'p1' })
    expect(await request('status', { projectId: 'p1' })).toMatchObject({ ok: true, body: { paused: false } })
  })

  it('shutdown chiude tutto e risponde', async () => {
    const { request, hello, service } = setup()
    await hello()
    await request('project.open', { projectId: 'p1', sources: [{ kind: 'uploads' }] })
    expect(await request('shutdown')).toMatchObject({ ok: true })
    expect(service.openProjects()).toEqual([])
  })

  it('extract dice quante pagine non sono state lette con l\'OCR', async () => {
    const extract: typeof realExtract = async () => ({
      ok: true,
      pages: Array.from({ length: 8 }, (_, i) => ({ page: i + 1, text: i === 0 ? 'Prima pagina con testo.' : '', ocr: i > 0 })),
      ocrPages: [2, 3, 4, 5, 6, 7, 8],
    })
    const { request, hello, userData } = setup({ extract })
    await hello()
    expect(await request('extract', { path: join(userData, 'scansione.pdf'), maxOcrPages: 5 })).toMatchObject({
      ok: true,
      body: { text: 'Prima pagina con testo.', unread: 2 },
    })
  })

  it('cancel ferma l\'OCR di un\'estrazione in corso', async () => {
    const extract: typeof realExtract = async () => ({ ok: true, pages: [{ page: 1, text: '', ocr: true }], ocrPages: [1] })
    let signal: AbortSignal | undefined
    let started!: () => void
    const reading = new Promise<void>((resolve) => (started = resolve))
    const ocr: Ocr = {
      read: (_file, _pages, s) =>
        new Promise((_resolve, reject) => {
          signal = s
          started()
          s?.addEventListener('abort', () => reject(new DOMException('annullata', 'AbortError')))
        }),
      close() {},
    }
    const { service, sent, request, hello, userData } = setup({ extract, ocr })
    await hello()
    const pending = service.handle({ type: 'extract', id: 900, path: join(userData, 'scansione.pdf'), maxOcrPages: 5 })
    await reading
    expect(signal?.aborted).toBe(false)
    expect(await request('cancel', { re: 900 })).toMatchObject({ ok: true })
    expect(signal?.aborted).toBe(true)
    await pending
    expect(sent.find((m) => m.type === 'reply' && m.re === 900)).toMatchObject({ ok: false, code: 'aborted' })
    // Annullare una richiesta che non c'è (o già finita) non fa niente.
    expect(await request('cancel', { re: 12345 })).toMatchObject({ ok: true })
  })

  it('documentText dà il testo di un documento pronto dei Documenti; null per uno fuori, mancante o non pronto', async () => {
    const { request, hello, userData, settled } = setup()
    await hello()
    const folder = join(userData, 'cartella')
    mkdirSync(folder)
    copyFileSync(fixture('contratto.pdf'), join(folder, 'contratto.pdf'))
    writeFileSync(join(userData, 'fuori.txt'), 'Fuori dai Documenti.')
    await request('project.open', { projectId: 'p1', sources: [{ kind: 'uploads' }, { kind: 'folder', path: folder, recursive: true }] })
    await settled('p1', 1)
    const got = await request('documentText', { projectId: 'p1', path: join(folder, 'contratto.pdf') })
    expect(got).toMatchObject({ ok: true })
    expect((got as { body: string }).body).toContain('locazione')
    expect((got as { body: string }).body).toContain('caparra')
    expect(await request('documentText', { projectId: 'p1', path: join(userData, 'fuori.txt') })).toMatchObject({ ok: true, body: null })
    expect(await request('documentText', { projectId: 'p1', path: join(folder, 'manca.pdf') })).toMatchObject({ ok: true, body: null })
    expect(await request('documentText', { projectId: 'p1', path: 'relativo.pdf' })).toMatchObject({ ok: false, code: 'bad-message' })
  })

  it('keywordIn cerca le parole solo nei PDF e Word dei Documenti, sotto il percorso dato', async () => {
    const { request, hello, userData, settled } = setup()
    await hello()
    const folder = join(userData, 'cartella')
    mkdirSync(join(folder, 'sotto'), { recursive: true })
    mkdirSync(join(folder, 'altro'))
    copyFileSync(fixture('contratto.pdf'), join(folder, 'sotto', 'contratto.pdf'))
    copyFileSync(fixture('contratto.docx'), join(folder, 'altro', 'contratto.docx'))
    writeFileSync(join(folder, 'sotto', 'nota.txt'), 'Anche qui si parla di locazione.')
    await request('project.open', { projectId: 'p1', sources: [{ kind: 'folder', path: folder, recursive: true }] })
    await settled('p1', 3)
    const sotto = await request('keywordIn', { projectId: 'p1', query: 'locazione', pathPrefix: join(folder, 'sotto'), limit: 30 })
    expect(sotto).toMatchObject({ ok: true })
    const found = (sotto as { body: { path: string; page: number | null; text: string }[] }).body
    expect(found.map((f) => f.path)).toEqual([join(folder, 'sotto', 'contratto.pdf')])
    expect(found[0].page).toBe(1)
    expect(found[0].text).toContain('locazione')
    const tutto = await request('keywordIn', { projectId: 'p1', query: 'locazione', pathPrefix: folder, limit: 30 })
    const paths = (tutto as { body: { path: string }[] }).body.map((f) => f.path).sort()
    expect(paths).toEqual([join(folder, 'altro', 'contratto.docx'), join(folder, 'sotto', 'contratto.pdf')])
    const fuori = await request('keywordIn', { projectId: 'p1', query: 'locazione', pathPrefix: join(userData, 'altrove'), limit: 30 })
    expect(fuori).toMatchObject({ ok: true, body: [] })
  })
})
