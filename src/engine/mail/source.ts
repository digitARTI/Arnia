// La sorgente di posta: l'unico punto in cui l'innesco email parla con un server. Quella vera è in imap.ts
// (imapflow); le prove ne usano una finta con la stessa forma (decisione 4 dell'autore: nessun server IMAP finto
// come dipendenza). Così tutta la logica dell'innesco (cursore, filtri, limiti, errori, IDLE) si prova senza rete.
import type { MailErrorCode, MailFolder, MailLogin } from '../../shared/mail'

/** Lo stato di una cartella aperta in sola lettura (EXAMINE). */
export interface MailboxStatus {
  /** UIDVALIDITY come testo: è un numero a 32 bit, ma imapflow lo dà come bigint. */
  uidValidity: string
  uidNext: number
}

/** Un messaggio letto con BODY.PEEK, al massimo fino al tetto. */
export interface RawMessage {
  uid: number
  /** Il messaggio così com'è sul server, tagliato al tetto. */
  source: Uint8Array
  /** La dimensione intera sul server, se nota: più grande di `source` vuol dire tagliato. */
  size: number
}

/** Un collegamento aperto a un account. */
export interface MailSession {
  /** Vero se il server sa fare IDLE. */
  readonly canIdle: boolean
  /** Le cartelle dell'account. */
  folders(): Promise<MailFolder[]>
  /** Apre la cartella in sola lettura (EXAMINE): Arnia non cambia niente nella casella. */
  examine(folder: string): Promise<MailboxStatus>
  /** Gli UID della cartella aperta maggiori di `afterUid`, in ordine crescente. */
  newer(afterUid: number): Promise<number[]>
  /** Legge i messaggi con questi UID con BODY.PEEK (non li segna come letti), ognuno al massimo `maxBytes`. */
  read(uids: number[], maxBytes: number): Promise<RawMessage[]>
  /**
   * Aspetta con IDLE che arrivi qualcosa nella cartella aperta: vero se è arrivato un messaggio, falso allo scadere
   * di `ms` o con `signal` interrotto. Lancia un'eccezione se il collegamento cade.
   */
  waitForNews(ms: number, signal: AbortSignal): Promise<boolean>
  /** Aggiunge un messaggio a una cartella con i segni dati (APPEND): serve solo a "Salva bozza email". */
  append(folder: string, raw: Uint8Array, flags: string[]): Promise<void>
  /**
   * Gli UID dei messaggi della cartella aperta con questo Message-ID (SEARCH HEADER, che confronta per sottostringa).
   * Serve solo a controllare dopo un arresto se una bozza è stata salvata. Facoltativo: senza, la bozza resta da chiedere.
   */
  withMessageId?(messageId: string): Promise<number[]>
  close(): Promise<void>
}

export interface MailSource {
  open(login: MailLogin): Promise<MailSession>
}

/** Un errore della posta con il suo codice per la persona. */
export class MailError extends Error {
  constructor(
    readonly code: MailErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'MailError'
  }
}

const TLS_CODES = /^(CERT_|ERR_TLS_|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_(VERIFY|GET)_|ERR_SSL_|HOSTNAME_MISMATCH|STARTTLS)/
const NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'ETIMEOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENETDOWN',
  'EPIPE',
  'NoConnection',
  'EConnectionClosed',
  'ClosedAfterConnectText',
  'ClosedAfterConnectTLS',
  'StateLogout',
  'ETHROTTLE',
])

/**
 * Il codice di un errore di imapflow, del socket o di TLS. La password rifiutata è `auth` (l'innesco non ritenta,
 * per non bloccare l'account); un certificato non valido o STARTTLS mancante è `tls` (non si ritenta: non si
 * aggiusta da solo); la rete è `network` (si ritenta con attesa crescente).
 */
export function classify(error: unknown): MailErrorCode {
  if (error instanceof MailError) return error.code
  const e = (error ?? {}) as { code?: unknown; authenticationFailed?: unknown; serverResponseCode?: unknown; tlsFailed?: unknown; responseText?: unknown; message?: unknown }
  const code = typeof e.code === 'string' ? e.code : ''
  const response = typeof e.serverResponseCode === 'string' ? e.serverResponseCode.toUpperCase() : ''
  const text = `${typeof e.responseText === 'string' ? e.responseText : ''} ${typeof e.message === 'string' ? e.message : ''}`
  if (e.authenticationFailed === true || response === 'AUTHENTICATIONFAILED' || response === 'AUTHORIZATIONFAILED') return 'auth'
  if (e.tlsFailed === true || TLS_CODES.test(code) || /STARTTLS/i.test(text)) return 'tls'
  if (response === 'NONEXISTENT' || /mailbox (doesn.t|does not) exist|unknown mailbox|no such (mailbox|folder)/i.test(text)) return 'folder'
  if (NETWORK_CODES.has(code) || /^E[A-Z]+$/.test(code)) return 'network'
  return 'other'
}
