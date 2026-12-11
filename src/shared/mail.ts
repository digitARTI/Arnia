// La posta (pacchetto E, docs/tappa-3.md 5.4): ciò che serve a tre processi. Il principale controlla e salva gli
// account (src/main/credentials.ts), il motore li usa (src/engine/mail/, src/engine/triggers/email.ts) e
// l'interfaccia li mostra (automations/EmailFields.tsx). Solo funzioni pure e schemi: niente rete, niente segreti.
import { z } from 'zod'

/** Il tipo di account: due preimpostati e uno con server e porta scelti dalla persona. */
export type MailKind = 'gmail' | 'icloud' | 'other'
export const MAIL_KINDS: readonly MailKind[] = ['gmail', 'icloud', 'other']

/** Come si protegge il collegamento: TLS dall'inizio (porta 993) oppure STARTTLS obbligatorio. Mai in chiaro. */
export type MailSecurity = 'tls' | 'starttls'

export const MAIL_PRESETS: Record<Exclude<MailKind, 'other'>, { host: string; port: number }> = {
  gmail: { host: 'imap.gmail.com', port: 993 },
  icloud: { host: 'imap.mail.me.com', port: 993 },
}

/** La porta IMAP con TLS dall'inizio. Ogni altra porta vuole STARTTLS, e senza il collegamento non parte. */
export const IMAPS_PORT = 993
export const securityOf = (port: number): MailSecurity => (port === IMAPS_PORT ? 'tls' : 'starttls')

/** Ciò che il motore riceve dal principale con `secret.get { kind: 'imap' }`, come JSON. */
export interface MailLogin {
  host: string
  port: number
  security: MailSecurity
  user: string
  password: string
}

/** Ciò che l'interfaccia sa di un account salvato: mai la password, solo se c'è. */
export interface MailAccountInfo {
  id: string
  kind: MailKind
  address: string
  host: string
  port: number
  hasPassword: boolean
}

export interface SaveMailAccountInput {
  /** Senza id si crea un account; con id se ne cambiano i campi (la password solo se data). */
  id?: string
  kind: MailKind
  address: string
  password?: string
  /** Solo per "Altro". */
  host?: string
  port?: number
}

export type SaveMailAccountCode = 'no-keychain' | 'bad-address' | 'bad-host' | 'bad-port' | 'microsoft' | 'no-password' | 'not-found'
export type SaveMailAccountResult = { ok: true; account: MailAccountInfo } | { ok: false; code: SaveMailAccountCode }

/** Perché un collegamento non va: le parole per la persona sono in testi/email.ts (`auto.email.error.<codice>`). */
export type MailErrorCode = 'auth' | 'tls' | 'network' | 'folder' | 'microsoft' | 'no-account' | 'too-big' | 'other'

export interface MailFolder {
  /** Il percorso sul server, per esempio "INBOX" o "[Gmail]/Bozze". */
  path: string
  /** Il nome da mostrare. */
  name: string
  /** `\Drafts`, `\Sent`, … se il server lo dice. */
  specialUse?: string
}

export type MailTestResult = { ok: true; folders: MailFolder[] } | { ok: false; code: MailErrorCode }

/** Microsoft non accetta più le password per IMAP: serve OAuth, rimandato alla tappa 4 (decisione dell'autore). */
const MICROSOFT_DOMAINS = /^(outlook|hotmail|live|msn|windowslive)\.(com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$|(^|\.)(office365\.com|onmicrosoft\.com)$/i
const MICROSOFT_HOSTS = /(^|\.)(outlook\.office365\.com|imap-mail\.outlook\.com|outlook\.office\.com|imap\.outlook\.com)$/i

/** Vero se l'indirizzo o il server è di Microsoft (Outlook, Hotmail, Live, Microsoft 365). */
export function isMicrosoft(addressOrHost: string): boolean {
  const text = addressOrHost.trim().toLowerCase()
  const domain = text.includes('@') ? text.slice(text.lastIndexOf('@') + 1) : text
  if (!domain) return false
  return MICROSOFT_HOSTS.test(domain) || MICROSOFT_DOMAINS.test(domain)
}

/** L'indirizzo email ripulito, oppure null. Niente spazi, niente a capo, una sola chiocciola. */
export function checkAddress(input: string): string | null {
  const address = input.trim()
  if (address.length > 254 || !/^[^\s@<>"(),;:\\[\]]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(address)) return null
  return address
}

/** Il nome del server ripulito, oppure null: solo un nome o un indirizzo, niente schemi, percorsi o porte. */
export function checkHost(input: string): string | null {
  const host = input.trim().toLowerCase().replace(/\.$/, '')
  if (host.length === 0 || host.length > 253) return null
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/.test(host)) return null
  return host
}

export const checkPort = (port: unknown): number | null =>
  typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null

/** Server e porta di un account: i preimpostati per Gmail e iCloud, quelli dati per "Altro". */
export function serverOf(kind: MailKind, host: string | undefined, port: number | undefined): { host: string; port: number } | 'bad-host' | 'bad-port' {
  if (kind !== 'other') return MAIL_PRESETS[kind]
  const h = checkHost(host ?? '')
  if (!h) return 'bad-host'
  const p = checkPort(port ?? IMAPS_PORT)
  if (!p) return 'bad-port'
  return { host: h, port: p }
}

/** Ogni quanto si controlla: 'idle' è "appena arriva, se il server lo permette", gli altri sono minuti. */
export type MailCheck = 'idle' | 2 | 5 | 15 | 60
export const MAIL_CHECKS: readonly MailCheck[] = ['idle', 2, 5, 15, 60]
export const DEFAULT_CHECK: MailCheck = 5

/** La configurazione dell'innesco, salvata in `automations.trigger_json`. Nessun segreto: solo il codice dell'account. */
export interface EmailRule {
  accountId: string
  /** La cartella sul server; "INBOX" è la Posta in arrivo. */
  folder: string
  /** "Solo dai mittenti che contengono": vuoto vale per tutti. */
  from: string
  /** "Solo se l'oggetto contiene": vuoto vale per tutti. */
  subject: string
  check: MailCheck
}

const RULE = z.strictObject({
  accountId: z.string().regex(/^[a-z0-9-]{1,64}$/),
  folder: z.string().min(1).max(500).refine((f) => !/[\r\n\0]/.test(f)),
  from: z.string().max(200).refine((f) => !/[\r\n\0]/.test(f)),
  subject: z.string().max(200).refine((f) => !/[\r\n\0]/.test(f)),
  check: z.union([z.literal('idle'), z.literal(2), z.literal(5), z.literal(15), z.literal(60)]),
})

/** La regola salvata, oppure null se non è valida. */
export function parseEmailRule(value: unknown): EmailRule | null {
  const parsed = RULE.safeParse(value)
  return parsed.success ? parsed.data : null
}

/** Vero se il messaggio passa i filtri "mittente" e "oggetto" (contiene, senza maiuscole). */
export function matchesRule(rule: Pick<EmailRule, 'from' | 'subject'>, from: string, subject: string): boolean {
  const has = (text: string, part: string) => part.trim() === '' || text.toLocaleLowerCase().includes(part.trim().toLocaleLowerCase())
  return has(from, rule.from) && has(subject, rule.subject)
}
