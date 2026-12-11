// I campi dell'innesco "A orario" (pacchetto O, docs/tappa-3.md 5.1). Niente sintassi: un elenco "Ripeti", ore
// scritte come vengono ("8", "8:30", "08.30"), caselle dei giorni con il nome intero, elenchi per il resto.
//
// `onChange` riceve la regola quando i campi sono validi, altrimenti null: chi salva (pacchetto U) non salva con null.
// Gli errori compaiono quando si esce dal campo o quando il modulo prova a salvare; in quel caso il fuoco va al primo
// campo con l'errore. Il riepilogo sotto i campi si aggiorna, e si legge, quando un campo perde il fuoco.
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  parseRule,
  parseTime,
  summary,
  WEEK_ORDER,
  weekdayName,
  withAnchor,
  type Repeat,
  type ScheduleDraft,
  type ScheduleRule,
  REPEATS,
} from '../../../shared/schedule'
import type { Translate } from '../i18n'
import type { TriggerFieldsProps } from './types'

const HOURS = Array.from({ length: 24 }, (_, i) => i + 1)
const MINUTES = [5, 10, 15, 20, 30, 45, 60]
const MONTH_DAYS = Array.from({ length: 31 }, (_, i) => i + 1)

/** Come stanno i campi, anche a metà: le ore sono il testo scritto. */
interface Form {
  repeat: Repeat
  times: string[]
  days: number[]
  monthDay: number | 'last'
  monthTime: string
  hoursEvery: number
  from: string
  minutesEvery: number
}

/** "08:30" come la scrive una persona: "8:30". */
const shown = (time: string) => time.replace(/^0(\d)/, '$1')

function formOf(rule: ScheduleRule | null): Form {
  const form: Form = { repeat: 'daily', times: ['8:30'], days: [1, 2, 3, 4, 5], monthDay: 1, monthTime: '8:30', hoursEvery: 2, from: '8:00', minutesEvery: 15 }
  if (!rule) return form
  switch (rule.repeat) {
    case 'daily':
    case 'weekdays':
      return { ...form, repeat: rule.repeat, times: rule.times.map(shown) }
    case 'days':
      return { ...form, repeat: 'days', days: rule.days, times: rule.times.map(shown) }
    case 'monthly':
      return { ...form, repeat: 'monthly', monthDay: rule.day, monthTime: shown(rule.time) }
    case 'hours':
      return { ...form, repeat: 'hours', hoursEvery: rule.every, from: shown(rule.from) }
    case 'minutes':
      return { ...form, repeat: 'minutes', minutesEvery: rule.every }
  }
}

type Problem = 'time.empty' | 'time.bad' | 'days.none'

/** I campi in errore, per chiave di campo ("time-0", "days", "monthTime", "from"), e la regola se non ce ne sono. */
function check(form: Form): { problems: Record<string, Problem>; draft: ScheduleDraft | null } {
  const problems: Record<string, Problem> = {}
  const read = (key: string, text: string) => {
    const time = parseTime(text)
    if (time === null) problems[key] = text.trim() === '' ? 'time.empty' : 'time.bad'
    return time ?? ''
  }
  let draft: ScheduleDraft
  switch (form.repeat) {
    case 'daily':
    case 'weekdays':
    case 'days': {
      const times = [...new Set(form.times.map((text, i) => read(`time-${i}`, text)))].sort()
      if (form.repeat === 'days') {
        if (form.days.length === 0) problems.days = 'days.none'
        draft = { repeat: 'days', days: [...form.days].sort(), times }
      } else draft = { repeat: form.repeat, times }
      break
    }
    case 'monthly':
      draft = { repeat: 'monthly', day: form.monthDay, time: read('monthTime', form.monthTime) }
      break
    case 'hours':
      draft = { repeat: 'hours', every: form.hoursEvery, from: read('from', form.from) }
      break
    case 'minutes':
      draft = { repeat: 'minutes', every: form.minutesEvery }
      break
  }
  return { problems, draft: Object.keys(problems).length ? null : draft }
}

const capital = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1)

