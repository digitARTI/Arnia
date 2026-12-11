// La sezione Automazioni delle impostazioni (docs/tappa-3.md, decisione 6): avvio all'accesso, continua a
// finestra chiusa, esecuzioni insieme, conservazione della cronologia, notifiche, e la pulizia prima di
// disinstallare. L'avvio all'accesso e la pulizia passano dal processo principale, con le sue conferme.
import { useEffect, useId, useState, type ReactNode } from 'react'
import { HISTORY_DAYS, type HistoryDays, type Settings } from '../../../shared/settings'
import type { Translate } from '../i18n'
import type { AutomationServices, LoginStatus } from './api'
import { whyText } from './words'

const NOTIFY = ['success', 'error', 'approval'] as const

export function AutomationSettings(props: {
  t: Translate
  settings: Settings
  automations: AutomationServices
  onChange: (patch: Partial<Settings>) => void
  announce: (text: string) => void
}): ReactNode {
  const { t, settings, automations, onChange, announce } = props
  const id = useId()
  const [login, setLogin] = useState<{ on: boolean; status: LoginStatus } | null>(null)

  useEffect(() => {
    let live = true
    void automations.getLogin().then((value) => live && setLogin(value))
    return () => {
      live = false
    }
  }, [automations])

  const loginNote = login && login.status !== 'enabled' && login.status !== 'off' ? t(`auto.settings.login.${login.status}`) : null
  const loginBlocked = login === null || login.status === 'unavailable' || login.status === 'unsupported'

  const toggleLogin = async (on: boolean) => {
    const result = await automations.setLogin(on)
    const fresh = await automations.getLogin()
    setLogin(fresh)
    if (!result.ok) announce(t('auto.settings.login.failed', { why: whyText(result.code, t) }))
    else announce(t(fresh.status === 'requires-approval' ? 'auto.settings.login.requires-approval' : on ? 'auto.settings.login.on' : 'auto.settings.login.off'))
  }

  const change = (patch: Partial<Settings>) => {
    onChange(patch)
    announce(t('auto.settings.changed'))
  }

  return (
    <section aria-labelledby={`${id}-title`} className="settings-section">
      <h3 id={`${id}-title`}>{t('auto.settings.section')}</h3>
      <label className="check">
        <input
          type="checkbox"
          checked={login?.on ?? false}
          disabled={loginBlocked}
          aria-describedby={`${id}-login-help${loginNote ? ` ${id}-login-note` : ''}`}
          onChange={(e) => void toggleLogin(e.target.checked)}
        />{' '}
        {t('auto.settings.login')}
      </label>
      <p className="help" id={`${id}-login-help`}>
        {t('auto.settings.login.help')}
      </p>
      {loginNote && (
        <p className="help" id={`${id}-login-note`}>
          {loginNote}
        </p>
      )}
      <label className="check">
        <input
          type="checkbox"
          checked={settings.keepRunningWhenClosed}
          aria-describedby={`${id}-keep-help`}
          onChange={(e) => change({ keepRunningWhenClosed: e.target.checked })}
        />{' '}
        {t('auto.settings.keep')}
      </label>
      <p className="help" id={`${id}-keep-help`}>
        {t('auto.settings.keep.help')}
      </p>
      <label htmlFor={`${id}-max`}>{t('auto.settings.maxRuns')}</label>
      <select id={`${id}-max`} className="short" value={settings.maxAutomationRuns} onChange={(e) => change({ maxAutomationRuns: Number(e.target.value) })}>
        {[1, 2, 3, 4, 5].map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
      <label htmlFor={`${id}-history`}>{t('auto.settings.history')}</label>
      <select
        id={`${id}-history`}
        aria-describedby={`${id}-history-help`}
        value={String(settings.historyDays)}
        onChange={(e) => change({ historyDays: (e.target.value === 'always' ? 'always' : Number(e.target.value)) as HistoryDays })}
      >
        {HISTORY_DAYS.map((days) => (
          <option key={days} value={String(days)}>
            {t(`auto.settings.history.${days}`)}
          </option>
        ))}
      </select>
      <p className="help" id={`${id}-history-help`}>
        {t('auto.settings.history.help')}
      </p>
      <fieldset aria-describedby={`${id}-notify-help`}>
        <legend>{t('auto.settings.notify')}</legend>
        {NOTIFY.map((key) => (
          <div key={key}>
            <label className="check">
              <input type="checkbox" checked={settings.notify[key]} onChange={(e) => change({ notify: { ...settings.notify, [key]: e.target.checked } })} />{' '}
              {t(`auto.form.notify.${key}`)}
            </label>
          </div>
        ))}
        <p className="help" id={`${id}-notify-help`}>
          {t('auto.settings.notify.help')}
        </p>
      </fieldset>
      <button
        type="button"
        aria-describedby={`${id}-cleanup-help`}
        onClick={() =>
          void automations.cleanup().then(async (result) => {
            announce(t(result.ok ? 'auto.settings.cleanup.done' : 'auto.settings.cleanup.cancelled'))
            if (result.ok) setLogin(await automations.getLogin())
          })
        }
      >
        {t('auto.settings.cleanup')}
      </button>
      <p className="help" id={`${id}-cleanup-help`}>
        {t('auto.settings.cleanup.help')}
      </p>
    </section>
  )
}
