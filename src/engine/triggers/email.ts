// Innesco "Nuova email" (docs/tappa-3.md 5.4), pacchetto E.
//
// Ogni giro: collegamento all'account (la password la chiede `login` al principale, mai salvata qui), EXAMINE della
// cartella (sola lettura), gli UID nuovi dopo il cursore, al massimo 20 messaggi letti con BODY.PEEK fino a 1 MB,
// i più vecchi prima. Per ognuno che passa i filtri parte un'esecuzione con i campi dentro l'involucro `<email>`
// e `untrusted: true`. Arnia non segna i messaggi come letti e non cambia niente nella casella.
//
// Il cursore (`trigger_state`) è `uidValidity` più l'ultimo UID visto. Alla prima attivazione parte da UIDNEXT: solo
// le email che arrivano dopo. Se `uidValidity` cambia, il cursore riparte da UIDNEXT e la cronologia lo dice. La chiave
// di unicità è `email:<cartella>:<uidValidity>:<uid>` (decisione dell'autore: UIDVALIDITY:UID): prima si chiama `fire`,
// poi si salva il cursore, e se il motore si ferma in mezzo il vincolo UNIQUE scarta il doppione.
//
// Controllo: ogni 2, 5, 15 o 60 minuti (predefinito 5), oppure IDLE se il server lo sa fare, con un controllo comunque
// ogni 10 minuti. Errori di rete: si ritenta con un'attesa che raddoppia fino a 5 minuti. Password rifiutata,
// certificato non valido, account Microsoft, cartella sparita: l'automazione va in errore subito, senza nuovi tentativi
// (per non bloccare l'account). `sleep()` e `wake()` servono alla sospensione (docs/tappa-3-E.md).
import { isMicrosoft, matchesRule, parseEmailRule, type EmailRule, type MailErrorCode, type MailLogin } from '../../shared/mail'
import type { Lang } from '../../shared/modules'
import { imapSource } from '../mail/imap'
import { MAX_MESSAGE_BYTES, readMessage } from '../mail/parse'
import { classify, MailError, type MailSession, type MailSource } from '../mail/source'
import type { AutomationDef, Trigger, TriggerContext, TriggerFactory } from './types'

/** Messaggi letti per giro. Se ce ne sono di più, il giro dopo parte subito. */
export const BATCH = 20
const MORE_MS = 1_000
const IDLE_REFRESH_MS = 10 * 60_000
const IDLE_FALLBACK_MINUTES = 5
const FIRST_BACKOFF_MS = 15_000
const MAX_BACKOFF_MS = 5 * 60_000

/** Gli errori che non si aggiustano ritentando: l'automazione va in errore. */
const FATAL: ReadonlySet<MailErrorCode> = new Set(['auth', 'tls', 'microsoft', 'folder', 'no-account'])

export type EmailNote =
  | { kind: 'reset'; text: string }
  | { kind: 'offline'; code: MailErrorCode; text: string }
  | { kind: 'no-idle'; text: string }
  | { kind: 'unreadable'; uid: number; text: string }

export interface EmailOptions {
  /** La sorgente di posta: quella vera (imapflow) se manca, una finta nelle prove. */
  source?: MailSource
  /** L'account con la password: nel motore, `secret.get { kind: 'imap', of: accountId }` e `loginFromSecret`. */
  login?: (accountId: string, automation: AutomationDef) => Promise<MailLogin | null>
  lang?: () => Lang
  /** Il fuso per il campo `data`; quello del sistema se manca. */
  timeZone?: () => string | undefined
  /** Una riga per la cronologia o per il registro del motore. */
  note?: (automation: AutomationDef, note: EmailNote) => void
}

export interface EmailTrigger extends Trigger {
  /** Controlla subito e riapre IDLE: al risveglio dalla sospensione o quando torna la rete. */
  wake(): void
  /** Chiude il collegamento e non controlla finché non arriva `wake()`: alla sospensione. */
  sleep(): void
}

interface State {
  v: 1
  accountId: string
  folder: string
  uidValidity: string
  lastUid: number
}

function readState(value: unknown): State | null {
  if (!value || typeof value !== 'object') return null
  const s = value as Partial<State>
  if (s.v !== 1 || typeof s.accountId !== 'string' || typeof s.folder !== 'string' || typeof s.uidValidity !== 'string') return null
  if (typeof s.lastUid !== 'number' || !Number.isInteger(s.lastUid) || s.lastUid < 0) return null
  return { v: 1, accountId: s.accountId, folder: s.folder, uidValidity: s.uidValidity, lastUid: s.lastUid }
}