export function ScheduleFields(props: TriggerFieldsProps & { now?: () => number; timeZone?: string }): ReactNode {
  const { t, lang } = props
  const now = props.now ?? Date.now
  const timeZone = props.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const saved = useMemo(() => parseRule(props.value), [props.value])
  const [form, setForm] = useState<Form>(() => formOf(saved))
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set())
  const [all, setAll] = useState(false)
  /** Quante volte il modulo ha provato a salvare: dopo ognuna il fuoco va al primo errore. */
  const [submits, setSubmits] = useState(0)
  const id = useId()
  const box = useRef<HTMLFieldSetElement>(null)
  const focusNext = useRef<string | null>(null)

  const { problems, draft } = check(form)
  const rule = draft ? withAnchor(draft, now(), timeZone) : null
  const sentence = rule ? summary(rule, now(), timeZone, lang) : t('auto.schedule.summary.incomplete')
  const [heard, setHeard] = useState(sentence)

  // Un'automazione nuova parte con una regola valida, così chi salva ha subito un valore.
  const initial = useRef(saved)
  const emit = useRef(props.onChange)
  emit.current = props.onChange
  useEffect(() => {
    if (!initial.current) emit.current(check(formOf(null)).draft)
  }, [])

  // Dopo "Aggiungi" o "Togli" il fuoco va sul campo giusto.
  useEffect(() => {
    if (!focusNext.current) return
    document.getElementById(focusNext.current)?.focus()
    focusNext.current = null
  })

  useEffect(() => {
    if (submits > 0) box.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [submits])

  // Quando il modulo prova a salvare: tutti gli errori in vista e il fuoco sul primo.
  useEffect(() => {
    const owner = box.current?.form
    if (!owner) return
    const onSubmit = () => {
      setAll(true)
      setSubmits((n) => n + 1)
    }
    owner.addEventListener('submit', onSubmit)
    return () => owner.removeEventListener('submit', onSubmit)
  }, [])

  const update = (patch: Partial<Form>) => {
    const next = { ...form, ...patch }
    setForm(next)
    const checked = check(next).draft
    props.onChange(checked ? withAnchor(checked, now(), timeZone) : null)
  }

  const fieldId = (key: string) => `${id}-${key}`
  const visible = (key: string) => (all || touched.has(key) ? problems[key] : undefined)
  /** Le proprietà di un campo con errore e aiuto legati. */
  const described = (key: string, help?: string) => {
    const problem = visible(key)
    const ids = [problem ? `${fieldId(key)}-error` : '', help ? `${fieldId(key)}-help` : ''].filter(Boolean).join(' ')
    return { 'aria-invalid': problem ? true : undefined, 'aria-describedby': ids || undefined }
  }
  const errorOf = (key: string) => {
    const problem = visible(key)
    return problem ? (
      <p className="field-error" id={`${fieldId(key)}-error`}>
        {t(`auto.schedule.${problem}`)}
      </p>
    ) : null
  }
  /** Uscendo da un campo: il suo errore in vista e il riepilogo aggiornato, che così si legge. */
  const leave = (key: string) => {
    setTouched((s) => new Set(s).add(key))
    if (sentence !== heard) setHeard(sentence)
  }

  const timeField = (key: string, label: string, value: string, set: (text: string) => void) => (
    <div>
      <label htmlFor={fieldId(key)}>{label}</label>
      <input
        id={fieldId(key)}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        spellCheck={false}
        size={6}
        value={value}
        {...described(key, `${key}-help`)}
        onChange={(e) => set(e.target.value)}
        onBlur={() => leave(key)}
      />
      {errorOf(key)}
      <p className="help" id={`${fieldId(key)}-help`}>
        {t('auto.schedule.time.help')}
      </p>
    </div>
  )

  const select = (key: string, label: string, value: string, options: [string, string][], set: (value: string) => void, help?: string) => (
    <div>
      <label htmlFor={fieldId(key)}>{label}</label>
      <select
        id={fieldId(key)}
        value={value}
        onChange={(e) => set(e.target.value)}
        onBlur={() => leave(key)}
        aria-describedby={help ? `${fieldId(key)}-help` : undefined}
      >
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
      {help && (
        <p className="help" id={`${fieldId(key)}-help`}>
          {help}
        </p>
      )}
    </div>
  )

  const listed = form.repeat === 'daily' || form.repeat === 'weekdays' || form.repeat === 'days'

  return (
    <fieldset ref={box}>
      <legend>{t('auto.schedule.legend')}</legend>
      {select(
        'repeat',
        t('auto.schedule.repeat'),
        form.repeat,
        REPEATS.map((r) => [r, t(`auto.schedule.repeat.${r}`)]),
        (v) => update({ repeat: v as Repeat }),
      )}

      {form.repeat === 'days' && (
        <fieldset aria-describedby={visible('days') ? `${fieldId('days')}-error` : undefined}>
          <legend>{t('auto.schedule.days')}</legend>
          {WEEK_ORDER.map((day, i) => (
            <div key={day}>
              <label>
                <input
                  type="checkbox"
                  checked={form.days.includes(day)}
                  {...(i === 0 ? described('days') : {})}
                  onChange={(e) => update({ days: e.target.checked ? [...form.days, day] : form.days.filter((d) => d !== day) })}
                  onBlur={() => leave('days')}
                />
                {capital(weekdayName(day, lang))}
              </label>
            </div>
          ))}
          {errorOf('days')}
        </fieldset>
      )}

      {listed && (
        <>
          {form.times.map((text, i) => (
            <div key={i}>
              {timeField(`time-${i}`, form.times.length > 1 ? t('auto.schedule.timeN', { n: String(i + 1) }) : t('auto.schedule.time'), text, (value) =>
                update({ times: form.times.map((x, j) => (j === i ? value : x)) }),
              )}
              {form.times.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    focusNext.current = fieldId(`time-${Math.max(i - 1, 0)}`)
                    setTouched(new Set())
                    update({ times: form.times.filter((_, j) => j !== i) })
                  }}
                >
                  {t('auto.schedule.time.remove', { n: String(i + 1) })}
                </button>
              )}
            </div>
          ))}
          {form.times.length < 24 && (
            <button
              type="button"
              onClick={() => {
                focusNext.current = fieldId(`time-${form.times.length}`)
                update({ times: [...form.times, ''] })
              }}
            >
              {t('auto.schedule.time.add')}
            </button>
          )}
        </>
      )}

      {form.repeat === 'monthly' && (
        <>
          {select(
            'monthDay',
            t('auto.schedule.monthDay'),
            String(form.monthDay),
            [...MONTH_DAYS.map((d): [string, string] => [String(d), String(d)]), ['last', t('auto.schedule.monthDay.last')]],
            (v) => update({ monthDay: v === 'last' ? 'last' : Number(v) }),
            t('auto.schedule.monthDay.help'),
          )}
          {timeField('monthTime', t('auto.schedule.time'), form.monthTime, (value) => update({ monthTime: value }))}
        </>
      )}

      {form.repeat === 'hours' && (
        <>
          {select(
            'hoursEvery',
            t('auto.schedule.hours'),
            String(form.hoursEvery),
            HOURS.map((n) => [String(n), n === 1 ? t('auto.schedule.hours.one') : t('auto.schedule.hours.other', { n: String(n) })]),
            (v) => update({ hoursEvery: Number(v) }),
            t('auto.schedule.hours.help'),
          )}
          {timeField('from', t('auto.schedule.from'), form.from, (value) => update({ from: value }))}
        </>
      )}

      {form.repeat === 'minutes' &&
        select(
          'minutesEvery',
          t('auto.schedule.minutes'),
          String(form.minutesEvery),
          MINUTES.map((n) => [String(n), t('auto.schedule.minutes.other', { n: String(n) })]),
          (v) => update({ minutesEvery: Number(v) }),
        )}

      <p role="status" aria-live="polite" className="help">
        {heard}
      </p>
    </fieldset>
  )
}

/** "Se il computer era spento o in sospensione": vale per l'automazione, la mette il pacchetto U nel modulo. */
export function MissedField(props: { value: 'catch-up' | 'skip'; onChange(next: 'catch-up' | 'skip'): void; t: Translate }): ReactNode {
  const name = useId()
  return (
    <fieldset>
      <legend>{props.t('auto.schedule.missed')}</legend>
      {(['catch-up', 'skip'] as const).map((choice) => (
        <div key={choice}>
          <label>
            <input type="radio" name={name} checked={props.value === choice} onChange={() => props.onChange(choice)} />
            {props.t(`auto.schedule.missed.${choice}`)}
          </label>
        </div>
      ))}
    </fieldset>
  )
}
