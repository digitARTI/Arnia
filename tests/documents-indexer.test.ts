// @vitest-environment node
// L'indicizzatore con estrattore, OCR, embedder e orologio finti, e un archivio vero in una cartella temporanea.
import { mkdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Embedder } from '../src/documents/embedder'
import type { extract as realExtract, Extracted } from '../src/documents/extract'
import { createIndexer, type IndexStatus, type Indexer, type IndexLimits } from '../src/documents/indexer'
import { OcrError, type Ocr, type OcrPage } from '../src/documents/ocr'
import { DocumentStore } from '../src/documents/store'
import { watchSources } from '../src/documents/watch'
import { cartellaTemporanea } from './fixtures/cartelle'

const DIMS = 4

/** Un orologio che non aspetta: ogni attesa fa avanzare l'ora e scatta subito dopo. */
function fakeClock() {
  let t = 1_000_000
  return {
    now: () => t,
    setTimeout: ((fn: () => void, ms = 0) => {
      t += ms
      return setImmediate(fn)
    }) as unknown as typeof setTimeout,
    clearTimeout: ((handle: ReturnType<typeof setImmediate>) => clearImmediate(handle)) as unknown as typeof clearTimeout,
  }
}

/**
 * L'estrattore finto legge il file vero: un .pdf contiene un JSON con il testo di ogni pagina ("" = scansione),
 * un file che comincia con «ROTTO» non si legge; il resto è una pagina di testo.
 */
function fakeExtract(calls: string[], hook?: (path: string) => void): typeof realExtract {
  return async (path: string): Promise<Extracted> => {
    calls.push(basename(path))
    hook?.(path)
    const raw = readFileSync(path, 'utf8')
    if (raw.startsWith('ROTTO')) return { ok: false, reason: 'unreadable' }
    if (path.endsWith('.png') || path.endsWith('.heic')) return { ok: true, pages: [{ page: null, text: '', ocr: true }], ocrPages: [1] }
    if (path.endsWith('.pdf')) {
      const texts = JSON.parse(raw) as string[]
      return {
        ok: true,
        pages: texts.map((text, i) => ({ page: i + 1, text, ocr: text === '' })),
        ocrPages: texts.flatMap((text, i) => (text === '' ? [i + 1] : [])),
      }
    }
    return { ok: true, pages: [{ page: null, text: raw, ocr: false }], ocrPages: [] }
  }
}

/** L'OCR finto: risponde «testo letto pagina N», o quello che decide `answer`. Rispetta l'annullamento. */
function fakeOcr(calls: (number[] | null)[], answer?: (pages: number[] | null) => Promise<OcrPage[]> | OcrPage[]): Ocr {
  return {
    async read(_file, pages, signal) {
      if (signal?.aborted) throw new DOMException('annullata', 'AbortError')
      calls.push(pages)
      if (answer) return answer(pages)
      return (pages ?? [null]).map((page) => ({ page, text: `testo letto pagina ${page ?? 'immagine'}` }))
    },
    close() {},
  }
}

function fakeEmbedder(calls: string[][]): Embedder {
  const vec = (text: string) => {
    const v = new Float32Array(DIMS)
    v[text.length % DIMS] = 1
    return v
  }
  return {
    model: { id: 'finto', dims: DIMS },
    async passages(texts, signal) {
      if (signal?.aborted) throw new DOMException('annullata', 'AbortError')
      calls.push(texts)
      return texts.map(vec)
    },
    async query(text) {
      return vec(text)
    },
  }
}

const deferred = <T = void>() => {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

const opened: { store: DocumentStore; indexer: Indexer }[] = []
afterEach(async () => {
  for (const { store, indexer } of opened.splice(0)) {
    await indexer.close()
    store.close()
  }
})

interface Setup {
  root: string
  storeFile?: string
  extract?: typeof realExtract
  ocr?: Ocr
  embedder?: Embedder | null
  limits?: Partial<IndexLimits>
  recursive?: boolean
  clock?: ReturnType<typeof fakeClock>
  roots?: (source: number) => string
  exclude?: string[]
}

function setup(opts: Setup) {
  const extractCalls: string[] = []
  const ocrCalls: (number[] | null)[] = []
  const embedCalls: string[][] = []
  const statuses: { at: number; status: IndexStatus }[] = []
  const logs: { level: string; text: string }[] = []
  const clock = opts.clock ?? fakeClock()
  const storeFile = opts.storeFile ?? join(cartellaTemporanea('arnia-indice-'), 'archivio.sqlite')
  const store = DocumentStore.open(storeFile, { model: { id: 'finto', dims: DIMS }, loadVec: () => false })
  if (store.sources().length === 0) store.setSources([{ kind: 'folder', path: opts.root, recursive: opts.recursive ?? true }])
  const indexer = createIndexer({
    store,
    extract: opts.extract ?? fakeExtract(extractCalls),
    ocr: opts.ocr ?? fakeOcr(ocrCalls),
    embedder: opts.embedder === undefined ? fakeEmbedder(embedCalls) : opts.embedder,
    roots: opts.roots ?? (() => opts.root),
    clock,
    onStatus: (status) => statuses.push({ at: clock.now(), status }),
    onLog: (level, text) => logs.push({ level, text }),
    limits: opts.limits,
    ...(opts.exclude ? { exclude: opts.exclude } : {}),
  })
  const entry = { store, indexer }
  opened.push(entry)
  /** Chiude prima del resto (per riaprire lo stesso archivio). */
  const close = async () => {
    opened.splice(opened.indexOf(entry), 1)
    await indexer.close()
    store.close()
  }
  return { store, indexer, extractCalls, ocrCalls, embedCalls, statuses, logs, clock, storeFile, close }
}

const pdf = (...pages: string[]) => JSON.stringify(pages)
const lungo = (n: number) => `Questa è la pagina ${n} con abbastanza testo da non sembrare una scansione.`

function folder(files: Record<string, string>): string {
  const root = cartellaTemporanea('arnia-fonte-')
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(join(root, rel, '..'), { recursive: true })
    writeFileSync(join(root, rel), content)
  }
  return root
}

