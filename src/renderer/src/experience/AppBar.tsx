// La barra in alto: il nome del progetto e i comandi che servono più spesso, a portata di mouse.
// Con la tastiera gli stessi comandi hanno le loro scorciatoie e sono nell'elenco dei comandi:
// la barra non è una zona e F6 la salta.
import type { ReactNode } from 'react'
import type { Settings } from '../../../shared/settings'
import type { Translate } from '../i18n'
import { Mark } from './Hex'
import { IconAdd, IconCommands, IconExperience, IconRun, IconSettings, IconStop } from './Icons'

export type BarCommand = 'palette' | 'add' | 'run' | 'stop' | 'experience' | 'settings'

export function AppBar(props: {
  t: Translate
  projectName: string
  dirty: boolean
  running: boolean
  ui: Settings['ui']
  /** Il testo della scorciatoia di un comando, vuoto se non ne ha. */
  keysOf: (command: BarCommand) => string
  onCommand: (command: BarCommand) => void
}) {
  const { t, keysOf, onCommand } = props
  const button = (command: BarCommand, label: string, icon: ReactNode, className = '') => {
    const keys = keysOf(command)
    return (
      <button type="button" className={`bar-button ${className}`.trim()} onClick={() => onCommand(command)}>
        {icon}
        <span className="bar-text">{label}</span>
        {keys && (
          <kbd className="bar-keys" aria-hidden="true">
            {keys}
          </kbd>
        )}
      </button>
    )
  }
  return (
    <div className="app-bar">
      <div className="brand">
        <Mark />
        <h1>Arnia</h1>
        <p className="project">
          <span className="project-name">{props.projectName}</span>
          {props.dirty && <span className="project-dirty">{t('bar.unsaved')}</span>}
        </p>
      </div>
      <div className="bar-actions" role="group" aria-label={t('bar.label')}>
        {button('palette', t('bar.commands'), <IconCommands />)}
        {button('add', t('bar.add'), <IconAdd />)}
        {button('experience', t(props.ui === 'visual' ? 'bar.toEssential' : 'bar.toVisual'), <IconExperience />, 'bar-quiet')}
        {button('settings', t('bar.settings'), <IconSettings />, 'bar-quiet')}
        {props.running
          ? button('stop', t('bar.stop'), <IconStop />, 'bar-primary is-running')
          : button('run', t('bar.run'), <IconRun />, 'bar-primary')}
      </div>
    </div>
  )
}
