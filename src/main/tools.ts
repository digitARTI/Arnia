// Esecuzione degli strumenti integrati. Tutti i limiti sono applicati qui, nel processo
// principale: i file solo dentro la cartella di lavoro, il web solo verso indirizzi pubblici.
import { lookup as dnsLookup } from 'node:dns/promises'
import { mkdir, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { isIP } from 'node:net'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

const MAX_READ_BYTES = 1024 * 1024
const MAX_TEXT_CHARS = 30_000
const MAX_WRITE_CHARS = 1_000_000
const MAX_ENTRIES = 200
const MAX_SEARCH_FILES = 2000
const MAX_MATCHES = 30
const MAX_PAGE_BYTES = 2 * 1024 * 1024
const SKIPPED = new Set(['node_modules', '.git'])

export class ToolError extends Error {
  constructor(
    public code: 'bad-arguments' | 'outside-folder' | 'not-found' | 'too-large' | 'not-text' | 'blocked-address' | 'web' | 'unknown-tool',
    message: string,
  ) {
    super(message)
  }
}

export interface ToolContext {
  /** La cartella di lavoro dell'agente, già autorizzata dalla persona. */
  folder?: string
  signal?: AbortSignal
  fetchFn?: typeof fetch
  /** Risolve un nome di sito nei suoi indirizzi. Sostituibile nelle prove. */
  resolveHost?: (host: string) => Promise<string[]>
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '')
const clip = (text: string, max = MAX_TEXT_CHARS): string =>
  text.length > max ? `${text.slice(0, max)}\n[Text cut: ${text.length - max} more characters not shown.]` : text

const inside = (root: string, target: string): boolean => {
  const rel = relative(root, target)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** Il percorso reale dentro la cartella di lavoro; rifiuta ciò che ne esce, anche tramite collegamenti. */
async function locate(folder: string | undefined, path: string): Promise<{ root: string; target: string }> {
  if (!folder) throw new ToolError('outside-folder', 'No working folder is set.')
  const root = await realpath(folder)
  const target = resolve(root, path || '.')
  if (!inside(root, target)) throw new ToolError('outside-folder', 'The path is outside the working folder.')
  // Il tratto di percorso che esiste già non deve portare fuori tramite un collegamento.
  let existing = target
  for (;;) {
    try {
      existing = await realpath(existing)
      break
    } catch {
      const parent = dirname(existing)
      if (parent === existing) break
      existing = parent
    }
  }
  if (!inside(root, existing)) throw new ToolError('outside-folder', 'The path is outside the working folder.')
  return { root, target }
}

const shown = (root: string, target: string): string => relative(root, target).split(sep).join('/') || '.'

async function listFiles(ctx: ToolContext, args: Record<string, unknown>): Promise<string> {
  const { root, target } = await locate(ctx.folder, str(args.path))
  let entries
  try {
    entries = await readdir(target, { withFileTypes: true })
  } catch {
    throw new ToolError('not-found', `Folder not found: ${shown(root, target)}`)
  }
  const names = entries
    .filter((e) => e.isDirectory() || e.isFile())
    .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
    .sort((a, b) => a.localeCompare(b))
  if (names.length === 0) return 'The folder is empty.'
  const more = names.length > MAX_ENTRIES ? `\n[${names.length - MAX_ENTRIES} more entries not shown.]` : ''
  return names.slice(0, MAX_ENTRIES).join('\n') + more
}

/**
 * Il testo di un file, o null se non è un file di testo. Riconosce UTF-8, UTF-16 con il segno iniziale
 * (il "Unicode" del Blocco note) e, per i file più vecchi di Windows, la codifica occidentale.
 */
export function decodeText(buffer: Buffer): string | null {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer)
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) return new TextDecoder('utf-16be').decode(buffer)
  if (buffer.includes(0)) return null
  try {
    // Senza il segno iniziale che alcuni programmi di Windows mettono in testa ai file.
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    return new TextDecoder('windows-1252').decode(buffer)
  }
}

async function readText(path: string): Promise<string | null> {
  return decodeText(await readFile(path))
}

