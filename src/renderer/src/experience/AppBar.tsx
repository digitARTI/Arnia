// La barra in alto: il nome del progetto e i comandi che servono più spesso, a portata di mouse.
// Con la tastiera gli stessi comandi hanno le loro scorciatoie e sono nell'elenco dei comandi:
// la barra non è una zona e F6 la salta. Esperienza e Impostazioni stanno nella barra di stato.
import type { ReactNode } from 'react'
import type { Translate } from '../i18n'
import { Mark } from './Hex'
import { IconAdd, IconCommands, IconRun, IconStop } from './Icons'

export type BarCommand = 'palette' | 'add' | 'run' | 'stop'

export function AppBar(props: {
  t: Translate
  projectName: string
  dirty: boolean
  running: boolean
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
      <div className="bar-tile brand">
        <Mark />
        <h1>Arnia</h1>
      </div>
      <p className="bar-tile project">
        <span className="project-name" title={props.projectName}>
          {props.projectName}
        </span>
        {props.dirty && <span className="project-dirty">{t('bar.unsaved')}</span>}
      </p>
      <div className="bar-tile bar-actions" role="group" aria-label={t('bar.label')}>
        {button('palette', t('bar.commands'), <IconCommands />)}
        {button('add', t('bar.add'), <IconAdd />)}
        {props.running
          ? button('stop', t('bar.stop'), <IconStop />, 'bar-primary is-primary is-running')
          : button('run', t('bar.run'), <IconRun />, 'bar-primary is-primary')}
      </div>
    </div>
  )
}
