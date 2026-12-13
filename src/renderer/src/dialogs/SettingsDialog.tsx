// Le impostazioni: lingua, modalità, aspetto, quanto parlano gli annunci, diagramma.
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { ProjectsApi } from '../../../shared/project-files'
import type { Lang } from '../../../shared/modules'
import type { Settings } from '../../../shared/settings'
import type { AutomationServices } from '../automations/api'
import { AutomationSettings } from '../automations/AutomationSettings'
import { MailAccounts } from '../automations/MailAccounts'
import { Dialog } from '../Dialog'
import { translator, type Translate } from '../i18n'
import type { Announce } from './common'

/** I gruppi delle Impostazioni, nell'ordine dell'elenco. */
export type SettingsGroup = 'general' | 'look' | 'reading' | 'projects' | 'automations'
const GROUPS: SettingsGroup[] = ['general', 'look', 'reading', 'projects', 'automations']
/** L'ultimo gruppo aperto: la finestra ci riparte, per tutta la sessione (non tra un avvio e l'altro). */
const remembered: { group: SettingsGroup } = { group: 'general' }
/** Sotto questa larghezza le schede vanno in fila sopra le scelte (lo stesso valore del CSS). */
const NARROW = '(max-width: 40rem)'
const narrowNow = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(NARROW).matches

/** Vero quando la finestra è stretta e le schede stanno in fila: lo screen reader le sente orizzontali. */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(narrowNow)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const query = window.matchMedia(NARROW)
    const update = () => setNarrow(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return narrow
}

/** Per le prove: rimette il gruppo ricordato. */
export function resetSettingsGroup(group: SettingsGroup = 'general') {
  remembered.group = group
}

