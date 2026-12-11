// Il modello dell'innesco "A orario" (docs/tappa-3.md, 5.1): funzioni pure, usate dal motore e dall'interfaccia.
// Senza librerie di date: le ore locali si leggono con Intl.DateTimeFormat nel fuso dato, e l'istante di un'ora
// locale si trova provando gli scarti del fuso prima e dopo. Le ore sono testi "HH:MM", ora locale.
//
// Ore che non esistono (primavera): si parte al primo istante valido dopo. Ore che esistono due volte
// (autunno): si parte solo la prima volta. "Ogni N ore" e "ogni N minuti" contano ore reali da un'ancora.
import { z } from 'zod'
import type { Lang } from './modules'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
const timesSchema = z.array(timeSchema).min(1).max(24)
const daySchema = z.number().int().min(0).max(6)

const ruleSchema = z.discriminatedUnion('repeat', [
  z.strictObject({ repeat: z.literal('daily'), times: timesSchema }),
  z.strictObject({ repeat: z.literal('weekdays'), times: timesSchema }),
  /** `days`: 0 domenica … 6 sabato, come Date.getDay. */
  z.strictObject({ repeat: z.literal('days'), days: z.array(daySchema).min(1).max(7), times: timesSchema }),
  z.strictObject({ repeat: z.literal('monthly'), day: z.union([z.number().int().min(1).max(31), z.literal('last')]), time: timeSchema }),
  /** `anchor`: l'istante UTC da cui si contano le ore (withAnchor). */
  z.strictObject({ repeat: z.literal('hours'), every: z.number().int().min(1).max(24), from: timeSchema, anchor: z.number().int() }),
  z.strictObject({ repeat: z.literal('minutes'), every: z.number().int().min(5).max(60), anchor: z.number().int() }),
])

export type ScheduleRule = z.infer<typeof ruleSchema>
export type Repeat = ScheduleRule['repeat']
export const REPEATS: readonly Repeat[] = ['daily', 'weekdays', 'days', 'monthly', 'hours', 'minutes']

/** Una regola senza ancora, come esce dai campi del modulo prima di withAnchor. */
export type ScheduleDraft =
  | Exclude<ScheduleRule, { repeat: 'hours' } | { repeat: 'minutes' }>
  | { repeat: 'hours'; every: number; from: string; anchor?: number }
  | { repeat: 'minutes'; every: number; anchor?: number }

/** Legge una regola salvata; null se non è valida. Le ore escono in ordine e senza doppioni. */
export function parseRule(value: unknown): ScheduleRule | null {
  const parsed = ruleSchema.safeParse(value)
  if (!parsed.success) return null
  const rule = parsed.data
  if (rule.repeat === 'days') return { ...rule, days: [...new Set(rule.days)].sort(), times: [...new Set(rule.times)].sort() }
  if ('times' in rule) return { ...rule, times: [...new Set(rule.times)].sort() }
  return rule
}

/** Un'ora scritta da una persona: "8", "8:30", "08.30". Ritorna "HH:MM" oppure null. */
export function parseTime(text: string): string | null {
  const match = /^(\d{1,2})(?:[:.](\d{2}))?$/.exec(text.trim())
  if (!match) return null
  const h = Number(match[1])
  const m = match[2] === undefined ? 0 : Number(match[2])
  if (h > 23 || m > 59) return null
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

const hm = (time: string) => {
  const [h, m] = time.split(':').map(Number)
  return { h, m }
}

// --- Ore locali -------------------------------------------------------------------------------------------

const formatters = new Map<string, Intl.DateTimeFormat>()
function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    })
    formatters.set(timeZone, f)
  }
  return f
}

interface Wall {
  y: number
  mo: number
  d: number
  h: number
  mi: number
}

