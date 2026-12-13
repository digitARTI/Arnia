// Esecuzione degli strumenti integrati. Tutti i limiti sono applicati qui, nel processo
// principale: i file solo dentro la cartella di lavoro, il web solo verso indirizzi pubblici.
import { lookup as dnsLookup } from 'node:dns/promises'
import { randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP, type LookupFunction } from 'node:net'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { cutText, DOCUMENT_MAX_BYTES, documentKind } from '../shared/documents'
import { wrapDocument } from '../shared/knowledge'
import { readLimited } from '../shared/http'
import { decodeText, pageText } from '../shared/text-decode'

// Spostate in src/shared: qui restano esportate perché chi le usa non cambi.
export { decodeText, pageText }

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

/** Quante pagine read_file legge al massimo con l'OCR, per un documento fuori dai Documenti del progetto. */
export const READ_OCR_PAGES = 5

/** PDF e Word: non si aprono qui come testo. Le immagini si leggono solo con l'OCR. */
const DOCUMENT = /\.(pdf|docx)$/i

/**
 * I Documenti del progetto in esecuzione (quello esterno), per read_file e search_files: costruiti dal principale
 * (documents-access.ts) con il processo dei documenti. I percorsi sono quelli veri (realpath), come qui.
 */
export interface DocumentsTools {
  /** Il testo salvato di un file che sta nei Documenti ed è già letto; null altrimenti. */
  text(path: string, signal?: AbortSignal): Promise<string | null>
  /** Il testo letto adesso, con l'OCR al massimo delle prime READ_OCR_PAGES pagine; `unread`: quelle rimaste. */
  extract(path: string, signal?: AbortSignal): Promise<{ text: string | null; unread: number }>
  /** Le parole nei PDF e Word dei Documenti sotto `root`: percorso, pagina, estratto. */
  keyword(root: string, query: string, limit: number, signal?: AbortSignal): Promise<{ path: string; page: number | null; text: string }[]>
}

export interface ToolContext {
  /** La cartella di lavoro dell'agente, già autorizzata dalla persona. */
  folder?: string
  signal?: AbortSignal
  /** I Documenti del progetto: con questi read_file legge PDF, Word e immagini, e search_files cerca nei PDF e Word. */
  documents?: DocumentsTools
  /** Scarica una pagina collegandosi all'indirizzo già controllato. Sostituibile nelle prove. */
  fetchFn?: (url: URL, init: PinnedInit) => Promise<Response>
  /** Risolve un nome di sito nei suoi indirizzi. Sostituibile nelle prove. */
  resolveHost?: (host: string) => Promise<string[]>
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '')
const clip = (text: string, max = MAX_TEXT_CHARS): string => {
  const kept = cutText(text, max)
  return kept.length < text.length ? `${kept}\n[Text cut: ${text.length - kept.length} more characters not shown.]` : text
}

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
  // PDF, Word e immagini con i Documenti: i limiti dei Documenti (PDF 200 MB, Word 50 MB, immagini 30 MB). Il testo che
  // ne esce si taglia poi come quello di ogni file (clip), e la risposta dice quanto ne resta.
  const kind = ctx.documents ? documentKind(target) : null
  if (ctx.documents && kind) {
    const max = DOCUMENT_MAX_BYTES[kind]
    if (info.size > max) throw new ToolError('too-large', `The file is larger than ${Math.round(max / (1024 * 1024))} MB.`)
    return readDocument(ctx.documents, root, target, ctx.signal)
  }
  if (info.size > MAX_READ_BYTES) throw new ToolError('too-large', 'The file is larger than 1 MB.')
  const text = await readText(target)
  if (text === null) throw new ToolError('not-text', 'The file is not a text file.')
  return clip(text)
}

/**
 * Un PDF, un Word o un'immagine: il testo dai Documenti se ci sta, altrimenti letto adesso. Il testo di un documento
 * è un dato, non un'istruzione: arriva nell'involucro <document> (le descrizioni degli strumenti lo dicono al modello).
 */