const byRel = (store: DocumentStore) => Object.fromEntries(store.documents().map((d) => [d.rel, d]))

describe('indicizzatore: lettura delle fonti', () => {
  it('legge una cartella e segna pronti i documenti', async () => {
    const root = folder({
      'contratto.txt': 'Il contratto di locazione scade a marzo.',
      'note/riunione.md': '# Riunione\n\nSi parla del bilancio annuale.',
      'relazione.pdf': pdf(lungo(1), lungo(2)),
      '.nascosto.txt': 'segreto',
      'node_modules/pacchetto/leggimi.txt': 'non si legge',
    })
    const t = setup({ root })
    await t.indexer.sync()
    await t.indexer.idle()

    const docs = byRel(t.store)
    expect(Object.keys(docs).sort()).toEqual(['contratto.txt', 'note/riunione.md', 'relazione.pdf'])
    for (const d of Object.values(docs)) expect(d).toMatchObject({ state: 'ready', reason: null })
    expect(docs['contratto.txt'].sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(t.store.keyword('bilancio', 5)).toHaveLength(1)
    expect(t.store.needsVectors).toBe(false)
    expect(t.indexer.status()).toMatchObject({ ready: 3, reading: 0, skipped: 0, total: 3, paused: false, current: null, truncated: false })
    expect(t.statuses.at(-1)?.status).toMatchObject({ ready: 3, reading: 0 })
    expect(t.ocrCalls).toEqual([])
  })

  it('rileggere senza cambiamenti non rilegge nulla', async () => {
    const root = folder({ 'a.txt': 'alfa beta gamma', 'b.txt': 'delta epsilon' })
    const t = setup({ root })
    await t.indexer.sync()
    await t.indexer.idle()
    expect(t.extractCalls.sort()).toEqual(['a.txt', 'b.txt'])
    const embeds = t.embedCalls.length
    await t.indexer.sync()
    await t.indexer.idle()
    expect(t.extractCalls).toHaveLength(2)
    expect(t.embedCalls).toHaveLength(embeds)
  })

  it('un file cambiato solo di data non si rilegge', async () => {
    const root = folder({ 'a.txt': 'alfa beta gamma' })
    const t = setup({ root })
    await t.indexer.sync()
    await t.indexer.idle()
    const later = new Date('2030-01-01T00:00:00Z')
    utimesSync(join(root, 'a.txt'), later, later)
    await t.indexer.sync()
    await t.indexer.idle()
    expect(t.extractCalls).toEqual(['a.txt'])
    expect(byRel(t.store)['a.txt']).toMatchObject({ state: 'ready', mtime: later.getTime() })

    // con il contenuto cambiato invece si rilegge
    writeFileSync(join(root, 'a.txt'), 'testo nuovo, diverso dal primo')
    await t.indexer.sync()
    await t.indexer.idle()
    expect(t.extractCalls).toEqual(['a.txt', 'a.txt'])
    expect(t.store.keyword('nuovo', 5)).toHaveLength(1)
    expect(t.store.keyword('alfa', 5)).toEqual([])
  })

  it('un file che cambia durante la lettura si rilegge dopo', async () => {
    const root = folder({ 'scanner.txt': 'prima versione vecchia' })
    const calls: string[] = []
    let first = true
    const states: string[] = []
    const extract = fakeExtract(calls, (path) => {
      if (!first) return
      first = false
      // lo scanner scrive ancora: il file cambia dopo che la lettura è cominciata
      const original = readFileSync(path, 'utf8')
      queueMicrotask(() => writeFileSync(path, `${original} e poi la seconda versione, più lunga`))
    })
    const t: ReturnType<typeof setup> = setup({
      root,
      extract: async (path: string, opts: Parameters<typeof realExtract>[1]) => {
        const out = await extract(path, opts)
        await new Promise((r) => setTimeout(r, 5))
        return out
      },
      embedder: {
        ...fakeEmbedder([]),
        async passages(texts) {
          states.push(t.store.documents()[0].state)
          return texts.map(() => new Float32Array([1, 0, 0, 0]))
        },
      },
    })
    await t.indexer.sync()
    await t.indexer.idle()
    expect(calls).toEqual(['scanner.txt', 'scanner.txt'])
    expect(states[0]).toBe('pending')
    expect(t.store.keyword('seconda', 5)).toHaveLength(1)
    const [doc] = t.store.documents()
    expect(doc.state).toBe('ready')
    expect(doc.size).toBe(readFileSync(join(root, 'scanner.txt')).length)
  })

  it('aspetta che un file resti fermo 2 s prima di leggerlo', async () => {
    const root = folder({ 'a.txt': 'alfa beta gamma' })
    const clock = fakeClock()
    const times: number[] = []
    const extract = fakeExtract([])
    const t = setup({ root, clock, extract: async (path: string, opts: Parameters<typeof realExtract>[1]) => (times.push(clock.now()), extract(path, opts)) })
    const start = clock.now()
    await t.indexer.sync()
    await t.indexer.idle()
    expect(times).toHaveLength(1)
    expect(times[0] - start).toBeGreaterThanOrEqual(2000)
  })

  it('un PDF con pagine scansionate chiama l\'OCR solo su quelle pagine', async () => {
    const root = folder({ 'misto.pdf': pdf(lungo(1), '', lungo(3), ''), 'foto.png': 'immagine' })
    const t = setup({ root })
    await t.indexer.sync()
    await t.indexer.idle()
    expect(t.ocrCalls).toEqual([null, [2], [4]])
    const docs = byRel(t.store)
    expect(docs['misto.pdf']).toMatchObject({ state: 'ready', reason: null, ocrPages: [2, 4] })
    expect(docs['foto.png']).toMatchObject({ state: 'ready', ocrPages: [1] })
    const hits = t.store.keyword('letto', 10)
    const parents = t.store.parentsOf(hits.map((h) => h.chunk)).map((p) => [p.parent.document, p.parent.page, p.parent.ocr])
    expect(parents).toEqual(expect.arrayContaining([['misto.pdf', 2, true], ['misto.pdf', 4, true], ['foto.png', null, true]]))
  })

  it('oltre 300 pagine con OCR si ferma e segna ocr-limit', async () => {
    const root = folder({ 'scansione.pdf': pdf(lungo(1), ...Array.from({ length: 305 }, () => '')) })
    const t = setup({ root })
    await t.indexer.sync()
    await t.indexer.idle()
    expect(t.ocrCalls).toHaveLength(300)
    expect(t.ocrCalls.at(-1)).toEqual([301])
    expect(byRel(t.store)['scansione.pdf']).toMatchObject({ state: 'ready', reason: 'ocr-limit' })
    // Letto in parte: tra i non letti, segnato come tale, e contato a parte nello stato.
    expect(t.indexer.skipped()).toEqual([{ name: 'scansione.pdf', reason: 'ocr-limit', folder: root, partial: true }])
    expect(t.indexer.status()).toMatchObject({ ready: 1, partial: 1, skipped: 0 })
  })

  it('una foto HEIC che il sistema non sa leggere è un non letto con il suo motivo, e le altre proseguono', async () => {
    const root = folder({ 'foto.heic': 'heic', 'altra.png': 'png' })
    const t = setup({
      root,
      ocr: fakeOcr([], () => {
        throw new OcrError('no-codec')
      }),
    })
    await t.indexer.sync()
    await t.indexer.idle()
    const docs = byRel(t.store)
    expect(docs['foto.heic']).toMatchObject({ state: 'skipped', reason: 'no-codec' })
    expect(t.indexer.skipped()).toContainEqual({ name: 'foto.heic', reason: 'no-codec', folder: root })
    expect(t.indexer.status()).toMatchObject({ skipped: 2, ocrUnavailable: false })
  })

  it('non entra nella cartella dei dati di Arnia, anche se sta dentro una fonte', async () => {
    const root = folder({ 'nota.txt': 'una nota', 'Arnia/documenti/p1/archivio.sqlite': 'x', 'Arnia/altro.txt': 'dati' })
    const t = setup({ root, exclude: [join(root, 'Arnia')] })
    await t.indexer.sync()
    await t.indexer.idle()
    expect(Object.keys(byRel(t.store))).toEqual(['nota.txt'])
  })

  it('senza lingua OCR segna ocr-language e prosegue', async () => {
    const root = folder({ 'a.pdf': pdf(lungo(1), ''), 'b.png': 'immagine', 'c.txt': 'testo normale' })
    const t = setup({
      root,
      ocr: fakeOcr([], () => {
        throw new OcrError('no-language')
      }),
    })
    await t.indexer.sync()
    await t.indexer.idle()
    const docs = byRel(t.store)
    expect(docs['a.pdf']).toMatchObject({ state: 'ready', reason: 'ocr-language', ocrPages: [] })
    expect(docs['b.png']).toMatchObject({ state: 'skipped', reason: 'ocr-language' })
    expect(docs['c.txt']).toMatchObject({ state: 'ready', reason: null })
    expect(t.indexer.status()).toMatchObject({ ready: 2, partial: 1, skipped: 1, ocrUnavailable: false })
  })

  it('con l\'OCR non disponibile tiene il testo che ha e lo dice nello stato', async () => {
    const root = folder({ 'a.pdf': pdf(lungo(1), '', '') })
    const calls: (number[] | null)[] = []
    const t = setup({
      root,
      ocr: fakeOcr(calls, () => {
        throw new OcrError('unavailable')
      }),
    })
    await t.indexer.sync()
    await t.indexer.idle()
    expect(calls).toHaveLength(1)
    expect(byRel(t.store)['a.pdf']).toMatchObject({ state: 'ready', reason: 'ocr-language' })
    expect(t.indexer.status().ocrUnavailable).toBe(true)
  })

  it('una pagina che l\'OCR non legge resta vuota e le altre continuano', async () => {
    const root = folder({ 'a.pdf': pdf('', '', '') })
    const t = setup({
      root,
      ocr: fakeOcr([], (pages) => {
        if (pages?.[0] === 2) throw new OcrError('failed')
        return [{ page: pages![0], text: `pagina ${pages![0]} letta` }]
      }),
    })
    await t.indexer.sync()
    await t.indexer.idle()
    expect(byRel(t.store)['a.pdf']).toMatchObject({ state: 'ready', reason: null, ocrPages: [1, 3] })
  })

  it('un file illeggibile finisce tra i non letti e lo si annota senza il contenuto', async () => {
    const root = folder({ 'rotto.txt': 'ROTTO contenuto riservato', 'buono.txt': 'testo buono' })
    const t = setup({ root })
    await t.indexer.sync()
    await t.indexer.idle()
    expect(byRel(t.store)['rotto.txt']).toMatchObject({ state: 'skipped', reason: 'unreadable' })
    expect(t.indexer.skipped()).toEqual([{ name: 'rotto.txt', reason: 'unreadable', folder: root }])
    const log = t.logs.find((l) => l.text.includes('rotto.txt'))
    expect(log?.text).toContain('unreadable')
    expect(t.logs.map((l) => l.text).join('\n')).not.toContain('riservato')
    expect(t.indexer.status()).toMatchObject({ ready: 1, skipped: 1, total: 2 })
  })

  it('un formato non letto si conta tra i non letti, con il nome', async () => {
    const root = folder({ 'vecchio.doc': 'binario word', 'archivio.zip': 'zip', '.DS_Store': 'mac', 'a.txt': 'alfa' })
    const t = setup({ root })
    await t.indexer.sync()
    await t.indexer.idle()
    expect(t.indexer.skipped().sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      // Con la cartella da cui vengono: due file con lo stesso nome in cartelle diverse restano distinti.
      { name: 'archivio.zip', reason: 'unsupported', folder: root },
      { name: 'vecchio.doc', reason: 'unsupported', folder: root },
    ])
    expect(t.indexer.status()).toMatchObject({ ready: 1, skipped: 2, total: 3, reading: 0 })
    expect(t.extractCalls).toEqual(['a.txt'])

    // si ricontrolla solo se cambia
    await t.indexer.sync()
    await t.indexer.idle()
    expect(t.indexer.status()).toMatchObject({ skipped: 2, total: 3 })
    writeFileSync(join(root, 'vecchio.doc'), 'binario word, versione più lunga')
    await t.indexer.sync()
    await t.indexer.idle()
    expect(byRel(t.store)['vecchio.doc']).toMatchObject({ state: 'skipped', reason: 'unsupported', size: 33 })
    expect(t.extractCalls).toEqual(['a.txt'])
  })

  it('un file tolto dalla cartella sparisce dall\'archivio', async () => {
    const root = folder({ 'a.txt': 'alfa', 'b.txt': 'beta' })
    const t = setup({ root })
    await t.indexer.sync()
    await t.indexer.idle()
    const { rmSync } = await import('node:fs')
    rmSync(join(root, 'a.txt'))
    await t.indexer.sync()
    await t.indexer.idle()
    expect(Object.keys(byRel(t.store))).toEqual(['b.txt'])
    expect(t.store.keyword('alfa', 5)).toEqual([])
  })

  it('una cartella che non si trova non toglie i suoi documenti', async () => {
    const root = folder({ 'a.txt': 'alfa' })
    const t = setup({ root })
    await t.indexer.sync()
    await t.indexer.idle()
    const { rmSync } = await import('node:fs')
    rmSync(root, { recursive: true })
    await t.indexer.sync()
    await t.indexer.idle()
    expect(byRel(t.store)['a.txt']).toMatchObject({ state: 'ready' })
  })

  it('si ferma ai limiti e non segue i collegamenti', async () => {
    const fuori = folder({ 'fuori.txt': 'testo fuori dalla fonte' })
    const deep = Array.from({ length: 13 }, (_, i) => `d${i + 1}`)
    const root = folder({
      [`${deep.slice(0, 12).join('/')}/dodici.txt`]: 'al limite di profondità',
      [`${deep.join('/')}/tredici.txt`]: 'troppo in fondo',
      'a.txt': 'alfa',
    })
    symlinkSync(fuori, join(root, 'collegamento'), 'dir')
    symlinkSync(join(fuori, 'fuori.txt'), join(root, 'link.txt'), 'file')
    const t = setup({ root })
    await t.indexer.sync()
    await t.indexer.idle()
    expect(Object.keys(byRel(t.store)).sort()).toEqual(['a.txt', `${deep.slice(0, 12).join('/')}/dodici.txt`])
    expect(t.indexer.status().truncated).toBe(true)
    expect(t.store.keyword('fuori', 5)).toEqual([])

    const many = folder({ 'a.txt': 'uno', 'b.txt': 'due', 'c.txt': 'tre' })
    const u = setup({ root: many, limits: { docs: 2 } })
    await u.indexer.sync()
    await u.indexer.idle()
    expect(u.store.documents()).toHaveLength(2)
    expect(u.indexer.status()).toMatchObject({ truncated: true, total: 2 })
  })

  it('una fonte non ricorsiva legge solo i file in cima', async () => {
    const root = folder({ 'a.txt': 'alfa', 'sotto/b.txt': 'beta' })
    const t = setup({ root, recursive: false })
    await t.indexer.sync()
    await t.indexer.idle()
    expect(Object.keys(byRel(t.store))).toEqual(['a.txt'])
    expect(t.indexer.status().truncated).toBe(false)
  })

  it('pausa e ripresa', async () => {
    const root = folder({ 'a.pdf': pdf('', '', '') })
    const calls: (number[] | null)[] = []
    const first = deferred()
    const t: ReturnType<typeof setup> = setup({
      root,
      ocr: fakeOcr(calls, async (pages) => {
        if (calls.length === 1) {
          t.indexer.pause()
          first.resolve()
        }
        return [{ page: pages![0], text: `pagina ${pages![0]} letta` }]
      }),
    })
    await t.indexer.sync()
    await first.promise
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r))
    expect(calls).toEqual([[1]])
    expect(t.indexer.status()).toMatchObject({ paused: true, reading: 1, current: 'a.pdf' })
    expect(t.statuses.at(-1)?.status.paused).toBe(true)
    t.indexer.resume()
    await t.indexer.idle()
    expect(calls).toEqual([[1], [2], [3]])
    expect(t.extractCalls).toEqual(['a.pdf'])
    expect(byRel(t.store)['a.pdf']).toMatchObject({ state: 'ready', ocrPages: [1, 2, 3] })
    expect(t.indexer.status().paused).toBe(false)
  })

  it('una domanda passa davanti alla lettura', async () => {
    const root = folder({ 'a.pdf': pdf('', '', '') })
    const events: string[] = []
    const started = deferred()
    const page1 = deferred()
    const t = setup({
      root,
      ocr: fakeOcr([], async (pages) => {
        events.push(`inizio pagina ${pages![0]}`)
        if (pages![0] === 1) {
          started.resolve()
          await page1.promise
        }
        events.push(`fine pagina ${pages![0]}`)
        return [{ page: pages![0], text: `pagina ${pages![0]} letta` }]
      }),
    })
    await t.indexer.sync()
    await started.promise
    const answer = t.indexer.yieldTo(async () => {
      events.push('domanda')
      return 42
    })
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r))
    expect(events).toEqual(['inizio pagina 1']) // mai a metà di una pagina
    page1.resolve()
    expect(await answer).toBe(42)
    await t.indexer.idle()
    expect(events.slice(0, 4)).toEqual(['inizio pagina 1', 'fine pagina 1', 'domanda', 'inizio pagina 2'])

    // a lettura ferma la domanda passa subito
    expect(await t.indexer.yieldTo(async () => 'subito')).toBe('subito')
  })

  for (const withEmbedder of [true, false]) {
    it(`una domanda durante l'ultima pagina dell'ultimo documento risponde subito (${withEmbedder ? 'con' : 'senza'} embedder)`, async () => {
      const root = folder({ 'a.pdf': pdf('', '') })
      const started = deferred()
      const last = deferred()
      const t = setup({
        root,
        embedder: withEmbedder ? undefined : null,
        ocr: fakeOcr([], async (pages) => {
          if (pages![0] === 2) {
            started.resolve()
            await last.promise
          }
          return [{ page: pages![0], text: `pagina ${pages![0]} letta` }]
        }),
      })
      await t.indexer.sync()
      await started.promise
      const answer = t.indexer.yieldTo(async () => 'risposta')
      last.resolve()
      expect(await answer).toBe('risposta')
      await t.indexer.idle()
      expect(byRel(t.store)['a.pdf'].state).toBe('ready')
    })
  }

  it("una domanda durante l'ultimo gruppo di vettori risponde senza aspettare un altro documento", async () => {
    const root = folder({ 'a.txt': 'alfa beta gamma' })
    const started = deferred()
    const last = deferred()
    const base = fakeEmbedder([])
    const t = setup({
      root,
      embedder: {
        ...base,
        async passages(texts, signal) {
          started.resolve()
          await last.promise
          return base.passages(texts, signal)
        },
      },
    })
    await t.indexer.sync()
    await started.promise
    const answer = t.indexer.yieldTo(async () => 'risposta')
    last.resolve()
    expect(await answer).toBe('risposta')
    await t.indexer.idle()
  })

  it('un sync con un elenco vecchio non rilegge un documento appena finito', async () => {
    const root = folder({ 'a.txt': 'alfa beta gamma' })
    const t = setup({ root })
    await t.indexer.sync()
    // l'elenco che un sync aveva preso mentre «a.txt» era ancora in attesa
    const stale = t.store.documents()
    expect(stale[0].state).toBe('pending')
    await t.indexer.idle()
    expect(t.extractCalls).toEqual(['a.txt'])
    const real = t.store.documents.bind(t.store)
    t.store.documents = (source?: number) => (source === undefined ? real() : stale)
    await t.indexer.sync()
    await t.indexer.idle()
    t.store.documents = real
    expect(t.extractCalls).toEqual(['a.txt'])
    expect(byRel(t.store)['a.txt'].state).toBe('ready')
  })

  it('«Rileggi tutto» lascia stare le fonti che non si raggiungono', async () => {
    const vicina = folder({ 'a.txt': 'alfa' })
    const lontana = folder({ 'b.txt': 'beta' })
    const paths = new Map<number, string>()
    const t = setup({ root: vicina, roots: (id) => paths.get(id)! })
    t.store.setSources([
      { kind: 'folder', path: vicina, recursive: true },
      { kind: 'folder', path: lontana, recursive: true },
    ])
    for (const s of t.store.sources()) paths.set(s.id, s.path)
    await t.indexer.sync()
    await t.indexer.idle()
    const { rmSync } = await import('node:fs')
    rmSync(lontana, { recursive: true })
    await t.indexer.rebuild()
    await t.indexer.idle()
    expect(byRel(t.store)['b.txt']).toMatchObject({ state: 'ready' })
    expect(t.store.keyword('beta', 5)).toHaveLength(1)
    expect(t.extractCalls.sort()).toEqual(['a.txt', 'a.txt', 'b.txt'])
    expect(t.indexer.status()).toMatchObject({ reading: 0, ready: 2 })
  })

  it("l'OCR che torna a rispondere toglie l'avviso", async () => {
    const root = folder({ 'a.png': 'uno' })
    let available = false
    const t = setup({
      root,
      ocr: fakeOcr([], (pages) => {
        if (!available) throw new OcrError('unavailable')
        return [{ page: pages?.[0] ?? null, text: 'testo letto' }]
      }),
    })
    await t.indexer.sync()
    await t.indexer.idle()
    expect(t.indexer.status().ocrUnavailable).toBe(true)
    available = true
    await t.indexer.rebuild()
    await t.indexer.idle()
    expect(t.indexer.status().ocrUnavailable).toBe(false)
    expect(byRel(t.store)['a.png']).toMatchObject({ state: 'ready' })
  })

  it('pausa e ripresa rispettano il ritmo dello stato e chiudere ferma i timer', async () => {
    const root = folder({ 'a.txt': 'alfa' })
    const clock = fakeClock()
    const t = setup({ root, clock })
    t.indexer.pause()
    t.indexer.resume()
    t.indexer.pause()
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r))
    const times = t.statuses.map((s) => s.at)
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(1000)
    expect(t.statuses.at(-1)?.status.paused).toBe(true)

    const cleared: unknown[] = []
    const pending: unknown[] = []
    const slow = setup({
      root,
      clock: {
        now: () => 0,
        setTimeout: ((fn: () => void, ms: number) => {
          const h = setTimeout(fn, ms)
          pending.push(h)
          return h
        }) as unknown as typeof setTimeout,
        clearTimeout: ((h: ReturnType<typeof setTimeout>) => {
          cleared.push(h)
          clearTimeout(h)
        }) as unknown as typeof clearTimeout,
      },
    })
    await slow.indexer.sync() // il file aspetta i suoi 2 s
    while (pending.length === 0) await new Promise((r) => setImmediate(r))
    await slow.close()
    expect(pending.length).toBeGreaterThan(0)
    expect(cleared).toEqual(expect.arrayContaining(pending))
  })

  it('con needsVectors rifà solo i vettori', async () => {
    const root = folder({ 'a.txt': 'alfa beta gamma', 'b.txt': 'delta epsilon' })
    const first = setup({ root, embedder: null })
    await first.indexer.sync()
    await first.indexer.idle()
    expect(first.store.documents().every((d) => d.state === 'ready')).toBe(true)
    expect(first.store.needsVectors).toBe(true)
    expect(first.store.keyword('delta', 5)).toHaveLength(1)
    expect(first.indexer.status().needsVectors).toBe(true)
    await first.close()

    const embedCalls: string[][] = []
    const again = setup({ root, storeFile: first.storeFile, embedder: fakeEmbedder(embedCalls) })
    await again.indexer.sync()
    await again.indexer.idle()
    expect(again.extractCalls).toEqual([])
    expect(embedCalls.flat()).toHaveLength(2)
    expect(again.store.needsVectors).toBe(false)
    expect(again.indexer.status().needsVectors).toBe(false)
  })

  it('«Rileggi tutto» rilegge ogni documento', async () => {
    const root = folder({ 'a.txt': 'alfa', 'b.txt': 'beta' })
    const t = setup({ root })
    await t.indexer.sync()
    await t.indexer.idle()
    await t.indexer.rebuild()
    await t.indexer.idle()
    expect(t.extractCalls.sort()).toEqual(['a.txt', 'a.txt', 'b.txt', 'b.txt'])
    expect(t.indexer.status()).toMatchObject({ ready: 2, reading: 0 })
  })

  it('chiudere ferma la lettura a metà e lascia il documento in coda', async () => {
    const root = folder({ 'a.pdf': pdf('', '') })
    const started = deferred()
    const t = setup({
      root,
      ocr: {
        read: (_file, _pages, signal) =>
          new Promise((_, reject) => {
            started.resolve()
            signal?.addEventListener('abort', () => reject(new DOMException('annullata', 'AbortError')))
          }),
        close() {},
      },
    })
    await t.indexer.sync()
    await started.promise
    await t.indexer.close()
    expect(byRel(t.store)['a.pdf']).toMatchObject({ state: 'pending' })
    await expect(t.indexer.yieldTo(async () => 1)).rejects.toThrow()
  })

  it('lo stato arriva al massimo una volta al secondo, più quello finale', async () => {
    const root = folder(Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`f${i}.txt`, `file numero ${i}`])))
    const t = setup({ root })
    await t.indexer.sync()
    await t.indexer.idle()
    const times = t.statuses.map((s) => s.at)
    for (let i = 1; i < times.length - 1; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(1000)
    expect(t.statuses.at(-1)?.status).toMatchObject({ ready: 6, reading: 0, current: null })
  })
})