/** L'ora sull'orologio, nel fuso, di un istante. */
function wallOf(utc: number, timeZone: string): Wall {
  const parts: Record<string, number> = {}
  for (const p of partsFormatter(timeZone).formatToParts(new Date(utc))) if (p.type !== 'literal') parts[p.type] = Number(p.value)
  return { y: parts.year, mo: parts.month, d: parts.day, h: parts.hour % 24, mi: parts.minute }
}

/** L'ora sull'orologio come numero confrontabile (millisecondi come se fosse UTC). */
const wallMs = (w: Wall) => Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi)
const floorMinute = (utc: number) => Math.floor(utc / MINUTE) * MINUTE
/** Lo scarto del fuso in un istante. */
const offsetAt = (utc: number, timeZone: string) => wallMs(wallOf(utc, timeZone)) - floorMinute(utc)

/**
 * Il primo istante in cui l'orologio del fuso segna `wall`; se quell'ora non esiste (cambio di primavera),
 * il primo istante valido dopo.
 */
function instantOf(wall: Wall, timeZone: string): number {
  const target = wallMs(wall)
  const offsets = new Set([offsetAt(target - 2 * 86_400_000, timeZone), offsetAt(target, timeZone), offsetAt(target + 2 * 86_400_000, timeZone)])
  const tries = [...offsets].map((o) => target - o).sort((a, b) => a - b)
  for (const t of tries) if (wallMs(wallOf(t, timeZone)) === target) return t
  // Ora che non esiste: tra il primo e l'ultimo tentativo l'orologio salta; si cerca il primo minuto dopo il salto.
  let lo = tries[0]
  let hi = tries[tries.length - 1]
  while (hi - lo > MINUTE) {
    const mid = floorMinute(lo + (hi - lo) / 2)
    if (wallMs(wallOf(mid, timeZone)) >= target) hi = mid
    else lo = mid
  }
  return hi
}

/** Il giorno di calendario, con k giorni in più (anche negativi). */
function addDays(w: Pick<Wall, 'y' | 'mo' | 'd'>, k: number) {
  const date = new Date(Date.UTC(w.y, w.mo - 1, w.d + k))
  return { y: date.getUTCFullYear(), mo: date.getUTCMonth() + 1, d: date.getUTCDate(), weekday: date.getUTCDay() }
}
const daysInMonth = (y: number, mo: number) => new Date(Date.UTC(y, mo, 0)).getUTCDate()

/** Il giorno locale di un istante, "AAAA-MM-GG". */
export function localDay(utc: number, timeZone: string): string {
  const w = wallOf(utc, timeZone)
  return `${w.y}-${String(w.mo).padStart(2, '0')}-${String(w.d).padStart(2, '0')}`
}

// --- Prossima esecuzione -----------------------------------------------------------------------------------

const WEEKDAYS = [1, 2, 3, 4, 5]

/** La prima esecuzione strettamente dopo `afterUtc`, nel fuso dato. */
export function nextAfter(rule: ScheduleRule, afterUtc: number, timeZone: string): number {
  switch (rule.repeat) {
    case 'minutes':
    case 'hours': {
      const step = rule.repeat === 'hours' ? rule.every * HOUR : rule.every * MINUTE
      if (afterUtc < rule.anchor) return rule.anchor
      return rule.anchor + (Math.floor((afterUtc - rule.anchor) / step) + 1) * step
    }
    case 'monthly': {
      const start = wallOf(afterUtc, timeZone)
      const { h, m } = hm(rule.time)
      for (let k = 0; k < 15; k++) {
        const y = start.y + Math.floor((start.mo - 1 + k) / 12)
        const mo = ((start.mo - 1 + k) % 12) + 1
        const last = daysInMonth(y, mo)
        const d = rule.day === 'last' ? last : Math.min(rule.day, last)
        const t = instantOf({ y, mo, d, h, mi: m }, timeZone)
        if (t > afterUtc) return t
      }
      break
    }
    default: {
      const days = rule.repeat === 'daily' ? null : rule.repeat === 'weekdays' ? WEEKDAYS : rule.days
      const start = wallOf(afterUtc, timeZone)
      let best = Infinity
      // Dal giorno prima (un'ora che non esiste può scivolare in avanti) a otto giorni dopo.
      for (let k = -1; k <= 8 && best === Infinity; k++) {
        const day = addDays(start, k)
        if (days && !days.includes(day.weekday)) continue
        for (const time of rule.times) {
          const { h, m } = hm(time)
          const t = instantOf({ ...day, h, mi: m }, timeZone)
          if (t > afterUtc && t < best) best = t
        }
      }
      if (best !== Infinity) return best
    }
  }
  throw new Error(`Nessuna esecuzione trovata per ${JSON.stringify(rule)}`)
}

