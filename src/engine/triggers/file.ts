// Innesco "Su cartella" (docs/tappa-3.md, 5.2), pacchetto C. Resoconto e collegamenti in docs/tappa-3-C.md.
//
// 1. `fs.watch` ricorsivo (FSEvents sul Mac, ReadDirectoryChangesW su Windows) dice solo che qualcosa è cambiato.
// 2. Per ogni percorso: una breve attesa, poi `lstat` ogni secondo finché dimensione e data restano uguali per 2 s.
//    Un file scritto a metà quindi non parte. Dopo 10 minuti di cambiamenti si annota, e si continua ad aspettare.
// 3. Si ignorano nascosti, file di sistema, temporanei, collegamenti simbolici e cartelle; poi il filtro dei tipi.
// 4. Chiave `file:<percorso relativo>|<dimensione>|<data>|<sha256>` in `trigger_seen`: lo stesso file non parte due volte,
//    neanche dopo un riavvio. `seen` la controlla soltanto; la registra il distributore con l'esecuzione (`dedupKey`),
//    nella stessa transazione, così un arresto tra il controllo e la partenza non perde il file.
// 5. Le scritture dell'automazione stessa (percorso e impronta dal diario degli effetti) non la fanno ripartire.
// 6. A ogni avvio, e con `rescan()` dopo il risveglio, si confronta la cartella con l'elenco di base in
//    `trigger_entries` (una riga per file, scritta solo quando cambia): i file arrivati con Arnia spenta seguono la regola delle esecuzioni saltate, uno per file.
// 7. Al massimo 30 file al minuto: gli altri aspettano in fila, e nessuno si perde.
//
// Il contenuto del file è un dato non fidato: arriva nell'involucro `<file>` di `wrapUntrusted` (docs/tappa-3-S.md).
// Di un PDF o di un Word il testo lo estrae il processo dei documenti (`ctx.documentText`, cioè document.text verso il
// principale); se non si legge, il campo `testo` lo dice, sempre dentro l'involucro.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, lstatSync, watch, type FSWatcher, type Stats } from 'node:fs'
import { lstat, readdir, readFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, normalize, sep } from 'node:path'
import { z } from 'zod'
import type { Lang } from '../../shared/modules'
import { cutText, DOCUMENT_MAX_BYTES, documentKind } from '../../shared/documents'
import { wrapUntrusted } from '../../shared/policy'
import type { AutomationDef, Trigger, TriggerContext, TriggerFactory } from './types'

const DEBOUNCE_MS = 500
const SAMPLE_MS = 1000
const STABLE_MS = 2000
const PATIENCE_MS = 10 * 60_000
const HASH_MAX = 50 * 1024 * 1024
const TEXT_MAX = 1024 * 1024
const BURST = 30
const BURST_MS = 60_000
/** Quanti file al massimo nell'elenco di base: oltre, i più lontani non si guardano all'avvio. */
const MAX_FILES = 20_000
/**
 * PDF e Word: il testo lo estrae il processo dei documenti (`ctx.documentText`), per file fino ai limiti dei Documenti
 * (PDF 200 MB, Word 50 MB). Il testo arriva già tagliato a TEXT_MAX caratteri, e il campo dice quanto ne resta.
 */
const DOCUMENT = /\.(pdf|docx)$/i

// ——— La configurazione (automations.trigger_json) ———

export const FILE_TYPES = ['all', 'documents', 'images', 'text', 'extensions'] as const
export type FileTypes = (typeof FILE_TYPES)[number]

export interface FileConfig {
  /** Cartella assoluta, autorizzata per il progetto con la finestra di sistema. */
  folder: string
  recursive: boolean
  /** "arriva un file nuovo" oppure "arriva o cambia un file". */
  when: 'new' | 'new-or-changed'
  types: FileTypes
  /** Solo con `types: 'extensions'`: minuscole, senza punto. */
  extensions: string[]
  /** Al primo avvio: ignora i file già presenti, oppure considera anche quelli. */
  existing: 'ignore' | 'include'
}

