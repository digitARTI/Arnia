// Il testo di un documento, pagina per pagina. Gira nel processo dei documenti: niente Electron, niente SQLite.
import { readFile, stat } from 'node:fs/promises'
import { extname } from 'node:path'
import type { PageText } from '../shared/documents'
import { decodeText, pageText } from '../shared/text-decode'

export type Skip = 'too-large' | 'unsupported' | 'protected' | 'damaged' | 'empty' | 'unreadable'
export type Extracted = { ok: true; pages: PageText[]; ocrPages: number[] } | { ok: false; reason: Skip }
type Kind = 'text' | 'html' | 'pdf' | 'docx' | 'image'

/** Una pagina con meno caratteri di così è considerata una scansione: il testo lo darà l'OCR. */
const MIN_PAGE_CHARS = 20

const TEXT = new Set(['.txt', '.md', '.markdown', '.csv', '.tsv', '.json', '.log', '.xml', '.yml', '.yaml', '.ini', '.srt'])
/** Le immagini si leggono con l'OCR del sistema; HEIC e HEIF sono le foto del telefono (Mac: ImageIO; Windows: l'estensione HEIF). */
const IMAGE = new Set(['.png', '.jpg', '.jpeg', '.webp', '.tif', '.tiff', '.bmp', '.gif', '.heic', '.heif'])

export function kindOf(name: string): Kind | null {
  const ext = extname(name).toLowerCase()
  if (TEXT.has(ext)) return 'text'
  if (ext === '.html' || ext === '.htm') return 'html'
  if (ext === '.pdf') return 'pdf'
  if (ext === '.docx') return 'docx'
  if (IMAGE.has(ext)) return 'image'
  return null
}

const fail = (reason: Skip): Extracted => ({ ok: false, reason })
const plain = (text: string): Extracted =>
  text.trim() ? { ok: true, pages: [{ page: null, text, ocr: false }], ocrPages: [] } : fail('empty')

/**
 * pdf.js in Node lavora con un «worker finto» nello stesso processo, che importa `./pdf.worker.mjs` accanto a sé.
 * Nel bundle (out/main/chunks, anche dentro l'asar) quel file non c'è e ogni PDF risultava `damaged`: il gestore
 * del worker si importa qui, così il bundle lo contiene, e pdf.js lo trova in `globalThis.pdfjsWorker`.
 */
async function loadPdfjs() {
  const scope = globalThis as { pdfjsWorker?: unknown }
  scope.pdfjsWorker ??= await import('pdfjs-dist/legacy/build/pdf.worker.mjs')
  return import('pdfjs-dist/legacy/build/pdf.mjs')
}

/**
 * Le opzioni di pdfjs: i PDF vengono da chiunque, quindi niente codice compilato dal file (`isEvalSupported`, difesa in
 * più oltre alla correzione della CVE dei FontMatrix) e niente caratteri del sistema.
 */
export const PDF_OPTIONS = {
  isEvalSupported: false,
  useSystemFonts: false,
  disableFontFace: true,
  fontExtraProperties: false,
  verbosity: 0,
} as const

async function readPdf(path: string): Promise<Extracted> {
  const pdfjs = await loadPdfjs()
  let task: ReturnType<typeof pdfjs.getDocument> | undefined
  try {
    const buf = await readFile(path)
    const data = new Uint8Array(buf.buffer, buf.byteOffset, buf.length)
    task = pdfjs.getDocument({ data, ...PDF_OPTIONS })
    const doc = await task.promise
    const pages: PageText[] = []
    const ocrPages: number[] = []
    for (let n = 1; n <= doc.numPages; n++) {
      let text = ''
      try {
        const page = await doc.getPage(n)
        const content = await page.getTextContent()
        for (const item of content.items) {
          if (!('str' in item)) continue
          text += item.str
          text += item.hasEOL ? '\n' : ''
        }
        page.cleanup()
      } catch {
        // Una pagina che non si legge si tratta come una scansione: le altre restano.
        text = ''
      }
      text = text.trim()
      const scanned = text.length < MIN_PAGE_CHARS
      if (scanned) ocrPages.push(n)
      pages.push({ page: n, text: scanned ? '' : text, ocr: scanned })
    }
    return pages.length ? { ok: true, pages, ocrPages } : fail('empty')
  } catch (error) {
    return fail((error as { name?: string })?.name === 'PasswordException' ? 'protected' : 'damaged')
  } finally {
    await task?.destroy().catch(() => undefined)
  }
}

async function readDocx(path: string): Promise<Extracted> {
  try {
    const mammoth = (await import('mammoth')).default
    const { value } = await mammoth.extractRawText({ path })
    return plain(value)
  } catch {
    return fail('damaged')
  }
}

async function extractUnsafe(path: string, opts: { maxBytes: Record<'text' | 'pdf' | 'docx' | 'image', number> }): Promise<Extracted> {
  const kind = kindOf(path)
  if (!kind) return fail('unsupported')
  if ((await stat(path)).size > opts.maxBytes[kind === 'html' ? 'text' : kind]) return fail('too-large')
  switch (kind) {
    case 'text':
    case 'html': {
      const raw = decodeText(await readFile(path))
      if (raw === null) return fail('unsupported')
      return plain(kind === 'html' ? pageText(raw) : raw)
    }
    case 'pdf':
      return readPdf(path)
    case 'docx':
      return readDocx(path)
    case 'image':
      return { ok: true, pages: [{ page: null, text: '', ocr: true }], ocrPages: [1] }
  }
}

/** Non rifiuta mai: un file sparito o illeggibile (ENOENT, EACCES, EPERM, EBUSY…) è `unreadable`. */
export async function extract(path: string, opts: { maxBytes: Record<'text' | 'pdf' | 'docx' | 'image', number> }): Promise<Extracted> {
  try {
    return await extractUnsafe(path, opts)
  } catch {
    return fail('unreadable')
  }
}
