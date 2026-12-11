// Innesco "Webhook locale" (docs/tappa-3.md, 5.3 e 8.2), pacchetto W.
//
// Un solo server `node:http` per tutto il motore (il "centro", `WebhookHub`), legato solo a 127.0.0.1 e acceso solo
// finché c'è almeno un'automazione webhook avviata. Ogni automazione ha un percorso casuale (`/a/<32 byte base64url>`)
// e una chiave segreta di 32 byte, mandata nell'intestazione `X-Arnia-Chiave`. Il motore non vede mai la chiave:
// riceve solo la sua impronta SHA-256 (`secretDigest`), e la confronta con `timingSafeEqual` sull'impronta di ciò
// che arriva, così le due parti hanno sempre 32 byte. La chiave in chiaro la custodisce il processo principale
// con safeStorage (vedi docs/tappa-3-W.md): nell'innesco salvato non ci sono segreti, solo il percorso.
//
// Controlli, in quest'ordine: metodo POST (405, anche OPTIONS: nessun CORS); un solo `Host` uguale a
// `127.0.0.1:<porta>` o `localhost:<porta>` (403, contro il DNS rebinding); nessuna `Origin` (403: una pagina web
// la manda sempre); al massimo 120 richieste al minuto in tutto (429); percorso conosciuto e chiave giusta, altrimenti
// 404 in entrambi i casi, con lo stesso confronto anche per un percorso sconosciuto; automazioni in pausa (503);
// al massimo 30 richieste al minuto per automazione (429); `Content-Type` testo o JSON in UTF-8 (415); corpo al
// massimo `MAX_BODY` (413, letto a pezzi e interrotto); UTF-8 valido e, per JSON, leggibile (400);
// `Idempotency-Key` al massimo 200 caratteri (400). Poi 202 senza corpo. Il corpo arriva al progetto dentro
// l'involucro `<webhook>` di `wrapUntrusted`: è un dato, mai un'istruzione.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Lang } from '../../shared/modules'
import { wrapUntrusted } from '../../shared/policy'
import type { Trigger, TriggerContext, TriggerFactory } from './types'

/** La porta predefinita (decisione 11.6), modificabile nelle Impostazioni. */
export const DEFAULT_PORT = 47321
/** Il corpo più grande accettato: 256 kB (5.3), sotto il tetto di 1 MB del pacchetto. */
export const MAX_BODY = 256 * 1024
/** L'intestazione con la chiave, scritta come la riceve Node (minuscole). */
export const SECRET_HEADER = 'x-arnia-chiave'

const HOST = '127.0.0.1'
const PER_AUTOMATION = 30
const GLOBAL = 120
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const MAX_KEYS = 10_000
const ID = /^[A-Za-z0-9_-]{43}$/
const ROUTE = /^\/a\/([A-Za-z0-9_-]{43})$/
const IDEMPOTENCY = /^[\x20-\x7e]{1,200}$/

/** La configurazione salvata nell'innesco: solo il percorso. Nessun segreto (docs/tappa-3-S.md). */
export interface WebhookConfig {
  path: string
}

export function parseWebhookConfig(value: unknown): WebhookConfig | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const keys = Object.keys(value)
  const path = (value as { path?: unknown }).path
  if (keys.length !== 1 || typeof path !== 'string' || !ID.test(path)) return null
  return { path }
}

/** Un percorso nuovo: 32 byte casuali in base64url. */
export function newWebhookPath(): string {
  return randomBytes(32).toString('base64url')
}

/** Una chiave nuova: 32 byte casuali in base64url. */
export function newWebhookSecret(): string {
  return randomBytes(32).toString('base64url')
}

/** L'impronta SHA-256 di una chiave: l'unica cosa che il motore tiene. */
export function secretDigest(secret: string): Uint8Array {
  return createHash('sha256').update(secret, 'utf8').digest()
}

/** Confronta sempre due impronte di 32 byte, anche quando non c'è niente con cui confrontare. */
const DECOY = randomBytes(32)
export function secretMatches(given: string | undefined, digest: Uint8Array | null): boolean {
  const expected = digest && digest.byteLength === 32 ? digest : DECOY
  const same = timingSafeEqual(secretDigest(given ?? ''), expected)
  return same && expected !== DECOY && given !== undefined
}