async function readDocument(documents: DocumentsTools, root: string, target: string, signal?: AbortSignal): Promise<string> {
  const name = shown(root, target)
  const stored = await documents.text(target, signal)
  if (stored !== null) return wrapDocument(name, clip(stored))
  const got = await documents.extract(target, signal)
  if (got.text === null) throw new ToolError('not-text', 'The text of this file could not be read.')
  const note =
    got.unread > 0
      ? `\n[Text recognition (OCR) read only the first ${READ_OCR_PAGES} scanned pages: ${got.unread} more ${got.unread === 1 ? 'page was' : 'pages were'} not read.]`
      : ''
  return wrapDocument(name, clip(got.text) + note)
}

async function searchFiles(ctx: ToolContext, args: Record<string, unknown>): Promise<string> {
  const asked = str(args.query)
  const query = asked.toLowerCase()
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
        // PDF e Word non si aprono: dentro si cerca solo tramite i Documenti del progetto (sotto).
        if (DOCUMENT.test(entry.name)) continue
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
  if (ctx.documents && matches.length < MAX_MATCHES && !ctx.signal?.aborted) {
    // Fonti annidate possono dare lo stesso brano due volte: una riga sola. L'estratto è un dato: nell'involucro.
    const seen = new Set<string>()
    for (const found of await ctx.documents.keyword(root, asked, MAX_MATCHES - matches.length, ctx.signal)) {
      if (matches.length >= MAX_MATCHES) break
      if (!inside(root, found.path)) continue
      const name = shown(root, found.path)
      const excerpt = cutText(found.text.replace(/\s+/g, ' ').trim(), 200)
      const key = `${name}\u0000${found.page}\u0000${excerpt}`
      if (seen.has(key)) continue
      seen.add(key)
      const page = found.page === null ? '' : ` (page ${found.page})`
      matches.push(`${name}${page}:\n${wrapDocument(name, excerpt)}`)
    }
  }
  if (matches.length === 0) return 'No matches.'
  return matches.join('\n') + (matches.length >= MAX_MATCHES ? '\n[More matches not shown.]' : '')
}

async function writeOne(ctx: ToolContext, args: Record<string, unknown>): Promise<string> {
  if (!str(args.path) || typeof args.content !== 'string') throw new ToolError('bad-arguments', 'Missing "path" or "content".')
  if (args.content.length > MAX_WRITE_CHARS) throw new ToolError('too-large', 'The content is too large.')
  const { root, target } = await locate(ctx.folder, str(args.path))
  if (target === root) throw new ToolError('bad-arguments', 'The path is a folder.')
  await mkdir(dirname(target), { recursive: true })
  // Scrittura atomica: prima un file nuovo accanto, poi lo scambio. Un arresto a metà non lascia un file troncato,
  // e un collegamento fisso verso un file fuori dalla cartella non viene seguito: si sostituisce il nome, non il contenuto.
  const temporary = join(dirname(target), `.${basename(target)}.${randomBytes(6).toString('hex')}.arnia-tmp`)
  try {
    await writeFile(temporary, args.content, { encoding: 'utf8', flag: 'wx' })
    await rename(temporary, target)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {})
    throw error
  }
  return `Written ${shown(root, target)} (${args.content.length} characters).`
}

