// Innesco "A orario" (docs/tappa-3.md, 5.1), pacchetto O.
//
// Nessun timer lungo: una catena di timer di al massimo 30 secondi (60 quando la scadenza è vicina, per partire
// in orario) confronta l'ora con `nextDue`. Un timer ritardato dalla sospensione quindi non sposta nulla: al primo
// controllo dopo il risveglio l'occorrenza risulta in ritardo. `wake()` fa il controllo subito (all'avvio lo fa
// `start`; al risveglio da powerMonitor lo chiama il motore, vedi docs/tappa-3-O.md).
//
// Oltre 2 minuti di ritardo l'occorrenza è persa: con "catch-up" parte una sola esecuzione, qualunque sia il numero
// delle occorrenze perse; con "skip" non parte niente e si annota il salto. Poi si riparte dalla prossima dopo adesso.
// Prima si chiama `fire`, poi si salva lo stato: se il motore si ferma in mezzo, al riavvio l'esecuzione ha la
// stessa chiave `schedule:<istante>` e il distributore la scarta.
import { createHash } from 'node:crypto'
import type { Lang } from '../../shared/modules'
import { atInstant, describeInstant, localDay, nextAfter, parseRule, type ScheduleRule } from '../../shared/schedule'
import type { AutomationDef, Trigger, TriggerContext, TriggerFactory } from './types'

const CHECK_MS = 30_000
const PRECISE_MS = 60_000
const LATE_MS = 2 * 60_000
/** Basta per contare le occorrenze perse anche "ogni 5 minuti" per un mese spento. */
const MAX_COUNT = 10_000

/** Che cosa il motore scrive nella cronologia, oltre alle esecuzioni. */
export type ScheduleNote =
  | { kind: 'skipped'; due: number; count: number; text: string }
  | { kind: 'zone'; from: string; to: string; text: string }

export interface ScheduleOptions {
  /** Il fuso del sistema, letto a ogni controllo. */
  timeZone?: () => string
  /** La lingua dei campi `quando` e `recuperata` e delle note. */
  lang?: () => Lang
  /** Una riga per la cronologia: salto o cambio di fuso. La scrive il motore (pacchetto R). */
  note?: (automation: AutomationDef, note: ScheduleNote) => void
}

export interface ScheduleTrigger extends Trigger {
  /** Controlla subito: al risveglio dalla sospensione. */
  wake(): void
  /** La prossima scadenza (UTC), per la colonna "Prossima esecuzione"; null se l'innesco non gira. */
  nextDue(): number | null
}

interface State {
  v: 1
  rule: string
  tz: string
  nextDue: number
  lastFired: number | null
}

function readState(value: unknown): State | null {
  if (!value || typeof value !== 'object') return null
  const s = value as Partial<State>
  if (s.v !== 1 || typeof s.rule !== 'string' || typeof s.tz !== 'string' || typeof s.nextDue !== 'number') return null
  return { v: 1, rule: s.rule, tz: s.tz, nextDue: s.nextDue, lastFired: typeof s.lastFired === 'number' ? s.lastFired : null }
}

const systemZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

function skippedText(due: number, count: number, tz: string, lang: Lang): string {
  const at = atInstant(due, tz, lang)
  const others = count - 1
  if (lang === 'it') {
    const more = others === 0 ? '' : others === 1 ? ' e un’altra volta' : ` e altre ${others} volte`
    return `Saltata ${at}${more}: computer spento o in sospensione.`
  }
  const more = others === 0 ? '' : others === 1 ? ' and 1 more time' : ` and ${others} more times`
  return `Skipped ${at}${more}: computer off or asleep.`
}

/** L'impronta della regola salvata: SHA-256 del suo JSON, come sta in `automations.trigger_json`. */
export function ruleDigest(config: unknown): string {
  return createHash('sha256').update(JSON.stringify(config ?? null)).digest('hex')
}

export function createScheduleTrigger(options: ScheduleOptions = {}): ScheduleTrigger {
  const zone = options.timeZone ?? systemZone
  const lang = options.lang ?? (() => 'it' as Lang)
  let ctx: TriggerContext | null = null
  let rule: ScheduleRule | null = null
  let state: State | null = null
  let timer: unknown = null

  const save = () => ctx?.state.set(state)

  const fire = (due: number, recovered: boolean) => {
    if (!ctx || !state) return
    const tz = state.tz
    const l = lang()
    try {
      ctx.fire(
        {
          fields: {
            quando: describeInstant(due, tz, l, ctx.clock.now()),
            giorno: localDay(due, tz),
            recuperata: recovered ? (l === 'it' ? 'sì' : 'yes') : 'no',
          },
          untrusted: false,
          due,
          rule: ruleDigest(ctx.automation.trigger),
        },
        `schedule:${due}`,
      )
    } catch (error) {
      ctx.fail('schedule-fire', error instanceof Error ? error.message : String(error))
    }
    state.lastFired = due
  }

  const arm = () => {
    if (!ctx || !state) return
    const clock = ctx.clock
    if (timer !== null) clock.clearTimeout(timer)
    const wait = state.nextDue - clock.now()
    timer = clock.setTimeout(check, wait <= PRECISE_MS ? Math.max(wait, 0) : CHECK_MS)
  }

  function check() {
    timer = null
    if (!ctx || !rule || !state) return
    const now = ctx.clock.now()
    if (now >= state.nextDue) {
      if (now - state.nextDue <= LATE_MS) fire(state.nextDue, false)
      else {
        // Occorrenze perse: dalla prima a quella più recente non oltre adesso.
        let last = state.nextDue
        let count = 1
        for (let t = nextAfter(rule, last, state.tz); t <= now && count < MAX_COUNT; t = nextAfter(rule, t, state.tz)) {
          last = t
          count++
        }
        if (ctx.automation.missed === 'catch-up') fire(last, true)
        else options.note?.(ctx.automation, { kind: 'skipped', due: state.nextDue, count, text: skippedText(state.nextDue, count, state.tz, lang()) })
      }
      state.nextDue = nextAfter(rule, now, state.tz)
      save()
    }
    const tz = zone()
    if (tz !== state.tz) {
      const from = state.tz
      state.tz = tz
      state.nextDue = nextAfter(rule, now, tz)
      save()
      const text = lang() === 'it' ? `Fuso orario cambiato da ${from} a ${tz}: orari ricalcolati.` : `Time zone changed from ${from} to ${tz}: times recalculated.`
      options.note?.(ctx.automation, { kind: 'zone', from, to: tz, text })
    }
    arm()
  }

  return {
    start(context) {
      ctx = context
      rule = parseRule(context.automation.trigger)
      if (!rule) {
        context.fail('schedule-invalid', 'La regola dell’orario non è valida.')
        ctx = null
        return Promise.resolve()
      }
      const key = JSON.stringify(rule)
      const saved = readState(context.state.get())
      if (saved && saved.rule === key) state = saved
      else {
        // Nuova o cambiata: si parte dalla prossima dopo adesso, senza recuperi.
        const tz = zone()
        state = { v: 1, rule: key, tz, nextDue: nextAfter(rule, context.clock.now(), tz), lastFired: saved?.lastFired ?? null }
        save()
      }
      check()
      return Promise.resolve()
    },
    stop() {
      if (ctx && timer !== null) ctx.clock.clearTimeout(timer)
      timer = null
      ctx = null
      return Promise.resolve()
    },
    wake() {
      if (!ctx) return
      if (timer !== null) ctx.clock.clearTimeout(timer)
      check()
    },
    nextDue: () => (ctx && state ? state.nextDue : null),
  }
}

export const factory: TriggerFactory = () => createScheduleTrigger()
