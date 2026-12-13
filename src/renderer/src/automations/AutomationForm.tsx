// Il modulo di un'automazione (docs/tappa-3.md, 7.1): creare dal progetto aperto, o modificare. Etichette vere,
// errori legati ai campi, fuoco sul primo errore, un riepilogo in una frase. Salvare chiede conferma con una
// finestra di sistema del processo principale (pacchetto S): l'interfaccia propone, non attiva.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { Lang } from '../../../shared/modules'
import type { Project } from '../../../shared/project'
import type { AutomationPreset } from '../../../shared/templates'
import { describe as describeRule, parseRule } from '../../../shared/schedule'
import type { NotifyChoices } from '../../../shared/settings'
import { Dialog } from '../Dialog'
import type { MessageKey, Translate } from '../i18n'
import { fileName } from '../util'
import type { AutomationItem, AutomationOptions, AutomationServices, Concurrency, Missed } from './api'
import { MissedField } from './ScheduleFields'
import { TRIGGER_TYPES } from './triggers'
import type { TriggerKind } from './types'
import { whyText } from './words'
import { TriggerIcon } from '../experience/Icons'

/** `preset`: da un template di automazione (3.15), l'innesco e gli Ingressi da cui partire. */
export type FormMode = { kind: 'new'; project: Project; sourcePath: string | null; preset?: AutomationPreset } | { kind: 'edit'; item: AutomationItem }

const CONCURRENCY: readonly Concurrency[] = ['queue', 'skip', 'parallel']
const NOTIFY = ['success', 'error', 'approval'] as const

/** Un importo scritto da una persona: vuoto è "senza limite"; virgola o punto vanno bene. */
export function parseCap(text: string): number | null | 'invalid' {
  const clean = text.trim().replace(/\s/g, '').replace('$', '').replace(',', '.')
  if (clean === '') return null
  if (!/^\d+(\.\d+)?$/.test(clean)) return 'invalid'
  const value = Number(clean)
  return value <= 100_000 ? value : 'invalid'
}