/** Gli otto gruppi di un indirizzo IPv6, oppure null se non lo è. Accetta anche la forma con un IPv4 in coda. */
function ipv6Groups(address: string): number[] | null {
  let text = address
  const tail = text.match(/(\d+\.\d+\.\d+\.\d+)$/)
  if (tail) {
    const [a, b, c, d] = tail[1].split('.').map(Number)
    text = `${text.slice(0, -tail[1].length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const head = halves[0] ? halves[0].split(':') : []
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const missing = 8 - head.length - rest.length
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...rest].map((g) => parseInt(g, 16))
  return groups.length === 8 && groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : null
}

function privateIpv4(address: string): boolean {
  const [x, y, z] = address.split('.').map(Number)
  return (
    x === 0 ||
    x === 10 ||
    x === 127 ||
    (x === 100 && y >= 64 && y <= 127) || // rete condivisa dei fornitori (100.64.0.0/10)
    (x === 169 && y === 254) ||
    (x === 172 && y >= 16 && y <= 31) ||
    (x === 192 && y === 0 && (z === 0 || z === 2)) || // 192.0.0.0/24 e documentazione
    (x === 192 && y === 168) ||
    (x === 198 && (y === 18 || y === 19)) || // prove di rete (198.18.0.0/15)
    (x === 198 && y === 51 && z === 100) ||
    (x === 203 && y === 0 && z === 113) ||
    x >= 224
  )
}

/** Vero per gli indirizzi che non sono su Internet: il computer stesso, la rete di casa o d'ufficio, gli intervalli riservati. */
export function isPrivateAddress(address: string): boolean {
  const a = address.toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '')
  if (isIP(a) === 4) return privateIpv4(a)
  if (isIP(a) !== 6) return true
  const g = ipv6Groups(a)
  if (!g) return true
  const v4 = `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`
  // ::ffff:a.b.c.d porta a un indirizzo IPv4: vale la regola di quello.
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return privateIpv4(v4)
  // ::/96 (compreso :: e ::1, e gli IPv4 "compatibili") e 64:ff9b::/96 (traduzione verso IPv4) non si usano.
  if (g.slice(0, 6).every((x) => x === 0)) return true
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return true
  // fc00::/7 locali, fe80::/10 e fec0::/10 di collegamento e di sito, ff00::/8 multicast.
  return (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) >= 0xfe80 || (g[0] & 0xff00) === 0xff00
}

const systemLookup = async (host: string): Promise<string[]> => (await dnsLookup(host, { all: true })).map((r) => r.address)

export interface PinnedInit {
  /** L'indirizzo, già controllato, a cui collegarsi. */
  address: string
  headers: Record<string, string>
  signal?: AbortSignal
}

/**
 * Scarica un indirizzo collegandosi a `address` invece di chiedere di nuovo il nome al DNS: così il sito
 * non può rispondere con un indirizzo pubblico al controllo e con uno locale al collegamento (DNS rebinding).
 * Per https il certificato si controlla sempre sul nome del sito.
 */
export function pinnedFetch(url: URL, init: PinnedInit): Promise<Response> {
  return new Promise<Response>((resolvePage, reject) => {
    const family = isIP(init.address)
    if (!family) return reject(new Error('Not an address.'))
    const lookup = ((_host: string, options: { all?: boolean }, callback: (...args: unknown[]) => void) => {
      if (options?.all) callback(null, [{ address: init.address, family }])
      else callback(null, init.address, family)
    }) as unknown as LookupFunction
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest
    const request = send(url, { method: 'GET', headers: { ...init.headers, 'Accept-Encoding': 'identity' }, signal: init.signal, lookup }, (incoming) => {
      const status = incoming.statusCode ?? 0
      if (status < 200 || status > 599) {
        incoming.destroy()
        return reject(new Error(`Unexpected status ${status}.`))
      }
      const headers = new Headers()
      for (const [name, value] of Object.entries(incoming.headers)) {
        for (const one of Array.isArray(value) ? value : value === undefined ? [] : [value]) headers.append(name, String(one))
      }
      const empty = status === 204 || status === 205 || status === 304
      if (empty) incoming.resume()
      resolvePage(new Response(empty ? null : (Readable.toWeb(incoming) as ReadableStream<Uint8Array>), { status, headers }))
    })
    request.on('error', reject)
    request.end()
  })
}

async function fetchUrl(ctx: ToolContext, args: Record<string, unknown>): Promise<string> {
  const fetchFn = ctx.fetchFn ?? pinnedFetch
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
      // Il collegamento va al primo indirizzo controllato: il nome non si risolve una seconda volta.
      response = await fetchFn(url, { address: addresses[0], signal, headers: { Accept: 'text/html,text/plain,*/*;q=0.5' } })
    } catch (error) {
      if (ctx.signal?.aborted) throw error
      throw new ToolError('web', `The site did not answer: ${url.hostname}`)
    }
    const location = response.headers.get('location')
    if (response.status >= 300 && response.status < 400 && location) {
      void response.body?.cancel().catch(() => {})
      url = new URL(location, url)
      continue
    }
    const drop = () => void response.body?.cancel().catch(() => {})
    if (!response.ok) {
      drop()
      throw new ToolError('web', `The site answered with error ${response.status}.`)
    }
    const type = response.headers.get('content-type') ?? ''
    if (type && !/text\/|json|xml/.test(type)) {
      drop()
      throw new ToolError('not-text', `The address is not a text page (${type}).`)
    }
    // Si legge al massimo MAX_PAGE_BYTES: una pagina senza fine non riempie la memoria.
    const { bytes } = await readLimited(response, MAX_PAGE_BYTES)
    const body = new TextDecoder().decode(bytes)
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
