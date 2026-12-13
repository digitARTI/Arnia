// Il pannello Automazioni (docs/tappa-3.md, 7.1, e decisione 11.1): una finestra a parte, "Arnia: Automazioni",
// con un titolo di primo livello e tre schede. Stesso codice dell'interfaccia: main.tsx sceglie la vista.
// Accessibilità: schede con il comportamento nativo (frecce, Inizio, Fine), tabelle vere, fuoco prevedibile,
// un solo annunciatore con due canali, F6 tra schede, comandi e contenuto.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { COMMANDS, matchesCommand, menuHandles, shortcutText, type CommandId } from '../../../shared/commands'
import { builtinModules, type Lang } from '../../../shared/modules'
import { loadProject, type Project } from '../../../shared/project'
import type { Settings } from '../../../shared/settings'
import { AutomationForm, type FormMode } from '../automations/AutomationForm'
import type { AutomationItem, AutomationList, AutomationServices, ConfirmItem, PanelTarget, PendingItem } from '../automations/api'
import { stateText, stoppedText, whyText } from '../automations/words'
import { UnknownEffectDialog } from '../automations/UnknownEffectDialog'
import { Dialog, DialogTexts, PromptDialog, ReviewDialog, StepDialog } from '../Dialog'
import { innerAsking, moduleAsk, type AskingModule } from '../dialogs/ModuleHeader'
import { settingsDialog } from '../dialogs/SettingsDialog'
import { useExperience } from '../experience/useExperience'
import { translator } from '../i18n'
import type { Services } from '../services'
import { isMac, stopper } from '../util'
import { PANEL_TABS, type PanelContext, type PanelTab } from './context'
import { HistoryTab, type HistoryFocus } from './HistoryTab'
import { AutomationsTab } from './AutomationsTab'
import { PendingTab, queueRows, type QueueRow } from './PendingTab'

/** Ciò che il pannello usa dei servizi dell'interfaccia. */
export type PanelServices = Pick<Services, 'setSettings' | 'openProject' | 'openRecent' | 'onMenuCommand' | 'onSettingsChanged'> & { automations: AutomationServices }

/** I comandi della tabella unica che valgono anche nel pannello. */
const PANEL_COMMANDS: readonly CommandId[] = ['automations', 'history', 'approvals', 'stopAll', 'pauseAutomations', 'newAutomation', 'settings', 'nextZone', 'prevZone', 'help', 'shortcuts']

type Answering =
  | { kind: 'review'; row: QueueRow; item: PendingItem }
  | { kind: 'input'; row: QueueRow; item: PendingItem }
  | { kind: 'step'; row: QueueRow; item: PendingItem }
  | { kind: 'unknown'; row: QueueRow; item: PendingItem }

type PanelDialog =
  | { kind: 'delete'; item: AutomationItem }
  | { kind: 'form'; mode: FormMode }
  | { kind: 'settings' }
  | { kind: 'keys' }
  | Answering

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const str = (value: unknown): string => (typeof value === 'string' ? value : '')

function tabOf(target: PanelTarget | undefined): PanelTab {
  if (!target) return 'automations'
  if (target.view === 'history') return 'history'
  if (target.view === 'pending') return 'pending'
  return 'automations'
}

