// L'OCR del sistema operativo per le pagine scansionate e le immagini. Due piccoli aiutanti, uno per sistema, restano
// aperti e parlano a righe JSON su stdin/stdout:
//   richiesta  { "id": 1, "file": "/percorso", "pages": [3, 4], "langs": ["it-IT", "en-US"] }   (niente pages per un'immagine)
//   risposta   { "id": 1, "pages": [{ "page": 3, "text": "…" }] }
//          o   { "id": 1, "error": "no-language" | "no-codec" | "unreadable" | "failed", "detail": "…" }
// Mac: build/ocr/mac/arnia-ocr (Vision, compilato da build/ocr/mac/compila.sh). Windows: build/ocr/win/arnia-ocr.ps1
// (Windows.Media.Ocr con PowerShell 5.1, già presente nel sistema). Nessuno dei due usa la rete.
//
// `resources` è la cartella che contiene `ocr/`: process.resourcesPath nell'app installata (electron-builder.yml porta
// gli aiutanti in Resources/ocr/mac e Resources/ocr/win), la cartella build/ del progetto in sviluppo, come per i
// modelli in src/documents/index.ts.
//
// Una richiesta alla volta per aiutante: le altre aspettano in fila. Se l'aiutante cade, il file che stava leggendo
// è `failed` (non si riprova: un file che lo fa cadere lo rifarebbe) e la richiesta seguente avvia un aiutante nuovo.
// Dopo due cadute di fila, senza nessuna risposta in mezzo, l'OCR resta `unavailable` per 10 minuti; poi la richiesta
// seguente prova un aiutante nuovo. L'aiutante gira a bassa priorità, come il processo dei documenti. Ogni richiesta ha un tempo massimo,
// 60 s per pagina (o per l'immagine) da quando parte: se scade l'aiutante si ferma, la richiesta è `failed` e la
// seguente avvia un aiutante nuovo (questo non conta come caduta).
import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process'
import { constants, setPriority as osSetPriority } from 'node:os'
import { join, win32 } from 'node:path'

/** `no-codec`: il sistema non sa decodificare quel formato d'immagine (HEIC su un Windows senza l'estensione HEIF). */
export type OcrCode = 'no-language' | 'no-codec' | 'unreadable' | 'failed' | 'unavailable'

export class OcrError extends Error {
  code: OcrCode
  constructor(code: OcrCode, detail?: string) {
    super(detail ? `OCR: ${code} (${detail})` : `OCR: ${code}`)
    this.name = 'OcrError'
    this.code = code
  }
}

export interface OcrPage {
  page: number | null
  text: string
}

export interface Ocr {
  read(file: string, pages: number[] | null, signal?: AbortSignal): Promise<OcrPage[]>
  close(): void
}

/** Sotto il normale: sul Mac e su Linux nice 10, su Windows BELOW_NORMAL (Node traduce lo stesso valore). */
export const LOW_PRIORITY = constants.priority.PRIORITY_BELOW_NORMAL

/** Mette a bassa priorità il processo `pid` (0: questo); se il sistema non lo permette si va avanti lo stesso. */
export function lowerPriority(set: (pid: number, priority: number) => void = osSetPriority, pid = 0): void {
  try {
    set(pid, LOW_PRIORITY)
  } catch (error) {
    console.error('[arnia] documenti: priorità bassa non disponibile', error)
  }
}

/** Dopo che l'OCR è diventato `unavailable`, quanto aspettare prima di provare un aiutante nuovo. */
export const OCR_COOLDOWN_MS = 10 * 60_000

export const OCR_LANGS = ['it-IT', 'en-US']
export const OCR_TIMEOUT_PER_PAGE_MS = 60_000

interface Job {
  file: string
  pages: number[] | null
  resolve(pages: OcrPage[]): void
  reject(error: unknown): void
  signal?: AbortSignal
  onAbort?: () => void
  /** Annullata mentre l'aiutante ci lavorava: la risposta tardiva si scarta. */
  aborted: boolean
  id?: number
}

const CODES = new Set<OcrCode>(['no-language', 'no-codec', 'unreadable', 'failed'])

