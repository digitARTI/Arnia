// La barra di stato in fondo alla finestra, come nei programmi da scrivania: a sinistra com'è messo
// il lavoro, a destra Esperienza, Automazioni e Impostazioni. Non è una zona (F6 la salta) e non è una
// regione live: gli annunci restano quelli di sempre, così lo screen reader non sente doppioni.
import type { RunView } from './runView'
import type { Settings } from '../../../shared/settings'
import type { Translate } from '../i18n'
import { IconExperience, IconSettings } from './Icons'

export type StatusCommand = 'experience' | 'automations' | 'settings'

export function StatusBar(props: {
  t: Translate
  run: RunView['status'] | 'waiting'
  problems: number
  ui: Settings['ui']
  /** Il suggerimento sui tasti, mostrato discreto; per lo screen reader resta sopra le zone. */
  hint: string
  onCommand: (command: StatusCommand) => void
}) {
  const { t, run, problems, onCommand } = props
  const state = run === 'running' ? t('status.running') : run === 'waiting' ? t('status.waiting') : t('status.idle')
  const count =
    problems === 0 ? t('status.problems.none') : problems === 1 ? t('status.problems.one') : t('status.problems.other', { n: String(problems) })
  return (
    <footer className="status-bar">
      <div className="status-group" role="group" aria-label={t('status.label')}>
        <span className="status-pill" data-run={run}>
          {state}
        </span>
        <span className="status-pill" data-problems={problems > 0 || undefined}>
          {count}
        </span>
        <span className="status-hint" aria-hidden="true">
          {props.hint}
        </span>
        <span className="status-spacer" />
        <button type="button" className="status-button" onClick={() => onCommand('experience')}>
          <IconExperience />
          {t(props.ui === 'visual' ? 'bar.toEssential' : 'bar.toVisual')}
        </button>
        <button type="button" className="status-button" onClick={() => onCommand('automations')}>
          {t('status.automations')}
        </button>
        <button type="button" className="status-button" onClick={() => onCommand('settings')}>
          <IconSettings />
          {t('bar.settings')}
        </button>
      </div>
    </footer>
  )
}