export function Panel(props: {
  lang: Lang
  settings: Settings
  services: PanelServices | null
  target?: PanelTarget
  now?: () => number
  timeZone?: string
}): ReactNode {
  const [settings, setSettings] = useState(props.settings)
  const lang = settings.lang === 'system' ? props.lang : settings.lang
  const t = useMemo(() => translator(lang, settings.verbosity === 'brief'), [lang, settings.verbosity])
  const services = props.services
  const automations = services?.automations
  const now = props.now ?? Date.now
  const timeZone = props.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  useExperience(settings.ui)
  // Un'impostazione cambiata nella finestra del progetto arriva qui già salvata.
  useEffect(() => (typeof services?.onSettingsChanged === 'function' ? stopper(services.onSettingsChanged(setSettings)) : undefined), [services])

  useEffect(() => {
    document.title = t('auto.panel.window')
    document.documentElement.lang = lang
  }, [t, lang])
  useEffect(() => {
    const root = document.documentElement
    if (settings.theme === 'system') delete root.dataset.theme
    else root.dataset.theme = settings.theme
    root.style.fontSize = { normal: '', large: '125%', larger: '150%' }[settings.textSize]
  }, [settings.theme, settings.textSize])

  // L'annunciatore: come nell'editor, un canale alla volta, e lo stesso testo due volte si fa rileggere.
  const [polite, setPolite] = useState('')
  const [urgent, setUrgent] = useState('')
  const announce = useCallback((text: string, isUrgent = false) => {
    const set = isUrgent ? setUrgent : setPolite
    ;(isUrgent ? setPolite : setUrgent)('')
    set((previous) => {
      if (previous !== text) return text
      setTimeout(() => set(text), 30)
      return ''
    })
  }, [])

  const [tab, setTab] = useState<PanelTab>(() => tabOf(props.target))
  const [list, setList] = useState<AutomationList | null>(null)
  const [pending, setPending] = useState<PendingItem[] | null>(null)
  const [confirms, setConfirms] = useState<ConfirmItem[]>([])
  const [dialog, setDialog] = useState<PanelDialog | null>(null)
  const [historyFocus, setHistoryFocus] = useState<HistoryFocus | null>(() =>
    props.target?.view === 'history' && 'automationId' in props.target
      ? { automationId: props.target.automationId, runId: props.target.runId, seq: 1 }
      : props.target?.view === 'history' && 'runId' in props.target
        ? { runId: props.target.runId, seq: 1 }
        : null,
  )
  /** Dove mettere il fuoco dopo il prossimo aggiornamento: un selettore, oppure la prima voce della coda. */
  // Un riferimento e un contatore: cambiare il fuoco chiede un nuovo disegno, ma non è uno stato da mostrare.
  const focusAfter = useRef<string | null>(props.target?.view === 'pending' ? 'first-answer' : null)
  const [focusTick, bumpFocus] = useReducer((n: number) => n + 1, 0)
  const setFocusAfter = useCallback((selector: string | null) => {
    focusAfter.current = selector
    bumpFocus()
  }, [])
  const errorsSaid = useRef(new Set<string>())
  const headingId = useId()
  const tabsId = useId()

  const ctx: PanelContext | null = useMemo(
    () => (automations ? { t, lang, now, timeZone, announce, automations } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [automations, t, lang, timeZone, announce],
  )

  const reloadList = useCallback(async () => {
    if (!automations) return
    const next = await automations.list()
    setList(next)
    // Gli aggiornamenti dal motore non si annunciano, tranne un errore nuovo: una volta, in modo cortese.
    for (const item of next.items) {
      if (item.state === 'error' && !errorsSaid.current.has(item.id)) {
        errorsSaid.current.add(item.id)
        announce(`${item.name}: ${stateText(item, next.paused, t)}`)
      }
      if (item.state !== 'error') errorsSaid.current.delete(item.id)
    }
  }, [automations, announce, t])

  const reloadQueue = useCallback(async () => {
    if (!automations) return
    const [p, c] = await Promise.all([automations.listPending(), automations.listConfirms()])
    setPending(p)
    setConfirms(c)
  }, [automations])

  useEffect(() => {
    // Gli errori presenti all'apertura sono già scritti nella tabella: non si annunciano.
    void automations?.list().then((first) => {
      for (const item of first.items) if (item.state === 'error') errorsSaid.current.add(item.id)
      setList(first)
    })
    void automations?.listPending().then(setPending)
    void automations?.listConfirms().then(setConfirms)
  }, [automations])

  useEffect(() => automations?.onChanged(() => void reloadList()), [automations, reloadList])
  useEffect(() => automations?.onPendingCount(() => void reloadQueue()), [automations, reloadQueue])

  const rows = useMemo(() => (pending === null ? null : queueRows(pending, confirms)), [pending, confirms])

  // Il fuoco all'apertura: sulla scheda scelta, o sulla prima voce della coda quando si apre dalle approvazioni.
  const tabRefs = useRef<Partial<Record<PanelTab, HTMLButtonElement | null>>>({})
  useEffect(() => {
    if (focusAfter.current === 'first-answer') return
    tabRefs.current[tab]?.focus()
    // Solo all'apertura.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    const wanted = focusAfter.current
    if (!wanted || dialog) return
    if (wanted === 'first-answer') {
      if (rows === null) return
      const first = document.querySelector<HTMLElement>('[data-region="content"] tbody button')
      ;(first ?? document.getElementById(headingId) ?? tabRefs.current.pending)?.focus()
      focusAfter.current = null
      return
    }
    const target = document.querySelector<HTMLElement>(wanted)
    if (target) {
      target.focus()
      focusAfter.current = null
    }
  }, [focusTick, rows, list, dialog, headingId])

  const go = (next: PanelTab, focus = true) => {
    setTab(next)
    if (focus) setTimeout(() => tabRefs.current[next]?.focus(), 0)
  }

  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const at = PANEL_TABS.indexOf(tab)
    const moves: Record<string, number> = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: PANEL_TABS.length - 1 }
    if (!(event.key in moves)) return
    event.preventDefault()
    go(PANEL_TABS[(moves[event.key] + PANEL_TABS.length) % PANEL_TABS.length])
  }

  // Azioni.
  const stopAll = async () => {
    if (!automations) return
    const { stopped } = await automations.stopAll()
    announce(stoppedText(stopped, t), true)
    await reloadList()
  }
  const togglePause = async () => {
    if (!automations) return
    const paused = !(list?.paused ?? false)
    await automations.pause(paused)
    announce(t(paused ? 'auto.panel.pausedNow' : 'auto.panel.resumedNow'))
    await reloadList()
  }
  const toggle = async (item: AutomationItem) => {
    if (!automations) return
    const result = await automations.setEnabled(item.id, !item.enabled)
    if (!result.ok) return announce(t('auto.panel.runFailed', { name: item.name, why: whyText(result.code, t) }))
    announce(t(item.enabled ? 'auto.panel.off' : 'auto.panel.on', { name: item.name }))
    await reloadList()
  }
  const runNow = async (item: AutomationItem) => {
    if (!automations) return
    const result = await automations.runNow(item.id)
    announce(result.ok ? t('auto.panel.started', { name: item.name }) : t('auto.panel.runFailed', { name: item.name, why: whyText(result.code, t) }))
  }
  const remove = async (item: AutomationItem) => {
    if (!automations) return
    const items = list?.items ?? []
    const at = items.findIndex((i) => i.id === item.id)
    const neighbour = items[at + 1] ?? items[at - 1]
    setDialog(null)
    await automations.remove(item.id)
    announce(t('auto.panel.deleted', { name: item.name }))
    setFocusAfter(neighbour ? `tr[data-id="${CSS.escape(neighbour.id)}"] button` : '[data-region="bar"] button')
    await reloadList()
  }
  const openHistory = (automationId?: string, runId?: string) => {
    setHistoryFocus((f) => ({ automationId, runId, seq: (f?.seq ?? 0) + 1 }))
    go('history')
  }
  const newAutomation = async () => {
    if (!services) return
    const opened = await services.openProject()
    if (!opened) return
    let project: Project | null = null
    let why = ''
    try {
      const loaded = opened.text === null ? null : loadProject(JSON.parse(opened.text))
      if (loaded?.ok) project = loaded.project
      else why = loaded ? loaded.details.slice(0, 2).join('; ') : t('file.error.too-big')
    } catch (error) {
      why = error instanceof Error ? error.message : String(error)
    }
    if (!project) return announce(t('auto.panel.newError', { why }))
    setDialog({ kind: 'form', mode: { kind: 'new', project, sourcePath: opened.path } })
  }
  const readProject = async (path: string | null): Promise<{ project: Project; path: string } | null> => {
    if (!services) return null
    const opened = (path ? await services.openRecent(path) : null) ?? (await services.openProject())
    if (!opened || opened.text === null || opened.missing) return null
    try {
      const loaded = loadProject(JSON.parse(opened.text))
      return loaded.ok ? { project: loaded.project, path: opened.path } : null
    } catch {
      return null
    }
  }

  // Le risposte alla coda. Dopo, il fuoco va alla voce seguente o, con la coda vuota, al titolo.
  const afterAnswer = async (row: QueueRow, said: string) => {
    const before = rows ?? []
    const at = before.findIndex((r) => r.key === row.key)
    setDialog(null)
    if (!automations) return
    const [p, c] = await Promise.all([automations.listPending(), automations.listConfirms()])
    setPending(p)
    setConfirms(c)
    const left = queueRows(p, c)
    if (left.length === 0) {
      announce(`${said} ${t('auto.pending.emptyNow')}`.trim())
      setFocusAfter(`#${CSS.escape(headingId)}`)
      return
    }
    const next = left.find((r, i) => i >= at && r.key !== row.key) ?? left[left.length - 1]
    announce(said)
    setFocusAfter(`tr[data-key="${CSS.escape(next.key)}"] button`)
  }
  const answerContent = async (row: QueueRow, value: Parameters<AutomationServices['answerPending']>[1]) => {
    if (!automations) return
    const result = await automations.answerPending(row.item.id, value)
    if (result.ok) return afterAnswer(row, t('auto.pending.done'))
    setDialog(null)
    announce(result.code === 'refused' ? t('auto.pending.refused') : t('auto.pending.failed', { why: whyText(result.code, t) }))
    setFocusAfter(`tr[data-key="${CSS.escape(row.key)}"] button`)
    await reloadQueue()
  }
  const answer = async (row: QueueRow) => {
    if (!automations) return
    if (row.source === 'gate') {
      const result = await automations.askConfirm(row.item.id)
      if (!result.ok) {
        announce(t('auto.pending.gone'))
        return reloadQueue()
      }
      return afterAnswer(row, t(result.allowed ? 'auto.pending.allowed' : 'auto.pending.denied'))
    }
    const item = row.item
    if (item.kind === 'review') setDialog({ kind: 'review', row, item })
    else if (item.kind === 'input') setDialog({ kind: 'input', row, item })
    else if (item.kind === 'step') setDialog({ kind: 'step', row, item })
    else if (item.kind === 'unknown-effect') setDialog({ kind: 'unknown', row, item })
  }

  const actions: Partial<Record<CommandId, () => void>> = {
    automations: () => go('automations'),
    history: () => go('history'),
    approvals: () => go('pending'),
    stopAll: () => void stopAll(),
    pauseAutomations: () => void togglePause(),
    newAutomation: () => void newAutomation(),
    settings: () => setDialog({ kind: 'settings' }),
    nextZone: () => moveRegion(1),
    prevZone: () => moveRegion(-1),
    // Le istruzioni da tastiera non sono più scritte sullo schermo: Guida e Scorciatoie le mostrano.
    help: () => setDialog({ kind: 'keys' }),
    shortcuts: () => setDialog({ kind: 'keys' }),
  }
  const live = useRef({ actions, busy: false, overrides: settings.shortcuts })
  useLayoutEffect(() => {
    live.current = { actions, busy: dialog !== null, overrides: settings.shortcuts }
  })

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (live.current.busy) return
      const id = PANEL_COMMANDS.find((candidate) => matchesCommand(candidate, event, live.current.overrides, isMac))
      if (!id || (isMac && menuHandles(id, event, live.current.overrides))) return
      event.preventDefault()
      live.current.actions[id]?.()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  useEffect(
    () =>
      services?.onMenuCommand((id) => {
        if (live.current.busy || !(id in COMMANDS)) return
        live.current.actions[id as CommandId]?.()
      }),
    [services],
  )
  // Dall'icona o da una notifica, a pannello già aperto.
  useEffect(
    () =>
      automations?.onTarget((target) => {
        if (target.view === 'history') openHistory('automationId' in target ? target.automationId : undefined, 'runId' in target ? target.runId : undefined)
        else if (target.view === 'pending') {
          go('pending', false)
          setFocusAfter('first-answer')
        } else if (target.view === 'new') void newAutomation()
        else go('automations')
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [automations],
  )

  const mainRef = useRef<HTMLElement>(null)
  function moveRegion(step: 1 | -1) {
    const regions = [...(mainRef.current?.querySelectorAll<HTMLElement>('[data-region]') ?? [])]
    if (regions.length === 0) return
    const current = regions.findIndex((r) => r.contains(document.activeElement))
    const next = regions[current === -1 ? 0 : (current + step + regions.length) % regions.length]
    const target = next.querySelector<HTMLElement>('[role="tab"][aria-selected="true"], button, select, input, textarea, [tabindex="0"]') ?? next
    target.focus()
  }

  const changeSettings = (patch: Partial<Settings>) => {
    setSettings((s) => ({ ...s, ...patch }))
    void services?.setSettings(patch)
  }

  const renderDialog = (): ReactNode => {
    if (!dialog || !ctx) return null
    const close = () => setDialog(null)
    if (dialog.kind === 'keys') {
      return (
        <Dialog title={t('auto.panel.keysTitle')} onClose={close}>
          <ul className="keys-list">
            <li>{t('auto.panel.hint')}</li>
            <li>{keysText}</li>
          </ul>
          <div className="dialog-actions">
            <button type="button" className="is-primary" data-autofocus onClick={close}>
              {t('auto.panel.keysOk')}
            </button>
          </div>
        </Dialog>
      )
    }
    if (dialog.kind === 'delete') {
      return (
        <Dialog title={t('auto.panel.deleteTitle', { name: dialog.item.name })} onClose={close}>
          <p>{t('auto.panel.deleteText')}</p>
          <div className="dialog-actions">
            <button type="button" onClick={() => void remove(dialog.item)}>
              {t('auto.panel.deleteYes')}
            </button>
            <button type="button" data-autofocus onClick={close}>
              {t('dialog.cancel')}
            </button>
          </div>
        </Dialog>
      )
    }
    if (dialog.kind === 'settings') {
      return settingsDialog({ t, settings, systemLang: props.lang, close, changeSettings, announce: (text) => announce(text), automations: { services: ctx.automations } })
    }
    if (dialog.kind === 'form') {
      return (
        <AutomationForm
          t={t}
          lang={lang}
          now={now}
          timeZone={timeZone}
          automations={ctx.automations}
          mode={dialog.mode}
          notifyDefaults={settings.notify}
          webhookPort={settings.webhookPort}
          firstActive={(list?.items ?? []).every((i) => !i.enabled)}
          readProject={readProject}
          announce={(text) => announce(text)}
          onDone={(id) => {
            setDialog(null)
            setFocusAfter(`tr[data-id="${CSS.escape(id)}"] button`)
            go('automations', false)
            void reloadList()
          }}
          onClose={close}
        />
      )
    }
    const q = isObject(dialog.item.question) ? dialog.item.question : {}
    const module = str(q.moduleId)
    // Nome e tipo arrivano dal motore; le voci salvate prima non li hanno, e la finestra resta quella di sempre.
    const asked: AskingModule | null = str(q.name) && str(q.type) ? { name: str(q.name), type: str(q.type) } : null
    if (dialog.kind === 'review') {
      const request = isObject(q.request) ? q.request : {}
      const message = str(request.message) || t('review.default')
      // Da un progetto incluso l'intestazione è del modulo interno che chiede, "in" quello esterno.
      const who: AskingModule | null = asked
        ? innerAsking(asked, { via: str(request.via), viaType: str(request.viaType), viaName: str(request.viaName), viaPath: str(request.viaPath) })
        : null
      return (
        <ReviewDialog
          {...(who ? moduleAsk(t, lang, who) : {})}
          title={who ? message : t('review.title', { name: module })}
          message={who ? '' : message}
          label={t(request.allowEdit === false ? 'review.text' : 'review.text.edit')}
          text={str(request.text)}
          allowEdit={request.allowEdit !== false}
          keysText={t('review.keys')}
          yesText={t('review.yes')}
          noText={t('review.no')}
          stopText={t('review.stop')}
          onAnswer={(verdict) => void answerContent(dialog.row, verdict)}
        />
      )
    }
    if (dialog.kind === 'input') {
      return (
        <PromptDialog
          {...(asked ? moduleAsk(t, lang, asked) : {})}
          title={asked ? str(q.question) || asked.name : t('input.title', { name: module })}
          label={asked ? t('input.answer') : str(q.question) || module}
          initial=""
          okText={t('dialog.ok')}
          cancelText={t('dialog.cancel')}
          onClose={close}
          onSubmit={(value) => void answerContent(dialog.row, value)}
        />
      )
    }
    if (dialog.kind === 'step') {
      // Come nell'editor: il nome dato al modulo e il suo tipo; le voci di prima hanno solo l'identificativo.
      const told = { name: asked?.name ?? module, type: asked ? (builtinModules.get(asked.type)?.label[lang] ?? '') : '' }
      const received = Array.isArray(q.received) ? q.received.filter((r): r is string => typeof r === 'string' && r !== '') : []
      return (
        <StepDialog
          {...(asked ? moduleAsk(t, lang, asked) : {})}
          title={t('step.title', { name: asked?.name ?? module })}
          message={t(`${received.length > 0 ? 'step.next' : 'step.nothing'}${told.type && told.type !== told.name ? '' : '.same'}`, told)}
          received={received}
          receivedTitle={t('step.receives')}
          keysText={t('step.keys')}
          goText={t('step.go')}
          allText={t('step.all')}
          stopText={t('review.stop')}
          onAnswer={(choice) => void answerContent(dialog.row, choice === 'stop' ? false : choice === 'all' ? 'all' : true)}
        />
      )
    }
    return (
      <UnknownEffectDialog
        t={t}
        module={module}
        tool={[str(q.server), str(q.tool)].filter(Boolean).join('/')}
        args={q.args}
        onClose={close}
        onAnswer={(choice) => void answerContent(dialog.row, choice)}
      />
    )
  }

  if (!ctx) {
    return (
      <main className="panel">
        <h1>{t('auto.panel.title')}</h1>
        <p>{t('auto.panel.unavailable')}</p>
      </main>
    )
  }

  const keysText = [
    `${COMMANDS.stopAll.label[lang]}: ${shortcutText('stopAll', lang, isMac, settings.shortcuts)}`,
    `${COMMANDS.approvals.label[lang]}: ${shortcutText('approvals', lang, isMac, settings.shortcuts)}`,
  ].join('. ')
  const count = rows?.length ?? 0
  const tabLabel = (id: PanelTab) =>
    id === 'pending' ? (count > 0 ? t('auto.panel.tab.pendingCount', { n: String(count) }) : t('auto.panel.tab.pending')) : t(`auto.panel.tab.${id}`)

  return (
    <DialogTexts.Provider value={{ required: (field: string) => t('form.required', { field }) }}>
      <main className="panel" ref={mainRef} inert={dialog !== null}>
        <header className="panel-head">
          <h1>{t('auto.panel.title')}</h1>
          <p className="visually-hidden">{t('auto.panel.hint')}</p>
          <p className="visually-hidden">{keysText}</p>
        </header>
        <div className="panel-tabs" role="tablist" aria-label={t('auto.panel.tabs')} data-region="tabs">
          {PANEL_TABS.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`${tabsId}-${id}`}
              ref={(el) => {
                tabRefs.current[id] = el
              }}
              aria-selected={tab === id}
              aria-controls={tab === id ? `${tabsId}-panel` : undefined}
              tabIndex={tab === id ? 0 : -1}
              onClick={() => go(id)}
              onKeyDown={onTabKey}
            >
              {tabLabel(id)}
            </button>
          ))}
        </div>
        <div className="panel-body" role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-${tab}`}>
          {tab === 'automations' && (
            <AutomationsTab
              ctx={ctx}
              list={list}
              onNew={() => void newAutomation()}
              onPause={() => void togglePause()}
              onStopAll={() => void stopAll()}
              onSettings={() => setDialog({ kind: 'settings' })}
              onToggle={(item) => void toggle(item)}
              onEdit={(item) => setDialog({ kind: 'form', mode: { kind: 'edit', item } })}
              onRunNow={(item) => void runNow(item)}
              onHistory={(item) => openHistory(item.id)}
              onDelete={(item) => setDialog({ kind: 'delete', item })}
            />
          )}
          {tab === 'history' && <HistoryTab key={historyFocus?.seq ?? 0} ctx={ctx} items={list?.items ?? []} focus={historyFocus} />}
          {tab === 'pending' && <PendingTab ctx={ctx} items={list?.items ?? []} rows={rows} headingId={headingId} onAnswer={(row) => void answer(row)} />}
        </div>
      </main>
      {renderDialog()}
      <div className="visually-hidden" aria-live="assertive" aria-atomic="true" data-channel="urgent">
        {urgent}
      </div>
      <div className="visually-hidden" role="status" aria-live="polite" aria-atomic="true" data-channel="polite">
        {polite}
      </div>
    </DialogTexts.Provider>
  )
}

