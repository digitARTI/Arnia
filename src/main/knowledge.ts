// Lettura dei documenti per il modulo Conoscenza. Solo dentro la cartella scelta dalla persona,
// senza seguire collegamenti; i limiti di dimensione sono applicati qui e riferiti a chi chiede.
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { extname, join, relative, sep } from 'node:path'
import { select, type Doc, type KnowledgeResult } from '../shared/knowledge'
import { decodeText, pageText, ToolError } from './tools'

export const MAX_DOC_BYTES = 1024 * 1024
export const MAX_DOCS = 2000
/** Quante cartelle leggere al massimo, e quanto in profondità. */
export const MAX_DIRS = 2000
export const MAX_DEPTH = 12
const MAX_TOTAL_CHARS = 20 * 1024 * 1024
const MAX_NAMES = 10

export async function knowledge(
  folder: string,
  args: { query?: unknown; mode?: unknown; maxChars?: unknown },
  signal?: AbortSignal,
  given: { docBytes: number; docs: number; dirs?: number; depth?: number } = { docBytes: MAX_DOC_BYTES, docs: MAX_DOCS },
): Promise<KnowledgeResult> {
  const limits = { dirs: MAX_DIRS, depth: MAX_DEPTH, ...given }
  let root: string
  try {
    root = await realpath(folder)
    if (!(await stat(root)).isDirectory()) throw new Error('not a folder')
  } catch {
    throw new ToolError('not-found', 'The folder of the documents no longer exists.')
  }
  const docs: Doc[] = []
  const tooLarge: string[] = []
  const notText: string[] = []
  let truncated = false
  let total = 0
  let dirs = 0
  // Raggiunto il numero massimo di documenti o di cartelle, la lettura si ferma del tutto: non si aprono altre cartelle.
  // Una cartella troppo in profondità invece si salta, e si prosegue con le altre.
  let stopped = false
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (stopped) return
    if (depth > limits.depth) {
      truncated = true
      return
    }
    if (dirs >= limits.dirs) {
      truncated = stopped = true
      return
    }
    dirs += 1
    const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (signal?.aborted || stopped) return
      const full = join(dir, entry.name)
      const name = relative(root, full).split(sep).join('/')
      // Le cartelle nascoste e quelle dei programmi non sono documenti. I collegamenti non si seguono.
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && entry.name !== 'node_modules') await walk(full, depth + 1)
      } else if (entry.isFile() && !entry.name.startsWith('.')) {
        if (docs.length + tooLarge.length + notText.length >= limits.docs || total >= MAX_TOTAL_CHARS) {
          truncated = stopped = true
          return
        }
        if ((await stat(full)).size > limits.docBytes) {
          tooLarge.push(name)
          continue
        }
        const raw = decodeText(await readFile(full))
        if (raw === null) {
          notText.push(name)
          continue
        }
        const text = /^\.html?$/i.test(extname(entry.name)) ? pageText(raw) : raw
        total += text.length
        docs.push({ name, text })
      }
    }
  }
  await walk(root, 0)
  const maxChars = typeof args.maxChars === 'number' && args.maxChars >= 200 ? Math.min(args.maxChars, 200_000) : 6000
  const chosen = select(docs, typeof args.query === 'string' ? args.query : '', args.mode === 'all' ? 'all' : 'search', maxChars)
  return {
    ...chosen,
    files: docs.length,
    // Dei documenti saltati si dicono i primi nomi e il numero.
    tooLarge: tooLarge.slice(0, MAX_NAMES),
    tooLargeCount: tooLarge.length,
    notText: notText.slice(0, MAX_NAMES),
    notTextCount: notText.length,
    truncated,
  }
}
