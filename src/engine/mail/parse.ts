// Da un messaggio grezzo ai campi dati dell'innesco: mittente, oggetto, data, testo, allegati, id
// (docs/tappa-3.md 5.4). Tutto ciò che viene dal messaggio è un dato non fidato (8.2, docs/tappa-3-S.md):
// ogni campo che arriva da fuori va dentro l'involucro `<email …>` che il testo non può chiudere, e l'esecuzione
// parte con `untrusted: true`. Gli allegati non si aprono: se ne passano solo i nomi.
import { simpleParser, type AddressObject } from 'mailparser'
import type { Lang } from '../../shared/modules'
import { checkAddress } from '../../shared/mail'
import { wrapUntrusted } from '../../shared/policy'

/** Il tetto del messaggio letto dal server: oltre, si taglia (5.4, "corpo letto fino a 1 MB"). */
export const MAX_MESSAGE_BYTES = 1024 * 1024
/**
 * Il tetto del testo passato al progetto, in caratteri: con l'involucro e la nota sul taglio resta sotto i 100 000
 * caratteri che il protocollo accetta per una risposta a un Ingresso (src/shared/protocol.ts, `answers`).
 */
export const MAX_TEXT_CHARS = 95_000
/** L'HTML oltre questa lunghezza non si converte in testo: un HTML enorme non blocca il motore. */
const MAX_HTML_CHARS = 2 * MAX_MESSAGE_BYTES
const MAX_ATTACHMENTS = 50
const MAX_LINE = 500

export interface MailFields {
  mittente: string
  oggetto: string
  data: string
  testo: string
  allegati: string
  id: string
  /**
   * Solo l'indirizzo del mittente, controllato con `checkAddress`, oppure vuoto: è l'unico campo fuori
   * dall'involucro, perché serve come destinatario a Salva bozza email (docs/tappa-3-HT.md).
   */
  rispondi_a: string
}

/** Ciò che serve ai filtri e alla cronologia, prima dell'involucro. */
export interface ReadMessage {
  from: string
  subject: string
  messageId: string | null
  fields: MailFields
}

/** Caratteri di controllo C0 e C1. */
const isControl = (code: number) => code < 0x20 || (code >= 0x7f && code <= 0x9f)
/** Caratteri invisibili: spazi a larghezza zero, segni di direzione e di isolamento, BOM. */
const isInvisible = (code: number) => (code >= 0x200b && code <= 0x200f) || (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069) || code === 0xfeff
/** Toglie i caratteri che `drop` indica, mettendo `put` al loro posto. */
function strip(text: string, drop: (code: number) => boolean, put: string): string {
  let out = ''
  for (const ch of text) out += drop(ch.codePointAt(0)!) ? put : ch
  return out
}

/** Una riga sola, senza caratteri di controllo né caratteri invisibili che cambiano il verso del testo. */
function oneLine(text: string, max = MAX_LINE): string {
  return strip(text, (c) => isControl(c) || isInvisible(c), ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

/** Il testo del corpo: senza caratteri di controllo (tranne a capo e tabulazione) e senza quelli che cambiano verso. */
function body(text: string): string {
  const keep = (c: number) => c === 0x0a || c === 0x09
  return strip(text.replace(/\r\n?/g, '\n'), (c) => (isControl(c) && !keep(c)) || (isInvisible(c) && c > 0x200f), '')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim()
}

function addresses(value: AddressObject | AddressObject[] | undefined): string {
  const list = Array.isArray(value) ? value : value ? [value] : []
  return oneLine(
    list
      .flatMap((a) => a.value)
      .map((a) => (a.name && a.address ? `${a.name} <${a.address}>` : (a.address ?? a.name ?? '')))
      .filter(Boolean)
      .join(', '),
  )
}

/** L'indirizzo a cui rispondere: un solo mittente con un indirizzo valido. Reply-To non conta, apposta. */
function replyAddress(value: AddressObject | AddressObject[] | undefined): string {
  const list = (Array.isArray(value) ? value : value ? [value] : []).flatMap((a) => a.value)
  if (list.length !== 1 || list[0].group) return ''
  return checkAddress(oneLine(list[0].address ?? '', 254)) ?? ''
}

function dateText(date: Date | undefined, lang: Lang, timeZone?: string): string {
  if (!date || Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat(lang === 'it' ? 'it-IT' : 'en-GB', { dateStyle: 'full', timeStyle: 'short', ...(timeZone ? { timeZone } : {}) }).format(date)
}

const TRUNCATED = { it: '[Il messaggio era troppo lungo: Arnia ne ha letto solo l’inizio.]', en: '[The message was too long: Arnia read only the beginning.]' } as const
const NO_TEXT = { it: '[Messaggio senza testo.]', en: '[Message without text.]' } as const

/**
 * Legge un messaggio. `truncated` è vero se il server ne aveva di più del tetto: il testo lo dice.
 * `fallbackId` vale come `id` quando manca il Message-ID (di solito `uidValidity:uid`).
 */
export async function readMessage(
  source: Uint8Array,
  options: { truncated: boolean; fallbackId: string; lang: Lang; timeZone?: string },
): Promise<ReadMessage> {
  const raw = Buffer.from(source.subarray(0, MAX_MESSAGE_BYTES))
  const mail = await simpleParser(raw, {
    skipImageLinks: true,
    skipTextToHtml: true,
    skipTextLinks: true,
    maxHtmlLengthToParse: MAX_HTML_CHARS,
    keepCidLinks: true,
  })
  const from = addresses(mail.from)
  const subject = oneLine(mail.subject ?? '', 1000)
  const messageId = mail.messageId ? oneLine(mail.messageId, 300) : null
  let text = body(mail.text ?? '')
  const truncated = options.truncated || source.length > MAX_MESSAGE_BYTES || text.length > MAX_TEXT_CHARS
  if (text.length > MAX_TEXT_CHARS) text = text.slice(0, MAX_TEXT_CHARS)
  if (!text) text = NO_TEXT[options.lang]
  if (truncated) text = `${text}\n\n${TRUNCATED[options.lang]}`
  const names = mail.attachments
    .slice(0, MAX_ATTACHMENTS)
    .map((a) => oneLine(a.filename ?? '', 200) || (options.lang === 'it' ? 'senza nome' : 'unnamed'))
  const more = mail.attachments.length - names.length
  if (more > 0) names.push(options.lang === 'it' ? `e altri ${more}` : `and ${more} more`)
  const date = dateText(mail.date, options.lang, options.timeZone)
  const id = messageId ?? options.fallbackId
  const wrap = (field: string, value: string) => wrapUntrusted('email', { campo: field }, value)
  return {
    from,
    subject,
    messageId,
    fields: {
      mittente: wrap('mittente', from),
      oggetto: wrap('oggetto', subject),
      data: date,
      testo: wrapUntrusted('email', { from, subject, date }, text),
      allegati: wrap('allegati', names.join('\n')),
      id: wrap('id', id),
      rispondi_a: replyAddress(mail.from),
    },
  }
}