const GROUPS: Record<Exclude<FileTypes, 'all' | 'extensions'>, ReadonlySet<string>> = {
  documents: new Set(['pdf', 'doc', 'docx', 'odt', 'rtf', 'txt', 'md', 'pages', 'xls', 'xlsx', 'ods', 'csv', 'numbers', 'ppt', 'pptx', 'odp', 'key', 'epub']),
  images: new Set(['jpg', 'jpeg', 'png', 'gif', 'heic', 'heif', 'webp', 'tif', 'tiff', 'bmp', 'svg']),
  text: new Set(['txt', 'md', 'csv', 'tsv', 'json', 'xml', 'html', 'htm', 'log', 'yaml', 'yml', 'ini', 'rtf']),
}

/** "PDF", ".pdf", " pdf " diventano "pdf". */
export const normalizeExtension = (text: string) => text.trim().replace(/^\.+/, '').toLowerCase()
const EXTENSION = /^[a-z0-9]{1,16}$/

const Schema = z
  .strictObject({
    folder: z.string().min(1).max(4096).refine((p) => isAbsolute(p)),
    recursive: z.boolean(),
    when: z.enum(['new', 'new-or-changed']),
    types: z.enum(FILE_TYPES),
    extensions: z.array(z.string().max(32)).max(50),
    existing: z.enum(['ignore', 'include']),
  })
  .transform((c) => ({ ...c, extensions: [...new Set(c.extensions.map(normalizeExtension).filter(Boolean))] }))
  .refine((c) => c.extensions.every((e) => EXTENSION.test(e)))
  .refine((c) => c.types !== 'extensions' || c.extensions.length > 0)

export function parseFileConfig(value: unknown): FileConfig | null {
  const parsed = Schema.safeParse(value)
  return parsed.success ? parsed.data : null
}

const SYSTEM = new Set(['.ds_store', 'thumbs.db', 'desktop.ini', 'ehthumbs.db', 'icon\r'])
const TEMPORARY = new Set(['.tmp', '.temp', '.part', '.partial', '.crdownload', '.download', '.swp', '.lock'])

/** Vero per i nomi da non guardare mai: nascosti, di sistema, temporanei. */
export function ignoredName(name: string): boolean {
  const lower = name.toLowerCase()
  return name.startsWith('.') || name.startsWith('~$') || SYSTEM.has(lower) || TEMPORARY.has(extname(lower))
}

/**
 * Gli attributi "nascosto" e "di sistema" di Windows nell'uscita di `attrib <percorso>`: le lettere stanno prima del
 * percorso (per esempio `A  SH        C:\\Dati\\x.txt`). Senza percorso riconoscibile (un errore), non nascosto.
 */
export function attribHidden(output: string, path: string): boolean {
  for (const line of output.split(/\r?\n/)) {
    const at = line.toLowerCase().indexOf(path.toLowerCase())
    if (at <= 0) continue
    // Prima del percorso solo lettere di attributi e spazi: un messaggio d'errore ("File non trovato - …") non vale.
    const flags = line.slice(0, at).toUpperCase()
    return /^[ARSHIOXVPULB ]+$/.test(flags) && /[HS]/.test(flags)
  }
  return false
}
/** Su Windows: vero se il file o la cartella ha l'attributo nascosto o di sistema. Altrove sempre falso. */
export function windowsHidden(path: string): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false)
  return new Promise((done) => {
    execFile('attrib', [path], { windowsHide: true, timeout: 10_000 }, (error, stdout) => done(!error && attribHidden(String(stdout), path)))
  })
}

/** Un percorso relativo da ignorare: basta una parte nascosta (".git/config"). */
const ignoredPath = (rel: string) => rel.split(sep).some((part, i, all) => (i === all.length - 1 ? ignoredName(part) : part.startsWith('.')))

function wanted(config: FileConfig, rel: string): boolean {
  if (config.types === 'all') return true
  const ext = normalizeExtension(extname(rel))
  if (!ext) return false
  return config.types === 'extensions' ? config.extensions.includes(ext) : GROUPS[config.types].has(ext)
}

// Il rischio di ciclo (una cartella di lavoro che si sovrappone a quella osservata) sta in src/shared/cycle.ts:
// lo usano la finestra dell'attivazione nel principale e automations.list nel motore.

