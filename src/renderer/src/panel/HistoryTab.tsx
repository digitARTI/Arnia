// La scheda Cronologia (3.9): filtri come campi normali, una tabella vera, "Mostra altre 50" (mai lo scorrimento
// infinito) e il dettaglio che sostituisce la tabella, con il Registro rifatto dagli eventi salvati.
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { AutomationItem, HistoryFilter, HistoryRow, RunDetail, RunStatus, SystemEvent } from '../automations/api'
import { costText, durationText, historyTriggerText, statusText, whyText } from '../automations/words'
import { automationName, when, type PanelContext } from './context'
import { projectOf, replayEvents, type Replayed } from './replay'
import { onTableKeyDown } from './tableKeys'
import { TriggerIcon } from '../experience/Icons'

const STATUSES: readonly RunStatus[] = ['done', 'error', 'stopped', 'waiting', 'skipped', 'interrupted', 'refused', 'running', 'queued']
const PERIODS = ['today', '7', '30', 'all'] as const
type Period = (typeof PERIODS)[number]
const DAY = 86_400_000
const PAGE = 50

export interface HistoryFocus {
  automationId?: string
  runId?: string
  /** Cambia a ogni richiesta da fuori, anche con gli stessi valori. */
  seq: number
}

interface Filters {
  automation: string
  status: '' | RunStatus
  period: Period
  text: string
}

function filterOf(filters: Filters, now: number): HistoryFilter {
  const out: HistoryFilter = {}
  if (filters.automation === 'manual') out.manual = true
  else if (filters.automation) out.automationId = filters.automation
  if (filters.status) out.status = filters.status
  if (filters.period === 'today') {
    const start = new Date(now)
    start.setHours(0, 0, 0, 0)
    out.from = start.getTime()
  } else if (filters.period !== 'all') out.from = now - Number(filters.period) * DAY
  if (filters.text.trim()) out.text = filters.text.trim()
  return out
}

/**
 * Le esecuzioni e le righe di sistema in un solo elenco, dalla più recente. Se ci sono altre pagine, le righe di
 * sistema più vecchie dell'ultima esecuzione mostrata aspettano: arriveranno con "Mostra altre", al loro posto.
 */
function merged(rows: HistoryRow[], system: SystemEvent[], more: boolean): (HistoryRow | SystemEvent)[] {
  const oldest = more ? (rows.at(-1)?.queued_at ?? Infinity) : -Infinity
  const shown = system.filter((e) => e.at >= oldest)
  return [...rows, ...shown].sort((a, b) => ('event' in b ? b.at : b.queued_at) - ('event' in a ? a.at : a.queued_at))
}

type Detail = { row: HistoryRow; data: Extract<RunDetail, { ok: true }>; replayed: Replayed }

