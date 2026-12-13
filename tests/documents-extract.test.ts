import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { extract, kindOf, PDF_OPTIONS } from '../src/documents/extract'
import { cartellaTemporanea } from './fixtures/cartelle'
import { decodeText, pageText } from '../src/shared/text-decode'

const fx = (name: string) => join(__dirname, 'fixtures', 'documenti', name)
const maxBytes = { text: 1_000_000, pdf: 200_000_000, docx: 50_000_000, image: 30_000_000 }
const SENTENCE = 'Il contratto di locazione scade a marzo 2027.'

let dir: string
beforeAll(() => {
  dir = cartellaTemporanea('arnia-extract-')
})

describe('pdfjs con i PDF di chiunque', () => {
  it('non compila codice dai PDF e non usa i caratteri del sistema', () => {
    expect(PDF_OPTIONS).toMatchObject({ isEvalSupported: false, useSystemFonts: false, disableFontFace: true })
  })
})

describe('estrazione del testo', () => {
  it('riconosce il tipo dal nome', () => {
    expect(kindOf('a.TXT')).toBe('text')
    expect(kindOf('a.md')).toBe('text')
    expect(kindOf('a.html')).toBe('html')
    expect(kindOf('a.pdf')).toBe('pdf')
    expect(kindOf('a.docx')).toBe('docx')
    expect(kindOf('a.jpeg')).toBe('image')
    // Le foto del telefono: HEIC e HEIF si leggono con l'OCR del sistema.
    expect(kindOf('IMG_0001.HEIC')).toBe('image')
    expect(kindOf('a.heif')).toBe('image')
    expect(kindOf('a.doc')).toBeNull()
    expect(kindOf('a.odt')).toBeNull()
    expect(kindOf('a.rtf')).toBeNull()
  })

  it('estrae il testo di un docx, con i paragrafi separati da una riga vuota', async () => {
    const r = await extract(fx('contratto.docx'), { maxBytes })
    expect(r).toMatchObject({ ok: true, ocrPages: [] })
    if (!r.ok) return
    expect(r.pages).toHaveLength(1)
    expect(r.pages[0].page).toBeNull()
    expect(r.pages[0].text).toContain(`${SENTENCE}\n\nIl canone`)
  })

  it('estrae il testo di un PDF pagina per pagina', async () => {
    const r = await extract(fx('contratto.pdf'), { maxBytes })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.pages.map((p) => p.page)).toEqual([1, 2])
    expect(r.pages[0].text).toContain(SENTENCE)
    expect(r.pages[1].text).toContain('Seconda pagina')
    expect(r.pages.every((p) => !p.ocr)).toBe(true)
    expect(r.ocrPages).toEqual([])
  })

  it('un PDF scansionato chiede l\'OCR di tutte le pagine', async () => {
    const r = await extract(fx('scansione.pdf'), { maxBytes })
    expect(r).toEqual({ ok: true, pages: [{ page: 1, text: '', ocr: true }], ocrPages: [1] })
  })

  it('un\'immagine chiede l\'OCR', async () => {
    const r = await extract(fx('foto.png'), { maxBytes })
    expect(r).toEqual({ ok: true, pages: [{ page: null, text: '', ocr: true }], ocrPages: [1] })
  })

  it('un PDF protetto è protected, uno rovinato è damaged', async () => {
    expect(await extract(fx('protetto.pdf'), { maxBytes })).toEqual({ ok: false, reason: 'protected' })
    expect(await extract(fx('rovinato.pdf'), { maxBytes })).toEqual({ ok: false, reason: 'damaged' })
  })

  it('un .doc è unsupported e oltre il limite è too-large', async () => {
    const doc = join(dir, 'vecchio.doc')
    await writeFile(doc, 'x')
    expect(await extract(doc, { maxBytes })).toEqual({ ok: false, reason: 'unsupported' })
    expect(await extract(fx('contratto.pdf'), { maxBytes: { ...maxBytes, pdf: 100 } })).toEqual({ ok: false, reason: 'too-large' })
  })

  it('il testo semplice e l\'HTML si leggono come oggi', async () => {
    const txt = join(dir, 'nota.txt')
    const html = join(dir, 'pagina.html')
    const body = '<p>Uno</p><script>x</script><div>Due &amp; tre</div>'
    await writeFile(txt, 'Caffè e latte\n')
    await writeFile(html, body)
    expect(await extract(txt, { maxBytes })).toEqual({
      ok: true,
      pages: [{ page: null, text: decodeText(Buffer.from('Caffè e latte\n'))!, ocr: false }],
      ocrPages: [],
    })
    expect(await extract(html, { maxBytes })).toEqual({ ok: true, pages: [{ page: null, text: pageText(body), ocr: false }], ocrPages: [] })
  })

  it('un file di testo vuoto è empty, uno binario unsupported', async () => {
    const vuoto = join(dir, 'vuoto.txt')
    const bin = join(dir, 'bin.txt')
    await writeFile(vuoto, '  \n')
    await writeFile(bin, Buffer.from([0, 1, 2, 0]))
    expect(await extract(vuoto, { maxBytes })).toEqual({ ok: false, reason: 'empty' })
    expect(await extract(bin, { maxBytes })).toEqual({ ok: false, reason: 'unsupported' })
  })

  it('un file sparito è unreadable', async () => {
    expect(await extract(join(dir, 'non-esiste.pdf'), { maxBytes })).toEqual({ ok: false, reason: 'unreadable' })
    expect(await extract(join(dir, 'non-esiste.txt'), { maxBytes })).toEqual({ ok: false, reason: 'unreadable' })
  })

  it('una pagina PDF che non si legge chiede l\'OCR e le altre tengono il testo', async () => {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const task = pdfjs.getDocument({ data: new Uint8Array(await readFile(fx('contratto.pdf'))) })
    const proto = Object.getPrototypeOf(await (await task.promise).getPage(1)) as { getTextContent: () => Promise<unknown> }
    await task.destroy()
    const original = proto.getTextContent
    const spy = vi.spyOn(proto, 'getTextContent').mockImplementation(function (this: { pageNumber: number }, ...args: never[]) {
      if (this.pageNumber === 2) return Promise.reject(new Error('pagina rotta'))
      return (original as (...a: never[]) => Promise<unknown>).apply(this, args)
    } as typeof original)
    try {
      const r = await extract(fx('contratto.pdf'), { maxBytes })
      expect(r.ok).toBe(true)
      if (!r.ok) return
      expect(r.ocrPages).toEqual([2])
      expect(r.pages[0].text).toContain(SENTENCE)
      expect(r.pages[1]).toEqual({ page: 2, text: '', ocr: true })
    } finally {
      spy.mockRestore()
    }
  })
})