// ——— L'innesco ———

/** Che cosa il motore scrive nella cronologia, oltre alle esecuzioni. */
export type FileNote = { kind: 'skipped'; count: number; text: string } | { kind: 'unstable'; path: string; text: string }

export interface FileOptions {
  /** La lingua dei campi `evento` e `recuperata` e delle note. */
  lang?: () => Lang
  /** Una riga per la cronologia: file saltati all'avvio, file che non smette di cambiare. La scrive il motore. */
  note?: (automation: AutomationDef, note: FileNote) => void
  /**
   * Vero se il file con questo percorso assoluto e questa impronta l'ha scritto o spostato Arnia nelle ultime 24 ore
   * (`effects.verify_json`). Così l'automazione non riparte per colpa di sé stessa.
   */
  ownWrite?: (path: string, sha256: string) => boolean
  /** Solo per le prove: al posto di `fs.watch`. */
  watch?: typeof watch
  /**
   * Vero se un file o una cartella è nascosto o di sistema per Windows (attributi, non il punto iniziale). Quello vero
   * (`windowsHidden`) chiede ad `attrib`, una volta per file candidato; finto nelle prove.
   */
  hidden?: (path: string) => Promise<boolean>
}

export interface FileTrigger extends Trigger {
  /** Confronta di nuovo la cartella con l'elenco di base: al risveglio dalla sospensione. */
  rescan(): Promise<void>
  /** I percorsi relativi che si stanno aspettando (prove e diagnosi). */
  tracking(): string[]
  /** Si risolve quando le letture in corso sono finite (prove). */
  settle(): Promise<void>
}

/** Dimensione e data di modifica. */
type Sig = [number, number]
/** Quanto dopo il sì l'innesco considera ancora "appena attivata" l'automazione (vedi start). */
const JUST_ACTIVATED_MS = 60_000
const sigOf = (st: Stats): Sig => [st.size, Math.round(st.mtimeMs)]
const sameSig = (a: Sig | undefined | null, b: Sig) => !!a && a[0] === b[0] && a[1] === b[1]

/**
 * Lo stato in `trigger_state`: solo la cartella e "anche nelle sottocartelle" (se cambiano, l'elenco di base riparte
 * da capo). L'elenco di base sta in `trigger_entries`, una riga per file (`ctx.entries`): un file cambiato scrive una
 * riga, non tutto l'elenco. La versione 1 aveva l'elenco qui dentro: si sposta alla prima lettura.
 */
interface State {
  v: 2
  scope: string
}

function readState(value: unknown): { scope: string; legacy: Map<string, Sig> | null } | null {
  if (!value || typeof value !== 'object') return null
  const s = value as { v?: unknown; scope?: unknown; files?: unknown }
  if (typeof s.scope !== 'string') return null
  if (s.v === 2) return { scope: s.scope, legacy: null }
  if (s.v !== 1 || !s.files || typeof s.files !== 'object') return null
  const legacy = new Map<string, Sig>()
  for (const [rel, sig] of Object.entries(s.files as Record<string, unknown>))
    if (Array.isArray(sig) && sig.length === 2 && sig.every((n) => typeof n === 'number')) legacy.set(rel, [sig[0], sig[1]])
  return { scope: s.scope, legacy }
}

const encodeSig = (sig: Sig) => `${sig[0]}:${sig[1]}`
function decodeSig(value: string): Sig | null {
  const [size, mtime] = value.split(':').map(Number)
  return Number.isFinite(size) && Number.isFinite(mtime) ? [size, mtime] : null
}

interface Watched {
  rel: string
  last: Sig | null
  since: number
  first: number
  recovered: boolean
  noted: boolean
  timer: unknown
  busy: boolean
}

interface Ready {
  rel: string
  sig: Sig
  key: string
  event: 'new' | 'changed'
  recovered: boolean
}

