// La scheda Approvazioni (3.10): le domande di contenuto del motore e le conferme di sicurezza del principale,
// in una sola tabella, dalla più vecchia. "Rispondi" apre la finestra giusta; la risposta la decide il Panel.
import type { ReactNode } from 'react'
import type { AutomationItem, ConfirmItem, PendingItem } from '../automations/api'
import { confirmWhat, pendingWhat } from '../automations/words'
import { automationName, when, type PanelContext } from './context'
import { onTableKeyDown } from './tableKeys'

export type QueueRow = { key: string; at: number; automationId: string | null } & (
  | { source: 'engine'; item: PendingItem }
  | { source: 'gate'; item: ConfirmItem }
)

/** Le voci della coda, dalla più vecchia. Le conferme in coda nel motore si rispondono dal principale: non si ripetono. */
export function queueRows(pending: readonly PendingItem[], confirms: readonly ConfirmItem[]): QueueRow[] {
  const rows: QueueRow[] = [
    ...pending.filter((p) => p.kind !== 'confirm').map((item): QueueRow => ({ key: `p:${item.id}`, at: item.createdAt, automationId: item.automationId, source: 'engine', item })),
    ...confirms.map((item): QueueRow => ({ key: `c:${item.id}`, at: item.at, automationId: item.automationId ?? null, source: 'gate', item })),
  ]
  return rows.sort((a, b) => a.at - b.at || a.key.localeCompare(b.key))
}

export function PendingTab(props: {
  ctx: PanelContext
  items: readonly AutomationItem[]
  rows: QueueRow[] | null
  headingId: string
  onAnswer(row: QueueRow): void
}): ReactNode {
  const { ctx, rows } = props
  const { t } = ctx
  const n = rows?.length ?? 0
  const heading = n === 0 ? t('auto.pending.caption.none') : n === 1 ? t('auto.pending.caption.one') : t('auto.pending.caption.other', { n: String(n) })
  const what = (row: QueueRow) => (row.source === 'gate' ? confirmWhat(row.item, t) : pendingWhat(row.item, t))
  return (
    <div data-region="content">
      <h2 id={props.headingId} tabIndex={-1} className="panel-heading">
        {rows === null ? t('auto.panel.loading') : heading}
      </h2>
      {rows !== null && rows.length > 0 && (
        <div className="table-box">
          <table className="panel-table" aria-labelledby={props.headingId}>
            <thead>
              <tr>
                <th scope="col">{t('auto.pending.col.automation')}</th>
                <th scope="col">{t('auto.pending.col.what')}</th>
                <th scope="col">{t('auto.pending.col.since')}</th>
                <th scope="col">{t('auto.pending.col.expires')}</th>
                <th scope="col">{t('auto.pending.col.answer')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} data-key={row.key}>
                  <td>{automationName(props.items, row.automationId, t('auto.pending.manual'))}</td>
                  <th scope="row">{what(row)}</th>
                  <td>{when(ctx, row.at)}</td>
                  <td>{row.source === 'engine' && row.item.expiresAt !== null ? when(ctx, row.item.expiresAt) : t('auto.pending.never')}</td>
                  <td>
                    <button type="button" onKeyDown={onTableKeyDown} onClick={() => props.onAnswer(row)}>
                      {t('auto.pending.answer')}
                      {' '}
                      <span className="visually-hidden">{what(row)}</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