export function SettingsDialog(props: {
  t: Translate
  settings: Settings
  onChange: (patch: Partial<Settings>) => void
  onClose: () => void
  /** La sezione Automazioni c'è solo dove ci sono i servizi delle automazioni (non nelle prove dell'editor). */
  automations?: { services: AutomationServices; announce: (text: string) => void }
  /** La cartella dei progetti, dove c'è (non nelle prove dell'editor). */
  projects?: ProjectsApi
  announce?: (text: string) => void
  /** La cartella dei progetti è cambiata: chi mostra l'elenco lo rilegge. */
  onProjectsDir?: () => void
  /** Apre i servizi AI: c'è solo nella finestra dell'editor, l'unica che sa aprirli. */
  onServices?: () => void
}) {
  const { t, settings, onChange } = props
  const id = useId()
  const [dir, setDir] = useState('')
  // Un gruppo che qui resterebbe vuoto non compare.
  const shown = GROUPS.filter((g) => (g === 'projects' ? !!props.projects || !!props.onServices : g === 'automations' ? !!props.automations : true))
  const [group, setGroup] = useState<SettingsGroup>(shown.includes(remembered.group) ? remembered.group : 'general')
  // Il gruppo aperto si ricorda per la prossima volta che la finestra si apre.
  useEffect(() => {
    remembered.group = group
  }, [group])
  const narrow = useNarrow()
  const tabs = useRef<Partial<Record<SettingsGroup, HTMLButtonElement | null>>>({})
  useEffect(() => {
    let alive = true
    void props.projects?.dir().then((d) => alive && setDir(d)).catch(() => {})
    return () => {
      alive = false
    }
  }, [props.projects])
  const changeDir = async () => {
    const chosen = await props.projects?.chooseDir().catch(() => null)
    if (!chosen) return
    setDir(chosen)
    props.announce?.(t('projects.dirChanged', { dir: chosen }))
    props.onProjectsDir?.()
  }
  const choose = (next: SettingsGroup, focus = false) => {
    setGroup(next)
    if (focus) tabs.current[next]?.focus()
  }
  const onTabKey = (event: KeyboardEvent) => {
    const at = shown.indexOf(group)
    const to: Record<string, number> = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: shown.length - 1 }
    if (!(event.key in to)) return
    event.preventDefault()
    choose(shown[(to[event.key] + shown.length) % shown.length], true)
  }
  const tabId = (g: SettingsGroup) => `${id}-tab-${g}`
  return (
    <Dialog title={t('settings.title')} onClose={props.onClose}>
      <p className="hint">{t('settings.hint')}</p>
      <div className="settings-layout">
        <div className="settings-tabs" role="tablist" aria-label={t('settings.title')} aria-orientation={narrow ? 'horizontal' : 'vertical'}>
          {shown.map((g) => (
            <button
              key={g}
              type="button"
              role="tab"
              id={tabId(g)}
              ref={(el) => {
                tabs.current[g] = el
              }}
              aria-selected={group === g}
              aria-controls={group === g ? `${id}-panel` : undefined}
              tabIndex={group === g ? 0 : -1}
              data-autofocus={group === g ? true : undefined}
              onClick={() => choose(g)}
              onKeyDown={onTabKey}
            >
              {t(`settings.group.${g}`)}
            </button>
          ))}
        </div>
        <div className="settings-panel" role="tabpanel" id={`${id}-panel`} aria-labelledby={tabId(group)}>
          {group === 'general' && (
            <>
          <label htmlFor={`${id}-lang`}>{t('settings.lang')}</label>
          <select
            id={`${id}-lang`}
            value={settings.lang}
            onChange={(e) => onChange({ lang: e.target.value as Settings['lang'] })}
          >
            <option value="system">{t('settings.lang.system')}</option>
            <option value="it" lang="it">
              Italiano
            </option>
            <option value="en" lang="en">
              English
            </option>
          </select>
          <label htmlFor={`${id}-mode`}>{t('settings.mode')}</label>
          <select
            id={`${id}-mode`}
            aria-describedby={`${id}-mode-help`}
            value={settings.mode}
            onChange={(e) => onChange({ mode: e.target.value as Settings['mode'] })}
          >
            <option value="simple">{t('settings.mode.simple')}</option>
            <option value="advanced">{t('settings.mode.advanced')}</option>
          </select>
          <p className="help" id={`${id}-mode-help`}>
            {t('settings.mode.help')}
          </p>
            </>
          )}
          {group === 'look' && (
            <>
          <label htmlFor={`${id}-ui`}>{t('settings.ui')}</label>
          <select
            id={`${id}-ui`}
            aria-describedby={`${id}-ui-help`}
            value={settings.ui}
            onChange={(e) => onChange({ ui: e.target.value as Settings['ui'] })}
          >
            <option value="visual">{t('ui.visual')}</option>
            <option value="essential">{t('ui.essential')}</option>
          </select>
          <p className="help" id={`${id}-ui-help`}>
            {t('settings.ui.help')}
          </p>
          <label htmlFor={`${id}-theme`}>{t('settings.theme')}</label>
          <select
            id={`${id}-theme`}
            aria-describedby={`${id}-display-help`}
            value={settings.theme}
            onChange={(e) => onChange({ theme: e.target.value as Settings['theme'] })}
          >
            <option value="system">{t('settings.theme.system')}</option>
            <option value="light">{t('settings.theme.light')}</option>
            <option value="dark">{t('settings.theme.dark')}</option>
          </select>
          <label htmlFor={`${id}-size`}>{t('settings.textSize')}</label>
          <select
            id={`${id}-size`}
            aria-describedby={`${id}-display-help`}
            value={settings.textSize}
            onChange={(e) => onChange({ textSize: e.target.value as Settings['textSize'] })}
          >
            <option value="normal">{t('settings.textSize.normal')}</option>
            <option value="large">{t('settings.textSize.large')}</option>
            <option value="larger">{t('settings.textSize.larger')}</option>
          </select>
          <p className="help" id={`${id}-display-help`}>
            {t('settings.display.help')}
          </p>
          <label className="check">
            <input type="checkbox" checked={settings.diagram} onChange={(e) => onChange({ diagram: e.target.checked })} />{' '}
            {t('settings.diagram')}
          </label>
            </>
          )}
          {group === 'reading' && (
            <>
          <label htmlFor={`${id}-verbosity`}>{t('settings.verbosity')}</label>
          <select
            id={`${id}-verbosity`}
            aria-describedby={`${id}-verbosity-help`}
            value={settings.verbosity}
            onChange={(e) => onChange({ verbosity: e.target.value as Settings['verbosity'] })}
          >
            <option value="brief">{t('settings.verbosity.brief')}</option>
            <option value="normal">{t('settings.verbosity.normal')}</option>
            <option value="detailed">{t('settings.verbosity.detailed')}</option>
          </select>
          <p className="help" id={`${id}-verbosity-help`}>
            {t('settings.verbosity.help')}
          </p>
          <label className="check">
            <input
              type="checkbox"
              checked={settings.speakStream}
              aria-describedby={`${id}-stream-help`}
              onChange={(e) => onChange({ speakStream: e.target.checked })}
            />{' '}
            {t('settings.speakStream')}
          </label>
          <p className="help" id={`${id}-stream-help`}>
            {t('settings.speakStream.help')}
          </p>
            </>
          )}
          {group === 'projects' && (
            <>
              {props.projects && (
                <div className="settings-projects">
                  <p id={`${id}-dir`}>
                    {t('settings.projectsDir')}: <span className="path">{dir}</span>
                  </p>
                  <button type="button" aria-describedby={`${id}-dir`} onClick={() => void changeDir()}>
                    {t('settings.projectsDir.change')}
                  </button>
                </div>
              )}
              {props.onServices && (
                <button type="button" className="settings-services" onClick={props.onServices}>
                  {t('settings.services')}
                </button>
              )}
            </>
          )}
          {group === 'automations' && props.automations && (
            <>
              <AutomationSettings t={t} settings={settings} automations={props.automations.services} onChange={onChange} announce={props.automations.announce} />
              <MailAccounts t={t} automations={props.automations.services} announce={props.automations.announce} />
            </>
          )}
        </div>
      </div>
      <div className="dialog-actions">
        <button type="button" className="is-primary" onClick={props.onClose}>
          {t('settings.done')}
        </button>
      </div>
    </Dialog>
  )
}