describe('sorveglianza delle cartelle', () => {
  type Listener = (event: string, filename: string | null) => void
  function fakeWatch(opts: { fail?: boolean } = {}) {
    const listeners: Listener[] = []
    const errors: ((e: unknown) => void)[] = []
    let closed = 0
    const watch = (_root: string, _o: { recursive: true }, listener: Listener) => {
      if (opts.fail) throw Object.assign(new Error('recursive non disponibile'), { code: 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM' })
      listeners.push(listener)
      return {
        close: () => void closed++,
        on: (_event: 'error', fn: (e: unknown) => void) => void errors.push(fn),
      }
    }
    return { watch, emit: (name: string) => listeners.forEach((l) => l('change', name)), fail: (e: unknown) => errors.forEach((f) => f(e)), closed: () => closed }
  }

  afterEach(() => {
    vi.useRealTimers()
  })

  it('più cambiamenti vicini fanno un solo sync dopo 500 ms', () => {
    vi.useFakeTimers()
    const w = fakeWatch()
    const onChange = vi.fn()
    const watcher = watchSources({ roots: ['/a'], onChange, watch: w.watch })
    expect(watcher.polling).toBe(false)
    w.emit('uno.txt')
    vi.advanceTimersByTime(300)
    w.emit('due.txt')
    vi.advanceTimersByTime(499)
    expect(onChange).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onChange).toHaveBeenCalledTimes(1)
    watcher.close()
  })

  it('i cambiamenti in cartelle nascoste o in node_modules non contano', () => {
    vi.useFakeTimers()
    const w = fakeWatch()
    const onChange = vi.fn()
    const watcher = watchSources({ roots: ['/a'], onChange, watch: w.watch })
    w.emit('.git/index')
    w.emit(join('progetto', 'node_modules', 'x.js'))
    vi.advanceTimersByTime(1000)
    expect(onChange).not.toHaveBeenCalled()
    w.emit(join('progetto', 'nota.txt'))
    vi.advanceTimersByTime(500)
    expect(onChange).toHaveBeenCalledTimes(1)
    watcher.close()
  })

  it('senza sorveglianza ricorsiva ricontrolla ogni 60 s', () => {
    vi.useFakeTimers()
    const w = fakeWatch({ fail: true })
    const onChange = vi.fn()
    const watcher = watchSources({ roots: ['/a'], onChange, watch: w.watch })
    expect(watcher.polling).toBe(true)
    vi.advanceTimersByTime(60_000)
    expect(onChange).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(60_000)
    expect(onChange).toHaveBeenCalledTimes(2)
    watcher.close()
    vi.advanceTimersByTime(120_000)
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('un errore della sorveglianza passa al controllo periodico', () => {
    vi.useFakeTimers()
    const w = fakeWatch()
    const onChange = vi.fn()
    const watcher = watchSources({ roots: ['/a'], onChange, watch: w.watch })
    w.fail(new Error('cartella sparita'))
    expect(watcher.polling).toBe(true)
    expect(w.closed()).toBe(1)
    vi.advanceTimersByTime(60_000)
    expect(onChange).toHaveBeenCalledTimes(1)
    watcher.close()
  })

  it('una cartella che cambia di continuo si ricontrolla al più una volta ogni 30 s', () => {
    vi.useFakeTimers()
    const w = fakeWatch()
    const onChange = vi.fn()
    const watcher = watchSources({ roots: ['/a'], onChange, watch: w.watch })
    w.emit('uno.txt')
    vi.advanceTimersByTime(500)
    expect(onChange).toHaveBeenCalledTimes(1)
    // Un cambiamento al secondo per un minuto: uno solo ogni 30 s, e l'ultimo non si perde.
    for (let i = 0; i < 60; i++) {
      w.emit(`f${i}.txt`)
      vi.advanceTimersByTime(1000)
    }
    // Partiti a 0,5 s, 30,5 s e 60,5 s: mai due a meno di 30 s.
    expect(onChange).toHaveBeenCalledTimes(3)
    vi.advanceTimersByTime(120_000)
    expect(onChange).toHaveBeenCalledTimes(3)
    watcher.close()
  })

  it('i cambiamenti nella cartella dei dati di Arnia non contano (l\'archivio stesso scrive lì)', () => {
    vi.useFakeTimers()
    const w = fakeWatch()
    const onChange = vi.fn()
    const watcher = watchSources({ roots: ['/casa'], onChange, watch: w.watch, exclude: ['/casa/Library/Application Support/Arnia'] })
    // Percorsi del Mac su ogni sistema: il nome del file arriva con le barre della radice sorvegliata.
    w.emit('Library/Application Support/Arnia/documenti/p1/archivio.sqlite-wal')
    vi.advanceTimersByTime(1000)
    expect(onChange).not.toHaveBeenCalled()
    w.emit('Documenti/nota.txt')
    vi.advanceTimersByTime(500)
    expect(onChange).toHaveBeenCalledTimes(1)
    watcher.close()
    // Lo stesso con percorsi di Windows, su ogni sistema.
    const windows = watchSources({ roots: ['C:\\Users\\io'], onChange, watch: w.watch, exclude: ['C:\\Users\\io\\AppData\\Roaming\\Arnia'] })
    w.emit('AppData\\Roaming\\Arnia\\documenti\\p1\\archivio.sqlite-wal')
    vi.advanceTimersByTime(40_000)
    expect(onChange).toHaveBeenCalledTimes(1)
    windows.close()
    // I caricati stanno dentro la cartella dei dati: la loro sorveglianza conta tutto.
    const uploads = watchSources({ roots: ['/casa/Library/Application Support/Arnia/documenti/p1/caricati'], onChange, watch: w.watch, exclude: ['/casa/Library/Application Support/Arnia'] })
    w.emit('nota.txt')
    vi.advanceTimersByTime(30_000)
    expect(onChange).toHaveBeenCalledTimes(2)
    uploads.close()
  })

  it('chiudere ferma l\'attesa e le sorveglianze', () => {
    vi.useFakeTimers()
    const w = fakeWatch()
    const onChange = vi.fn()
    const watcher = watchSources({ roots: ['/a', '/b'], onChange, watch: w.watch })
    w.emit('uno.txt')
    watcher.close()
    vi.advanceTimersByTime(1000)
    expect(onChange).not.toHaveBeenCalled()
    expect(w.closed()).toBe(2)
  })
})
