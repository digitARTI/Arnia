// La sorgente di posta vera, con imapflow. Solo TLS: 993 con TLS dall'inizio, ogni altra porta con STARTTLS
// obbligatorio (`doSTARTTLS: true`: senza, il collegamento non parte). Certificati controllati sempre.
// Niente registro di imapflow: potrebbe contenere indirizzi, oggetti e, con `logRaw`, il testo dei comandi.
// IMAP vero non si prova in automatico (decisione 4): i passi della prova a mano sono in docs/tappa-3-E.md.
import { ImapFlow, type ListResponse } from 'imapflow'
import type { MailFolder, MailLogin } from '../../shared/mail'
import { MailError, type MailSession, type MailSource, type RawMessage } from './source'

const CONNECT_MS = 20_000
const SOCKET_MS = 5 * 60_000

const folderOf = (item: ListResponse): MailFolder => ({
  path: item.path,
  name: item.name,
  ...(item.specialUse ? { specialUse: item.specialUse } : {}),
})

class ImapSession implements MailSession {
  constructor(private client: ImapFlow) {}

  get canIdle(): boolean {
    return this.client.capabilities.has('IDLE')
  }

  async folders(): Promise<MailFolder[]> {
    const list = await this.client.list()
    return list.filter((item) => !item.flags.has('\\Noselect') && !item.flags.has('\\NonExistent')).map(folderOf)
  }

  async examine(folder: string) {
    const box = await this.client.mailboxOpen(folder, { readOnly: true })
    return { uidValidity: String(box.uidValidity), uidNext: box.uidNext }
  }

  async newer(afterUid: number): Promise<number[]> {
    // "n:*" restituisce sempre almeno l'ultimo messaggio, anche se ha UID minore di n: si filtra.
    const found = await this.client.search({ uid: `${afterUid + 1}:*` }, { uid: true })
    if (!Array.isArray(found)) return []
    return found.filter((uid) => uid > afterUid).sort((a, b) => a - b)
  }

  async read(uids: number[], maxBytes: number): Promise<RawMessage[]> {
    if (uids.length === 0) return []
    const out: RawMessage[] = []
    // `source` con `maxLength` diventa BODY.PEEK[]<0.maxBytes>: non segna come letto e non scarica oltre il tetto.
    for await (const msg of this.client.fetch(uids.join(','), { uid: true, size: true, source: { start: 0, maxLength: maxBytes } }, { uid: true })) {
      if (!msg.source) continue
      out.push({ uid: msg.uid, source: msg.source, size: typeof msg.size === 'number' ? msg.size : msg.source.length })
    }
    return out.sort((a, b) => a.uid - b.uid)
  }

  waitForNews(ms: number, signal: AbortSignal): Promise<boolean> {
    const client = this.client
    return new Promise<boolean>((resolve, reject) => {
      let done = false
      const finish = (value: boolean, error?: unknown) => {
        if (done) return
        done = true
        clearTimeout(timer)
        client.off('exists', onExists)
        client.off('close', onClose)
        signal.removeEventListener('abort', onAbort)
        if (error) reject(error)
        else resolve(value)
      }
      const onExists = (data: { count: number; prevCount: number }) => {
        if (data.count > data.prevCount) finish(true)
      }
      const onClose = () => finish(false, new MailError('network', 'collegamento chiuso'))
      const onAbort = () => finish(false)
      const timer = setTimeout(() => finish(false), ms)
      client.on('exists', onExists)
      client.on('close', onClose)
      signal.addEventListener('abort', onAbort)
      if (signal.aborted) return finish(false)
      // Il prossimo comando (o la chiusura) interrompe IDLE da solo.
      client.idle().catch((error: unknown) => finish(false, error))
    })
  }

  async append(folder: string, raw: Uint8Array, flags: string[]): Promise<void> {
    const done = await this.client.append(folder, Buffer.from(raw), flags)
    if (!done) throw new MailError('other', 'APPEND rifiutato')
  }

  async withMessageId(messageId: string): Promise<number[]> {
    const found = await this.client.search({ header: { 'message-id': messageId } }, { uid: true })
    return Array.isArray(found) ? found : []
  }

  async close(): Promise<void> {
    try {
      await this.client.logout()
    } catch {
      this.client.close()
    }
  }
}

/** La sorgente vera. `connect` è sostituibile solo per controllare le opzioni nelle prove. */
export function imapSource(connect: (options: ConstructorParameters<typeof ImapFlow>[0]) => ImapFlow = (o) => new ImapFlow(o)): MailSource {
  return {
    async open(login: MailLogin): Promise<MailSession> {
      const client = connect(imapOptions(login))
      // Senza un ascoltatore un errore del socket dopo il collegamento chiuderebbe il processo del motore.
      client.on('error', () => {})
      await client.connect()
      return new ImapSession(client)
    },
  }
}

/** Le opzioni di imapflow per un account: separate per provarle senza rete. */
export function imapOptions(login: MailLogin): ConstructorParameters<typeof ImapFlow>[0] {
  const tls = login.security === 'tls'
  return {
    host: login.host,
    port: login.port,
    secure: tls,
    ...(tls ? {} : { doSTARTTLS: true }),
    servername: login.host,
    auth: { user: login.user, pass: login.password },
    tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    logger: false,
    emitLogs: false,
    logRaw: false,
    disableAutoIdle: true,
    connectionTimeout: CONNECT_MS,
    greetingTimeout: CONNECT_MS,
    socketTimeout: SOCKET_MS,
    clientInfo: { name: 'Arnia' },
  }
}