async function readOne(ctx: ToolContext, args: Record<string, unknown>): Promise<string> {
  if (!str(args.path)) throw new ToolError('bad-arguments', 'Missing "path".')
  const { root, target } = await locate(ctx.folder, str(args.path))
  let info
  try {
    info = await stat(target)
  } catch {
    throw new ToolError('not-found', `File not found: ${shown(root, target)}`)
  }
  if (!info.isFile()) throw new ToolError('not-found', `Not a file: ${shown(root, target)}`)
  if (info.size > MAX_READ_BYTES) throw new ToolError('too-large', 'The file is larger than 1 MB.')
  const text = await readText(target)
  if (text === null) throw new ToolError('not-text', 'The file is not a text file.')
  return clip(text)
}

async function searchFiles(ctx: ToolContext, args: Record<string, unknown>): Promise<string> {
  const query = str(args.query).toLowerCase()
  if (!query) throw new ToolError('bad-arguments', 'Missing "query".')
  const { root } = await locate(ctx.folder, '')
  const matches: string[] = []
  let files = 0
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (matches.length >= MAX_MATCHES || files >= MAX_SEARCH_FILES || ctx.signal?.aborted) return
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (!SKIPPED.has(entry.name)) await walk(full)
      } else if (entry.isFile()) {
        files += 1
        if ((await stat(full)).size > MAX_READ_BYTES) continue
        const text = await readText(full).catch(() => null)
        if (text === null) continue
        text.split(/\r?\n/).forEach((line, index) => {
          if (matches.length < MAX_MATCHES && line.toLowerCase().includes(query)) {
            matches.push(`${shown(root, full)}:${index + 1}: ${line.trim().slice(0, 200)}`)
          }
        })
      }
    }
  }
  await walk(root)
  if (matches.length === 0) return 'No matches.'
  return matches.join('\n') + (matches.length >= MAX_MATCHES ? '\n[More matches not shown.]' : '')
}

async function writeOne(ctx: ToolContext, args: Record<string, unknown>): Promise<string> {
  if (!str(args.path) || typeof args.content !== 'string') throw new ToolError('bad-arguments', 'Missing "path" or "content".')
  if (args.content.length > MAX_WRITE_CHARS) throw new ToolError('too-large', 'The content is too large.')
  const { root, target } = await locate(ctx.folder, str(args.path))
  if (target === root) throw new ToolError('bad-arguments', 'The path is a folder.')
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, args.content, 'utf8')
  return `Written ${shown(root, target)} (${args.content.length} characters).`
}

/** Vero per gli indirizzi che non sono su Internet: il computer stesso e la rete di casa o d'ufficio. */
export function isPrivateAddress(address: string): boolean {
  const a = address.toLowerCase().replace(/^\[|\]$/g, '')
  if (isIP(a) === 4) {
    const [x, y] = a.split('.').map(Number)
    return x === 0 || x === 10 || x === 127 || (x === 169 && y === 254) || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || x >= 224
  }
  if (isIP(a) === 6) {
    if (a.startsWith('::ffff:')) return isPrivateAddress(a.slice(7))
    return a === '::' || a === '::1' || a.startsWith('fc') || a.startsWith('fd') || /^fe[89ab]/.test(a)
  }
  return true
}

const systemLookup = async (host: string): Promise<string[]> => (await dnsLookup(host, { all: true })).map((r) => r.address)

const BLOCK = /<(script|style|noscript|svg|head)\b/gi

/** Toglie i blocchi di codice (script, stili…) fino alla loro chiusura. Un blocco mai chiuso resta: lo toglie poi il passo dei tag. */
function withoutBlocks(html: string): string {
  const lower = html.toLowerCase()
  const unclosed = new Set<string>()
  let out = ''
  let last = 0
  BLOCK.lastIndex = 0
  for (let match = BLOCK.exec(html); match; match = BLOCK.exec(html)) {
    const name = match[1].toLowerCase()
    if (unclosed.has(name)) continue
    const close = lower.indexOf(`</${name}>`, BLOCK.lastIndex)
    // Se manca la chiusura qui, manca anche per ogni apertura che segue: non si cerca più.
    if (close === -1) {
      unclosed.add(name)
      continue
    }
    out += `${html.slice(last, match.index)} `
    last = close + name.length + 3
    BLOCK.lastIndex = last
  }
  return out + html.slice(last)
}