/** Fissa l'ancora di "ogni N ore" (l'ora di partenza di oggi) e di "ogni N minuti" (la mezzanotte di oggi). */
export function withAnchor(draft: ScheduleDraft, nowUtc: number, timeZone: string): ScheduleRule {
  if (draft.repeat !== 'hours' && draft.repeat !== 'minutes') return draft
  const today = wallOf(nowUtc, timeZone)
  const { h, m } = draft.repeat === 'hours' ? hm(draft.from) : { h: 0, m: 0 }
  const anchor = instantOf({ y: today.y, mo: today.mo, d: today.d, h, mi: m }, timeZone)
  return { ...draft, anchor } as ScheduleRule
}

// --- In parole ----------------------------------------------------------------------------------------------

const LOCALE: Record<Lang, string> = { it: 'it-IT', en: 'en-GB' }

const clock = (time: string) => {
  const { h, m } = hm(time)
  return `${h}:${String(m).padStart(2, '0')}`
}

function atTime(time: string, lang: Lang): string {
  if (lang === 'en') return clock(time)
  if (time === '00:00') return 'a mezzanotte'
  return hm(time).h === 1 ? `all’${clock(time)}` : `alle ${clock(time)}`
}

function list(items: string[], lang: Lang): string {
  if (items.length < 2) return items.join('')
  return `${items.slice(0, -1).join(', ')} ${lang === 'it' ? 'e' : 'and'} ${items[items.length - 1]}`
}

function atTimes(times: string[], lang: Lang): string {
  const words = list(
    times.map((t) => atTime(t, lang)),
    lang,
  )
  return lang === 'en' ? `at ${words}` : words
}

export function weekdayName(day: number, lang: Lang): string {
  return new Intl.DateTimeFormat(LOCALE[lang], { weekday: 'long', timeZone: 'UTC' }).format(Date.UTC(2023, 0, 1 + day))
}

/** I giorni da lunedì a domenica, come li legge una persona. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const

/** La regola in una frase, per la tabella, il riepilogo e le notifiche: "Ogni giorno feriale alle 8:30". */
export function describe(rule: ScheduleRule | ScheduleDraft, lang: Lang): string {
  const it = lang === 'it'
  switch (rule.repeat) {
    case 'daily':
      return `${it ? 'Ogni giorno' : 'Every day'} ${atTimes(rule.times, lang)}`
    case 'weekdays':
      return `${it ? 'Ogni giorno feriale' : 'Every weekday'} ${atTimes(rule.times, lang)}`
    case 'days': {
      const days = [...new Set(rule.days)]
      if (days.length === 7) return describe({ repeat: 'daily', times: rule.times }, lang)
      if (days.length === 5 && WEEKDAYS.every((d) => days.includes(d))) return describe({ repeat: 'weekdays', times: rule.times }, lang)
      const names = WEEK_ORDER.filter((d) => days.includes(d)).map((d) => weekdayName(d, lang))
      return `${it ? 'Ogni' : 'Every'} ${list(names, lang)} ${atTimes(rule.times, lang)}`
    }
    case 'monthly': {
      if (rule.day === 'last') return it ? `Ogni mese l’ultimo giorno ${atTime(rule.time, lang)}` : `Every month on the last day at ${clock(rule.time)}`
      const base = it ? `Ogni mese il giorno ${rule.day} ${atTime(rule.time, lang)}` : `Every month on day ${rule.day} at ${clock(rule.time)}`
      if (rule.day < 29) return base
      return it ? `${base}, o l’ultimo giorno nei mesi più corti` : `${base}, or the last day in shorter months`
    }
    case 'hours': {
      const every = rule.every === 1 ? (it ? 'Ogni ora' : 'Every hour') : it ? `Ogni ${rule.every} ore` : `Every ${rule.every} hours`
      return it ? `${every} a partire ${rule.from === '01:00' ? 'dall’' : rule.from === '00:00' ? 'dalla ' : 'dalle '}${rule.from === '00:00' ? 'mezzanotte' : clock(rule.from)}` : `${every} starting at ${clock(rule.from)}`
    }
    case 'minutes':
      return it ? `Ogni ${rule.every} minuti` : `Every ${rule.every} minutes`
  }
}

