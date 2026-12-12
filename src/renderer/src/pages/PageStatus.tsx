// La barra di stato delle pagine Progetti e Benvenuto: gli stessi pulsanti di quella dell'editor, senza lo stato dell'esecuzione.
import type { Settings } from '../../../shared/settings'
import { IconExperience, IconSettings } from '../experience/Icons'
import type { Translate } from '../i18n'

export function PageStatus(props: {
  t: Translate
  ui: Settings['ui']
  onExperience: () => void
  onAutomations: () => void
  onSettings: () => void
}) {
  const { t } = props
  return (
    <footer className="status-bar">
      <div className="status-group" role="group" aria-label={t('status.label')}>
        <span className="status-hint" aria-hidden="true" />
        <button type="button" className="status-button" onClick={props.onExperience}>
          <IconExperience />
          {t(props.ui === 'visual' ? 'bar.toEssential' : 'bar.toVisual')}
        </button>
        <button type="button" className="status-button" onClick={props.onAutomations}>
          {t('status.automations')}
        </button>
        <button type="button" className="status-button" onClick={props.onSettings}>
          <IconSettings />
          {t('bar.settings')}
        </button>
      </div>
    </footer>
  )
}
