// La scheda Automazioni (3.8): barra dei comandi e una tabella vera. Nome come intestazione di riga, stato a parole,
// pulsanti con il nome dell'automazione nel nome accessibile. Nessuna griglia ARIA: si legge con i comandi delle tabelle.
import { useId, type ReactNode } from 'react'
import type { AutomationItem, AutomationList } from '../automations/api'
import { cycleText, stateText, triggerText } from '../automations/words'
import { TriggerIcon } from '../experience/Icons'
import { statusText } from '../automations/words'
import { when, type PanelContext } from './context'
import { onTableKeyDown } from './tableKeys'

export function AutomationsTab(props: {
  ctx: PanelContext
  list: AutomationList | null
  onNew(): void
  onPause(): void
  onStopAll(): void
  onSettings(): void
  onToggle(item: AutomationItem): void
  onEdit(item: AutomationItem): void
  onRunNow(item: AutomationItem): void
  onHistory(item: AutomationItem): void
  onDelete(item: AutomationItem): void
}): ReactNode {
  const { ctx, list } = props
  const { t, lang } = ctx
  const id = useId()
  const items = list?.items ?? []
  // Le automazioni su cartella che possono ripartire da sole: non sono errori, restano accese, ma vanno dette.
  const looping = items.filter((i) => i.cycleRisk && i.cycleRisk.length > 0)
  const active = items.filter((i) => i.enabled).length
  const caption =
    items.length === 0
      ? t('auto.panel.caption.none')
      : `${items.length === 1 ? t('auto.panel.caption.one') : t('auto.panel.caption.other', { n: String(items.length) })}, ${
          active === 0 ? t('auto.panel.caption.activeNone') : active === 1 ? t('auto.panel.caption.activeOne') : t('auto.panel.caption.activeOther', { active: String(active) })
        }`
  const hidden = (name: string) => (
    <>
      {' '}
      <span className="visually-hidden">{name}</span>
    </>
  )

  return (
    <>
      <div className="panel-bar" data-region="bar" role="group" aria-label={t('auto.panel.bar')}>
        <button type="button" onClick={props.onNew}>
          {t('auto.panel.new')}
        </button>
        <button type="button" onClick={props.onPause}>
          {list?.paused ? t('auto.panel.resumeAll') : t('auto.panel.pauseAll')}
        </button>
        <button type="button" className="panel-stop is-danger" onClick={props.onStopAll}>
          {t('auto.panel.stopAll')}
        </button>
        <button type="button" onClick={props.onSettings}>
          {t('auto.panel.settings')}
        </button>
      </div>
      {list?.paused && <p className="panel-note">{t('auto.panel.paused')}</p>}
      {looping.length > 0 && (
        <section className="panel-note panel-check" aria-labelledby={`${id}-check`}>
          <h2 id={`${id}-check`}>{t('auto.panel.check')}</h2>
          <ul>
            {looping.map((item) => (
              <li key={item.id}>{cycleText(item, t)}</li>
            ))}
          </ul>
        </section>
      )}
      <div data-region="content">
        {list === null ? (
          <p>{t('auto.panel.loading')}</p>
        ) : list.unavailable ? (
          <p className="panel-empty">{t('auto.panel.unavailable')}</p>
        ) : items.length === 0 ? (
          <p className="panel-empty">{t('auto.panel.empty')}</p>
        ) : (
          <div className="table-box">
            <table className="panel-table">
              <caption>{caption}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('auto.panel.col.name')}</th>
                  <th scope="col">{t('auto.panel.col.trigger')}</th>
                  <th scope="col">{t('auto.panel.col.state')}</th>
                  <th scope="col">{t('auto.panel.col.next')}</th>
                  <th scope="col">{t('auto.panel.col.last')}</th>
                  <th scope="col">{t('auto.panel.col.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id} data-id={item.id}>
                    <th scope="row">
                      {item.name}
                      <span className="visually-hidden">,</span>{' '}
                      <span className="row-project">{t('auto.panel.projectOf', { project: item.projectName })}</span>
                    </th>
                    <td>
                      <span className="trigger-cell">
                        <TriggerIcon kind={item.triggerKind} />
                        {triggerText(item, lang, t)}
                      </span>
                    </td>
                    <td data-state={item.state === 'error' ? 'error' : item.enabled && !list.paused ? 'on' : 'off'}>{stateText(item, list.paused, t)}</td>
                    <td>{item.nextDue !== null && item.enabled && !list.paused ? when(ctx, item.nextDue) : t('auto.panel.next.none')}</td>
                    <td>
                      {item.lastFired !== null
                        ? [when(ctx, item.lastFired), item.lastStatus ? statusText(item.lastStatus, t) : ''].filter(Boolean).join(', ')
                        : t('auto.panel.last.none')}
                    </td>
                    <td className="row-actions">
                      <button type="button" className="switch" onKeyDown={onTableKeyDown} aria-pressed={item.enabled} onClick={() => props.onToggle(item)}>
                        <span className="switch-track" aria-hidden="true" />
                        {t('auto.panel.toggle')}
                        {hidden(item.name)}
                      </button>
                      <button type="button" onKeyDown={onTableKeyDown} onClick={() => props.onEdit(item)}>
                        {t('auto.panel.edit')}
                        {hidden(item.name)}
                      </button>
                      <button type="button" onKeyDown={onTableKeyDown} onClick={() => props.onRunNow(item)}>
                        {t('auto.panel.runNow')}
                        {hidden(item.name)}
                      </button>
                      <button type="button" onKeyDown={onTableKeyDown} onClick={() => props.onHistory(item)}>
                        {t('auto.panel.historyOf')}
                        {hidden(item.name)}
                      </button>
                      <button type="button" onKeyDown={onTableKeyDown} onClick={() => props.onDelete(item)}>
                        {t('auto.panel.delete')}
                        {hidden(item.name)}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  )
}
