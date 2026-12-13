// La configurazione guidata: sei passi, ognuno si può saltare, ogni scelta si applica subito.
// Non è una finestra di dialogo: Esc non chiude niente. A ogni passo il focus va sul titolo, che dice anche
// a che passo si è ("Aspetto, passo 3 di 6"), e il titolo si annuncia.
import { useEffect, useId, useRef, useState } from 'react'
import { FAMILIES, familyOf } from '../../../shared/families'
import { builtinModules, type Lang } from '../../../shared/modules'
import { PRESETS } from '../../../shared/openai'
import { serializeProject, type Project } from '../../../shared/project'
import { newProjectId } from '../../../shared/project-files'
import type { Settings } from '../../../shared/settings'
import { templates } from '../../../shared/templates'
import { Mark } from '../experience/Hex'
import { FamilyIcon } from '../experience/Icons'
import type { MessageKey, Translate } from '../i18n'
import type { OpenedFile, Services } from '../services'
import { emptyProject, initialProject } from '../util'
import { PageTitle } from './PageTitle'

type Step = 1 | 2 | 3 | 4 | 5 | 6
const LAST: Step = 6
type Ollama = 'checking' | { models: number } | 'absent'
type First = 'example' | 'empty' | 'template'

interface Option {
  value: string
  label: string
  help?: string
  lang?: string
}

/** Un gruppo di scelte con il suo titolo; ogni scelta può avere una riga di spiegazione. */
function Choices(props: { legend: string; name: string; value: string | null; options: Option[]; onChange: (value: string) => void; hideLegend?: boolean }) {
  const id = useId()
  return (
    // Un gruppo di scelte (radiogroup: se ne sceglie una sola); il titolo del gruppo ne è il nome.
    <div className="welcome-choices" role="radiogroup" aria-labelledby={`${id}-legend`}>
      <p id={`${id}-legend`} className={props.hideLegend ? 'visually-hidden' : 'welcome-legend'}>
        {props.legend}
      </p>
      {props.options.map((o) => (
        <div className="welcome-choice" key={o.value}>
          <input
            type="radio"
            id={`${id}-${o.value}`}
            name={`${id}-${props.name}`}
            checked={props.value === o.value}
            aria-describedby={o.help ? `${id}-${o.value}-help` : undefined}
            onChange={() => props.onChange(o.value)}
          />
          <label htmlFor={`${id}-${o.value}`} lang={o.lang}>
            {o.label}
          </label>
          {o.help && (
            <p className="help" id={`${id}-${o.value}-help`}>
              {o.help}
            </p>
          )}
        </div>
      ))}
    </div>
  )
}