const TEXTS = {
  it: {
    invalid: 'La configurazione della cartella non è valida. Riaprila e salvala di nuovo.',
    missing: (folder: string) => `Non trovo più la cartella ${folder}. Ricollegala, o scegline un'altra.`,
    permission: (folder: string) =>
      process.platform === 'darwin'
        ? `Arnia non ha il permesso di leggere ${folder}. Puoi darlo in Impostazioni di Sistema › Privacy e sicurezza › File e cartelle.`
        : `Arnia non ha il permesso di leggere ${folder}. Se è attivo l'Accesso controllato alle cartelle di Microsoft Defender, consenti Arnia.`,
    skipped: (n: number) => (n === 1 ? 'Saltato 1 file arrivato mentre Arnia era spenta.' : `Saltati ${n} file arrivati mentre Arnia era spenta.`),
    unstable: (name: string) => `Il file ${name} continua a cambiare da 10 minuti: aspetto che si fermi.`,
    unreadable: 'Il testo di questo documento non si è potuto leggere.',
    cut: (n: number) => `[Testo tagliato: altri ${n} caratteri non mostrati.]`,
    new: 'nuovo',
    changed: 'cambiato',
    yes: 'sì',
    no: 'no',
  },
  en: {
    invalid: 'The folder settings are not valid. Open them and save again.',
    missing: (folder: string) => `I can no longer find the folder ${folder}. Reconnect it, or choose another one.`,
    permission: (folder: string) =>
      process.platform === 'darwin'
        ? `Arnia isn't allowed to read ${folder}. You can allow it in System Settings › Privacy & Security › Files and Folders.`
        : `Arnia isn't allowed to read ${folder}. If Microsoft Defender Controlled folder access is on, allow Arnia.`,
    skipped: (n: number) => (n === 1 ? 'Skipped 1 file that arrived while Arnia was off.' : `Skipped ${n} files that arrived while Arnia was off.`),
    unstable: (name: string) => `${name} has kept changing for 10 minutes: waiting for it to settle.`,
    unreadable: 'The text of this document could not be read.',
    cut: (n: number) => `[Text cut: ${n} more characters not shown.]`,
    new: 'new',
    changed: 'changed',
    yes: 'yes',
    no: 'no',
  },
} as const

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code
const denied = (error: unknown) => codeOf(error) === 'EPERM' || codeOf(error) === 'EACCES'

function hashFile(path: string): Promise<string> {
  return new Promise((done, failed) => {
    const hash = createHash('sha256')
    createReadStream(path)
      .on('error', failed)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => done(hash.digest('hex')))
  })
}

/**
 * Il testo di un file, o null se non è testo: UTF-8, UTF-16 con il segno iniziale, altrimenti la codifica
 * occidentale dei file vecchi di Windows. La stessa regola di `decodeText` in src/main/tools.ts, che il motore
 * non importa.
 */
function decodeText(buffer: Buffer): string | null {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer)
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) return new TextDecoder('utf-16be').decode(buffer)
  if (buffer.includes(0)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    return new TextDecoder('windows-1252').decode(buffer)
  }
}

/** I file di una cartella (e delle sottocartelle), senza seguire i collegamenti e senza i nomi da ignorare. */
async function walk(root: string, from: string, recursive: boolean, out: Map<string, Sig>): Promise<void> {
  let entries
  try {
    entries = await readdir(join(root, from), { withFileTypes: true })
  } catch (error) {
    if (from === '') throw error
    return
  }
  for (const entry of entries) {
    if (out.size >= MAX_FILES) return
    const rel = from ? join(from, entry.name) : entry.name
    if (entry.isSymbolicLink()) continue
    if (entry.isDirectory()) {
      if (recursive && !entry.name.startsWith('.')) await walk(root, rel, recursive, out)
      continue
    }
    if (!entry.isFile() || ignoredName(entry.name)) continue
    try {
      const st = await lstat(join(root, rel))
      if (st.isFile()) out.set(rel, sigOf(st))
    } catch {
      // Sparito nel frattempo.
    }
  }
}