const FAIL_TEXT: Record<Lang, Record<MailErrorCode | 'invalid' | 'fire', string>> = {
  it: {
    auth: 'Il server di posta ha rifiutato l’indirizzo o la password per le app. Arnia non riprova, per non bloccare l’account: controlla la password nell’account di posta.',
    tls: 'Il collegamento al server di posta non è protetto o il certificato non è valido. Arnia non si collega.',
    microsoft: 'Gli account Outlook, Hotmail e Microsoft 365 non accettano più le password per le app: serviranno l’accesso con Microsoft, previsto più avanti.',
    folder: 'La cartella scelta non c’è più sul server. Scegline un’altra.',
    'no-account': 'L’account di posta di questa automazione non c’è più o non ha la password.',
    network: 'Il server di posta non risponde.',
    'too-big': 'Il messaggio è troppo grande.',
    other: 'Il server di posta ha dato un errore.',
    invalid: 'Le impostazioni dell’innesco email non sono valide.',
    fire: 'Non è stato possibile far partire l’esecuzione per una email.',
  },
  en: {
    auth: 'The mail server rejected the address or the app password. Arnia will not try again, so the account is not locked: check the password in the mail account.',
    tls: 'The connection to the mail server is not protected or its certificate is not valid. Arnia does not connect.',
    microsoft: 'Outlook, Hotmail and Microsoft 365 accounts no longer accept app passwords: sign-in with Microsoft will come later.',
    folder: 'The chosen folder is no longer on the server. Choose another one.',
    'no-account': 'The mail account of this automation is gone or has no password.',
    network: 'The mail server does not answer.',
    'too-big': 'The message is too large.',
    other: 'The mail server returned an error.',
    invalid: 'The email trigger settings are not valid.',
    fire: 'A run for an email could not be started.',
  },
}

class Stopped extends Error {}

