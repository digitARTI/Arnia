// Gli account di posta (pacchetto E, docs/tappa-3.md 2.7 e 5.4). Le password per le app sono cifrate dal sistema
// operativo (safeStorage: Portachiavi sul Mac, DPAPI su Windows) in `credenziali.json`, con la stessa scrittura
// atomica di `services.json`. Non escono mai dal processo principale, tranne verso il motore con `secret.get
// { kind: 'imap' }`, e solo per un account che un'automazione consentita e accesa usa davvero o durante una prova del
// collegamento chiesta dalla persona. Mai nei progetti, mai nei registri, mai nell'interfaccia: lì arriva solo se
// la password c'è. Non importa Electron: la cifratura arriva da fuori (`SystemCrypto`), come per i servizi AI.
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  checkAddress,
  isMicrosoft,
  MAIL_KINDS,
  securityOf,
  serverOf,
  type MailAccountInfo,
  type MailKind,
  type MailLogin,
  type SaveMailAccountInput,
  type SaveMailAccountResult,
} from '../shared/mail'
import type { SystemCrypto } from './profiles'

interface Stored {
  id: string
  kind: MailKind
  address: string
  host: string
  port: number
  /** La password cifrata, in base64. */
  password?: string
}

const MAX_ACCOUNTS = 50
const MAX_PASSWORD = 1000

function valid(p: unknown): p is Stored {
  const s = p as Partial<Stored> | null
  return (
    !!s &&
    typeof s.id === 'string' &&
    /^[a-z0-9-]{1,64}$/.test(s.id) &&
    MAIL_KINDS.includes(s.kind as MailKind) &&
    typeof s.address === 'string' &&
    typeof s.host === 'string' &&
    typeof s.port === 'number' &&
    (s.password === undefined || typeof s.password === 'string')
  )
}

export class CredentialStore {
  /** Gli account per cui è in corso una prova del collegamento: il motore può chiederne la password una volta. */
  private testing = new Set<string>()

  constructor(
    private file: string,
    private crypto: SystemCrypto,
  ) {}

  private read(): Stored[] {
    try {
      const data = JSON.parse(readFileSync(this.file, 'utf8')) as { accounts?: unknown }
      return Array.isArray(data.accounts) ? data.accounts.filter(valid) : []
    } catch {
      return []
    }
  }

  private write(accounts: Stored[]): void {
    mkdirSync(dirname(this.file), { recursive: true })
    const temporary = `${this.file}.tmp`
    writeFileSync(temporary, JSON.stringify({ version: 1, accounts }, null, 2), { encoding: 'utf8', mode: 0o600 })
    renameSync(temporary, this.file)
  }

  private info(a: Stored): MailAccountInfo {
    return { id: a.id, kind: a.kind, address: a.address, host: a.host, port: a.port, hasPassword: !!a.password }
  }

  list(): MailAccountInfo[] {
    return this.read().map((a) => this.info(a))
  }

  get(id: string): MailAccountInfo | null {
    const found = this.read().find((a) => a.id === id)
    return found ? this.info(found) : null
  }

  /** Senza id crea un account; con id ne cambia i campi. La password si cambia solo se data. */
  save(input: SaveMailAccountInput): SaveMailAccountResult {
    if (!input || !MAIL_KINDS.includes(input.kind)) return { ok: false, code: 'bad-host' }
    const address = checkAddress(typeof input.address === 'string' ? input.address : '')
    if (!address) return { ok: false, code: 'bad-address' }
    const server = serverOf(input.kind, input.host, input.port)
    if (server === 'bad-host' || server === 'bad-port') return { ok: false, code: server }
    // Microsoft non accetta più le password per IMAP: si dice subito, senza salvare (OAuth arriva nella tappa 4).
    if (isMicrosoft(address) || isMicrosoft(server.host)) return { ok: false, code: 'microsoft' }
    // Google mostra la password per le app a gruppi di quattro lettere separati da spazi: gli spazi non contano.
    const given = typeof input.password === 'string' ? input.password : ''
    const password = input.kind === 'gmail' ? given.replace(/\s+/g, '') : given.trim()
    if (password.length > MAX_PASSWORD) return { ok: false, code: 'no-password' }
    if (password && !this.crypto.available()) return { ok: false, code: 'no-keychain' }
    const accounts = this.read()
    let target: Stored
    if (input.id) {
      const found = accounts.find((a) => a.id === input.id)
      if (!found) return { ok: false, code: 'not-found' }
      // La password vale per il server e l'indirizzo a cui è stata data: se cambiano, quella vecchia si cancella.
      if (found.host !== server.host || found.address !== address || found.port !== server.port) delete found.password
      target = Object.assign(found, { kind: input.kind, address, host: server.host, port: server.port })
    } else {
      if (accounts.length >= MAX_ACCOUNTS) return { ok: false, code: 'not-found' }
      target = { id: randomUUID().slice(0, 8), kind: input.kind, address, host: server.host, port: server.port }
      accounts.push(target)
    }
    if (password) target.password = this.crypto.encrypt(password)
    if (!target.password) return { ok: false, code: 'no-password' }
    this.write(accounts)
    return { ok: true, account: this.info(target) }
  }

  remove(id: string): boolean {
    const accounts = this.read()
    const left = accounts.filter((a) => a.id !== id)
    if (left.length === accounts.length) return false
    this.write(left)
    return true
  }

  /** L'account con la password in chiaro, solo per il motore. Null se manca o se il sistema non sa decifrare. */
  login(id: string): MailLogin | null {
    const found = this.read().find((a) => a.id === id)
    if (!found?.password) return null
    let password: string
    try {
      password = this.crypto.decrypt(found.password)
    } catch {
      return null
    }
    return { host: found.host, port: found.port, security: securityOf(found.port), user: found.address, password }
  }

  /**
   * La risposta a `secret.get { kind: 'imap', of }`: il JSON dell'account, oppure null. Concessa solo se l'account
   * è in prova (`beginTest`) oppure se `usedByActive` dice che un'automazione consentita e accesa lo usa
   * (docs/tappa-3.md 2.7: "imap: concesso solo per l'account di un'automazione attiva consentita, o per mail.test").
   * Il valore non va mai scritto nel registro.
   */
  secretFor(id: string, usedByActive: (accountId: string) => boolean): string | null {
    if (!this.testing.has(id) && !usedByActive(id)) return null
    const login = this.login(id)
    return login ? JSON.stringify(login) : null
  }

  /** Apre la finestra della prova del collegamento: fino a `endTest` il motore può chiedere quella password. */
  beginTest(id: string): void {
    this.testing.add(id)
  }

  endTest(id: string): void {
    this.testing.delete(id)
  }
}

/** Vero se la configurazione di un innesco (come la registra `autorizzazioni.json`) è un'email su quell'account. */
export function usesAccount(trigger: unknown, accountId: string): boolean {
  const t = trigger as { kind?: unknown; accountId?: unknown } | null
  return !!t && t.kind === 'email' && t.accountId === accountId
}
