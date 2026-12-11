// Le parole del pannello Automazioni: stati, cause, inneschi, durate, spese e domande in coda.
// Funzioni pure: il pannello e le prove le usano allo stesso modo.
import type { Lang } from '../../../shared/modules'
import { describe as describeRule, parseRule } from '../../../shared/schedule'
import type { MessageKey, Translate } from '../i18n'
import type { AutomationItem, HistoryRow, RunStatus } from './api'

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const str = (value: unknown): string => (typeof value === 'string' ? value : '')

const WHY = new Set([
  'day-cap',
  'month-cap',
  'busy',
  'queue-full',
  'stop-all',
  'expired',
  'removed',
  'too-many-recoveries',
  'engine-stopped',
  'shutdown',
  'invalid-snapshot',
  'not-allowed',
  'too-many-runs',
  'trigger-failed',
  'refused',
  'unavailable',
  'file-permission',
  'file-missing',
  'file-watch',
  'file-invalid',
  'file-fire',
  'folder-not-allowed',
  'webhook-port-busy',
  'webhook-invalid',
  'webhook-no-secret',
  'webhook-duplicate',
  'no-keychain',
  'email-auth',
  'email-tls',
  'email-microsoft',
  'email-folder',
  'email-no-account',
  'email-network',
  'email-invalid',
  'email-fire',
  'email-reset',
])

/** Un codice di causa del motore o del principale, in parole. */
export function whyText(code: string | null | undefined, t: Translate): string {
  const key = code ?? ''
  return WHY.has(key) ? t(`auto.why.${key}` as MessageKey) : t('auto.why.other', { code: key })
}

/** Lo stato di un'automazione a parole: mai il solo colore. */
export function stateText(item: AutomationItem, paused: boolean, t: Translate): string {
  if (item.state === 'error') return t('auto.panel.state.error', { why: whyText(item.stateDetail, t) })
  const base = !item.enabled ? t('auto.panel.state.off') : paused ? t('auto.panel.state.paused') : t('auto.panel.state.on')
  const extra = [item.running > 0 ? t('auto.panel.state.running') : '', item.queued > 0 ? t('auto.panel.state.queued', { n: String(item.queued) }) : '']
  const text = [base, ...extra].filter(Boolean).join(', ')
  return item.cycleRisk?.length ? `${text}. ${t('auto.panel.state.cycle')}` : text
}

/** "a, b e c": un elenco per la persona. */
export const listText = (items: readonly string[], t: Translate): string =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')}${t('auto.list.and')}${items.at(-1)}`

/** Il rischio di ciclo di un'automazione su cartella, per intero (la sezione "Da controllare" del pannello). */
export const cycleText = (item: AutomationItem, t: Translate): string =>
  t('auto.panel.cycle', { name: item.name, folders: listText(item.cycleRisk ?? [], t), n: String(item.maxRunsDay) })

const KIND_KEY = {
  schedule: 'auto.form.trigger.schedule',
  file: 'auto.form.trigger.file',
  webhook: 'auto.form.trigger.webhook',
  email: 'auto.form.trigger.email',
} as const satisfies Record<string, MessageKey>

/** Il nome del tipo di innesco. */
export const kindText = (kind: string, t: Translate): string => (kind in KIND_KEY ? t(KIND_KEY[kind as keyof typeof KIND_KEY]) : t('auto.history.trigger.unknown'))

/** L'innesco in parole per la tabella: per l'orario la regola ("Ogni giorno feriale alle 8:30"). */
export function triggerText(item: Pick<AutomationItem, 'triggerKind' | 'trigger'>, lang: Lang, t: Translate): string {
  if (item.triggerKind === 'schedule') {
    const rule = parseRule(item.trigger)
    if (rule) return describeRule(rule, lang)
  }
  return kindText(item.triggerKind, t)
}

export const statusText = (status: RunStatus | string, t: Translate): string => t(`auto.status.${status}` as MessageKey) || status

/** Quanto è durata un'esecuzione, breve: "4 s", "2 min 5 s", "1 h 5 min". */
export function durationText(row: Pick<HistoryRow, 'started_at' | 'ended_at'>, t: Translate): string {
  if (row.started_at === null || row.ended_at === null || row.ended_at < row.started_at) return '—'
  const seconds = Math.round((row.ended_at - row.started_at) / 1000)
  if (seconds < 60) return t('auto.history.seconds', { n: String(seconds) })
  if (seconds < 3600) return t('auto.history.minutes', { m: String(Math.floor(seconds / 60)), s: String(seconds % 60) })
  return t('auto.history.hours', { h: String(Math.floor(seconds / 3600)), m: String(Math.floor((seconds % 3600) / 60)) })
}