export function createEmailTrigger(options: EmailOptions = {}): EmailTrigger {
  const lang = options.lang ?? (() => 'it' as Lang)
  let source: MailSource | null = options.source ?? null
  let ctx: TriggerContext | null = null
  let rule: EmailRule | null = null
  let state: State | null = null
  let session: MailSession | null = null
  let timer: unknown = null
  let running: Promise<void> | null = null
  let idle: AbortController | null = null
  let stopped = true
  let asleep = false
  let backoff = 0
  let offlineNoted = false
  let noIdleNoted = false

  const note = (n: EmailNote) => {
    if (ctx) options.note?.(ctx.automation, n)
  }

  const schedule = (ms: number) => {
    if (!ctx || stopped || asleep) return
    if (timer !== null) ctx.clock.clearTimeout(timer)
    timer = ctx.clock.setTimeout(() => {
      timer = null
      kick()
    }, ms)
  }

  const kick = () => {
    if (running || stopped || asleep) return
    running = loop().finally(() => {
      running = null
    })
  }

  const closeSession = async () => {
    const open = session
    session = null
    if (open) await open.close().catch(() => {})
  }

  const save = () => ctx?.state.set(state)

  async function connect(): Promise<MailSession> {
    if (session) return session
    if (!ctx || !rule) throw new Stopped()
    const login = options.login ? await options.login(rule.accountId, ctx.automation) : null
    if (stopped) throw new Stopped()
    if (!login) throw new MailError('no-account', 'account mancante')
    if (isMicrosoft(login.host) || isMicrosoft(login.user)) throw new MailError('microsoft', 'account Microsoft')
    source ??= imapSource()
    const opened = await source.open(login)
    if (stopped || asleep) {
      await opened.close().catch(() => {})
      throw new Stopped()
    }
    session = opened
    return opened
  }

  /** Un giro: vero se restano messaggi da leggere. */
  async function round(): Promise<boolean> {
    if (!ctx || !rule) throw new Stopped()
    const open = await connect()
    const status = await open.examine(rule.folder)
    if (stopped) throw new Stopped()
    const fresh = { v: 1 as const, accountId: rule.accountId, folder: rule.folder, uidValidity: status.uidValidity, lastUid: Math.max(0, status.uidNext - 1) }
    if (!state || state.accountId !== rule.accountId || state.folder !== rule.folder) {
      // Prima attivazione, o account o cartella cambiati: solo le email che arrivano da adesso.
      state = fresh
      save()
      return false
    }
    if (state.uidValidity !== status.uidValidity) {
      state = fresh
      save()
      const text =
        lang() === 'it'
          ? `La cartella “${rule.folder}” è stata riorganizzata dal server: Arnia riparte dalle email che arrivano da adesso.`
          : `The folder “${rule.folder}” was reorganised by the server: Arnia starts again from the emails that arrive from now on.`
      note({ kind: 'reset', text })
      return false
    }
    const uids = await open.newer(state.lastUid)
    const batch = uids.slice(0, BATCH)
    if (batch.length === 0) return false
    const messages = new Map((await open.read(batch, MAX_MESSAGE_BYTES)).map((m) => [m.uid, m]))
    for (const uid of batch) {
      if (stopped || asleep) throw new Stopped()
      const message = messages.get(uid)
      if (message) {
        const uidValidity = state.uidValidity
        let read = null
        try {
          read = await readMessage(message.source, {
            truncated: message.size > message.source.length,
            fallbackId: `${uidValidity}:${uid}`,
            lang: lang(),
            timeZone: options.timeZone?.(),
          })
        } catch {
          const text = lang() === 'it' ? `Una email (UID ${uid}) non si è potuta leggere ed è stata saltata.` : `An email (UID ${uid}) could not be read and was skipped.`
          note({ kind: 'unreadable', uid, text })
        }
        if (stopped || asleep) throw new Stopped()
        if (read && matchesRule(rule, read.from, read.subject)) {
          try {
            ctx.fire({ fields: { ...read.fields }, untrusted: true }, `email:${rule.folder}:${uidValidity}:${uid}`)
          } catch (error) {
            ctx.fail('email-fire', `${FAIL_TEXT[lang()].fire} ${error instanceof Error ? error.message : String(error)}`)
          }
        }
      }
      // Anche un messaggio sparito nel frattempo, o filtrato, fa avanzare il cursore.
      state.lastUid = uid
      save()
    }
    return uids.length > batch.length
  }

  async function loop(): Promise<void> {
    if (!ctx || !rule) return
    try {
      const more = await round()
      backoff = 0
      offlineNoted = false
      if (stopped || asleep) return
      if (more) return schedule(MORE_MS)
      if (rule.check === 'idle') {
        const open = session
        if (open?.canIdle) {
          idle = new AbortController()
          await open.waitForNews(IDLE_REFRESH_MS, idle.signal)
          idle = null
          // Arrivato qualcosa o passati 10 minuti: si controlla di nuovo, sullo stesso collegamento.
          return schedule(0)
        }
        if (!noIdleNoted) {
          noIdleNoted = true
          const text =
            lang() === 'it'
              ? `Il server non avvisa quando arriva una email: Arnia controlla ogni ${IDLE_FALLBACK_MINUTES} minuti.`
              : `The server does not announce new email: Arnia checks every ${IDLE_FALLBACK_MINUTES} minutes.`
          note({ kind: 'no-idle', text })
        }
      }
      await closeSession()
      schedule((rule.check === 'idle' ? IDLE_FALLBACK_MINUTES : rule.check) * 60_000)
    } catch (error) {
      idle = null
      await closeSession()
      if (stopped || asleep || error instanceof Stopped) return
      const code = classify(error)
      if (FATAL.has(code)) {
        stopped = true
        ctx.fail(`email-${code}`, FAIL_TEXT[lang()][code])
        return
      }
      backoff = backoff === 0 ? FIRST_BACKOFF_MS : Math.min(backoff * 2, MAX_BACKOFF_MS)
      if (!offlineNoted) {
        offlineNoted = true
        const text = `${FAIL_TEXT[lang()][code]} ${lang() === 'it' ? 'Arnia riprova più tardi.' : 'Arnia will try again later.'}`
        note({ kind: 'offline', code, text })
      }
      schedule(backoff)
    }
  }

  return {
    async start(context: TriggerContext) {
      ctx = context
      rule = parseEmailRule(context.automation.trigger)
      if (!rule) {
        context.fail('email-invalid', FAIL_TEXT[lang()].invalid)
        return
      }
      state = readState(context.state.get())
      stopped = false
      asleep = false
      backoff = 0
      schedule(0)
    },
    async stop() {
      stopped = true
      if (ctx && timer !== null) ctx.clock.clearTimeout(timer)
      timer = null
      idle?.abort()
      idle = null
      await closeSession()
    },
    wake() {
      if (stopped) return
      asleep = false
      backoff = 0
      idle?.abort()
      schedule(0)
    },
    sleep() {
      if (stopped) return
      asleep = true
      if (ctx && timer !== null) ctx.clock.clearTimeout(timer)
      timer = null
      idle?.abort()
      idle = null
      void closeSession()
    },
  }
}

/** Solo per le prove e per il registro: senza `login` ogni automazione va in errore `email-no-account`. */
export const factory: TriggerFactory | null = () => createEmailTrigger()