function abortError(): DOMException {
  return new DOMException('Lettura annullata', 'AbortError')
}

/** Cadute di fila, senza risposte in mezzo, dopo le quali l'OCR resta spento. */
const MAX_CRASHES = 2
/** Una riga dell'aiutante più lunga di così (senza a capo) vuol dire che qualcosa non va. */
const MAX_LINE = 8 * 1024 * 1024

function command(
  platform: NodeJS.Platform,
  resources: string,
  env: NodeJS.ProcessEnv,
): { file: string; args: string[] } | null {
  if (platform === 'darwin') return { file: join(resources, 'ocr', 'mac', 'arnia-ocr'), args: [] }
  if (platform === 'win32') {
    const script = win32.join(resources, 'ocr', 'win', 'arnia-ocr.ps1')
    // Il percorso intero di PowerShell 5.1: non si cerca nel PATH, dove potrebbe esserci un altro powershell.exe.
    const file = win32.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    return { file, args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script] }
  }
  return null
}

export function createOcr(opts: {
  platform: NodeJS.Platform
  resources: string
  spawn?: typeof import('node:child_process').spawn
  /** Tempo massimo per pagina richiesta (o per un'immagine); per le prove. */
  timeoutPerPageMs?: number
  /** Le variabili d'ambiente per trovare Windows (SystemRoot); per le prove. */
  env?: NodeJS.ProcessEnv
  /** L'orologio della pausa dopo le cadute; per le prove. */
  now?: () => number
  /** Come si abbassa la priorità dell'aiutante; per le prove. */
  setPriority?: (pid: number, priority: number) => void
}): Ocr {
  const now = opts.now ?? Date.now
  const spawn = opts.spawn ?? nodeSpawn
  const perPage = opts.timeoutPerPageMs ?? OCR_TIMEOUT_PER_PAGE_MS
  const cmd = command(opts.platform, opts.resources, opts.env ?? process.env)
  const queue: Job[] = []
  let current: Job | null = null
  let child: ChildProcess | null = null
  let crashes = 0
  let unavailable = cmd === null
  /** Quando l'OCR è diventato unavailable per le cadute (null: non lo è, o non c'è proprio). */
  let downSince: number | null = null
  let closed = false
  let nextId = 1
  let timer: ReturnType<typeof setTimeout> | null = null

  function stopTimer(): void {
    if (timer) clearTimeout(timer)
    timer = null
  }

  /** La richiesta in corso non ha risposto in tempo: si ferma l'aiutante, la prossima ne avvia uno nuovo. */
  function timedOut(): void {
    timer = null
    const job = current
    const proc = child
    current = null
    child = null
    proc?.kill()
    if (job) fail(job, new OcrError('failed', `tempo scaduto dopo ${Math.round(timeoutFor(job) / 1000)} s`))
    pump()
  }

  function timeoutFor(job: Job): number {
    return perPage * Math.max(1, job.pages?.length ?? 1)
  }

  function settle(job: Job): void {
    if (job.signal && job.onAbort) job.signal.removeEventListener('abort', job.onAbort)
  }

  function fail(job: Job, error: unknown): void {
    settle(job)
    if (!job.aborted) job.reject(error)
  }

  /** L'OCR non c'è più: rifiuta la richiesta in corso e quelle in fila. */
  function giveUp(): void {
    unavailable = true
    if (!closed) downSince = now()
    stopTimer()
    const jobs = [...(current ? [current] : []), ...queue.splice(0)]
    current = null
    for (const job of jobs) fail(job, new OcrError('unavailable'))
  }

  function onLine(line: string): void {
    if (!line.trim()) return
    let message: { id?: unknown; pages?: unknown; error?: unknown; detail?: unknown }
    try {
      message = JSON.parse(line)
    } catch {
      console.error('[arnia] ocr: riga non valida dall\'aiutante')
      return
    }
    const job = current
    if (!job || message.id !== job.id) return
    stopTimer()
    // L'aiutante ha risposto (anche con un errore suo): sta bene, le cadute si contano da capo.
    crashes = 0
    current = null
    settle(job)
    if (!job.aborted) {
      if (typeof message.error === 'string') {
        const code = CODES.has(message.error as OcrCode) ? (message.error as OcrCode) : 'failed'
        job.reject(new OcrError(code, typeof message.detail === 'string' ? message.detail : undefined))
      } else if (Array.isArray(message.pages)) {
        job.resolve(
          message.pages.map((p: { page?: unknown; text?: unknown }) => ({
            page: typeof p?.page === 'number' ? p.page : null,
            text: typeof p?.text === 'string' ? p.text : '',
          })),
        )
      } else job.reject(new OcrError('failed', 'risposta senza pagine'))
    }
    pump()
  }

  function start(): ChildProcess {
    const proc = spawn(cmd!.file, cmd!.args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    if (typeof proc.pid === 'number') lowerPriority(opts.setPriority, proc.pid)
    let buffer = ''
    let gone = false
    proc.stdout!.setEncoding('utf8')
    proc.stdout!.on('data', (chunk: string) => {
      if (gone) return
      buffer += chunk
      let nl: number
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl)
        buffer = buffer.slice(nl + 1)
        if (child === proc) onLine(line)
      }
      if (buffer.length > MAX_LINE) {
        buffer = ''
        died('riga oltre 8 MB')
        proc.kill()
      }
    })
    proc.stderr?.setEncoding('utf8')
    proc.stderr?.on('data', (chunk: string) => console.error(`[arnia] ocr: ${chunk.trimEnd()}`))
    proc.stdin!.on('error', () => {})
    const died = (reason: string) => {
      if (gone) return
      gone = true
      if (child !== proc) return
      child = null
      stopTimer()
      if (closed) return
      console.error(`[arnia] ocr: l'aiutante si è fermato (${reason})`)
      crashes++
      const job = current
      current = null
      if (job) fail(job, new OcrError('failed', `l'aiutante si è fermato leggendo questo file (${reason})`))
      if (crashes >= MAX_CRASHES) return giveUp()
      pump()
    }
    proc.on('error', (error) => died(String((error as Error).message ?? error)))
    proc.on('exit', (code, sig) => died(`codice ${code ?? sig}`))
    return proc
  }

  function pump(): void {
    if (current || closed || unavailable) return
    const job = queue.shift()
    if (!job) return
    if (!child) {
      try {
        child = start()
      } catch (error) {
        // spawn ha lanciato subito (per esempio un percorso impossibile): non c'è OCR.
        console.error('[arnia] ocr: l\'aiutante non parte', error)
        queue.unshift(job)
        return giveUp()
      }
    }
    job.id = nextId++
    current = job
    const request: Record<string, unknown> = { id: job.id, file: job.file }
    if (job.pages) request.pages = job.pages
    request.langs = OCR_LANGS
    child.stdin!.write(JSON.stringify(request) + '\n')
    timer = setTimeout(timedOut, timeoutFor(job))
  }

  return {
    read(file, pages, signal) {
      return new Promise<OcrPage[]>((resolve, reject) => {
        if (signal?.aborted) return reject(abortError())
        if (!closed && unavailable && downSince !== null && now() - downSince >= OCR_COOLDOWN_MS) {
          // Passata la pausa: si riprova da capo.
          unavailable = false
          downSince = null
          crashes = 0
        }
        if (closed || unavailable) return reject(new OcrError('unavailable'))
        const job: Job = { file, pages, resolve, reject, signal, aborted: false }
        if (signal) {
          job.onAbort = () => {
            settle(job)
            const waiting = queue.indexOf(job)
            if (waiting >= 0) queue.splice(waiting, 1)
            // Se l'aiutante ci sta lavorando finisce la pagina: la risposta arriverà e si scarterà per id.
            else job.aborted = true
            reject(abortError())
          }
          signal.addEventListener('abort', job.onAbort, { once: true })
        }
        queue.push(job)
        pump()
      })
    },
    close() {
      if (closed) return
      closed = true
      const proc = child
      child = null
      giveUp()
      proc?.kill()
    },
  }
}