export function createFileTrigger(options: FileOptions = {}): FileTrigger {
  const lang = options.lang ?? (() => 'it' as Lang)
  const texts = () => TEXTS[lang()]
  let ctx: TriggerContext | null = null
  let config: FileConfig | null = null
  let state: State | null = null
  /** L'elenco di base in memoria; ogni cambiamento va anche in `ctx.entries`. */
  let files = new Map<string, Sig>()
  let watcher: FSWatcher | null = null
  /** Cambia a ogni stop: le letture ancora in corso di un innesco fermato non fanno più niente. */
  let generation = 0
  const watched = new Map<string, Watched>()
  const queue: Ready[] = []
  const firedAt: number[] = []
  let pumpTimer: unknown = null
  let rescanTimer: unknown = null
  let pumping = false
  const inflight = new Set<Promise<unknown>>()

  const keep = <T>(promise: Promise<T>): Promise<T> => {
    inflight.add(promise)
    void promise.finally(() => inflight.delete(promise)).catch(() => {})
    return promise
  }

  const save = () => ctx?.state.set(state)
  /** Scrive nell'archivio solo le righe cambiate (null: tolta), in una transazione. */
  const persist = (changes: [string, Sig | null][], replace = false) => {
    if (changes.length === 0 && !replace) return
    ctx?.entries?.write(
      changes.map(([rel, sig]) => [rel, sig === null ? null : encodeSig(sig)]),
      replace,
    )
  }
  const now = () => ctx?.clock.now() ?? 0

  const halt = () => {
    generation++
    watcher?.close()
    watcher = null
    const clock = ctx?.clock
    for (const w of watched.values()) if (w.timer !== null) clock?.clearTimeout(w.timer)
    if (pumpTimer !== null) clock?.clearTimeout(pumpTimer)
    if (rescanTimer !== null) clock?.clearTimeout(rescanTimer)
    pumpTimer = rescanTimer = null
    watched.clear()
    queue.length = 0
  }

  /** Un errore che ferma l'automazione: la cartella non c'è o non si può leggere. */
  const fatal = (error: unknown) => {
    if (!ctx || !config) return
    const c = ctx
    const folder = config.folder
    halt()
    if (denied(error)) c.fail('file-permission', texts().permission(folder))
    else if (codeOf(error) === 'ENOENT' || codeOf(error) === 'ENOTDIR') c.fail('file-missing', texts().missing(folder))
    else c.fail('file-watch', error instanceof Error ? error.message : String(error))
  }

  const forget = (rel: string) => {
    if (!state) return
    const gone: [string, null][] = []
    for (const key of files.keys())
      if (key === rel || key.startsWith(rel + sep)) {
        files.delete(key)
        gone.push([key, null])
      }
    persist(gone)
  }

  const remember = (rel: string, sig: Sig) => {
    if (!state) return
    files.set(rel, sig)
    persist([[rel, sig]])
  }

  const drop = (w: Watched) => {
    if (w.timer !== null) ctx?.clock.clearTimeout(w.timer)
    watched.delete(w.rel)
  }

  const schedule = (w: Watched, ms: number) => {
    if (!ctx) return
    if (w.timer !== null) ctx.clock.clearTimeout(w.timer)
    w.timer = ctx.clock.setTimeout(() => sample(w), ms)
  }

  /** Comincia ad aspettare che un file si fermi. */
  const track = (rel: string, recovered: boolean, delay: number) => {
    if (!ctx) return
    const existing = watched.get(rel)
    if (existing) {
      existing.recovered ||= recovered
      return
    }
    const w: Watched = { rel, last: null, since: now(), first: now(), recovered, noted: false, timer: null, busy: false }
    watched.set(rel, w)
    schedule(w, delay)
  }

  /** Confronta la cartella (o una sua parte) con l'elenco di base e aspetta i file nuovi o cambiati. */
  const reconcile = async (from: string, mode: 'startup' | 'resume' | 'event'): Promise<void> => {
    if (!ctx || !config || !state) return
    const gen = generation
    const current = new Map<string, Sig>()
    try {
      await walk(config.folder, from, config.recursive, current)
    } catch (error) {
      if (gen === generation) fatal(error)
      return
    }
    if (gen !== generation || !ctx || !config || !state) return
    // I file spariti escono dall'elenco di base.
    const changes: [string, Sig | null][] = []
    for (const rel of [...files.keys()])
      if ((from === '' || rel.startsWith(from + sep)) && !current.has(rel)) {
        files.delete(rel)
        changes.push([rel, null])
      }
    const candidates: string[] = []
    for (const [rel, sig] of current) {
      const base = files.get(rel)
      if (sameSig(base, sig)) continue
      if (!wanted(config, rel) || (base && config.when === 'new')) {
        files.set(rel, sig)
        changes.push([rel, sig])
        continue
      }
      candidates.push(rel)
    }
    const offline = mode !== 'event'
    if (offline && ctx.automation.missed === 'skip' && candidates.length > 0) {
      for (const rel of candidates) {
        files.set(rel, current.get(rel)!)
        changes.push([rel, current.get(rel)!])
      }
      persist(changes)
      options.note?.(ctx.automation, { kind: 'skipped', count: candidates.length, text: texts().skipped(candidates.length) })
      return
    }
    persist(changes)
    for (const rel of candidates) track(rel, offline, 0)
  }

  const onEvent = (filename: string | Buffer | null) => {
    if (!ctx || !config) return
    if (filename === null || filename === undefined) {
      // Windows, a volte, non dice quale file: si riguarda tutta la cartella, una volta sola.
      if (rescanTimer === null)
        rescanTimer = ctx.clock.setTimeout(() => {
          rescanTimer = null
          void keep(reconcile('', 'event'))
        }, DEBOUNCE_MS)
      return
    }
    const rel = normalize(filename.toString())
    if (rel === '.' || rel === '') {
      track('', false, DEBOUNCE_MS)
      return
    }
    if (rel.startsWith('..') || ignoredPath(rel)) return
    if (!config.recursive && rel.includes(sep)) return
    track(rel, false, DEBOUNCE_MS)
  }

  /** Una lettura di dimensione e data, ogni secondo, finché il file non sta fermo per 2 secondi. */
  function sample(w: Watched) {
    w.timer = null
    if (!ctx || !config || !state || w.busy) return
    let st: Stats
    try {
      st = lstatSync(join(config.folder, w.rel))
    } catch (error) {
      if (w.rel === '') return fatal(error)
      drop(w)
      // Su macOS fs.watch a volte riferisce il nome della cartella osservata al posto del file cambiato: se non c'è
      // un file con quel nome, si riguarda tutta la cartella, o quel file si perderebbe.
      if (codeOf(error) === 'ENOENT' && w.rel === basename(config.folder)) {
        forget(w.rel)
        void keep(reconcile('', 'event'))
        return
      }
      if (codeOf(error) === 'ENOENT' || codeOf(error) === 'ENOTDIR') forget(w.rel)
      else schedule(w, SAMPLE_MS)
      return
    }
    if (w.rel === '') {
      // La cartella stessa: se è ancora lì, si riguarda il suo contenuto.
      drop(w)
      void keep(reconcile('', 'event'))
      return
    }
    if (st.isSymbolicLink()) return drop(w)
    if (st.isDirectory()) {
      drop(w)
      if (config.recursive) void keep(reconcile(w.rel, 'event'))
      return
    }
    if (!st.isFile() || !wanted(config, w.rel)) return drop(w)
    const sig = sigOf(st)
    const base = files.get(w.rel)
    if (sameSig(base, sig)) return drop(w)
    if (base && config.when === 'new') {
      drop(w)
      return remember(w.rel, sig)
    }
    const t = now()
    if (!sameSig(w.last, sig)) {
      w.last = sig
      w.since = t
    } else if (t - w.since >= STABLE_MS) {
      w.busy = true
      void keep(settled(w, sig))
      return
    }
    if (!w.noted && t - w.first >= PATIENCE_MS) {
      w.noted = true
      const path = join(config.folder, w.rel)
      options.note?.(ctx.automation, { kind: 'unstable', path, text: texts().unstable(basename(w.rel)) })
    }
    schedule(w, SAMPLE_MS)
  }

  /** Nascosto o di sistema per Windows: il file, o una delle sue cartelle dentro quella osservata. */
  const hiddenDirs = new Map<string, Promise<boolean>>()
  const isHidden = async (folder: string, rel: string): Promise<boolean> => {
    const check = options.hidden ?? windowsHidden
    const parts = rel.split(sep)
    for (let i = 1; i < parts.length; i++) {
      const dir = join(folder, ...parts.slice(0, i))
      if (!hiddenDirs.has(dir)) hiddenDirs.set(dir, check(dir).catch(() => false))
      if (await hiddenDirs.get(dir)) return true
    }
    return check(join(folder, rel)).catch(() => false)
  }

  /** Il file è fermo: attributi di Windows, impronta, scritture proprie, poi in fila. */
  async function settled(w: Watched, sig: Sig): Promise<void> {
    const gen = generation
    const folder = config!.folder
    const path = join(folder, w.rel)
    // Nascosto o di sistema senza il punto iniziale (Windows): si ignora come un nome nascosto, ma entra nell'elenco
    // di base, così non si controlla di nuovo finché non cambia.
    if (await isHidden(folder, w.rel)) {
      if (gen !== generation || !ctx) return
      w.busy = false
      drop(w)
      return remember(w.rel, sig)
    }
    if (gen !== generation || !ctx || !config || !state) return
    let hash: string | null = null
    try {
      if (sig[0] <= HASH_MAX) hash = await hashFile(path)
    } catch (error) {
      if (gen !== generation) return
      w.busy = false
      // Su Windows un file ancora aperto da chi lo scrive non si legge: si riprova.
      if (codeOf(error) === 'ENOENT') {
        drop(w)
        forget(w.rel)
      } else {
        w.last = null
        schedule(w, SAMPLE_MS)
      }
      return
    }
    if (gen !== generation || !ctx || !config || !state) return
    w.busy = false
    let after: Sig | null = null
    try {
      after = sigOf(lstatSync(path))
    } catch {
      // Tolto mentre si leggeva.
    }
    if (!after) {
      drop(w)
      return forget(w.rel)
    }
    if (!sameSig(after, sig)) {
      w.last = after
      w.since = now()
      return schedule(w, SAMPLE_MS)
    }
    drop(w)
    if (hash && options.ownWrite?.(path, hash)) return remember(w.rel, sig)
    const key = `file:${w.rel.split(sep).join('/')}|${sig[0]}|${sig[1]}|${hash ?? '-'}`
    if (queue.some((q) => q.key === key)) return
    queue.push({ rel: w.rel, sig, key, event: files.has(w.rel) ? 'changed' : 'new', recovered: w.recovered })
    await pump()
  }

  /** Fa partire i file pronti, al massimo 30 al minuto. */
  async function pump(): Promise<void> {
    if (pumping) return
    pumping = true
    const gen = generation
    try {
      while (queue.length > 0 && ctx && config && gen === generation) {
        const t = now()
        while (firedAt.length > 0 && t - firedAt[0] >= BURST_MS) firedAt.shift()
        if (firedAt.length >= BURST) {
          if (pumpTimer === null)
            pumpTimer = ctx.clock.setTimeout(() => {
              pumpTimer = null
              void keep(pump())
            }, firedAt[0] + BURST_MS - t)
          return
        }
        const item = queue.shift()!
        if (ctx.seen(item.key)) {
          remember(item.rel, item.sig)
          continue
        }
        const path = join(config.folder, item.rel)
        const name = basename(item.rel)
        let text = ''
        const kind = ctx.documentText && DOCUMENT.test(name) ? documentKind(name) : null
        if (item.sig[0] <= (kind ? DOCUMENT_MAX_BYTES[kind] : TEXT_MAX)) {
          try {
            if (ctx.documentText && kind) {
              // PDF e Word: il testo lo estrae il processo dei documenti, passando dal principale.
              // Il principale l'ha già tagliato a TEXT_MAX caratteri; si ricontrolla qui, senza spezzare un carattere.
              const got = await ctx.documentText(path).catch(() => null)
              const kept = got === null ? '' : cutText(got.text, TEXT_MAX)
              const more = got === null ? 0 : got.more + got.text.length - kept.length
              const body = got === null ? texts().unreadable : more > 0 ? `${kept}\n${texts().cut(more)}` : kept
              text = wrapUntrusted('file', { name }, body)
            } else {
              const decoded = decodeText(await readFile(path))
              if (decoded !== null) text = wrapUntrusted('file', { name }, decoded)
            }
          } catch {
            // Sparito o bloccato: parte lo stesso, senza testo.
          }
          if (gen !== generation || !ctx || !config) return
        }
        const words = texts()
        try {
          ctx.fire(
            {
              fields: {
                percorso: path,
                nome: name,
                cartella: dirname(path),
                evento: words[item.event],
                recuperata: item.recovered ? words.yes : words.no,
                testo: text,
              },
              untrusted: true,
            },
            item.key,
          )
        } catch (error) {
          ctx.fail('file-fire', error instanceof Error ? error.message : String(error))
        }
        firedAt.push(now())
        remember(item.rel, item.sig)
      }
    } finally {
      pumping = false
    }
  }

  return {
    async start(context) {
      ctx = context
      config = parseFileConfig(context.automation.trigger)
      if (!config) {
        ctx = null
        context.fail('file-invalid', texts().invalid)
        return
      }
      const gen = generation
      try {
        const st = await lstat(config.folder)
        if (!st.isDirectory()) throw Object.assign(new Error('not a directory'), { code: 'ENOTDIR' })
      } catch (error) {
        if (gen === generation) fatal(error)
        return
      }
      if (gen !== generation || !ctx) return
      const scope = JSON.stringify({ folder: config.folder, recursive: config.recursive })
      const saved = readState(context.state.get())
      try {
        // Prima si osserva, poi si legge la cartella: così nessun file arrivato in mezzo si perde.
        watcher = (options.watch ?? watch)(config.folder, { recursive: config.recursive, persistent: false }, (_event, filename) => onEvent(filename))
        watcher.on('error', (error) => fatal(error))
      } catch (error) {
        fatal(error)
        return
      }
      if (saved && saved.scope === scope) {
        state = { v: 2, scope }
        if (saved.legacy) {
          // L'elenco della versione 1 passa in `trigger_entries`, una volta sola.
          files = new Map(saved.legacy)
          persist([...files], true)
          save()
        } else {
          files = new Map()
          for (const [rel, value] of context.entries?.all() ?? []) {
            const sig = decodeSig(value)
            if (sig) files.set(rel, sig)
          }
        }
        await keep(reconcile('', 'startup'))
        return
      }
      // Nuova, o cartella cambiata: si riparte da capo, senza recuperi.
      state = { v: 2, scope }
      files = new Map()
      const current = new Map<string, Sig>()
      try {
        await walk(config.folder, '', config.recursive, current)
      } catch (error) {
        if (gen === generation) fatal(error)
        return
      }
      if (gen !== generation || !ctx || !config) return
      // «Già presente» vuol dire c'era prima dell'attivazione: un file cambiato dopo il sì è nuovo, anche se l'osservazione
      // è cominciata un po' più tardi.
      // Vale solo subito dopo il sì (nell'ora vera): un'automazione salvata da tempo e partita ora, o un orologio di
      // prova spostato, non trasformano in "nuovi" i file della cartella.
      const since = context.automation.since
      const fresh = since !== undefined && Math.abs(Date.now() - since) <= JUST_ACTIVATED_MS
      const before = (sig: Sig) => !fresh || sig[1] < since
      for (const [rel, sig] of current) if ((config.existing === 'ignore' && before(sig)) || !wanted(config, rel)) files.set(rel, sig)
      persist([...files], true)
      save()
      for (const rel of current.keys()) if (!files.has(rel)) track(rel, false, 0)
    },
    async stop() {
      halt()
      ctx = null
      await Promise.allSettled([...inflight])
    },
    rescan: () => {
      // Al risveglio gli attributi delle cartelle si rileggono.
      hiddenDirs.clear()
      return keep(reconcile('', 'resume'))
    },
    tracking: () => [...watched.keys()],
    async settle() {
      while (inflight.size > 0) await Promise.allSettled([...inflight])
    },
  }
}

export const factory: TriggerFactory = () => createFileTrigger()