/** La spesa in dollari; nessuna spesa registrata si dice con un trattino, zero con "gratis". */
export function costText(value: number | null, lang: Lang, t: Translate): string {
  if (value === null || !Number.isFinite(value)) return t('auto.history.noCost')
  if (value === 0) return t('auto.history.free')
  return new Intl.NumberFormat(lang, { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(value)
}

function clockOf(utc: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: '2-digit', hourCycle: 'h23', timeZone }).formatToParts(utc)
  const h = parts.find((p) => p.type === 'hour')?.value ?? ''
  const m = parts.find((p) => p.type === 'minute')?.value ?? ''
  return `${Number(h)}:${m}`
}

/** Da che cosa è partita un'esecuzione: "a mano", "file fattura.pdf", "ore 8:00, recuperata". */
export function historyTriggerText(
  row: Pick<HistoryRow, 'kind' | 'automation_id' | 'trigger_json'>,
  _lang: Lang,
  t: Translate,
  timeZone: string,
  /** Il tipo dell'innesco dell'automazione, se si conosce: il motore non lo scrive in `trigger_json`. */
  triggerKind?: string,
): string {
  if (row.kind === 'rerun') return t('auto.history.trigger.rerun')
  if (!row.automation_id || row.kind === 'manual' || row.kind === 'chat' || row.kind === 'case') return t('auto.history.trigger.manual')
  let data: unknown = null
  try {
    data = row.trigger_json ? (JSON.parse(row.trigger_json) as unknown) : null
  } catch {
    data = null
  }
  if (!isObject(data)) return t('auto.history.trigger.unknown')
  const fields = isObject(data.fields) ? data.fields : {}
  // Il motore salva solo i campi: il tipo viene dall'automazione, oppure si riconosce dai campi che ogni innesco scrive.
  const kind =
    typeof data.kind === 'string'
      ? data.kind
      : (triggerKind ??
        (typeof data.due === 'number' ? 'schedule' : 'percorso' in fields ? 'file' : 'corpo' in fields ? 'webhook' : 'da' in fields || 'oggetto' in fields ? 'email' : undefined))
  switch (kind) {
    case 'file': {
      const name = str(fields.nome) || str(fields.name) || str(fields.file)
      return name ? t('auto.history.trigger.file', { name }) : kindText('file', t)
    }
    case 'email': {
      // `mittente` arriva chiuso nell'involucro dei dati non fidati: si mostra l'indirizzo semplice di `rispondi_a`.
      const from = str(fields.da) || str(fields.from) || str(fields.rispondi_a) || (str(fields.mittente).startsWith('<') ? '' : str(fields.mittente))
      return from ? t('auto.history.trigger.email', { from }) : kindText('email', t)
    }
    case 'webhook':
      return t('auto.history.trigger.webhook')
    case 'schedule': {
      const due = typeof data.due === 'number' ? data.due : null
      const time = due !== null ? clockOf(due, timeZone) : ''
      if (!time) return kindText('schedule', t)
      const caught = str(fields.recuperata) === 'sì' || fields.recuperata === true
      return t(caught ? 'auto.history.trigger.recovered' : 'auto.history.trigger.schedule', { time })
    }
    default:
      return t('auto.history.trigger.unknown')
  }
}

/** Che cosa chiede una domanda di contenuto in coda; `name` dà il nome di un modulo dal suo codice. */
export function pendingWhat(item: { kind: string; question: unknown }, t: Translate, name: (moduleId: string) => string = (id) => id): string {
  const q = isObject(item.question) ? item.question : {}
  const module = name(str(q.moduleId))
  switch (item.kind) {
    case 'input':
      return t('auto.pending.what.input', { name: module })
    case 'review':
      return t('auto.pending.what.review', { name: module })
    case 'step':
      return t('auto.pending.what.step', { name: module })
    case 'unknown-effect':
      return t('auto.pending.what.unknown-effect', { name: module, tool: [str(q.server), str(q.tool)].filter(Boolean).join('/') })
    default:
      return t('auto.pending.what.confirm', { name: module })
  }
}

/** Che cosa chiede una conferma di sicurezza in coda (`confirms:list`). */
export function confirmWhat(item: { kind: string; module: string; target: string }, t: Translate): string {
  const kinds = ['write', 'server-tool', 'site', 'move', 'draft'] as const
  const kind = kinds.find((k) => k === item.kind)
  if (item.target && kind) return t(`auto.pending.what.${kind}`, { target: item.target })
  return t('auto.pending.what.confirm', { name: item.module })
}

/** Dopo "Ferma tutto": quante esecuzioni si sono fermate, e che le automazioni restano in pausa. */
export function stoppedText(stopped: number, t: Translate): string {
  return stopped === 0 ? t('auto.panel.stopped.none') : stopped === 1 ? t('auto.panel.stopped.one') : t('auto.panel.stopped', { n: String(stopped) })
}