const TEXTS = {
  it: {
    portBusy: (port: number) => `La porta ${port} è già usata da un altro programma. Scegli un’altra porta per i webhook nelle Impostazioni.`,
    invalid: 'L’indirizzo del webhook non è valido. Crea di nuovo l’innesco dell’automazione.',
    noSecret: 'Manca la chiave segreta del webhook. Creane una nuova dal modulo dell’automazione.',
    duplicate: 'Un’altra automazione usa già questo indirizzo di webhook.',
  },
  en: {
    portBusy: (port: number) => `Port ${port} is already used by another program. Choose another port for webhooks in Settings.`,
    invalid: 'The webhook address is not valid. Create the automation trigger again.',
    noSecret: 'The webhook secret key is missing. Create a new one from the automation form.',
    duplicate: 'Another automation already uses this webhook address.',
  },
} as const

/** Quello che una richiesta valida consegna all'innesco. */
export interface Delivery {
  text: string
  type: 'text' | 'json'
  idempotencyKey: string | null
}

export interface HubEntry {
  path: string
  digest: Uint8Array
  automationId: string
  deliver(delivery: Delivery): void
  /** Il server non può più servire questa automazione (per esempio la porta nuova è occupata). */
  failed(code: string, detail: string): void
}

export interface HubOptions {
  port?: number
  /** L'orologio dei limiti di frequenza: finto nelle prove. */
  now?: () => number
  lang?: () => Lang
  /** Vero se le automazioni sono in pausa: 503 a chi ha la chiave giusta. */
  paused?: () => boolean
  log?: (level: 'info' | 'warn', message: string) => void
}

export interface WebhookHub {
  /** La porta in uso (quella vera dopo l'ascolto, anche con 0 nelle prove). */
  port(): number
  lang(): Lang
  /** Cambia porta: se il server era acceso, si riaccende sulla nuova. */
  setPort(port: number): Promise<void>
  register(entry: HubEntry): Promise<'ok' | 'port-busy' | 'duplicate'>
  unregister(path: string): Promise<void>
  /** Una chiave nuova per un percorso già avviato: la vecchia smette di valere subito. */
  rekey(path: string, digest: Uint8Array): boolean
  /** L'indirizzo da mostrare e da copiare. */
  address(path: string): string
  /** Com'è il server acceso, oppure null se è spento: per le prove e per la verifica 4.12. */
  serverInfo(): { address: string; port: number; headersTimeout: number; requestTimeout: number; maxConnections: number } | null
  close(): Promise<void>
}

/** Una finestra scorrevole di un minuto. Restituisce 0 se c'è posto, altrimenti i secondi da aspettare. */
function limiter(max: number, now: () => number) {
  const times: number[] = []
  return () => {
    const t = now()
    while (times.length > 0 && times[0] <= t - MINUTE) times.shift()
    if (times.length >= max) return Math.max(1, Math.ceil((times[0] + MINUTE - t) / 1000))
    times.push(t)
    return 0
  }
}

interface Live extends HubEntry {
  limit: () => number
}

function contentType(header: string | undefined): 'text' | 'json' | null {
  if (!header) return null
  const [mime, ...params] = header.split(';').map((part) => part.trim().toLowerCase())
  for (const param of params) {
    const [name, value] = param.split('=').map((s) => s.trim().replace(/^"|"$/g, ''))
    if (name === 'charset' && value !== 'utf-8' && value !== 'utf8') return null
  }
  if (mime === 'text/plain') return 'text'
  if (mime === 'application/json') return 'json'
  return null
}