/** La finestra delle impostazioni: ogni cambio viene applicato subito e detto in breve. */
export function settingsDialog(ctx: {
  t: Translate
  settings: Settings
  /** La lingua del sistema, per quando le impostazioni dicono di seguirla. */
  systemLang: Lang
  close: () => void
  changeSettings: (patch: Partial<Settings>) => void
  announce: Announce
  automations?: { services: AutomationServices }
  projects?: ProjectsApi
  onProjectsDir?: () => void
  onServices?: () => void
}): ReactNode {
  const { t, settings, systemLang, close, changeSettings, announce } = ctx
  return (
    <SettingsDialog
      t={t}
      settings={settings}
      onClose={close}
      projects={ctx.projects}
      onProjectsDir={ctx.onProjectsDir}
      onServices={ctx.onServices}
      announce={(text) => announce(text, false)}
      automations={ctx.automations ? { services: ctx.automations.services, announce: (text) => announce(text, false) } : undefined}
      onChange={(patch) => {
        changeSettings(patch)
        const next = { ...settings, ...patch }
        if (patch.ui) announce(t(`settings.changed.ui.${patch.ui}`), false)
        else if (patch.theme || patch.textSize) announce(t('settings.changed.generic'), false)
        else if (patch.verbosity) announce(t(`settings.changed.verbosity.${patch.verbosity}`), false)
        else if (patch.lang) announce(translator(next.lang === 'system' ? systemLang : next.lang)('settings.changed.lang'), false)
        else if (patch.mode) announce(t(`settings.changed.${patch.mode}`), false)
        else if (patch.diagram !== undefined) announce(t(patch.diagram ? 'diagram.shown' : 'diagram.hidden'), false)
      }}
    />
  )
}