export function WelcomePage(props: {
  t: Translate
  lang: Lang
  settings: Settings
  services: Services | null
  announce: (text: string) => void
  onChange: (patch: Partial<Settings>) => void
  /** Fine della configurazione: il progetto da aprire nell'editor, oppure null per la pagina Progetti. */
  onDone: (opened: OpenedFile | null) => void
  /** Riaperta dal menu Aiuto: l'ultimo passo torna ai progetti e non crea niente. */
  again: boolean
}) {
  const { t, lang, settings, services, onChange } = props
  const [step, setStep] = useState<Step>(1)
  const [ui, setUi] = useState<Settings['ui'] | null>(props.again ? settings.ui : null)
  const [detected, setDetected] = useState(false)
  const [ollama, setOllama] = useState<Ollama>('checking')
  const [service, setService] = useState<'online' | 'later' | null>(null)
  const [preset, setPreset] = useState(PRESETS[0].id)
  const [url, setUrl] = useState('')
  const [key, setKey] = useState('')
  const [result, setResult] = useState('')
  const [first, setFirst] = useState<First>('example')
  const [template, setTemplate] = useState<string | null>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const moved = useRef(false)
  const formId = useId()

  // Lo screen reader si chiede una volta sola, all'arrivo: se c'è, l'esperienza essenziale è proposta e applicata.
  useEffect(() => {
    if (props.again) return
    let alive = true
    void services
      ?.screenReader?.()
      .catch(() => null)
      .then((on) => {
        if (!alive || on !== true) return
        setDetected(true)
        setUi('essential')
        onChange({ ui: 'essential' })
      })
    return () => {
      alive = false
    }
    // Solo all'arrivo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Al passo 4 si controlla se Ollama risponde sul computer.
  useEffect(() => {
    if (step !== 4 || ollama !== 'checking') return
    let alive = true
    void services
      ?.listModels('ollama')
      .catch(() => null)
      .then((r) => {
        if (!alive) return
        setOllama(r?.ok && r.models.length > 0 ? { models: r.models.length } : 'absent')
      })
    return () => {
      alive = false
    }
  }, [step, ollama, services])

  const heading = (s: Step) => `${t(`welcome.${s}.title` as MessageKey)}, ${t('welcome.stepOf', { n: String(s) })}`

  // Dopo Avanti o Indietro il focus va sul titolo del passo nuovo.
  useEffect(() => {
    if (!moved.current) return
    moved.current = false
    const title = titleRef.current
    title?.focus()
    // Il titolo a fuoco lo legge già lo screen reader; l'annuncio serve solo se il fuoco non ci è arrivato.
    if (!title || document.activeElement !== title) props.announce(heading(step))
    // Solo al cambio di passo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step])

  const go = (to: Step) => {
    moved.current = true
    setStep(to)
  }

  // Una pressione sola conta: dopo Inizia la configurazione è finita in ogni caso (anche quando la creazione
  // non riesce si torna indietro con onDone), quindi un doppio clic non crea un secondo progetto.
  const finished = useRef(false)
  const finish = async () => {
    if (finished.current) return
    finished.current = true
    await finishOnce()
  }
  const finishOnce = async () => {
    onChange({ onboarded: true })
    if (props.again) return props.onDone(null)
    const api = services?.projects
    if (!api) return props.onDone(null)
    if (first === 'example') {
      const list = await api.list().catch(() => null)
      const existing = list?.ok ? list.entries.find((e) => e.template === 'assistente') : undefined
      if (existing) {
        const opened = await api.open(existing.file).catch(() => null)
        if (opened) return props.onDone({ path: opened.path, text: opened.text, origin: opened.origin ?? undefined })
      }
    }
    const chosen = first === 'template' ? templates(lang).find((x) => x.id === template) : undefined
    const project: Project =
      first === 'example' ? { ...initialProject(), id: newProjectId() } : chosen ? { ...chosen.project, id: newProjectId() } : emptyProject(t('projects.new'))
    const created = await api.create(project).catch(() => null)
    if (!created) {
      props.announce(t('projects.failed'))
      return props.onDone(null)
    }
    props.onDone({ path: created.path, text: serializeProject(project), origin: 'this-computer' })
  }

  const skipAll = () => {
    onChange({ onboarded: true })
    props.onDone(null)
  }

  const saveKey = async () => {
    if (!services) return
    const p = PRESETS.find((x) => x.id === preset) ?? PRESETS[0]
    const name = p.name[lang]
    const r = await services.saveProfile({ name, baseUrl: p.baseUrl || url, key })
    if (!r.ok) {
      const known = ['bad-url', 'bad-name', 'no-keychain', 'not-found'] as const
      const code = known.find((k) => k === r.code)
      const text = code ? t(`svc.error.${code}`) : t('svc.error.other', { name, message: r.code })
      setResult(text)
      return props.announce(text)
    }
    setKey('')
    props.announce(t('svc.testing', { name: r.profile.name }))
    const test = await services.listModels(r.profile.id).catch(() => null)
    const text = test?.ok
      ? t(test.models.length === 1 ? 'svc.test.one' : 'svc.test.other', { name: r.profile.name, n: String(test.models.length) })
      : test && test.code === 'unreachable'
        ? t('svc.error.unreachable', { name: r.profile.name })
        : t('svc.error.other', { name: r.profile.name, message: test && !test.ok ? (test.message ?? '') : '' })
    setResult(text)
    props.announce(text)
  }

  const body = (() => {
    if (step === 1) {
      return (
        <>
          <p>{t('welcome.1.text')}</p>
          <Choices
            legend={t('settings.lang')}
            name="lang"
            value={settings.lang}
            options={[
              { value: 'system', label: t('settings.lang.system') },
              { value: 'it', label: 'Italiano', lang: 'it' },
              { value: 'en', label: 'English', lang: 'en' },
            ]}
            onChange={(v) => onChange({ lang: v as Settings['lang'] })}
          />
        </>
      )
    }
    if (step === 2) {
      return (
        <>
          {detected && <p className="welcome-note">{t('welcome.2.detected')}</p>}
          <Choices
            legend={t('settings.ui')}
            hideLegend
            name="ui"
            value={ui}
            options={[
              { value: 'visual', label: t('welcome.2.visual'), help: t('welcome.2.visual.help') },
              { value: 'essential', label: t('welcome.2.essential'), help: t('welcome.2.essential.help') },
            ]}
            onChange={(v) => {
              setUi(v as Settings['ui'])
              onChange({ ui: v as Settings['ui'] })
            }}
          />
        </>
      )
    }
    if (step === 3) {
      return (
        <>
          <Choices
            legend={t('settings.theme')}
            name="theme"
            value={settings.theme}
            options={(['system', 'light', 'dark'] as const).map((v) => ({ value: v, label: t(`settings.theme.${v}`) }))}
            onChange={(v) => onChange({ theme: v as Settings['theme'] })}
          />
          <Choices
            legend={t('settings.textSize')}
            name="text"
            value={settings.textSize}
            options={(['normal', 'large', 'larger'] as const).map((v) => ({ value: v, label: t(`settings.textSize.${v}`) }))}
            onChange={(v) => onChange({ textSize: v as Settings['textSize'] })}
          />
        </>
      )
    }
    if (step === 4) {
      const custom = (PRESETS.find((x) => x.id === preset) ?? PRESETS[0]).baseUrl === ''
      return (
        <>
          <p>{t('welcome.4.text')}</p>
          <p className="welcome-note" role="status">
            {ollama === 'checking'
              ? t('welcome.4.checking')
              : ollama === 'absent'
                ? t('welcome.4.noOllama')
                : t(ollama.models === 1 ? 'welcome.4.ollama.one' : 'welcome.4.ollama.other', { n: String(ollama.models) })}
          </p>
          {ollama === 'absent' && (
            <>
              <Choices
                legend={t('welcome.4.choice')}
                name="service"
                value={service}
                options={[
                  { value: 'online', label: t('welcome.4.online'), help: t('welcome.4.online.help') },
                  { value: 'later', label: t('welcome.4.later'), help: t('welcome.4.later.help') },
                ]}
                onChange={(v) => setService(v as 'online' | 'later')}
              />
              {service === 'online' && (
                <form
                  className="welcome-form"
                  noValidate
                  onSubmit={(e) => {
                    e.preventDefault()
                    void saveKey()
                  }}
                >
                  <label htmlFor={`${formId}-preset`}>{t('welcome.4.service')}</label>
                  <select id={`${formId}-preset`} value={preset} onChange={(e) => setPreset(e.target.value)}>
                    {PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name[lang]}
                      </option>
                    ))}
                  </select>
                  {custom && (
                    <>
                      <label htmlFor={`${formId}-url`}>{t('welcome.4.url')}</label>
                      <input id={`${formId}-url`} type="text" value={url} onChange={(e) => setUrl(e.target.value)} />
                    </>
                  )}
                  <label htmlFor={`${formId}-key`}>{t('svc.form.key')}</label>
                  <input
                    id={`${formId}-key`}
                    type="password"
                    autoComplete="off"
                    value={key}
                    aria-describedby={`${formId}-key-help`}
                    onChange={(e) => setKey(e.target.value)}
                  />
                  <p className="help" id={`${formId}-key-help`}>
                    {t('svc.form.keyHelp')}
                  </p>
                  <div>
                    <button type="submit">{t('welcome.4.save')}</button>
                  </div>
                  {result && <p className="welcome-note">{result}</p>}
                </form>
              )}
              <p className="help">{t('welcome.4.ollamaHelp')}</p>
            </>
          )}
        </>
      )
    }
    if (step === 5) {
      return (
        <>
          <p>{t('welcome.5.text')}</p>
          <p className="welcome-path">
            <span className="visually-hidden">{t('welcome.5.path')}: </span>
            {(['input', 'model', 'output'] as const).map((type, i) => (
              <span key={type} className="welcome-path-step">
                {i > 0 && <span aria-hidden="true">→</span>}
                <FamilyIcon family={familyOf(type)} />
                {builtinModules.get(type)?.label[lang] ?? type}
                {i < 2 && <span className="visually-hidden">,</span>}
              </span>
            ))}
          </p>
          <ul className="welcome-families" aria-label={t('welcome.5.families')}>
            {FAMILIES.map((f) => (
              <li key={f.id}>
                <FamilyIcon family={f.id} />
                <span>
                  <b>{f.label[lang]}</b>
                  <span className="visually-hidden">: </span>
                  <span className="welcome-family-hint">{t(`family.hint.${f.id}` as MessageKey)}</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )
    }
    if (props.again) return <p>{t('welcome.6.again')}</p>
    const list = templates(lang)
    return (
      <>
        <Choices
          legend={t('welcome.6.title')}
          hideLegend
          name="first"
          value={first}
          options={[
            { value: 'example', label: t('welcome.6.example'), help: t('welcome.6.example.help') },
            { value: 'empty', label: t('welcome.6.empty'), help: t('welcome.6.empty.help') },
            { value: 'template', label: t('welcome.6.template'), help: t('welcome.6.template.help') },
          ]}
          onChange={(v) => {
            setFirst(v as First)
            if (v === 'template' && !template) setTemplate(list[0].id)
          }}
        />
        {first === 'template' && (
          <div className="welcome-templates">
            <Choices
              legend={t('welcome.6.which')}
              name="template"
              value={template}
              options={list.map((x) => ({ value: x.id, label: x.name, help: x.description }))}
              onChange={setTemplate}
            />
          </div>
        )}
      </>
    )
  })()

  return (
    <main className="page page-welcome">
      <div className="welcome-tile">
        <div className="welcome-head">
          <Mark />
          <p className="welcome-count" aria-hidden="true">
            {t('welcome.stepOf', { n: String(step) })}
          </p>
        </div>
        <PageTitle ref={titleRef}>
          {t(`welcome.${step}.title` as MessageKey)}
          <span className="visually-hidden">, {t('welcome.stepOf', { n: String(step) })}</span>
        </PageTitle>
        <div className="welcome-body">{body}</div>
        <div className="welcome-actions" role="group" aria-label={t('welcome.nav')}>
          {step > 1 && (
            <button type="button" onClick={() => go((step - 1) as Step)}>
              {t('welcome.back')}
            </button>
          )}
          <span className="welcome-spacer" />
          {step < LAST && (
            <button type="button" onClick={() => go((step + 1) as Step)}>
              {t('welcome.skipStep')}
            </button>
          )}
          {step < LAST ? (
            <button type="button" className="is-primary" onClick={() => go((step + 1) as Step)}>
              {t('welcome.next')}
            </button>
          ) : (
            <button type="button" className="is-primary" onClick={() => void finish()}>
              {t(props.again ? 'welcome.backToProjects' : 'welcome.start')}
            </button>
          )}
        </div>
        {!(props.again && step === LAST) && (
          <button type="button" className="welcome-skip" onClick={skipAll}>
            {t('welcome.skipAll')}
          </button>
        )}
      </div>
    </main>
  )
}