/** Una nuova automazione ha un codice scelto qui: il principale lo usa per l'impronta prima che il motore la salvi. */
const newId = (): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `a-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

const capText = (value: number | null | undefined) => (value === null || value === undefined ? '' : String(value))

export function AutomationForm(props: {
  t: Translate
  lang: Lang
  now: () => number
  timeZone: string
  automations: AutomationServices
  mode: FormMode
  notifyDefaults: NotifyChoices
  /** Nessuna automazione è ancora attiva: dopo il salvataggio si propone l'avvio all'accesso (6.3). */
  firstActive: boolean
  /** La porta dei webhook, dalle Impostazioni: serve all'indirizzo mostrato. */
  webhookPort?: number
  /** Rilegge il progetto dal suo file, o lo fa scegliere: per "Aggiorna alla versione attuale". */
  readProject(path: string | null): Promise<{ project: Project; path: string } | null>
  announce(text: string): void
  onDone(id: string): void
  onClose(): void
}): ReactNode {
  const { t, lang, mode, automations } = props
  const item = mode.kind === 'edit' ? mode.item : null
  const project = mode.kind === 'new' ? mode.project : null
  const preset = mode.kind === 'new' ? mode.preset : undefined
  const id = useId()
  const [name, setName] = useState(item?.name ?? project?.name ?? '')
  const [kind, setKind] = useState<TriggerKind>(item?.triggerKind ?? preset?.kind ?? 'schedule')
  /** La configurazione di ogni tipo, così tornare a un tipo già scelto non perde i campi. */
  const [configs, setConfigs] = useState<Partial<Record<TriggerKind, unknown>>>(() =>
    item ? { [item.triggerKind]: item.trigger } : preset?.config ? { [preset.kind]: preset.config } : {},
  )
  const [missed, setMissed] = useState<Missed>(item?.missed ?? 'catch-up')
  const [inputs, setInputs] = useState<Record<string, string>>(item?.inputs ?? { ...(preset?.inputs ?? {}) })
  const [concurrency, setConcurrency] = useState<Concurrency>(item?.concurrency ?? 'queue')
  const [dayCap, setDayCap] = useState(capText(item?.dayCapUsd))
  const [monthCap, setMonthCap] = useState(capText(item?.monthCapUsd))
  const [askEffects, setAskEffects] = useState(item?.askEffects ?? true)
  const [notify, setNotify] = useState<NotifyChoices>(() => ({ ...props.notifyDefaults, ...(item?.notify ?? {}) }))
  const [hours, setHours] = useState(String(item?.pendingHours ?? 72))
  const [update, setUpdate] = useState(false)
  const [errors, setErrors] = useState<Partial<Record<'name' | 'trigger' | 'dayCap' | 'monthCap' | 'hours', string>>>({})
  const [saving, setSaving] = useState(false)
  /** Il tipo scelto non ha ancora i suoi campi (lo riempie il suo pacchetto). */
  const [empty, setEmpty] = useState(false)
  const fieldsBox = useRef<HTMLDivElement>(null)
  const [automationId] = useState(() => item?.id ?? newId())

  const type = TRIGGER_TYPES.find((tt) => tt.kind === kind) ?? TRIGGER_TYPES[0]
  const Fields = type.Fields
  const config = configs[kind] ?? null

  useEffect(() => {
    setEmpty(!fieldsBox.current || fieldsBox.current.childElementCount === 0)
  }, [kind])

  const inputModules =
    project?.modules.filter((m) => m.type === 'input').map((m) => ({ id: m.id, name: m.name })) ?? Object.keys(item?.inputs ?? {}).map((m) => ({ id: m, name: m }))

  const triggerPhrase = (): string => {
    if (config === null || empty) return t('auto.form.summary.noTrigger')
    if (kind === 'schedule') {
      const rule = parseRule(config)
      if (!rule) return t('auto.form.summary.noTrigger')
      const text = describeRule(rule, lang)
      return text.charAt(0).toLocaleLowerCase(lang) + text.slice(1)
    }
    return t(`auto.form.summary.${kind}` as MessageKey)
  }
  const capOf = (text: string) => {
    const value = parseCap(text)
    return value === null || value === 'invalid' ? t('auto.form.summary.unlimited') : `${value.toLocaleString(lang, { maximumFractionDigits: 6 })} $`
  }
  const summary = t('auto.form.summary.text', {
    name: name.trim() || '…',
    project: project?.name ?? item?.projectName ?? '',
    trigger: triggerPhrase(),
    concurrency: t(`auto.form.summary.${concurrency}`),
    caps: dayCap.trim() || monthCap.trim() ? t('auto.form.summary.caps', { day: capOf(dayCap), month: capOf(monthCap) }) : t('auto.form.summary.noCaps'),
    ask: t(askEffects ? 'auto.form.summary.ask' : 'auto.form.summary.noAsk'),
  })
    .replace(/\s+/g, ' ')
    .trim()

  const focusField = (field: string) => document.getElementById(`${id}-${field}`)?.focus()

  const submit = async () => {
    // Mentre salva il pulsante resta raggiungibile (aria-disabled, non disabled: non perde il fuoco), ma non rifà niente.
    if (saving) return
    const found: typeof errors = {}
    if (!name.trim()) found.name = t('form.required', { field: t('auto.form.name') })
    if (config === null || empty) found.trigger = t('auto.form.triggerError')
    const day = parseCap(dayCap)
    const month = parseCap(monthCap)
    if (day === 'invalid') found.dayCap = t('auto.form.capError', { field: t('auto.form.dayCap') })
    if (month === 'invalid') found.monthCap = t('auto.form.capError', { field: t('auto.form.monthCap') })
    const pendingHours = Number(hours.trim())
    if (!Number.isInteger(pendingHours) || pendingHours < 1 || pendingHours > 720) found.hours = t('auto.form.pendingError')
    setErrors(found)
    const first = (['name', 'trigger', 'dayCap', 'monthCap', 'hours'] as const).find((f) => found[f])
    if (first) {
      // I campi dell'innesco mettono da soli il fuoco sul loro primo errore: qui non si sposta (resoconto O).
      if (first === 'trigger' && !empty) return
      focusField(first === 'trigger' ? `kind-${kind}` : first)
      return
    }
    if (day === 'invalid' || month === 'invalid') return
    setSaving(true)
    try {
      await save({ day, month, pendingHours })
    } finally {
      setSaving(false)
    }
  }

  const save = async (values: { day: number | null; month: number | null; pendingHours: number }) => {
    const trigger = { kind, config }
    const changed = !item || item.name !== name.trim() || item.triggerKind !== kind || JSON.stringify(item.trigger) !== JSON.stringify(config) || update
    const options: AutomationOptions = {
      id: automationId,
      sourcePath: mode.kind === 'new' ? mode.sourcePath : (item?.sourcePath ?? null),
      inputs: Object.fromEntries(Object.entries(inputs).filter(([, field]) => field)),
      missed,
      concurrency,
      maxParallel: concurrency === 'parallel' ? 3 : 1,
      notify,
      dayCapUsd: values.day,
      monthCapUsd: values.month,
      maxRunsDay: item?.maxRunsDay ?? 100,
      pendingHours: values.pendingHours,
    }
    const { id: _id, ...choices } = options
    const failed = (code: string) => {
      props.announce(code === 'refused' ? t('auto.form.refused') : t('auto.form.failed', { why: whyText(code, t) }))
      document.getElementById(`${id}-save`)?.focus()
    }
    // Attivare passa dalla finestra di sistema del principale, che salva insieme nome, innesco, copia e scelte,
    // e accende l'automazione. In modifica, senza "Aggiorna", la copia resta quella già consentita (null).
    const activate = async (copy: unknown) => {
      props.announce(t('auto.form.saving'))
      const activated = await automations.activate({ id: automationId, name: name.trim(), trigger, project: copy, options: choices })
      if (!activated.ok) failed(activated.code)
      return activated.ok
    }
    let activated = false
    if (changed) {
      let copy: unknown = project
      if (item && update) {
        const read = await props.readProject(item.sourcePath ?? null)
        if (!read) return props.announce(t('auto.form.needsProject'))
        copy = read.project
      }
      if (!(await activate(copy ?? null))) return
      activated = true
    } else {
      // Solo le scelte: non cambiano che cosa l'automazione può fare. Se il principale non ha ancora il canale
      // per salvarle da sole, vanno con un'attivazione che tiene la copia.
      const saved = await automations.saveOptions(options)
      if (!saved.ok && saved.code === 'unavailable') {
        if (!(await activate(null))) return
        activated = true
      } else if (!saved.ok) return failed(saved.code)
    }
    const notes: string[] = []
    const effectsBefore = item?.askEffects ?? true
    if (askEffects !== effectsBefore) {
      const effects = await automations.setEffects(automationId, askEffects)
      if (!effects.ok && !askEffects) notes.push(t('auto.form.effectsKept'))
    }
    // L'attivazione la accende: una modificata che era spenta torna spenta.
    if (item && activated && !item.enabled) await automations.setEnabled(automationId, false)
    const done = t(item ? 'auto.form.savedEdit' : 'auto.form.saved', { name: name.trim() })
    if (!item && props.firstActive) {
      const login = await automations.getLogin()
      if (!login.on && login.status !== 'unavailable' && login.status !== 'unsupported') notes.push(t('auto.form.loginOffer'))
    }
    props.announce([done, ...notes].join(' '))
    props.onDone(automationId)
  }

  const described = (field: string, help?: boolean) =>
    [errors[field as keyof typeof errors] ? `${id}-${field}-error` : '', help ? `${id}-${field}-help` : ''].filter(Boolean).join(' ') || undefined
  const fieldError = (field: keyof typeof errors) =>
    errors[field] ? (
      <p className="field-error" id={`${id}-${field}-error`}>
        {errors[field]}
      </p>
    ) : null

  return (
    <Dialog title={item ? t('auto.form.edit', { name: item.name }) : t('auto.form.new', { name: project?.name ?? '' })} onClose={props.onClose}>
      <form
        noValidate
        className="automation-form"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <label htmlFor={`${id}-name`}>{t('auto.form.name')}</label>
        <input
          id={`${id}-name`}
          type="text"
          data-autofocus
          autoComplete="off"
          aria-required="true"
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={described('name', true)}
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setErrors(({ name: _gone, ...rest }) => rest)
          }}
        />
        {fieldError('name')}
        <p className="help" id={`${id}-name-help`}>
          {t('auto.form.name.help')}
        </p>

        <h3>{t('auto.form.project')}</h3>
        <p>
          {project
            ? t('auto.form.project.new', { name: project.name + (mode.kind === 'new' && mode.sourcePath ? ` (${fileName(mode.sourcePath)})` : '') })
            : t('auto.form.project.frozen', { name: item?.projectName ?? '' })}
        </p>
        {item && (
          <label className="check">
            <input type="checkbox" checked={update} onChange={(e) => setUpdate(e.target.checked)} /> {t('auto.form.project.update')}
          </label>
        )}

        <fieldset aria-describedby={errors.trigger ? `${id}-trigger-error` : undefined}>
          <legend>{t('auto.form.trigger')}</legend>
          <div className="choice-row">
            {TRIGGER_TYPES.map((tt) => (
              <label key={tt.kind} className="check">
                <input
                  type="radio"
                  id={`${id}-kind-${tt.kind}`}
                  name={`${id}-kind`}
                  checked={kind === tt.kind}
                  aria-invalid={errors.trigger && kind === tt.kind && empty ? true : undefined}
                  onChange={() => {
                    setKind(tt.kind)
                    setErrors(({ trigger: _gone, ...rest }) => rest)
                  }}
                />{' '}
                <TriggerIcon kind={tt.kind} />
                {t(`auto.form.trigger.${tt.kind}`)}
              </label>
            ))}
          </div>
          {fieldError('trigger')}
        </fieldset>
        <div ref={fieldsBox} className="trigger-fields">
          <Fields
            key={kind}
            value={config}
            onChange={(next) => {
              setConfigs((all) => ({ ...all, [kind]: next }))
              if (next !== null) setErrors(({ trigger: _gone, ...rest }) => rest)
            }}
            t={t}
            lang={lang}
            {...(kind === 'schedule' ? { now: props.now, timeZone: props.timeZone } : {})}
            {...(kind === 'file' ? { chooseFolder: () => automations.chooseFolder(project?.id ?? item?.projectId ?? '') } : {})}
            {...(kind === 'webhook'
              ? {
                  ...(props.webhookPort !== undefined ? { port: props.webhookPort } : {}),
                  // La chiave esiste solo per un'automazione webhook già consentita dalla finestra di sistema.
                  ...(item?.triggerKind === 'webhook'
                    ? { loadSecret: () => automations.webhookSecret(item.id), newSecret: () => automations.renewWebhookSecret(item.id) }
                    : {}),
                }
              : {})}
          />
        </div>
        {empty && <p className="help">{t('auto.form.trigger.soon')}</p>}
        {kind === 'schedule' && <MissedField value={missed} onChange={setMissed} t={t} />}

        {inputModules.length > 0 && (
          <fieldset>
            <legend>{t('auto.form.inputs')}</legend>
            <p className="help" id={`${id}-inputs-help`}>
              {t('auto.form.inputs.help')}
            </p>
            {inputModules.map((m) => {
              return (
                <div key={m.id}>
                  <label htmlFor={`${id}-input-${m.id}`}>{m.name}</label>
                  <select
                    id={`${id}-input-${m.id}`}
                    aria-describedby={`${id}-inputs-help`}
                    value={inputs[m.id] ?? ''}
                    onChange={(e) => setInputs((all) => ({ ...all, [m.id]: e.target.value }))}
                  >
                    <option value="">{t('auto.form.inputs.none')}</option>
                    {[...new Set([...type.fields, ...(inputs[m.id] ? [inputs[m.id]] : [])])].map((field) => (
                      <option key={field} value={field}>
                        {field}
                      </option>
                    ))}
                  </select>
                </div>
              )
            })}
          </fieldset>
        )}

        <fieldset>
          <legend>{t('auto.form.concurrency')}</legend>
          {CONCURRENCY.map((c) => (
            <div key={c}>
              <label className="check">
                <input type="radio" name={`${id}-concurrency`} checked={concurrency === c} onChange={() => setConcurrency(c)} /> {t(`auto.form.concurrency.${c}`)}
              </label>
            </div>
          ))}
        </fieldset>

        <fieldset aria-describedby={`${id}-caps-help`}>
          <legend>{t('auto.form.caps')}</legend>
          <p className="help" id={`${id}-caps-help`}>
            {t('auto.form.caps.help')}
          </p>
          <div className="filter-row">
            {(
              [
                ['dayCap', dayCap, setDayCap],
                ['monthCap', monthCap, setMonthCap],
              ] as const
            ).map(([field, value, set]) => (
              <div key={field}>
                <label htmlFor={`${id}-${field}`}>{t(`auto.form.${field}`)}</label>
                <input
                  id={`${id}-${field}`}
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  aria-invalid={errors[field] ? true : undefined}
                  aria-describedby={described(field)}
                  value={value}
                  onChange={(e) => {
                    set(e.target.value)
                    setErrors(({ [field]: _gone, ...rest }) => rest)
                  }}
                />
                {fieldError(field)}
              </div>
            ))}
          </div>
        </fieldset>

        <label className="check">
          <input type="checkbox" checked={askEffects} aria-describedby={`${id}-ask-help`} onChange={(e) => setAskEffects(e.target.checked)} /> {t('auto.form.askEffects')}
        </label>
        <p className="help" id={`${id}-ask-help`}>
          {t('auto.form.askEffects.help')}
        </p>

        <fieldset>
          <legend>{t('auto.form.notify')}</legend>
          {NOTIFY.map((key) => (
            <div key={key}>
              <label className="check">
                <input type="checkbox" checked={notify[key]} onChange={(e) => setNotify((n) => ({ ...n, [key]: e.target.checked }))} /> {t(`auto.form.notify.${key}`)}
              </label>
            </div>
          ))}
        </fieldset>

        <label htmlFor={`${id}-hours`}>{t('auto.form.pendingHours')}</label>
        <input
          id={`${id}-hours`}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          className="short"
          aria-invalid={errors.hours ? true : undefined}
          aria-describedby={described('hours', true)}
          value={hours}
          onChange={(e) => {
            setHours(e.target.value)
            setErrors(({ hours: _gone, ...rest }) => rest)
          }}
        />
        {fieldError('hours')}
        <p className="help" id={`${id}-hours-help`}>
          {t('auto.form.pendingHours.help')}
        </p>

        <h3 id={`${id}-summary-title`}>{t('auto.form.summary')}</h3>
        <p className="form-summary" id={`${id}-summary`}>
          {summary}
        </p>

        <div className="dialog-actions">
          <button type="submit" id={`${id}-save`} className="primary" aria-describedby={`${id}-summary`} aria-disabled={saving || undefined}>
            {t(item ? 'auto.form.saveEdit' : 'auto.form.save')}
          </button>
          <button type="button" onClick={props.onClose}>
            {t('dialog.cancel')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