export function createWebhookHub(options: HubOptions = {}): WebhookHub {
  const now = options.now ?? Date.now
  const lang = options.lang ?? (() => 'it' as Lang)
  const log = options.log ?? (() => undefined)
  const entries = new Map<string, Live>()
  const global = limiter(GLOBAL, now)
  let wanted = options.port ?? DEFAULT_PORT
  let server: Server | null = null
  let actualPort = wanted
  /** Le operazioni che accendono e spengono il server, una alla volta. */
  let queue: Promise<unknown> = Promise.resolve()
  const serial = <T>(op: () => Promise<T>): Promise<T> => {
    const next = queue.then(op, op)
    queue = next.catch(() => undefined)
    return next
  }

  const hostOk = (req: IncomingMessage): boolean => {
    let count = 0
    for (let i = 0; i < req.rawHeaders.length; i += 2) if (req.rawHeaders[i].toLowerCase() === 'host') count++
    const host = (req.headers.host ?? '').toLowerCase()
    return count === 1 && (host === `127.0.0.1:${actualPort}` || host === `localhost:${actualPort}`)
  }

  const handle = (req: IncomingMessage, res: ServerResponse): void => {
    let done = false
    const reply = (status: number, headers: Record<string, string> = {}) => {
      if (done) return
      done = true
      res.writeHead(status, { 'Content-Length': '0', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Connection: 'close', ...headers })
      res.end()
    }
    req.on('error', () => undefined)

    if (req.method !== 'POST') return reply(405, { Allow: 'POST' })
    if (!hostOk(req)) return reply(403)
    if (req.headers.origin !== undefined) return reply(403)
    const wait = global()
    if (wait > 0) return reply(429, { 'Retry-After': String(wait) })

    const route = ROUTE.exec(req.url ?? '')
    const entry = route ? entries.get(route[1]) : undefined
    const header = req.headers[SECRET_HEADER]
    const ok = secretMatches(typeof header === 'string' ? header : undefined, entry?.digest ?? null)
    if (!entry || !ok) return reply(404)

    if (options.paused?.()) return reply(503)
    const mine = entry.limit()
    if (mine > 0) return reply(429, { 'Retry-After': String(mine) })
    const type = contentType(req.headers['content-type'])
    if (!type) return reply(415)
    const declared = Number(req.headers['content-length'] ?? '0')
    if (declared > MAX_BODY) return reply(413)

    const idem = req.headers['idempotency-key']
    const idempotencyKey = typeof idem === 'string' ? idem.trim() : null
    if (idempotencyKey !== null && !IDEMPOTENCY.test(idempotencyKey)) return reply(400)

    const parts: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      if (done) return
      size += chunk.length
      if (size > MAX_BODY) {
        reply(413)
        req.pause()
        return
      }
      parts.push(chunk)
    })
    req.on('end', () => {
      if (done) return
      let text: string
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts))
        if (type === 'json') JSON.parse(text)
      } catch {
        return reply(400)
      }
      try {
        entry.deliver({ text, type, idempotencyKey })
      } catch (error) {
        log('warn', `webhook ${entry.automationId}: ${String(error)}`)
        return reply(500)
      }
      reply(202)
    })
  }

  const listen = (): Promise<boolean> =>
    new Promise((resolve) => {
      const s = createServer({ headersTimeout: 5000, requestTimeout: 10_000, keepAliveTimeout: 1000, maxHeaderSize: 16 * 1024 }, handle)
      s.maxConnections = 8
      s.maxHeadersCount = 50
      s.once('error', (error: NodeJS.ErrnoException) => {
        log('warn', `webhook: porta ${wanted} non disponibile (${error.code ?? String(error)})`)
        resolve(false)
      })
      s.listen({ port: wanted, host: HOST, exclusive: true }, () => {
        server = s
        const address = s.address()
        actualPort = typeof address === 'object' && address ? address.port : wanted
        s.on('error', (error) => log('warn', `webhook: ${String(error)}`))
        log('info', `webhook in ascolto su ${HOST}:${actualPort}`)
        resolve(true)
      })
    })

  const shut = async (): Promise<void> => {
    const s = server
    server = null
    if (!s) return
    await new Promise<void>((resolve) => {
      s.close(() => resolve())
      s.closeAllConnections()
    })
  }

  const busyText = () => TEXTS[lang()].portBusy(wanted)

  return {
    port: () => (server ? actualPort : wanted),
    lang,
    setPort: (port) =>
      serial(async () => {
        if (port === wanted) return
        wanted = port
        actualPort = port
        if (!server) return
        await shut()
        if (await listen()) return
        const failed = [...entries.values()]
        entries.clear()
        for (const entry of failed) entry.failed('webhook-port-busy', busyText())
      }),
    register: (entry) =>
      serial(async () => {
        if (entries.has(entry.path)) return 'duplicate' as const
        if (!server && !(await listen())) return 'port-busy' as const
        entries.set(entry.path, { ...entry, limit: limiter(PER_AUTOMATION, now) })
        return 'ok' as const
      }),
    unregister: (path) =>
      serial(async () => {
        entries.delete(path)
        if (entries.size === 0) await shut()
      }),
    rekey: (path, digest) => {
      const entry = entries.get(path)
      if (!entry || digest.byteLength !== 32) return false
      entry.digest = digest
      return true
    },
    address: (path) => `http://${HOST}:${server ? actualPort : wanted}/a/${path}`,
    serverInfo: () =>
      server
        ? { address: HOST, port: actualPort, headersTimeout: server.headersTimeout, requestTimeout: server.requestTimeout, maxConnections: server.maxConnections }
        : null,
    close: () =>
      serial(async () => {
        entries.clear()
        await shut()
      }),
  }
}

// L'innesco di una automazione.

export interface WebhookOptions {
  hub: WebhookHub
  /** L'impronta SHA-256 della chiave dell'automazione, chiesta al processo principale; null se non c'è. */
  secretDigest(automationId: string): Promise<Uint8Array | null> | Uint8Array | null
}