/** Un istante in parole, nel fuso: "lunedì 14 dicembre alle 8:30"; con l'anno se non è quello di `nowUtc`. */
export function describeInstant(utc: number, timeZone: string, lang: Lang, nowUtc = utc): string {
  const w = wallOf(utc, timeZone)
  const weekday = new Intl.DateTimeFormat(LOCALE[lang], { weekday: 'long', timeZone }).format(utc)
  const month = new Intl.DateTimeFormat(LOCALE[lang], { month: 'long', timeZone }).format(utc)
  const year = w.y === wallOf(nowUtc, timeZone).y ? '' : ` ${w.y}`
  return `${weekday} ${w.d} ${month}${year} ${atInstant(utc, timeZone, lang)}`
}

/** Solo l'ora di un istante, con la preposizione: "alle 8:30", "at 8:30". */
export function atInstant(utc: number, timeZone: string, lang: Lang): string {
  const w = wallOf(utc, timeZone)
  const time = `${String(w.h).padStart(2, '0')}:${String(w.mi).padStart(2, '0')}`
  return lang === 'it' ? atTime(time, lang) : `at ${clock(time)}`
}

/** Il riepilogo sotto il modulo: la regola, la prossima esecuzione e, per le ore reali, l'avvertenza. */
export function summary(rule: ScheduleRule, nowUtc: number, timeZone: string, lang: Lang): string {
  const it = lang === 'it'
  const when = describeInstant(nextAfter(rule, nowUtc, timeZone), timeZone, lang, nowUtc)
  const text = `${describe(rule, lang)}. ${it ? 'Prossima' : 'Next'}: ${when}.`
  if (rule.repeat !== 'hours') return text
  return `${text}${drift(rule, lang)} ${it ? 'Conta le ore reali: con il cambio dell’ora legale l’orario si sposta di un’ora.' : 'Counts real hours: when daylight saving time changes, the times shift by one hour.'}`
}

/**
 * Con "ogni N ore" e N che non divide 24 l'ora di partenza vale solo il primo giorno: poi gli orari scorrono. La
 * frase lo dice con i primi cinque orari ("8:00, 13:00, 18:00, 23:00, 4:00…"); vuota se N divide 24.
 */
function drift(rule: Extract<ScheduleRule, { repeat: 'hours' }>, lang: Lang): string {
  if (24 % rule.every === 0) return ''
  const [h, m] = rule.from.split(':').map(Number)
  const times = [0, 1, 2, 3, 4].map((i) => clock(`${String((h + i * rule.every) % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}`))
  return lang === 'it'
    ? ` L’ora di partenza vale solo il primo giorno: poi gli orari scorrono (${times.join(', ')}…).`
    : ` The start time holds only on the first day: after that the times move along (${times.join(', ')}…).`
}