/** Sostituisce con uno spazio ogni tratto da `open` a `close`. Un tratto aperto e mai chiuso resta com'è. */
function withoutSpans(text: string, open: string, close: string, minInside = 0): string {
  let out = ''
  let last = 0
  for (let start = text.indexOf(open); start !== -1; ) {
    const end = text.indexOf(close, start + open.length)
    if (end === -1) break
    if (end - start - open.length < minInside) {
      start = text.indexOf(open, start + 1)
      continue
    }
    out += `${text.slice(last, start)} `
    last = end + close.length
    start = text.indexOf(open, last)
  }
  return out + text.slice(last)
}

/**
 * Toglie i tag di una pagina e lascia il testo. Lavora in tempo lineare anche con tag non chiusi:
 * una pagina costruita apposta non deve poter bloccare il programma.
 */
export function pageText(html: string): string {
  const parts = withoutSpans(withoutBlocks(html), '<!--', '-->').replace(/<\/(p|div|li|h[1-6]|tr|section|article)>|<br\s*\/?>/gi, '\n')
  return withoutSpans(parts, '<', '>', 1)
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

async function fetchUrl(ctx: ToolContext, args: Record<string, unknown>): Promise<string> {
  const fetchFn = ctx.fetchFn ?? fetch
  const resolveHost = ctx.resolveHost ?? systemLookup
  let url: URL
  try {
    url = new URL(str(args.url))
  } catch {
    throw new ToolError('bad-arguments', 'Not a valid address.')
  }
  const timeout = AbortSignal.timeout(20_000)
  const signal = ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout
  // I rinvii si seguono a mano: ogni indirizzo viene controllato prima di contattarlo.
  for (let hop = 0; hop < 5; hop++) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new ToolError('blocked-address', 'Only web addresses are allowed.')
    const host = url.hostname.replace(/^\[|\]$/g, '')
    let addresses: string[]
    try {
      addresses = isIP(host) ? [host] : await resolveHost(host)
    } catch {
      throw new ToolError('web', `Site not found: ${url.hostname}`)
    }
    if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
      throw new ToolError('blocked-address', 'Addresses on this computer or on the local network are not allowed.')
    }
    let response: Response
    try {
      response = await fetchFn(url, { redirect: 'manual', signal, headers: { Accept: 'text/html,text/plain,*/*;q=0.5' } })
    } catch (error) {
      if (ctx.signal?.aborted) throw error
      throw new ToolError('web', `The site did not answer: ${url.hostname}`)
    }
    const location = response.headers.get('location')
    if (response.status >= 300 && response.status < 400 && location) {
      url = new URL(location, url)
      continue
    }
    if (!response.ok) throw new ToolError('web', `The site answered with error ${response.status}.`)
    const type = response.headers.get('content-type') ?? ''
    if (type && !/text\/|json|xml/.test(type)) throw new ToolError('not-text', `The address is not a text page (${type}).`)
    const bytes = new Uint8Array(await response.arrayBuffer())
    const body = new TextDecoder().decode(bytes.subarray(0, MAX_PAGE_BYTES))
    return clip(/html/.test(type) || /^\s*<(!doctype|html)/i.test(body) ? pageText(body) : body, 20_000) || 'The page has no text.'
  }
  throw new ToolError('web', 'Too many redirects.')
}

export async function runTool(name: string, args: Record<string, unknown>, ctx: ToolContext): Promise<string> {
  if (name === 'list_files') return listFiles(ctx, args)
  if (name === 'read_file') return readOne(ctx, args)
  if (name === 'search_files') return searchFiles(ctx, args)
  if (name === 'write_file') return writeOne(ctx, args)
  if (name === 'fetch_url') return fetchUrl(ctx, args)
  throw new ToolError('unknown-tool', `Unknown tool: ${name}`)
}
