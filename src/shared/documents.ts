// Le regole pure dei documenti: brani su due livelli, domanda in italiano e fusione dei risultati.
// Niente Node né Electron: questo file è condiviso con la finestra.
import { passagesOf } from './knowledge'
import { STOPWORDS_IT } from './stopwords-it'

export interface PageText { page: number | null; text: string; ocr: boolean }
export interface ParentChunk { key: number; page: number | null; heading: string; text: string; ocr: boolean }
export interface ChildChunk { parent: number; text: string } // text include già l'intestazione

/**
 * Quanto può pesare un file per essere letto, per tipo: lo stesso limite per l'archivio dei Documenti, per read_file
 * e per l'automazione su cartella. Al modello arriva poi il testo, tagliato al limite del testo di chi lo passa.
 */
export const DOCUMENT_MAX_BYTES: Readonly<Record<'text' | 'pdf' | 'docx' | 'image', number>> = {
  text: 1024 * 1024,
  pdf: 200 * 1024 * 1024,
  docx: 50 * 1024 * 1024,
  image: 30 * 1024 * 1024,
}

/** Il tipo di un documento dal nome, se è un PDF, un Word o un'immagine (che si leggono con l'estrazione o l'OCR). */
export function documentKind(name: string): 'pdf' | 'docx' | 'image' | null {
  if (/\.pdf$/i.test(name)) return 'pdf'
  if (/\.docx$/i.test(name)) return 'docx'
  if (/\.(png|jpe?g|webp|tiff?|bmp|gif|heic|heif)$/i.test(name)) return 'image'
  return null
}

/** I primi `max` caratteri (unità UTF-16) di un testo, senza spezzare un carattere di due unità (😀). */
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text
  const end = max > 0 && /[\uD800-\uDBFF]/.test(text[max - 1]) ? max - 1 : max
  return text.slice(0, end)
}

export const E5 = { passage: (t: string) => `passage: ${t}`, query: (t: string) => `query: ${t}` }

const CHILD_CHARS = 1200
const OVERLAP = 150
const PARENT_CHARS = 4000
const RRF_K = 60

/** Una riga breve, senza punto finale, seguita da una riga vuota (o un titolo Markdown) è un titolo di sezione. */
function headingOf(block: string, hasNext: boolean): string | null {
  const trimmed = block.trim()
  const md = /^#{1,6}\s+(.+)$/.exec(trimmed)
  if (md && !trimmed.includes('\n')) return md[1].trim()
  if (hasNext && !trimmed.includes('\n') && trimmed.length <= 80 && !/[.!?;:,]$/.test(trimmed)) return trimmed
  return null
}

/** Divide una sezione in genitori di non più di `max` caratteri, restando sui confini dei paragrafi. */
function cutSection(blocks: string[], max: number): string[] {
  const out: string[] = []
  let current = ''
  const flush = () => {
    if (current) out.push(current)
    current = ''
  }
  for (const block of blocks) {
    for (let rest = block; rest; rest = rest.slice(max)) {
      const part = rest.slice(0, max)
      if (current && current.length + part.length + 2 > max) flush()
      current = current ? `${current}\n\n${part}` : part
    }
  }
  flush()
  return out
}

export function chunkDocument(
  name: string,
  pages: PageText[],
  opts: { childChars?: number; overlap?: number; parentChars?: number } = {},
): { parents: ParentChunk[]; children: ChildChunk[] } {
  const childChars = opts.childChars ?? CHILD_CHARS
  const overlap = opts.overlap ?? OVERLAP
  const parentChars = opts.parentChars ?? PARENT_CHARS
  const parents: ParentChunk[] = []
  const children: ChildChunk[] = []
  let heading = ''
  for (const page of pages) {
    const blocks = page.text.normalize('NFC').split(/\r?\n\s*\r?\n/).map((b) => b.trim()).filter(Boolean)
    const sections: { heading: string; blocks: string[] }[] = [{ heading, blocks: [] }]
    blocks.forEach((block, i) => {
      const title = headingOf(block, i < blocks.length - 1)
      if (title !== null) {
        heading = title
        sections.push({ heading, blocks: [] })
      } else sections[sections.length - 1].blocks.push(block)
    })
    for (const section of sections) {
      for (const text of cutSection(section.blocks, parentChars)) {
        const parent: ParentChunk = { key: parents.length, page: page.page, heading: section.heading, text, ocr: page.ocr }
        parents.push(parent)
        const header = section.heading ? `«${name}» — ${section.heading}\n` : `«${name}»\n`
        let previous = ''
        for (const piece of passagesOf(text, Math.max(1, childChars - overlap - 1))) {
          let tail = previous.slice(-overlap)
          const space = tail.search(/\s/)
          if (previous.length > overlap && space > 0) tail = tail.slice(space + 1)
          children.push({ parent: parent.key, text: header + (tail ? `${tail}\n` : '') + piece })
          previous = piece
        }
      }
    }
  }
  return { parents, children }
}

function words(question: string): string[] {
  return question.normalize('NFC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
}

function meaningful(question: string): string[] {
  return words(question).filter((w) => !STOPWORDS_IT.has(w))
}

const quote = (t: string) => `"${t.replace(/"/g, '""')}"`

/** La domanda diventa due ricerche FTS5 sicure: la frase intera e le parole che contano, in alternativa. */
export function ftsQueries(question: string): { phrase: string | null; any: string | null } {
  const terms = [...new Set(meaningful(question))]
  if (terms.length === 0) return { phrase: null, any: null }
  return { phrase: quote(words(question).join(' ')), any: terms.map(quote).join(' OR ') }
}

/** Quanto contano le parole rispetto al significato: 0.9 se la frase esatta trova qualcosa, da 0.75 a 0.25 altrimenti. */
export function keywordWeight(question: string, phraseHit: boolean): number {
  if (phraseHit) return 0.9
  const n = meaningful(question).length
  if (n <= 2) return 0.75
  if (n >= 8) return 0.25
  return 0.75 - ((n - 2) / 6) * 0.5
}

/** Fusione per posizione (Reciprocal Rank Fusion pesata). */
export function fuse(keyword: number[], semantic: number[], opts: { k?: number; keywordWeight: number }): number[] {
  const k = opts.k ?? RRF_K
  const w = opts.keywordWeight
  const score = new Map<number, number>()
  keyword.forEach((id, i) => score.set(id, (score.get(id) ?? 0) + w / (k + i + 1)))
  semantic.forEach((id, i) => score.set(id, (score.get(id) ?? 0) + (1 - w) / (k + i + 1)))
  return [...score.entries()].map(([id, s], order) => ({ id, s, order })).sort((a, b) => b.s - a.s || a.order - b.order).map((e) => e.id)
}
