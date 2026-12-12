// La barra in alto: il nome del progetto e i comandi che servono più spesso, a portata di mouse.
// Con la tastiera gli stessi comandi hanno le loro scorciatoie e sono nell'elenco dei comandi:
// la barra non è una zona e F6 la salta. Esperienza e Impostazioni stanno nella barra di stato.
import type { ReactNode } from 'react'
import type { Translate } from '../i18n'
import { Mark } from './Hex'
import { IconAdd, IconCommands, IconProjects, IconRun, IconStop } from './Icons'

export type BarCommand = 'projects' | 'palette' | 'add' | 'run' | 'stop'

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
  // Le scorciatoie non si scrivono sui pulsanti: le dice il suggerimento al passaggio del mouse.
  const face = (_command: BarCommand, label: string) => <span className="bar-text">{label}</span>
  const tip = (command: BarCommand, label: string) => (keysOf(command) ? `${label} (${keysOf(command)})` : undefined)
  const button = (command: BarCommand, label: string, icon: ReactNode, className = '') => (
    <button type="button" className={`bar-button ${className}`.trim()} title={tip(command, label)} onClick={() => onCommand(command)}>
      {icon}
      {face(command, label)}
    </button>
  )
  // Esegui e Ferma si danno il cambio nello stesso posto. Sotto l'etichetta visibile c'è l'altra,
  // invisibile e nascosta agli screen reader: il pulsante è sempre largo quanto la più lunga e la barra non si muove.
  const primary = (command: 'run' | 'stop', label: string, icon: ReactNode, other: 'run' | 'stop', otherLabel: string, className: string) => (
    <button type="button" className={`bar-button bar-primary is-primary ${className}`.trim()} title={tip(command, label)} onClick={() => onCommand(command)}>
      {icon}
      <span className="bar-swap">
        <span className="bar-face">{face(command, label)}</span>
        <span className="bar-ghost" aria-hidden="true">
          {face(other, otherLabel)}
        </span>
      </span>
    </button>
  )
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
        {button('projects', t('bar.projects'), <IconProjects />)}
        {button('palette', t('bar.commands'), <IconCommands />)}
        {button('add', t('bar.add'), <IconAdd />)}
        {props.running
          ? primary('stop', t('bar.stop'), <IconStop />, 'run', t('bar.run'), 'is-running')
          : primary('run', t('bar.run'), <IconRun />, 'stop', t('bar.stop'), '')}
      </div>
    </div>
  )
}