export function HistoryTab(props: { ctx: PanelContext; items: readonly AutomationItem[]; focus: HistoryFocus | null }): ReactNode {
  const { ctx, items } = props
  const { t, lang, automations, announce } = ctx
  const id = useId()
  const [filters, setFilters] = useState<Filters>(() => ({ automation: props.focus?.automationId ?? '', status: '', period: 'all', text: '' }))
  const [text, setText] = useState('')
  const [rows, setRows] = useState<HistoryRow[] | null>(null)
  const [next, setNext] = useState<string | null>(null)
  const [prunedAt, setPrunedAt] = useState<number | null>(null)
  /** Le righe di sistema (sospensione, risveglio, fuso…): solo senza filtri per automazione, esito o testo. */
  const [system, setSystem] = useState<SystemEvent[]>([])
  const [detail, setDetail] = useState<Detail | null>(null)
  const returnTo = useRef<string | null>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const latest = useRef(0)

  const systemText = (entry: SystemEvent) =>
    entry.event === 'timezone' ? t('auto.history.system.timezone', { zone: entry.detail ?? '' }) : t(`auto.history.system.${entry.event}`)

  /** "Giovedì 10 dicembre alle 3:15 Arnia ha tolto…": la data in testa, con la maiuscola. */
  const prunedText = (at: string) => {
    const text = t('auto.history.pruned', { when: at })
    return text.charAt(0).toUpperCase() + text.slice(1)
  }

  const countText = (n: number, more: boolean) =>
    more
      ? t('auto.history.count.more', { n: String(n) })
      : n === 0
        ? t('auto.history.count.none')
        : n === 1
          ? t('auto.history.count.one')
          : t('auto.history.count.other', { n: String(n) })

  const load = useCallback(
    async (wanted: Filters) => {
      const ask = ++latest.current
      const filter = filterOf(wanted, ctx.now())
      const plain = !wanted.automation && !wanted.status && !wanted.text.trim()
      const [page, events] = await Promise.all([
        automations.queryHistory(filter, undefined, PAGE),
        plain ? automations.systemEvents({ ...(filter.from ? { from: filter.from } : {}), limit: 500 }) : Promise.resolve([]),
      ])
      if (ask !== latest.current) return
      setSystem(events)
      setRows(page.rows)
      setNext(page.next)
      setPrunedAt(page.prunedOverCap ?? null)
      announce(countText(page.rows.length, page.next !== null))
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [automations, announce, ctx.now, t],
  )

  useEffect(() => {
    void load(filters)
  }, [filters, load])

  // Una richiesta da fuori (dalla tabella delle automazioni, dall'icona, da una notifica): il pannello ridisegna
  // la scheda da capo (key), il filtro parte già giusto, e qui si apre l'esecuzione chiesta.
  useEffect(() => {
    if (props.focus?.runId) void openRun(props.focus.runId, null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // La ricerca nel nome aspetta che la persona smetta di scrivere.
  useEffect(() => {
    if (text === filters.text) return
    const timer = setTimeout(() => setFilters((f) => ({ ...f, text })), 400)
    return () => clearTimeout(timer)
  }, [text, filters.text])

  const more = async () => {
    if (!next) return
    const page = await automations.queryHistory(filterOf(filters, ctx.now()), next, PAGE)
    setRows((list) => [...(list ?? []), ...page.rows])
    setNext(page.next)
    announce(t('auto.history.moreLoaded', { n: String(page.rows.length) }))
  }

  const nameOf = (row: HistoryRow) => automationName(items, row.automation_id, row.automation_id ? row.project_name : t('auto.history.manual'))

  async function openRun(runId: string, row: HistoryRow | null) {
    returnTo.current = runId
    const data = await automations.getRun(runId)
    if (!data.ok) {
      announce(t('auto.detail.unreadable'))
      return
    }
    // Il dettaglio letto dal motore è il più fresco; la riga della tabella serve solo se manca.
    const shown = data.run ?? row
    const replayed = replayEvents(data.events, projectOf(data.snapshot, shown.project_name), t, lang)
    setDetail({ row: shown, data, replayed })
  }

  useEffect(() => {
    if (detail) titleRef.current?.focus()
  }, [detail])

  const back = () => {
    const runId = returnTo.current
    setDetail(null)
    // Il fuoco torna sul pulsante Dettagli della riga da cui si era partiti.
    setTimeout(() => {
      const button = document.querySelector<HTMLElement>(`tr[data-run="${CSS.escape(runId ?? '')}"] button`)
      ;(button ?? document.querySelector<HTMLElement>('[data-region="content"] button, [data-region="content"] select'))?.focus()
    }, 0)
  }

  const outcome = (row: HistoryRow) => (row.detail && row.status !== 'done' ? `${statusText(row.status, t)}: ${whyText(row.detail, t)}` : statusText(row.status, t))

  if (detail) {
    const { row, replayed } = detail
    const received = receivedLines(row.trigger_json)
    const logText = [
      `${nameOf(row)}, ${when(ctx, row.queued_at)}`,
      `${t('auto.detail.outcome')}: ${outcome(row)}`,
      ...replayed.steps.map((s) => [s.name, ...s.received, s.produced, s.note ?? ''].filter(Boolean).join(' — ')),
      replayed.result,
      ...replayed.log,
    ]
      .filter(Boolean)
      .join('\n')
    return (
      <div data-region="content" className="run-detail">
        <div className="panel-bar">
          <button type="button" onClick={back}>
            {t('auto.detail.back')}
          </button>
        </div>
        <h2 ref={titleRef} tabIndex={-1}>
          {t('auto.detail.title', { name: nameOf(row), when: when(ctx, row.queued_at) })}
        </h2>
        <h3>{t('auto.detail.summary')}</h3>
        <dl className="detail-list">
          <dt>{t('auto.detail.outcome')}</dt>
          <dd data-state={row.status}>{outcome(row)}</dd>
          <dt>{t('auto.detail.duration')}</dt>
          <dd>{durationText(row, t)}</dd>
          <dt>{t('auto.detail.cost')}</dt>
          <dd>{costText(row.cost_usd, lang, t)}</dd>
          <dt>{t('auto.detail.received')}</dt>
          <dd>
            {received.length === 0 ? (
              t('auto.detail.received.none')
            ) : (
              <ul className="received">
                {received.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            )}
          </dd>
        </dl>
        <h3>{t('auto.detail.log')}</h3>
        {replayed.result && (
          <p className="result">
            {replayed.result}
          </p>
        )}
        {replayed.steps.length > 0 && (
          <ol className="steps">
            {replayed.steps.map((s, i) => (
              <li key={i} data-state={s.state} data-stamp={s.state ? t(`stamp.${s.state}`) : undefined}>
                <strong>{s.name}.</strong> {[...s.received.filter(Boolean).map((r) => t('steps.received', { text: r })), s.produced ? t('steps.produced', { text: s.produced }) : '', s.note ?? ''].filter(Boolean).join(' ')}
              </li>
            ))}
          </ol>
        )}
        {replayed.log.length > 0 && (
          <ol className="log">
            {replayed.log.map((entry, i) => (
              <li key={i}>{entry}</li>
            ))}
          </ol>
        )}
        {!replayed.result && replayed.steps.length === 0 && replayed.log.length === 0 && <p>{t('log.empty')}</p>}
        <div className="dialog-actions">
          <button
            type="button"
            onClick={() =>
              void automations.rerun(row.id).then((result) =>
                announce(result.ok ? t('auto.detail.rerunStarted') : t('auto.detail.rerunFailed', { why: whyText(result.code, t) })),
              )
            }
          >
            {t('auto.detail.rerun')}
          </button>
          <button
            type="button"
            onClick={() =>
              void navigator.clipboard.writeText(logText).then(
                () => announce(t('auto.detail.copied')),
                () => announce(t('auto.detail.copyFailed')),
              )
            }
          >
            {t('auto.detail.copy')}
          </button>
        </div>
      </div>
    )
  }

  return (
    <>
      <fieldset className="filters" data-region="bar">
        <legend>{t('auto.history.filters')}</legend>
        <div className="filter-row">
          <div>
            <label htmlFor={`${id}-a`}>{t('auto.history.automation')}</label>
            <select id={`${id}-a`} value={filters.automation} onChange={(e) => setFilters((f) => ({ ...f, automation: e.target.value }))}>
              <option value="">{t('auto.history.automation.all')}</option>
              <option value="manual">{t('auto.history.automation.manual')}</option>
              {items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`${id}-s`}>{t('auto.history.status')}</label>
            <select id={`${id}-s`} value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value as Filters['status'] }))}>
              <option value="">{t('auto.history.status.all')}</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {statusText(s, t)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`${id}-p`}>{t('auto.history.period')}</label>
            <select id={`${id}-p`} value={filters.period} onChange={(e) => setFilters((f) => ({ ...f, period: e.target.value as Period }))}>
              {PERIODS.map((p) => (
                <option key={p} value={p}>
                  {t(`auto.history.period.${p}`)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`${id}-q`}>{t('auto.history.search')}</label>
            <input
              id={`${id}-q`}
              type="search"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  setFilters((f) => ({ ...f, text }))
                }
              }}
            />
          </div>
        </div>
      </fieldset>
      <div data-region="content">
        {prunedAt !== null && <p className="help history-pruned">{prunedText(when(ctx, prunedAt))}</p>}
        {rows === null ? (
          <p>{t('auto.panel.loading')}</p>
        ) : rows.length === 0 ? (
          <p className="panel-empty">{t('auto.history.empty')}</p>
        ) : (
          <div className="table-box">
            <table className="panel-table">
              <caption>{t('auto.history.caption')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('auto.history.col.when')}</th>
                  <th scope="col">{t('auto.history.col.automation')}</th>
                  <th scope="col">{t('auto.history.col.trigger')}</th>
                  <th scope="col">{t('auto.history.col.status')}</th>
                  <th scope="col">{t('auto.history.col.duration')}</th>
                  <th scope="col">{t('auto.history.col.cost')}</th>
                  <th scope="col">{t('auto.history.col.details')}</th>
                </tr>
              </thead>
              <tbody>
                {merged(rows, system, next !== null).map((entry) =>
                  'event' in entry ? (
                    <tr key={`s-${entry.at}-${entry.event}`} className="system-row">
                      <th scope="row">{when(ctx, entry.at)}</th>
                      <td colSpan={6}>{systemText(entry)}</td>
                    </tr>
                  ) : (
                  <tr key={entry.id} data-run={entry.id}>
                    <th scope="row">{when(ctx, entry.queued_at)}</th>
                    <td>{nameOf(entry)}</td>
                    <td>
                      {(() => {
                        const kind = items.find((i) => i.id === entry.automation_id)?.triggerKind
                        // L'icona solo quando a farla partire è stato davvero l'innesco, non una mano o una ripetizione.
                        const fired = kind && entry.automation_id && !['rerun', 'manual', 'chat', 'case'].includes(entry.kind)
                        return (
                          <span className="trigger-cell">
                            {fired && <TriggerIcon kind={kind} />}
                            {historyTriggerText(entry, lang, t, ctx.timeZone, kind)}
                          </span>
                        )
                      })()}
                    </td>
                    <td data-state={entry.status}>{outcome(entry)}</td>
                    <td>{durationText(entry, t)}</td>
                    <td>{costText(entry.cost_usd, lang, t)}</td>
                    <td>
                      <button type="button" onKeyDown={onTableKeyDown} onClick={() => void openRun(entry.id, entry)}>
                        {t('auto.history.details')}
                        <span className="visually-hidden">
                          {' '}
                          {nameOf(entry)}, {when(ctx, entry.queued_at)}
                        </span>
                      </button>
                    </td>
                  </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        )}
        {next && (
          <button type="button" className="more" onClick={() => void more()}>
            {t('auto.history.more')}
          </button>
        )}
      </div>
    </>
  )
}

/** I dati dati dall'innesco, una riga per campo: "quando: oggi alle 8:30". */
function receivedLines(json: string | null): string[] {
  if (!json) return []
  try {
    const data = JSON.parse(json) as unknown
    const fields = typeof data === 'object' && data !== null && 'fields' in data ? (data as { fields: unknown }).fields : null
    if (typeof fields !== 'object' || fields === null) return []
    return Object.entries(fields).map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
  } catch {
    return []
  }
}