interface State {
  v: 1
  /** Impronta della Idempotency-Key → istante della prima richiesta. */
  keys: Record<string, number>
}

function readState(value: unknown): State {
  const keys: Record<string, number> = {}
  if (value && typeof value === 'object' && (value as { v?: unknown }).v === 1) {
    const raw = (value as { keys?: unknown }).keys
    if (raw && typeof raw === 'object') for (const [k, t] of Object.entries(raw)) if (/^[0-9a-f]{64}$/.test(k) && typeof t === 'number') keys[k] = t
  }
  return { v: 1, keys }
}

export function createWebhookTrigger(options: WebhookOptions): Trigger {
  const { hub } = options
  let path: string | null = null

  const deliver = (ctx: TriggerContext, delivery: Delivery): void => {
    let dedupKey: string | null = null
    if (delivery.idempotencyKey !== null) {
      const t = ctx.clock.now()
      const hash = createHash('sha256').update(delivery.idempotencyKey, 'utf8').digest('hex')
      const state = readState(ctx.state.get())
      const kept = Object.entries(state.keys)
        .filter(([, first]) => first > t - DAY)
        .sort((a, b) => b[1] - a[1])
        .slice(0, MAX_KEYS - 1)
      const keys = Object.fromEntries(kept)
      if (keys[hash] !== undefined) return
      keys[hash] = t
      // Prima lo stato, poi `fire`: la chiave `webhook:<impronta>:<istante>` resta la stessa anche dopo un arresto.
      ctx.state.set({ v: 1, keys })
      dedupKey = `webhook:${hash}:${t}`
    }
    ctx.fire({ fields: { corpo: wrapUntrusted('webhook', { tipo: delivery.type }, delivery.text), tipo: delivery.type }, untrusted: true }, dedupKey)
  }

  return {
    async start(ctx) {
      const texts = TEXTS[hub.lang()]
      const config = parseWebhookConfig(ctx.automation.trigger)
      if (!config) return ctx.fail('webhook-invalid', texts.invalid)
      const digest = await options.secretDigest(ctx.automation.id)
      if (!digest || digest.byteLength !== 32) return ctx.fail('webhook-no-secret', texts.noSecret)
      const result = await hub.register({
        path: config.path,
        digest,
        automationId: ctx.automation.id,
        deliver: (delivery) => deliver(ctx, delivery),
        failed: (code, detail) => {
          path = null
          ctx.fail(code, detail)
        },
      })
      if (result === 'duplicate') return ctx.fail('webhook-duplicate', texts.duplicate)
      if (result === 'port-busy') return ctx.fail('webhook-port-busy', texts.portBusy(hub.port()))
      path = config.path
    },
    async stop() {
      if (path === null) return
      const mine = path
      path = null
      await hub.unregister(mine)
    },
  }
}

// La fabbrica del registro (triggers/index.ts). Il server condiviso e la chiave li collega il motore con
// `configureWebhook` (vedi docs/tappa-3-W.md): senza, ogni automazione webhook va in errore "manca la chiave".
// Per questo `factory` resta null finché la sessione "collegamenti" non collega la fonte delle chiavi: allora
// basta `factory = webhookFactory` (o registrare `webhookFactory` in triggers/index.ts).

let defaults: { secretDigest: WebhookOptions['secretDigest']; hub: HubOptions } = { secretDigest: () => null, hub: {} }
let shared: WebhookHub | null = null

/** Il server condiviso del motore, creato alla prima richiesta. */
export function webhookHub(): WebhookHub {
  // Lingua, pausa e registro si leggono a ogni uso: `configureWebhook` può arrivare dopo.
  shared ??= createWebhookHub({
    port: defaults.hub.port,
    now: () => (defaults.hub.now ?? Date.now)(),
    lang: () => defaults.hub.lang?.() ?? 'it',
    paused: () => defaults.hub.paused?.() ?? false,
    log: (level, message) => defaults.hub.log?.(level, message),
  })
  return shared
}

/** Collega l'innesco al motore: porta, lingua, pausa, registro e la fonte delle impronte delle chiavi. */
export function configureWebhook(options: HubOptions & { secretDigest?: WebhookOptions['secretDigest'] }): void {
  const { secretDigest: source, ...hub } = options
  defaults = { secretDigest: source ?? defaults.secretDigest, hub: { ...defaults.hub, ...hub } }
  if (shared && hub.port !== undefined) void shared.setPort(hub.port)
}

export const webhookFactory: TriggerFactory = () => createWebhookTrigger({ hub: webhookHub(), secretDigest: (id) => defaults.secretDigest(id) })

export const factory: TriggerFactory | null = null
