// "Salva bozza email" (decisione 3 dell'autore): IMAP APPEND nella cartella Bozze dello stesso account, con il
// segno `\Draft`. Qui solo la capacità: il modulo del progetto e il template li fa il pacchetto T, passando dal
// cancello con l'approvazione umana accesa (contratto in docs/tappa-3-E.md). Nessun invio: la bozza resta nella
// casella e la manda la persona.
import { randomUUID } from 'node:crypto'
import { checkAddress, type MailErrorCode, type MailFolder, type MailLogin } from '../../shared/mail'
import { classify, MailError, type MailSource } from './source'

export interface Draft {
  /** A chi: uno o più indirizzi. Vuoto va bene (una bozza senza destinatario). */
  to: string[]
  subject: string
  /** Il testo semplice della bozza. */
  text: string
  /** Il Message-ID del messaggio a cui si risponde, per tenere insieme la conversazione. */
  inReplyTo?: string
}

export type SaveDraftResult = { ok: true; folder: string } | { ok: false; code: MailErrorCode | 'bad-draft' | 'no-drafts' }

/** Il tetto di una bozza: abbastanza per una risposta lunga, mai un modo per riempire la casella. */
export const MAX_DRAFT_CHARS = 100_000

/** Una riga di intestazione non deve poter andare a capo: niente CR, LF, NUL. */
const header = (text: string) => text.replace(/[\r\n\0]+/g, ' ').trim()

/** RFC 2047: un'intestazione con caratteri non ASCII si scrive in UTF-8 base64, a pezzi. */
function encodeWord(text: string): string {
  const clean = header(text)
  if (/^[\x20-\x7e]*$/.test(clean)) return clean
  const parts: string[] = []
  let chunk = ''
  for (const ch of clean) {
    if (Buffer.byteLength(chunk + ch, 'utf8') > 45) {
      parts.push(chunk)
      chunk = ''
    }
    chunk += ch
  }
  if (chunk) parts.push(chunk)
  return parts.map((p) => `=?UTF-8?B?${Buffer.from(p, 'utf8').toString('base64')}?=`).join('\r\n ')
}

const base64Lines = (text: string) => (Buffer.from(text, 'utf8').toString('base64').match(/.{1,76}/g) ?? []).join('\r\n')

/** Il messaggio RFC 5322 della bozza, oppure null se un campo non va. */
export function buildDraft(draft: Draft, from: string, now: Date = new Date()): string | null {
  const sender = checkAddress(from)
  const to = draft.to.map((a) => checkAddress(a))
  if (!sender || to.some((a) => a === null) || to.length > 50) return null
  if (draft.text.length > MAX_DRAFT_CHARS || draft.subject.length > 1000) return null
  const domain = sender.slice(sender.indexOf('@') + 1)
  const lines = [
    `From: ${sender}`,
    ...(to.length ? [`To: ${to.join(', ')}`] : []),
    `Subject: ${encodeWord(draft.subject)}`,
    `Date: ${now.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomUUID()}@${domain}>`,
  ]
  const reply = draft.inReplyTo ? header(draft.inReplyTo) : ''
  if (/^<[^<>\s]{1,300}>$/.test(reply)) lines.push(`In-Reply-To: ${reply}`, `References: ${reply}`)
  lines.push('MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', 'X-Mailer: Arnia', '', base64Lines(draft.text.replace(/\r?\n/g, '\r\n')), '')
  return lines.join('\r\n')
}

const DRAFT_NAMES = ['drafts', 'bozze', 'draft', 'brouillons', 'entwürfe', 'borradores']

/** La cartella Bozze: quella che il server segna `\Drafts`, altrimenti una dal nome noto. */
export function draftsFolder(folders: MailFolder[]): string | null {
  const marked = folders.find((f) => f.specialUse === '\\Drafts')
  if (marked) return marked.path
  const named = folders.find((f) => DRAFT_NAMES.includes(f.name.toLowerCase()))
  return named?.path ?? null
}

/** Salva la bozza nella cartella Bozze dello stesso account. Non manda niente. */
export async function saveDraft(source: MailSource, login: MailLogin, draft: Draft, now?: Date): Promise<SaveDraftResult> {
  const raw = buildDraft(draft, login.user, now)
  if (raw === null) return { ok: false, code: 'bad-draft' }
  let session
  try {
    session = await source.open(login)
  } catch (error) {
    return { ok: false, code: classify(error) }
  }
  try {
    const folder = draftsFolder(await session.folders())
    if (!folder) return { ok: false, code: 'no-drafts' }
    await session.append(folder, Buffer.from(raw, 'utf8'), ['\\Draft'])
    return { ok: true, folder }
  } catch (error) {
    return { ok: false, code: error instanceof MailError ? error.code : classify(error) }
  } finally {
    await session.close().catch(() => {})
  }
}
