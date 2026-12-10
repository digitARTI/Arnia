// Editor di Arnia: cinque zone, vista struttura, comandi da tastiera, annunci.
// Qui stanno lo stato, le azioni e la disposizione; le zone, le finestre e le parole
// delle esecuzioni sono nelle cartelle zones, dialogs e run.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  addModule,
  connect,
  connectionOptions,
  disconnect,
  duplicateModule,
  outline,
  receivesFrom,
  removeModule,
  renameModule,
  sendsTo,
  swapSiblings,
  updateConfig,
  validate,
  type ConnectionOption,
  type OutlineNode,
  type Problem,
} from '../../shared/graph'
import { COMMANDS, matchesCommand, menuHandles, shortcutText, type CommandId, type CommandInfo } from '../../shared/commands'
import { runProject, type Usage, type ReviewVerdict, type RunEvent, type ServerTool } from '../../shared/engine'
import type { McpPolicy, McpServerInfo } from '../../shared/mcp'
import { createHistory, record, redo, undo } from '../../shared/history'
import { testModel } from '../../shared/modeltest'
import { toolDef } from '../../shared/tools'
import type { KnowledgeResult, KnowledgeSummary } from '../../shared/knowledge'
import type { ChatLine } from './Chat'
import type { ChatMessage } from '../../shared/openai'
import { builtinModules, ERROR_PORT, type Lang, type ModuleDefinition } from '../../shared/modules'
import { definitionOf } from '../../shared/modules'
import { PROFILES } from '../../shared/openai'
import { loadProject, serializeProject, type Project } from '../../shared/project'
import { DEFAULT_SETTINGS, type Settings } from '../../shared/settings'
import type { Template } from '../../shared/templates'
import { keepable, keptValues, type Checkpoint } from '../../shared/resume'
import { judge, type TestCase } from '../../shared/cases'
import { buildProject, planPrompt, readPlan, type Plan } from '../../shared/describe'
import { moduleAt, needsApproval, sanitizeProject, unpricedModels, type Dropped } from '../../shared/policy'
import { translator } from './i18n'
import {
  bridgeServices,
  type BeginRunResult,
  type Draft,
  type OpenedFile,
  type ProfileInfo,
  type Services,
  type ToolFailure,
} from './services'
import { clip, COMMAND_IDS, emptyProject, fileName, initialProject, isMac, money, usesModel } from './util'
import { ZONES, ZoneSection, type ZoneRefs } from './zones/ZoneSection'
import { Library } from './zones/Library'
import { describeNode, flatten, Tree } from './zones/Tree'
import { Properties } from './zones/Properties'
import { Problems } from './zones/Problems'
import { LogZone } from './zones/LogZone'
import { Diagram, diagramDescription } from './zones/Diagram'
import { AppBar, type BarCommand } from './experience/AppBar'
import { Telaino } from './experience/Telaino'
import { IDLE, nextView, type RunSignal, type RunView } from './experience/runView'
import { switchExperience, useExperience } from './experience/useExperience'
import { DialogTexts } from './Dialog'
import type { DialogKind } from './dialogs/common'
import { servicesFlow, type ServiceStep } from './dialogs/ServicesFlow'
import { serversFlow, type McpStep } from './dialogs/ServersFlow'
import { casesFlow, type CaseResult, type CaseStep } from './dialogs/CasesFlow'
import { chatDialog, runDialog } from './dialogs/RunDialogs'
import { powersDialog } from './dialogs/PowersDialog'
import { helpDialog } from './dialogs/HelpDialog'
import { settingsDialog } from './dialogs/SettingsDialog'
import { captureDialog, paletteDialog, shortcutsDialog } from './dialogs/CommandDialogs'
import { describeDialog, limitsDialog, recentDialog, templateDialog, variablesDialog, type DescribeWith } from './dialogs/ProjectDialogs'
import { addDialog, gotoDialog, linkDialog, renameDialog } from './dialogs/ModuleDialogs'
import type { InputRequest, ReviewAsk, RunReport, RunSession, RunStep, StepAsk } from './run/session'
import { caseWhy, describedText, errorReason, knowledgeText, modelTestFailure, modelTestText, spentText } from './run/words'

/** Errori di `tool:run` che vengono da un errore di Arnia, non dal modello: fermano l'esecuzione. */
const PROGRAM_ERRORS = ['unknown-run', 'bad-request', 'unknown-module']

export function App(props: {
  lang: Lang
  initial?: Project
  services?: Services | null
  settings?: Settings
  /** Un progetto con modifiche non salvate rimasto da un arresto anomalo. */
  draft?: Draft
}) {
  const [settings, setSettings] = useState<Settings>(() => props.settings ?? DEFAULT_SETTINGS)
  // props.lang è la lingua del sistema; le impostazioni possono sceglierne un'altra.
  const lang = settings.lang === 'system' ? props.lang : settings.lang
  const t = useMemo(() => translator(lang, settings.verbosity === 'brief'), [lang, settings.verbosity])
  const services = useMemo(
    () => (props.services === undefined ? bridgeServices() : props.services),
    [props.services],
  )
  const [recovered] = useState(() => {
    if (!props.draft) return null
    try {
      const loaded = loadProject(JSON.parse(props.draft.text))
      return loaded.ok ? loaded.project : null
    } catch {
      return null
    }
  })
  const [start] = useState(() => recovered ?? props.initial ?? initialProject())
  const [history, setHistory] = useState(() => createHistory(start))
  const project = history.present
  // Il progetto com'era all'ultimo salvataggio: se è lo stesso oggetto, non ci sono modifiche.
  // Un progetto recuperato ha modifiche non salvate: per questo "saved" è una copia diversa.
  const [file, setFile] = useState<{ path: string | null; saved: Project }>(() => ({
    path: recovered ? (props.draft?.path ?? null) : null,
    saved: recovered ? { ...start } : start,
  }))
  const [steps, setSteps] = useState<RunStep[]>([])
  const [capture, setCapture] = useState<CommandId | null>(null)
  const dirty = project !== file.saved
  const [running, setRunning] = useState(false)
  /** Lo stato dell'esecuzione per il disegno: il telaino e i timbri del Registro. */
  const [runView, setRunView] = useState<RunView>(IDLE)
  const signal = (next: RunSignal) => setRunView((view) => nextView(view, next))
  const [result, setResult] = useState('')
  const [inputRequest, setInputRequest] = useState<InputRequest | null>(null)
  const runRef = useRef<RunSession | null>(null)
  // La conversazione: i messaggi mostrati, ciò che i moduli ricordano, e il progetto con cui è cominciata.
  const [chatLines, setChatLines] = useState<ChatLine[]>([])
  const chatMemory = useRef(new Map<string, ChatMessage[]>())
  const chatProject = useRef<Project | null>(null)
  /** Un agente chiede di scrivere un file: l'esecuzione aspetta la risposta. */
  const [review, setReview] = useState<ReviewAsk | null>(null)
  const [stepAsk, setStepAsk] = useState<StepAsk | null>(null)
  // Casi di prova: la finestra aperta, l'esito dell'ultima esecuzione di ogni caso, e ciò che è stato scritto agli Ingressi l'ultima volta.
  const [caseStep, setCaseStep] = useState<CaseStep | null>(null)
  const [caseResults, setCaseResults] = useState<CaseResult[]>([])
  const lastAnswers = useRef<Record<string, string>>({})
  /** Creazione da descrizione: il modello che leggerà la descrizione, mentre la finestra è aperta. */
  const [describeWith, setDescribeWith] = useState<DescribeWith | null>(null)
  /** Ciò che resta dell'ultima esecuzione di questo progetto: serve a riprenderla. Sta solo in memoria. */
  const checkpoint = useRef<Checkpoint | null>(null)
  /** La finestra "Che cosa può fare" aperta da sola, per un progetto ricevuto: in cima dice perché. */
  const [powersLead, setPowersLead] = useState(false)
  const [mcpStep, setMcpStep] = useState<McpStep | null>(null)
  const [mcpServers, setMcpServers] = useState<McpServerInfo[]>([])
  const [models, setModels] = useState<{ list: string[]; note: string }>({ list: [], note: '' })
  const [profiles, setProfiles] = useState<ProfileInfo[]>(() =>
    PROFILES.map((p) => ({ id: p.id, name: p.name[lang], baseUrl: p.baseUrl, local: p.local, hasKey: false, builtin: true })),
  )
  const [profilesVersion, setProfilesVersion] = useState(0)
  const [serviceStep, setServiceStep] = useState<ServiceStep | null>(null)
  const [recentList, setRecentList] = useState<string[]>([])
  const showDiagram = settings.diagram
  const changeSettings = (patch: Partial<Settings>) => {
    setSettings((s) => ({ ...s, ...patch }))
    // I nomi dei servizi predefiniti dipendono dalla lingua: si rileggono dopo il cambio.
    void services?.setSettings(patch).then(() => patch.lang && setProfilesVersion((v) => v + 1))
  }
  const { motion } = useExperience(settings.ui)
  const toggleExperience = () => {
    const ui = settings.ui === 'visual' ? 'essential' : 'visual'
    switchExperience(() => changeSettings({ ui }), motion)
    announce(t(`settings.changed.ui.${ui}`), false)
  }
  /** La zona dove sta il focus, per illuminarla. */
  const [currentZone, setCurrentZone] = useState<string | null>(null)
  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])
  // I problemi del progetto, più i moduli che il limite di spesa fermerebbe: servizi in rete senza prezzo.
  const problems = useMemo((): Problem[] => {
    const isLocal = (id: string) => profiles.find((p) => p.id === id)?.local === true
    const unpriced = unpricedModels(project, isLocal).map((full): Problem => {
      const outer = project.modules.find((m) => m.name === full.split(' › ')[0])
      return { code: 'no-price', moduleId: outer?.id, detail: full }
    })
    return [...validate(project, builtinModules), ...unpriced]
  }, [project, profiles])
  const tree = useMemo(() => outline(project), [project])
  const flat = useMemo(() => flatten(tree), [tree])
  const [activeKey, setActiveKey] = useState('0')
  const [focusRequest, setFocusRequest] = useState<{ moduleId: string; fieldId?: string } | null>(null)
  const [dialog, setDialog] = useState<DialogKind | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [alarm, setAlarm] = useState('')
  const [log, setLog] = useState<string[]>([])
  const zoneRefs: ZoneRefs = useRef({})

  // Un solo annunciatore, con due canali: cortese per tutto, urgente per ciò che ferma il lavoro.
  // Lo stesso testo due volte di seguito: prima si svuota la regione, poi poco dopo si riscrive,
  // perché tutti gli screen reader lo rileggano davvero.
  const announce = useCallback((text: string, keep = true, urgent = false) => {
    const set = urgent ? setAlarm : setAnnouncement
    // Un canale alla volta: una notizia nuova svuota l'altro, così non resta niente di vecchio.
    ;(urgent ? setAnnouncement : setAlarm)('')
    set((previous) => {
      if (previous !== text) return text
      setTimeout(() => set(text), 30)
      return ''
    })
    if (keep) setLog((entries) => [...entries, text])
  }, [])

  const dialogTexts = useMemo(() => ({ required: (field: string) => t('form.required', { field }) }), [t])

  const active = flat.find((f) => f.key === activeKey) ?? flat[0]
  const selected = project.modules.find((m) => m.id === active?.node.moduleId)
  const selectedDef = selected && definitionOf(builtinModules, selected)
  const nameOf = useCallback(
    (id: string) => project.modules.find((m) => m.id === id)?.name ?? id,
    [project],
  )
  const defOf = (id: string) => {
    const module = project.modules.find((m) => m.id === id)
    return module ? definitionOf(builtinModules, module) : undefined
  }
  const portLabel = (id: string, portId: string, side: 'inputs' | 'outputs') =>
    defOf(id)?.[side].find((p) => p.id === portId)?.label[lang] ?? portId

  // Porta il focus su un modulo della struttura, o su un suo campo, dopo che la vista si è aggiornata.
  useEffect(() => {
    if (!focusRequest) return
    const key = flat.find((f) => f.node.moduleId === focusRequest.moduleId && !f.node.reference)?.key
    if (key === undefined) {
      setFocusRequest(null)
      return
    }
    if (key !== activeKey) {
      setActiveKey(key)
      return
    }
    const selector = focusRequest.fieldId ? `[data-field="${focusRequest.fieldId}"]` : `[data-key="${key}"]`
    document.querySelector<HTMLElement>(selector)?.focus()
    setFocusRequest(null)
  }, [focusRequest, activeKey, flat])

  // All'avvio il focus va sul primo modulo della Struttura: si può lavorare subito con la tastiera.
  useEffect(() => {
    if (start.modules[0]) setFocusRequest({ moduleId: start.modules[0].id })
    if (recovered) announce(t('draft.recovered', { name: recovered.name }))
    // Solo all'avvio.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start])

  // Salvataggio automatico: poco dopo ogni modifica la bozza viene messa al sicuro;
  // quando il progetto è salvato la bozza non serve più.
  useEffect(() => {
    if (!services) return
    if (!dirty) {
      services.setDraft(null)
      return
    }
    const timer = setTimeout(() => services.setDraft({ path: file.path, text: serializeProject(project) }), 1500)
    return () => clearTimeout(timer)
  }, [project, dirty, file.path, services])

  useEffect(() => {
    const root = document.documentElement
    if (settings.theme === 'system') delete root.dataset.theme
    else root.dataset.theme = settings.theme
    root.style.fontSize = { normal: '', large: '125%', larger: '150%' }[settings.textSize]
  }, [settings.theme, settings.textSize])

  const commit = (next: Project, label: string, mergeKey?: string) =>
    setHistory((h) => record(h, next, label, mergeKey))

  const add = (def: ModuleDefinition) => {
    let name = def.label[lang]
    for (let n = 2; project.modules.some((m) => m.name === name); n++) name = `${def.label[lang]} ${n}`
    const added = addModule(project, def, name)
    // Se il modulo selezionato può alimentare quello nuovo, li collega subito.
    const link = selected
      ? connectionOptions(added.project, builtinModules, added.id).find((o) => o.from.module === selected.id)
      : undefined
    commit(link ? connect(added.project, link) : added.project, t('action.add', { name }))
    announce(
      link && selected
        ? t('announce.addedConnected', { name, other: selected.name })
        : t('announce.added', { name }),
    )
    setFocusRequest({ moduleId: added.id })
  }

  const doConnect = (option: ConnectionOption) => {
    const names = { from: nameOf(option.from.module), to: nameOf(option.to.module) }
    commit(connect(project, option), t('action.connect', names))
    announce(t('announce.connected', names))
    if (selected) setFocusRequest({ moduleId: selected.id })
  }

  const doDisconnect = (option: ConnectionOption) => {
    const names = { from: nameOf(option.from.module), to: nameOf(option.to.module) }
    commit(disconnect(project, option), t('action.disconnect', names))
    announce(t('announce.disconnected', names))
    if (selected) setFocusRequest({ moduleId: selected.id })
  }

  const doRename = (name: string) => {
    if (!selected) return
    commit(renameModule(project, selected.id, name), t('action.rename', { name: selected.name }))
    announce(t('announce.renamed', { name }))
    setFocusRequest({ moduleId: selected.id })
  }

  const doDelete = () => {
    if (!selected) return announce(t('announce.noSelection'), false)
    const others = flat.filter((f) => f.node.moduleId !== selected.id && !f.node.reference)
    const position = flat.findIndex((f) => f.key === active?.key)
    const neighbour =
      flat.slice(0, position).reverse().find((f) => others.includes(f)) ??
      flat.slice(position + 1).find((f) => others.includes(f))
    commit(removeModule(project, selected.id), t('action.delete', { name: selected.name }))
    announce(t('announce.deleted', { name: selected.name }))
    if (neighbour) setFocusRequest({ moduleId: neighbour.node.moduleId })
    else zoneRefs.current.library?.querySelector<HTMLElement>('[tabindex="0"]')?.focus()
  }

  const doDuplicate = () => {
    if (!selected) return announce(t('announce.noSelection'), false)
    let copy = `${selected.name} 2`
    for (let n = 3; project.modules.some((m) => m.name === copy); n++) copy = `${selected.name} ${n}`
    const result = duplicateModule(project, selected.id, copy)
    if (!result) return
    commit(result.project, t('action.duplicate', { name: selected.name }))
    announce(t('announce.duplicated', { name: selected.name, copy }))
    setFocusRequest({ moduleId: result.id })
  }

  // Sposta il modulo prima o dopo il vicino dello stesso livello della struttura.
  const doMove = (step: 1 | -1) => {
    if (!selected || !active) return announce(t('announce.noSelection'), false)
    const siblings = flat.filter((f) => f.parentKey === active.parentKey)
    const other = siblings[siblings.findIndex((f) => f.key === active.key) + step]
    if (!other) return announce(t(step < 0 ? 'announce.first' : 'announce.last', { name: selected.name }), false)
    const parent = flat.find((f) => f.key === active.parentKey)?.node.moduleId ?? null
    commit(swapSiblings(project, parent, selected.id, other.node.moduleId), t('action.move', { name: selected.name }))
    announce(
      t(step < 0 ? 'announce.movedBefore' : 'announce.movedAfter', {
        name: selected.name,
        other: nameOf(other.node.moduleId),
      }),
    )
    setFocusRequest({ moduleId: selected.id })
  }

  // Dopo Annulla o Ripeti il modulo con il focus può non esistere più:
  // il focus resta nella struttura, sullo stesso modulo o sul primo.
  const keepStructureFocus = (next: Project) => {
    if (!zoneRefs.current.structure?.contains(document.activeElement)) return
    // Se il modulo con il focus sparisce, il focus va su un modulo a cui era collegato.
    const near = selected ? [...receivesFrom(project, selected.id), ...sendsTo(project, selected.id)] : []
    const target =
      next.modules.find((m) => m.id === selected?.id) ?? next.modules.find((m) => near.includes(m.id)) ?? next.modules[0]
    if (target) setFocusRequest({ moduleId: target.id })
  }

  const doUndo = () => {
    const result = undo(history)
    if (!result) return announce(t('announce.nothingToUndo'), false)
    setHistory(result.history)
    announce(t('announce.undone', { action: result.label }))
    keepStructureFocus(result.history.present)
  }

  const doRedo = () => {
    const result = redo(history)
    if (!result) return announce(t('announce.nothingToRedo'), false)
    setHistory(result.history)
    announce(t('announce.redone', { action: result.label }))
    keepStructureFocus(result.history.present)
  }

  useEffect(() => {
    document.title = `${dirty ? '• ' : ''}${project.name} — Arnia`
    services?.setDirty(dirty ? project.name : null)
  }, [dirty, project.name, services])

  useEffect(() => () => runRef.current?.controller.abort(), [])

  // I modelli installati nel servizio del modulo selezionato.
  const profileId = selected && usesModel(selected) && typeof selected.config.profile === 'string' ? selected.config.profile : ''
  useEffect(() => {
    setModels({ list: [], note: '' })
    if (!profileId || !services) return
    let cancelled = false
    void services.listModels(profileId).then((r) => {
      if (cancelled) return
      if (r.ok) setModels({ list: r.models, note: r.models.length ? '' : t('models.none') })
      else setModels({ list: [], note: r.code === 'unreachable' ? t('models.unreachable') : t('models.error', { message: r.message }) })
    })
    return () => {
      cancelled = true
    }
  }, [profileId, services, t, profilesVersion])

  useEffect(() => {
    let cancelled = false
    void services?.listProfiles().then((list) => {
      if (!cancelled) setProfiles(list)
    })
    return () => {
      cancelled = true
    }
  }, [services, profilesVersion])

  const serviceFailure = (name: string, r: { code: string; message?: string; status?: number }): string => {
    if (r.code === 'unreachable') return t('svc.error.unreachable', { name })
    if (r.status === 401 || r.status === 403) return t('svc.error.auth', { name })
    return t('svc.error.other', { name, message: r.message ?? '' })
  }

  const testService = async (id: string, name: string) => {
    if (!services) return
    announce(t('svc.testing', { name }), false)
    const r = await services.listModels(id)
    announce(
      r.ok
        ? t(r.models.length === 1 ? 'svc.test.one' : 'svc.test.other', { name, n: String(r.models.length) })
        : serviceFailure(name, r),
    )
  }

  // Le scelte sugli strumenti dei server valgono per progetto: si rileggono quando cambia il progetto.
  useEffect(() => {
    let cancelled = false
    void services?.listServers(project.id).then((list) => {
      if (!cancelled) setMcpServers(list)
    })
    return () => {
      cancelled = true
    }
  }, [services, project.id])
  const putServer = (server: McpServerInfo) =>
    setMcpServers((list) => (list.some((s) => s.id === server.id) ? list.map((s) => (s.id === server.id ? server : s)) : [...list, server]))
  const testServer = async (id: string, name: string) => {
    if (!services) return
    announce(t('mcp.testing', { name }))
    const r = await services.discoverServer(id, true, project.id)
    if (!r.ok) return announce(t('mcp.test.failed', { name, message: r.message }))
    putServer(r.server)
    const n = r.server.tools.length
    announce(n === 1 ? t('mcp.test.one', { name }) : t('mcp.test.other', { name, n: String(n) }))
  }
  const saveServer = async (input: { name: string; kind: 'stdio' | 'http'; target: string; token?: string }) => {
    if (!services) return
    const r = await services.saveServer(input)
    // La finestra resta aperta: si corregge e si riprova.
    if (!r.ok) return announce(t(`mcp.error.${r.code}`), false)
    setMcpStep(null)
    putServer(r.server)
    announce(t('mcp.saved', { name: r.server.name }))
    await testServer(r.server.id, r.server.name)
  }
  const removeServer = async (server: McpServerInfo) => {
    setMcpStep(null)
    await services?.removeServer(server.id)
    setMcpServers((list) => list.filter((s) => s.id !== server.id))
    announce(t('mcp.removed', { name: server.name }))
  }

  const saveService = async (input: { id?: string; name?: string; baseUrl?: string; key?: string }) => {
    if (!services) return
    const r = await services.saveProfile(input)
    if (!r.ok) {
      // La finestra resta aperta: si corregge e si riprova.
      const known = ['bad-url', 'bad-name', 'no-keychain', 'not-found'] as const
      const code = known.find((k) => k === r.code)
      announce(code ? t(`svc.error.${code}`) : t('svc.error.other', { name: input.name ?? '', message: r.code }), false)
      return
    }
    setServiceStep(null)
    setProfilesVersion((v) => v + 1)
    announce(t(input.id ? 'svc.keyChanged' : 'svc.saved', { name: r.profile.name }))
    await testService(r.profile.id, r.profile.name)
  }

  const removeService = async (profile: ProfileInfo) => {
    setServiceStep(null)
    await services?.removeProfile(profile.id)
    setProfilesVersion((v) => v + 1)
    announce(t('svc.removed', { name: profile.name }))
  }

  const replaceProject = (next: Project, path: string | null) => {
    checkpoint.current = null
    lastAnswers.current = {}
    setCaseResults([])
    setHistory(createHistory(next))
    setFile({ path, saved: next })
    setActiveKey('0')
    setResult('')
    if (next.modules[0]) setFocusRequest({ moduleId: next.modules[0].id })
    else zoneRefs.current.library?.querySelector<HTMLElement>('[tabindex="0"]')?.focus()
  }

  const doSave = async (asNew: boolean): Promise<boolean> => {
    if (!services) {
      announce(t('file.unavailable'), false)
      return false
    }
    try {
      const path = await services.saveProject(asNew ? null : file.path, serializeProject(project), project.id)
      if (!path) return false
      setFile({ path, saved: project })
      announce(t('file.saved', { file: path.split(/[\\/]/).pop() ?? path }))
      return true
    } catch (error) {
      announce(t('file.error.write', { message: error instanceof Error ? error.message : String(error) }))
      return false
    }
  }

  // Prima di abbandonare un progetto con modifiche: salva, scarta o rinuncia.
  const mayLeave = async (): Promise<boolean> => {
    if (!dirty || !services) return true
    const choice = await services.confirmDiscard(project.name)
    if (choice === 'save') return doSave(false)
    return choice === 'discard'
  }

  const doNew = async () => {
    if (!(await mayLeave())) return
    replaceProject(emptyProject(t('project.new')), null)
    announce(t('file.created'))
  }

  /** Apre la finestra della descrizione, dopo aver trovato un modello: prima quelli sul computer. */
  const openDescribe = async () => {
    if (!services) return announce(t('run.unavailable'), false)
    if (runRef.current) return announce(t('run.already'), false)
    for (const profile of [...profiles].sort((a, b) => Number(b.local) - Number(a.local))) {
      const found = await services.listModels(profile.id).catch(() => null)
      if (found?.ok && found.models[0]) {
        return setDescribeWith({ profile: profile.id, service: profile.name, model: found.models[0], local: profile.local })
      }
    }
    announce(t('describe.noModel'), false)
  }
  const doDescribe = async (description: string, using: NonNullable<typeof describeWith>) => {
    if (!services) return
    if (!description.trim()) return announce(t('describe.empty'), false)
    if (!(await mayLeave())) return
    const session = { controller: new AbortController(), resolveInput: null }
    runRef.current = session
    setRunning(true)
    announce(t('describe.working', { model: using.model }))
    let plan: Plan | null = null
    let told = false
    try {
      // Un modello piccolo può sbagliare la forma della risposta: un secondo tentativo spesso basta.
      for (let tries = 0; tries < 2 && !plan && !session.controller.signal.aborted; tries++) {
        const reply = await services.chat(
          {
            profile: using.profile,
            model: using.model,
            temperature: 0.2,
            json: true,
            messages: [
              { role: 'system', content: planPrompt(lang) },
              { role: 'user', content: description.trim() },
            ],
          },
          () => {},
          session.controller.signal,
        )
        plan = readPlan(reply.text)
      }
    } catch (error) {
      if (!session.controller.signal.aborted) {
        const message = (error as { message?: string } | null)?.message || String(error)
        announce(t('describe.error', { message: /[.!?]$/.test(message) ? message : `${message}.` }))
        told = true
      }
    } finally {
      runRef.current = null
      setRunning(false)
    }
    if (session.controller.signal.aborted) return announce(t('describe.stopped'))
    if (told) return
    if (!plan) return announce(t('describe.failed'))
    const next = buildProject(plan, lang, { profile: using.profile, model: using.model })
    const todo = validate(next, builtinModules).length
    replaceProject(next, null)
    announce(describedText(plan, next, todo, t))
  }

  const doTemplate = async (template: Template) => {
    if (!(await mayLeave())) return
    let next = template.project
    // Se il programma sul computer ha già un modello, lo sceglie: resta solo da premere F5.
    const found = await services?.listModels('ollama').catch(() => null)
    const model = found?.ok ? found.models[0] : undefined
    if (model) for (const id of template.modelModules) next = updateConfig(next, id, 'model', model)
    // Se resta altro da scegliere, per esempio una cartella, lo dice invece di invitare a eseguire.
    const todo = model ? validate(next, builtinModules).length : 0
    replaceProject(next, null)
    announce(
      `${t('tpl.created', { name: template.name, modules: String(next.modules.length) })} ${
        !model ? t('tpl.noModel') : todo === 0 ? t('tpl.model', { model }) : t(todo === 1 ? 'tpl.todo.one' : 'tpl.todo.other', { model, n: String(todo) })
      }`,
    )
  }

  const toggleDiagram = () => {
    if (showDiagram && zoneRefs.current.diagram?.contains(document.activeElement)) {
      zoneRefs.current.structure?.querySelector<HTMLElement>('[tabindex="0"]')?.focus()
    }
    announce(t(showDiagram ? 'diagram.hidden' : 'diagram.shown'), false)
    changeSettings({ diagram: !showDiagram })
  }

  const doOpen = async () => {
    if (!services) return announce(t('file.unavailable'), false)
    if (!(await mayLeave())) return
    const opened = await services.openProject()
    if (opened) loadOpened(opened)
  }

  const doRecent = async () => {
    if (!services) return announce(t('file.unavailable'), false)
    const list = await services.recentProjects()
    if (list.length === 0) return announce(t('recent.none'), false)
    setRecentList(list)
    setDialog('recent')
  }

  const openRecent = async (path: string) => {
    if (!services || !(await mayLeave())) return
    const opened = await services.openRecent(path)
    if (opened) loadOpened(opened)
  }

  const loadOpened = (opened: OpenedFile) => {
    if (opened.missing) return announce(t('recent.missing', { file: fileName(opened.path) }))
    if (opened.text === null) return announce(t('file.error.too-big'))
    let raw: unknown
    try {
      raw = JSON.parse(opened.text)
    } catch {
      return announce(t('file.error.unreadable'))
    }
    const loaded = loadProject(raw)
    if (!loaded.ok) return announce(t(`file.error.${loaded.code}`, { details: loaded.details.slice(0, 3).join('; ') }))
    // Le impostazioni che il tipo di un modulo non dichiara non devono poter cambiare nulla: si tolgono, e si dice dove.
    const { project: sane, dropped } = sanitizeProject(loaded.project)
    replaceProject(sane, opened.path)
    const count = validate(sane, builtinModules).length
    announce(
      [
        t(count === 1 ? 'file.opened.one' : 'file.opened.other', {
          name: sane.name,
          modules: String(sane.modules.length),
          problems: String(count),
        }),
        droppedText(dropped),
      ]
        .filter(Boolean)
        .join(' '),
    )
    // Un progetto ricevuto (scaricato, copiato): prima di eseguirlo si legge che cosa può fare.
    if (opened.origin === 'received') {
      setFocusRequest(null)
      setPowersLead(true)
      setDialog('powers')
    }
  }
  /** Le impostazioni sconosciute tolte all'apertura, in parole. Vuoto se non ce n'erano. */
  const droppedText = (dropped: Dropped[]): string =>
    dropped.length === 0 ? '' : t('file.dropped', { list: dropped.map((d) => `${d.module} (${d.keys.join(', ')})`).join('; ') })

  /** Con `message` è un turno di conversazione: il messaggio va all'Ingresso e i moduli ricordano i turni precedenti. */
  /** `answers`: un caso di prova. Gli Ingressi ricevono quei testi e l'esito non viene annunciato qui. */
  const doRun = async (
    message?: string,
    mode: { step?: boolean; resume?: boolean; from?: string; answers?: Record<string, string> } = {},
  ): Promise<RunReport> => {
    const none = (text: string): RunReport => {
      announce(text, false)
      return { outcome: 'none', outputs: [] }
    }
    const report: RunReport = { outcome: 'none', outputs: [] }
    const plainRun = message === undefined && !mode.answers
    /** L'esito di un'esecuzione: in un caso di prova resta nel Registro senza essere annunciato. */
    const conclude = (text: string, urgent = false) =>
      mode.answers ? setLog((entries) => [...entries, text]) : announce(text, true, urgent)
    const say = (role: ChatLine['role'], text: string) => {
      if (message !== undefined) setChatLines((lines) => [...lines, { role, text }])
    }
    if (!services) return none(t('run.unavailable'))
    if (runRef.current) return none(t('run.already'))
    if (project.modules.length === 0) return none(t('run.empty'))
    if (problems.length > 0) {
      return none(problems.length === 1 ? t('run.problems.one') : t('run.problems.other', { n: String(problems.length) }))
    }
    // Ripresa: si tengono i moduli riusciti che non sono cambiati, né loro né ciò che li alimenta.
    const before = checkpoint.current
    const keep = mode.resume && before ? keepable(before, project, mode.from) : []
    // Ripartire dal primo modulo vuol dire rifare tutto: non è un errore.
    if (mode.resume && keep.length === 0 && !mode.from) return none(t('resume.none'))
    const saved: Checkpoint = {
      project,
      done: [...keep],
      values: Object.fromEntries(keep.map((id) => [id, before?.values[id] ?? {}])),
    }
    const snapshot = project
    const moduleOf = (id?: string) => snapshot.modules.find((m) => m.id === id)
    const session = {
      controller: new AbortController(),
      resolveInput: null as ((value: string | null) => void) | null,
      resolveReview: null as ((verdict: ReviewVerdict | null) => void) | null,
      resolveStep: null as ((go: boolean) => void) | null,
      stepping: mode.step === true,
    }
    runRef.current = session
    // Il processo principale registra il progetto: senza, rifiuta ogni strumento. Per un progetto ricevuto
    // chiede prima conferma con una finestra di sistema, che mostra che cosa il progetto può fare.
    let begun: BeginRunResult
    try {
      begun = await services.beginRun(snapshot, file.path)
    } catch {
      begun = { ok: false, code: 'invalid' }
    }
    if (!begun.ok) {
      runRef.current = null
      const text = t(begun.code === 'no-consent' ? 'run.noConsent' : 'run.invalid')
      say('note', text)
      return none(text)
    }
    const runId = begun.runId
    if (plainRun) checkpoint.current = saved
    // Una domanda alla volta: con più elementi eseguiti insieme le richieste si mettono in fila.
    let line: Promise<unknown> = Promise.resolve()
    let turn = 0
    const inTurn = <T,>(ask: () => Promise<T>): Promise<T> => {
      const next = line.then(ask)
      line = next.catch(() => undefined)
      return next
    }
    const final = { has: false, name: '', text: '' }
    // La lettura frase per frase: ciò che è arrivato ma non è ancora una frase intera.
    // Le frasi complete arrivate nello stesso momento si dicono insieme, così nessuna si perde;
    // Ferma o la fine della risposta cancellano ciò che non è ancora stato detto.
    const stream = {
      on: settings.speakStream && !mode.answers && message === undefined,
      pending: '',
      ready: '',
      spoke: false,
      timer: 0 as ReturnType<typeof setTimeout> | 0,
      cancel() {
        if (this.timer) clearTimeout(this.timer)
        this.timer = 0
        const unsaid = this.ready
        this.ready = ''
        return unsaid
      },
    }
    let warnedLocal = false
    setRunning(true)
    setResult('')
    setSteps([])
    signal({ type: 'start' })
    if (plainRun) announce(t(mode.step ? 'step.started' : 'run.started'))
    /** Dopo un'esecuzione fermata o interrotta: ricorda che i moduli riusciti non vanno rifatti per forza. */
    const hint = () => {
      if (plainRun && saved.done.length > 0) {
        setSteps((list) => [...list, { name: t('resume.title'), state: 'note', received: [], produced: '', note: t('resume.hint') }])
      }
    }

    /** Il nome del modulo, seguito dal modulo del progetto incluso quando il passo viene da lì. */
    const fullName = (event: { moduleId: string; via?: string }): string =>
      [moduleOf(event.moduleId)?.name ?? event.moduleId, event.via].filter(Boolean).join(' › ')
    // Ciò che si sa dei server usati in questa esecuzione: nomi e permessi dei loro strumenti.
    const serverNames = new Map<string, string>()
    const policies = new Map<string, McpPolicy>()
    /** Quanto è stato usato un modello, in parole: richieste, token e spesa. */
    const spent = (u: Usage): string => spentText(u, t, lang)
    /** Che cosa ha trovato un modulo Conoscenza. Senza nome è la nota del passo. */
    const told = (k: KnowledgeSummary, name: string): string => knowledgeText(k, name, t)
    const reason = (event: Extract<RunEvent, { type: 'error' }>): string => errorReason(event, moduleOf, t)

    try {
      await runProject(
        snapshot,
        {
          memory: message !== undefined ? chatMemory.current : undefined,
          askInput: (moduleId, question) =>
            message !== undefined
              ? Promise.resolve(message)
              : mode.answers
                ? Promise.resolve(mode.answers[moduleId] ?? '')
                : new Promise<string | null>((resolve) => {
                    session.resolveInput = resolve
                    setInputRequest({ moduleId, question })
                  }).then((answer) => {
                    // Ricordato per proporlo quando si crea un caso di prova.
                    if (answer !== null) lastAnswers.current = { ...lastAnswers.current, [moduleId]: answer }
                    return answer
                  }),
          chat: (call, onDelta, signal) => services.chat(call, onDelta, signal),
          joinsInstructions: (id) => profiles.find((p) => p.id === id)?.local === true,
          local: (id) => profiles.find((p) => p.id === id)?.local === true,
          language: lang,
          resume: keep.length > 0 ? { done: keep, values: keptValues(saved, keep) } : undefined,
          pause: mode.step
            ? (moduleId, received) =>
                !session.stepping
                  ? Promise.resolve(true)
                  : inTurn(
                      () =>
                        new Promise<boolean>((resolve) => {
                          if (session.controller.signal.aborted) return resolve(false)
                          session.resolveStep = resolve
                          setStepAsk({ moduleId, received, turn: ++turn })
                        }),
                    ).finally(() => {
                      session.resolveStep = null
                      setStepAsk(null)
                    })
            : undefined,
          serverTools: async (ids) => {
            const found: ServerTool[] = []
            for (const id of ids) {
              const r = await services.discoverServer(id, false, snapshot.id)
              if (!r.ok) {
                throw {
                  code: r.code === 'unknown-server' ? 'server-missing' : 'server-failed',
                  message: r.message,
                  server: mcpServers.find((s) => s.id === id)?.name ?? id,
                }
              }
              putServer(r.server)
              serverNames.set(id, r.server.name)
              for (const tool of r.server.tools) {
                policies.set(`${id}/${tool.name}`, tool.policy)
                if (tool.policy !== 'off') {
                  found.push({ server: id, serverName: r.server.name, name: tool.name, description: tool.description, parameters: tool.parameters })
                }
              }
            }
            return found
          },
          knowledge: async (_moduleId, request, signal) => {
            // Il percorso e l'identificativo restano fuori dagli argomenti: il processo principale li controlla.
            const { folder, path, site, ...args } = request
            const asked = { name: 'knowledge', args, folder, path, inner: (path?.length ?? 1) > 1, site, runId }
            return JSON.parse(await services.runTool(asked, signal)) as KnowledgeResult
          },
          review: (moduleId, request, signal) =>
            inTurn(async () => {
              if (signal.aborted) return null
              const name = fullName({ moduleId, via: request.via })
              // Ogni richiesta ha la sua finestra: quella di prima non deve lasciare il suo testo alla successiva.
              const shown = { ...request, name, turn: ++turn, message: request.message || t('review.default') }
              if (request.notify) services.notify(t('review.notify', { name }), shown.message)
              const verdict = await new Promise<ReviewVerdict | null>((resolve) => {
                session.resolveReview = resolve
                setReview(shown)
              })
              session.resolveReview = null
              setReview(null)
              if (verdict) {
                const edited = verdict.approved && request.allowEdit && verdict.text !== request.text
                announce(t(!verdict.approved ? 'review.rejected' : edited ? 'review.edited' : 'review.approved', { name }))
              }
              return verdict
            }),
          callTool: async (moduleId, request, signal) => {
            const name = moduleOf(moduleId)?.name ?? moduleId
            const path = typeof request.args.path === 'string' ? request.args.path : ''
            const remote = request.server
              ? { server: serverNames.get(request.server) ?? request.server, name: request.name }
              : undefined
            // La conferma la chiede il processo principale, con una finestra di sistema che uno script non può
            // chiudere da sé. Qui resta la notifica, se la finestra di Arnia non è in primo piano.
            // La regola è quella del processo principale, con la configurazione del modulo che agisce davvero.
            const asks = needsApproval({
              name: request.name,
              server: request.server,
              inner: request.inner === true,
              config: moduleAt(snapshot, request.path ?? [moduleId])?.config ?? {},
              serverAlways: policies.get(`${request.server}/${request.name}`) === 'always',
            })
            if (asks) services.notify(t('approve.notify', { name }), remote ? remote.name : path)
            try {
              const text = await services.runTool({ ...request, runId }, signal)
              if (request.name === 'write_file' && !remote) announce(t('approve.written', { name, path }))
              return text
            } catch (error) {
              const failure = (error ?? {}) as Partial<ToolFailure>
              // Una cartella non autorizzata non è un errore che il modello possa aggirare: l'esecuzione si ferma.
              // Così anche gli errori di programma: il modello non può farci niente.
              if (failure.code === 'folder-not-approved' || PROGRAM_ERRORS.includes(failure.code ?? '')) throw { ...failure, fatal: true }
              if (failure.code === 'refused') {
                const write = request.name === 'write_file' && !remote
                announce(remote ? t('mcp.refused', { name, tool: remote.name }) : write ? t('approve.refused', { name }) : t('web.refused', { name }))
                throw new Error(
                  remote
                    ? 'The user refused to let you use this tool. Do not try again.'
                    : write
                      ? 'The user refused to let you write this file. Do not try again.'
                      : 'The user refused to let you open this page. Do not try again.',
                )
              }
              // Strumento non attivo nel modulo, o fuori dai limiti del progetto: il modello lo riceve come testo.
              throw new Error(failure.message || String(error))
            }
          },
          emit: (event) => {
            // Il disegno segue solo i moduli di questo progetto, non quelli di un progetto incluso.
            if (!(event as { via?: string }).via) {
              if (event.type === 'module-start') signal({ type: 'module', id: event.moduleId })
              else if (event.type === 'module-end') signal({ type: 'moduleEnd', id: event.moduleId })
              else if (event.type === 'step' && event.failure) signal({ type: 'failed', id: event.moduleId })
              else if (event.type === 'skipped') signal({ type: 'skipped', id: event.moduleId })
            }
            if (event.type === 'done') signal({ type: 'end', outcome: 'done' })
            else if (event.type === 'stopped') signal({ type: 'end', outcome: 'stopped' })
            else if (event.type === 'error') signal({ type: 'end', outcome: 'failed', at: event.moduleId })
            if (event.type === 'module-start') {
              const module = moduleOf(event.moduleId)
              if (module && (module.type === 'subagent' || module.type === 'loop')) announce(t('run.sub', { name: module.name }))
              if (!module || !usesModel(module)) return
              setResult('')
              const service = profiles.find((p) => p.id === module.config.profile)
              if (service && !service.local) {
                announce(t('run.modelRemote', { name: module.name, service: service.name }))
              } else {
                announce(t(service && !warnedLocal ? 'run.modelLocal' : 'run.model', { name: module.name }))
                warnedLocal = true
              }
            } else if (event.type === 'step') {
              const name = fullName(event)
              // Per un modulo di un progetto incluso il nome della strada si cerca tra i moduli che hanno strade.
              const innerRoute = (id: string) =>
                [ERROR_PORT, ...[...builtinModules.values()].flatMap((d) => d.outputs)].find((port) => port.id === id)?.label[lang] ?? id
              const route = !event.route ? '' : event.via ? innerRoute(event.route) : portLabel(event.moduleId, event.route, 'outputs')
              setSteps((list) => [
                ...list,
                {
                  name,
                  state: event.failure ? 'failed' : 'done',
                  received: event.received,
                  produced: event.produced,
                  note:
                    [
                      event.failure ? t('steps.failed', { reason: reason(event.failure) }) : '',
                      route ? t('steps.route', { port: route }) : '',
                      event.edited ? t('steps.edited') : '',
                      event.knowledge ? told(event.knowledge, '') : '',
                      event.usage && event.usage.calls > 0 ? spent(event.usage) : '',
                    ]
                      .filter(Boolean)
                      .join(' ') || undefined,
                },
              ])
              if (event.knowledge) announce(told(event.knowledge, name))
              if (event.failure) announce(t('failed.announce', { name, reason: reason(event.failure) }))
            } else if (event.type === 'values') {
              saved.values[event.moduleId] = event.values
              if (!saved.done.includes(event.moduleId)) saved.done.push(event.moduleId)
            } else if (event.type === 'resumed') {
              const names = event.kept.map((id) => moduleOf(id)?.name ?? id).join(', ')
              setSteps((list) => [...list, { name: t('resume.title'), state: 'note', received: [], produced: '', note: t('resume.kept', { names }) }])
              announce(t('resume.announce', { names }))
            } else if (event.type === 'usage') {
              const limit = event.maxCostUsd === null ? '' : t('usage.limit', { max: money(event.maxCostUsd, lang) })
              setSteps((list) => [...list, { name: t('usage.total'), state: 'note', received: [], produced: '', note: [spent(event.total), limit].filter(Boolean).join(' ') }])
            } else if (event.type === 'retry') {
              setResult('')
              announce(
                t('retry.announce', { name: fullName(event), reason: reason(event.failure), attempt: String(event.attempt), of: String(event.of) }),
              )
            } else if (event.type === 'skipped') {
              const name = fullName(event)
              setSteps((list) => [...list, { name, state: 'skipped', received: [], produced: '', note: t('steps.skipped') }])
            } else if (event.type === 'tool-start') {
              const name = fullName(event)
              const arg = (key: string) => (typeof event.args[key] === 'string' ? clip(event.args[key], 120) : '')
              if (event.server) announce(t('tool.mcp', { name, tool: event.name, server: event.server }))
              else if (toolDef(event.name)) {
                announce(
                  t(`tool.${toolDef(event.name)!.name}`, { name, path: arg('path') || '.', query: arg('query'), url: arg('url') }),
                )
              }
              setResult('')
            } else if (event.type === 'tool') {
              const name = fullName(event)
              const tool = event.server ? `${event.name} (${event.server})` : (toolDef(event.name)?.label[lang] ?? event.name)
              const args = Object.entries(event.args)
                .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
                .join(', ')
              setSteps((list) => [...list, { name: t('tool.step', { name, tool }), state: event.ok ? 'done' : 'failed', received: [args], produced: event.result }])
              // Un rifiuto è già stato detto con parole sue.
              if (!event.ok && (event.server || toolDef(event.name)) && !event.result.startsWith('Error: The user refused')) {
                announce(t('tool.failed', { name, message: event.result.replace(/^Error: /, '') }))
              }
            } else if (event.type === 'delta') {
              // Il testo compare mentre arriva. Di solito si annuncia per intero alla fine;
              // con la lettura frase per frase si dice ogni frase appena è completa.
              setResult((text) => text + event.text)
              if (stream.on) {
                stream.pending += event.text
                const whole = /^[\s\S]*[.!?…:;](?=\s)|^[\s\S]*\n/.exec(stream.pending)
                if (whole && whole[0].trim()) {
                  stream.ready = `${stream.ready} ${whole[0].trim()}`.trim()
                  stream.pending = stream.pending.slice(whole[0].length)
                  stream.spoke = true
                  stream.timer ||= setTimeout(() => announce(stream.cancel(), false), 0)
                }
              }
            } else if (event.type === 'output') {
              Object.assign(final, { has: true, name: moduleOf(event.moduleId)?.name ?? '', text: event.text })
              report.outputs.push(event.text)
              setResult(event.text)
            } else if (event.type === 'done') {
              const hasOutput = snapshot.modules.some((m) => m.type === 'output')
              if (message !== undefined) {
                say(final.has ? 'agent' : 'note', final.has ? final.text : t('chat.noAnswer'))
                announce(final.has ? t('chat.reply', { name: snapshot.name, text: final.text }) : t('chat.noAnswer'))
              } else {
                conclude(
                  final.has && stream.spoke
                    ? t('run.doneSpoken', { name: final.name, rest: `${stream.cancel()} ${stream.pending.trim()}`.trim() }).trim()
                    : final.has
                      ? t('run.done', { name: final.name, text: final.text })
                      : t(hasOutput ? 'run.doneNoOutput' : 'run.doneEmpty'),
                )
              }
              report.outcome = 'done'
            } else if (event.type === 'stopped') {
              stream.cancel()
              say('note', t('run.stopped'))
              hint()
              conclude(t('run.stopped'))
              report.outcome = 'stopped'
            } else if (event.type === 'error') {
              stream.cancel()
              say('note', t('run.error', { reason: reason(event) }))
              hint()
              conclude(t('run.error', { reason: reason(event) }), true)
              Object.assign(report, { outcome: 'error', reason: reason(event) })
            }
          },
        },
        session.controller.signal,
      )
    } finally {
      services.endRun(runId)
    }
    runRef.current = null
    setRunning(false)
    setInputRequest(null)
    setReview(null)
    setStepAsk(null)
    return report
  }

  const cases: TestCase[] = project.tests ?? []
  const setCases = (next: TestCase[]) => {
    const { tests: _old, ...rest } = project
    commit(next.length > 0 ? { ...rest, tests: next } : rest, t('action.cases'))
  }
  /** Esegue i casi di prova uno dopo l'altro e dice l'esito di ognuno. `only`: un solo caso. */
  const runCases = async (only?: number) => {
    if (cases.length === 0) return announce(t('cases.none'), false)
    const chosen = only === undefined ? cases.map((c, i) => ({ c, i })) : [{ c: cases[only], i: only }]
    const n = String(chosen.length)
    const results: typeof caseResults = []
    for (const [at, { c }] of chosen.entries()) {
      if (at === 0) announce(t(chosen.length === 1 ? 'cases.started.one' : 'cases.started.other', { n }))
      const run = await doRun(undefined, { answers: c.inputs })
      // Problemi aperti, servizi mancanti o un'altra esecuzione in corso: lo ha già detto doRun.
      if (run.outcome === 'none') return
      const output = run.outputs.join('\n\n')
      const verdict = judge(c, output)
      const why = caseWhy(run, verdict, t)
      const passed = run.outcome === 'done' && verdict.passed
      results.push({ name: c.name, passed, why, output })
      announce(t(passed ? 'cases.one.passed' : 'cases.one.failed', { i: String(at + 1), n, name: c.name, why }))
      if (run.outcome === 'stopped') {
        setCaseResults((old) => [...old.filter((r) => !results.some((x) => x.name === r.name)), ...results])
        return announce(t('cases.stopped', { done: String(at + 1), n }))
      }
    }
    setCaseResults((old) => (only === undefined ? results : [...old.filter((r) => r.name !== results[0].name), ...results]))
    const failed = results.filter((r) => !r.passed)
    announce(
      failed.length === 0
        ? t('cases.summary.all', { n })
        : t('cases.summary.some', { passed: String(results.length - failed.length), n, names: failed.map((r) => r.name).join(', ') }),
    )
    setCaseStep({ step: 'results' })
  }

  const newChat = () => {
    chatMemory.current = new Map()
    chatProject.current = project
    setChatLines([])
  }
  const openChat = () => {
    if (!services) return announce(t('run.unavailable'), false)
    const count = (type: string) => project.modules.filter((m) => m.type === type).length
    if (count('input') !== 1 || count('output') < 1) return announce(t('chat.needs'), false)
    if (problems.length > 0) {
      return announce(
        problems.length === 1 ? t('run.problems.one') : t('run.problems.other', { n: String(problems.length) }),
        false,
      )
    }
    // Una conversazione vale per il progetto con cui è cominciata.
    if (chatProject.current !== project) {
      const had = chatLines.length > 0
      newChat()
      if (had) announce(t('chat.changed'))
    }
    setDialog('chat')
  }

  const doTestModel = async () => {
    if (!services) return announce(t('run.unavailable'), false)
    if (runRef.current) return announce(t('run.already'), false)
    const module = selected && usesModel(selected) ? selected : project.modules.find(usesModel)
    if (!module) return announce(t('mt.none'), false)
    const profile = typeof module.config.profile === 'string' ? module.config.profile : ''
    const model = typeof module.config.model === 'string' ? module.config.model : ''
    if (!profile || !model) return announce(t('mt.incomplete'), false)
    const service = profiles.find((p) => p.id === profile)
    const session = { controller: new AbortController(), resolveInput: null }
    runRef.current = session
    setRunning(true)
    announce(t('mt.started', { model, service: service?.name ?? profile }))
    try {
      const r = await testModel(
        services.chat,
        { profile, model, joined: service?.local === true },
        session.controller.signal,
        (step) => announce(t(`mt.step.${step}`), false),
      )
      announce(modelTestText(r, model, t))
    } catch (error) {
      if (session.controller.signal.aborted) announce(t('mt.stopped'))
      else {
        announce(t('mt.failed', { reason: modelTestFailure(error, module, t) }))
      }
    }
    runRef.current = null
    setRunning(false)
  }

  const doStop = () => {
    const session = runRef.current
    if (!session) return announce(t('run.notRunning'), false)
    session.controller.abort()
    session.resolveInput?.(null)
    session.resolveReview?.(null)
    session.resolveStep?.(false)
  }

  const moveZone = (step: 1 | -1) => {
    const zones = ZONES.filter((z) => zoneRefs.current[z])
    const current = zones.findIndex((z) => zoneRefs.current[z]?.contains(document.activeElement))
    const next = current === -1 ? 0 : (current + step + zones.length) % zones.length
    const zone = zoneRefs.current[zones[next]]
    if (!zone) return
    // Prima l'elemento attivo di un elenco o di un albero, poi il primo controllo.
    const target =
      zone.querySelector<HTMLElement>('[tabindex="0"]') ??
      zone.querySelector<HTMLElement>('button, input, textarea, select') ??
      zone
    target.focus()
    // Il nome della zona lo dice già lo screen reader entrando nella regione: qui resta
    // solo nella cronologia degli annunci, per non sentirlo due volte.
    setLog((entries) => [...entries, t('announce.zone', { name: t(`zone.${zones[next]}`) })])
  }

  const needsSelection = (kind: DialogKind) => () => {
    if (selected) setDialog(kind)
    else announce(t('announce.noSelection'), false)
  }

  const actions: Record<CommandId, () => void> = {
    new: () => void doNew(),
    describe: () => void openDescribe(),
    template: () => setDialog('template'),
    open: () => void doOpen(),
    recent: () => void doRecent(),
    save: () => void doSave(false),
    saveAs: () => void doSave(true),
    add: () => setDialog('add'),
    connect: needsSelection('connect'),
    disconnect: needsSelection('disconnect'),
    goto: needsSelection('goto'),
    rename: needsSelection('rename'),
    duplicate: doDuplicate,
    moveUp: () => doMove(-1),
    moveDown: () => doMove(1),
    delete: doDelete,
    undo: doUndo,
    redo: doRedo,
    run: () => void doRun(),
    runStep: () => void doRun(undefined, { step: true }),
    resume: () => void doRun(undefined, { resume: true }),
    runFrom: () => (selected ? void doRun(undefined, { resume: true, from: selected.id }) : announce(t('resume.select'), false)),
    stop: doStop,
    chat: openChat,
    services: () => setServiceStep({ step: 'list' }),
    servers: () => (services ? setMcpStep({ step: 'list' }) : announce(t('run.unavailable'), false)),
    diagram: toggleDiagram,
    settings: () => setDialog('settings'),
    nextZone: () => moveZone(1),
    prevZone: () => moveZone(-1),
    testModel: () => void doTestModel(),
    shortcuts: () => setDialog('shortcuts'),
    help: () => setDialog('help'),
    powers: () => setDialog('powers'),
    limits: () => setDialog('limits'),
    variables: () => setDialog('variables'),
    tests: () => setCaseStep({ step: 'list' }),
    runTests: () => void runCases(),
    palette: () => setDialog('palette'),
    experience: toggleExperience,
  }
  const saveAndClose = async () => {
    if (await doSave(false)) services?.closeWindow()
  }

  const overrides = settings.shortcuts
  const live = useRef({ actions, saveAndClose, busy: false, overrides })
  const busy =
    dialog !== null || inputRequest !== null || review !== null || stepAsk !== null || caseStep !== null || describeWith !== null || serviceStep !== null || mcpStep !== null
  live.current = { actions, saveAndClose, busy, overrides }

  // Una finestra aperta da un'altra finestra (per esempio dall'elenco dei comandi) non sa dove
  // riportare il focus quando si chiude. Qui si ricorda l'ultimo elemento attivo dell'interfaccia
  // e, se alla chiusura il focus è rimasto senza posto, lo si riporta lì o sulla Struttura.
  const mainRef = useRef<HTMLElement>(null)
  const lastFocus = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const remember = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement && mainRef.current?.contains(event.target)) {
        lastFocus.current = event.target
        setCurrentZone(event.target.closest<HTMLElement>('[data-zone]')?.dataset.zone ?? null)
      }
    }
    document.addEventListener('focusin', remember)
    return () => document.removeEventListener('focusin', remember)
  }, [])
  useEffect(() => {
    if (busy || (document.activeElement && document.activeElement !== document.body)) return
    const target = lastFocus.current?.isConnected
      ? lastFocus.current
      : (zoneRefs.current.structure?.querySelector<HTMLElement>('[tabindex="0"]') ??
        zoneRefs.current.library?.querySelector<HTMLElement>('[tabindex="0"]'))
    target?.focus()
  }, [busy])
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (live.current.busy) return
      const target = event.target instanceof Element ? event.target : null
      const inField = !!target?.closest('input, textarea, select')
      const inStructure = !!zoneRefs.current.structure?.contains(target)
      const id = COMMAND_IDS.find((candidate) => {
        const info: CommandInfo = COMMANDS[candidate]
        return (
          matchesCommand(candidate, event, live.current.overrides, isMac) && (info.scope === 'structure' ? inStructure : !inField || info.inFields)
        )
      })
      // Su Mac questi tasti li riceve già il menu nativo: gestirli qui li farebbe scattare due volte.
      if (!id || (isMac && menuHandles(id, event, live.current.overrides))) return
      event.preventDefault()
      live.current.actions[id]()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // I menu nativi mandano qui l'identificativo del comando scelto.
  useEffect(
    () =>
      services?.onMenuCommand((id) => {
        if (live.current.busy) return
        if (id === 'saveAndClose') void live.current.saveAndClose()
        else if (id in live.current.actions) live.current.actions[id as CommandId]()
      }),
    [services],
  )

  /** Come la Struttura legge un modulo; dipende da quanto parlano gli annunci. */
  const describe = (node: OutlineNode): string =>
    describeNode(node, { t, lang, project, problems, profiles, verbosity: settings.verbosity, nameOf, defOf })

  const problemText = (p: Problem): string => {
    const module = p.moduleId ? nameOf(p.moduleId) : ''
    const def = p.moduleId ? defOf(p.moduleId) : undefined
    const field = def?.fields.find((f) => f.id === p.fieldId)?.label[lang] ?? ''
    const port = def?.inputs.find((i) => i.id === p.portId)?.label[lang] ?? ''
    return t(`problem.${p.code}`, { module, field, port, detail: p.detail ?? '' })
  }

  const close = () => setDialog(null)
  const common = {
    cancelText: t('dialog.cancel'),
    onClose: close,
    countText: (n: number) =>
      n === 0 ? t('dialog.count.none') : n === 1 ? t('dialog.count.one') : t('dialog.count.other', { n: String(n) }),
  }

  const renderDialog = (): ReactNode => {
    if (describeWith) return describeDialog({ t, describeWith, setDescribeWith, doDescribe })
    if (caseStep && !stepAsk && !review && !inputRequest) {
      const shown = casesFlow(caseStep, {
        t,
        common,
        project,
        cases,
        caseResults,
        lastAnswers: lastAnswers.current,
        setCaseStep,
        setCases,
        setCaseResults,
        runCases,
        announce,
      })
      if (shown !== undefined) return shown
    }
    // Poi le domande di un'esecuzione in corso.
    const asked = runDialog({ t, lang, project, stepAsk, review, inputRequest, runRef, nameOf, setInputRequest })
    if (asked !== undefined) return asked
    if (serviceStep) {
      return servicesFlow(serviceStep, { t, lang, common, profiles, setServiceStep, saveService, removeService, testService })
    }
    if (mcpStep) {
      return serversFlow(mcpStep, { t, common, services, projectId: project.id, mcpServers, setMcpStep, putServer, saveServer, removeServer, testServer, announce })
    }
    if (!dialog) return null
    if (dialog === 'palette') return paletteDialog({ t, lang, common, overrides, close, actions })
    if (dialog === 'chat') return chatDialog({ t, project, chatLines, running, setChatLines, doRun, doStop, newChat, announce, close })
    if (dialog === 'variables') return variablesDialog({ t, project, close, commit, announce })
    if (dialog === 'limits') return limitsDialog({ t, lang, project, close, commit, announce })
    if (dialog === 'powers') {
      const closePowers = () => {
        setPowersLead(false)
        close()
      }
      return powersDialog({ t, lang, project, profiles, mcpServers, lead: powersLead ? t('powers.received') : undefined, close: closePowers })
    }
    if (dialog === 'help') return helpDialog({ t, close })
    if (dialog === 'shortcuts') {
      return shortcutsDialog({ t, lang, common, overrides, close, changeSettings, announce, setCapture, setDialog })
    }
    if (dialog === 'capture' && capture) return captureDialog({ t, lang, capture, overrides, changeSettings, announce, setDialog })
    if (dialog === 'settings') return settingsDialog({ t, settings, systemLang: props.lang, close, changeSettings, announce })
    if (dialog === 'recent') return recentDialog({ t, common, recentList, close, openRecent })
    if (dialog === 'template') return templateDialog({ t, lang, common, close, doTemplate })
    if (dialog === 'add') return addDialog({ t, lang, common, close, add })
    if (!selected) return null
    if (dialog === 'rename') return renameDialog({ t, selected, close, doRename })
    if (dialog === 'goto') return gotoDialog({ t, common, project, selected, nameOf, close, announce, setFocusRequest })
    return linkDialog({ t, dialog, common, project, selected, nameOf, defOf, portLabel, close, doConnect, doDisconnect })
  }

  return (
    <DialogTexts.Provider value={dialogTexts}>
      <main ref={mainRef} inert={busy}>
        <AppBar
          t={t}
          projectName={project.name}
          dirty={dirty}
          running={running}
          ui={settings.ui}
          keysOf={(command) => shortcutText(command, lang, isMac, overrides)}
          onCommand={(command: BarCommand) => actions[command]()}
        />
        <p className="hint zones-hint">{t('zones.hint', { palette: shortcutText('palette', lang, isMac, overrides) })}</p>
        <div className={showDiagram ? 'zones' : 'zones no-diagram'}>
          <ZoneSection zone="library" t={t} refs={zoneRefs} current={currentZone === 'library'}>
            <Library lang={lang} t={t} onAdd={add} />
          </ZoneSection>
          <ZoneSection zone="structure" t={t} refs={zoneRefs} current={currentZone === 'structure'}>
            {flat.length === 0 ? (
              <p>{t('structure.empty')}</p>
            ) : (
              <Tree
                label={t('structure.label', { name: project.name })}
                nodes={tree}
                flat={flat}
                activeKey={active?.key ?? ''}
                onActivate={setActiveKey}
                describe={describe}
                typeOf={(node) => project.modules.find((m) => m.id === node.moduleId)?.type}
                onEnter={() => {
                  // Invio porta al primo campo del modulo; se non ne ha, alla zona Proprietà.
                  const zone = zoneRefs.current.properties
                  const field = zone?.querySelector<HTMLElement>('input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled])')
                  ;(field ?? zone)?.focus()
                }}
              />
            )}
          </ZoneSection>
          <ZoneSection zone="properties" t={t} refs={zoneRefs} current={currentZone === 'properties'}>
            {selected && selectedDef ? (
              <Properties
                key={selected.id}
                lang={lang}
                t={t}
                title={t('properties.title', { name: selected.name })}
                def={selectedDef}
                advanced={settings.mode === 'advanced'}
                config={selected.config}
                choices={(field) =>
                  field.source === 'profiles'
                    ? profiles.map((p) => ({ value: p.id, label: p.name }))
                    : field.source === 'models'
                      ? models.list.map((m) => ({ value: m, label: m }))
                      : field.options?.map((o) => ({ value: o.value, label: o.label[lang] }))
                }
                note={(field) => (field.source === 'models' ? models.note : '')}
                servers={mcpServers.map((s) => ({
                  id: s.id,
                  label: `${s.name}, ${s.tools.length === 1 ? t('mcp.tools.one') : t('mcp.tools.other', { n: String(s.tools.length) })}`,
                }))}
                onPick={async (field) => {
                  if (!services) return announce(t('run.unavailable'), false)
                  if (field.kind === 'project') {
                    const opened = await services.readProjectFile()
                    if (!opened) return
                    let loaded: ReturnType<typeof loadProject> | null = null
                    try {
                      loaded = opened.text === null ? null : loadProject(JSON.parse(opened.text))
                    } catch {
                      loaded = null
                    }
                    if (!loaded?.ok) return announce(t('sub.unreadable'))
                    const { project: sub, dropped } = sanitizeProject(loaded.project, builtinModules, [selected.name])
                    commit(
                      updateConfig(project, selected.id, field.id, sub),
                      t('action.edit', { field: field.label[lang], name: selected.name }),
                    )
                    return announce(
                      [
                        t('sub.embedded', { name: sub.name, n: String(sub.modules.length) }),
                        sub.modules.some((m) => m.type === 'agent') ? t('sub.embedded.tools') : '',
                        droppedText(dropped),
                      ]
                        .filter(Boolean)
                        .join(' '),
                    )
                  }
                  // La cartella vale solo per questo progetto.
                  const folder = await services.chooseFolder(project.id)
                  if (!folder) return
                  commit(
                    updateConfig(project, selected.id, field.id, folder),
                    t('action.edit', { field: field.label[lang], name: selected.name }),
                    `${selected.id}/${field.id}`,
                  )
                }}
                onChange={(field, value) =>
                  commit(
                    updateConfig(project, selected.id, field.id, value),
                    t('action.edit', { field: field.label[lang], name: selected.name }),
                    `${selected.id}/${field.id}`,
                  )
                }
              />
            ) : (
              <p>{t('properties.none')}</p>
            )}
          </ZoneSection>
          <ZoneSection zone="problems" t={t} refs={zoneRefs} current={currentZone === 'problems'}>
            <Problems t={t} problems={problems} text={problemText} onGo={setFocusRequest} />
          </ZoneSection>
          <ZoneSection zone="log" t={t} refs={zoneRefs} current={currentZone === 'log'}>
            <LogZone t={t} result={result} steps={steps} log={log} />
          </ZoneSection>
          {showDiagram && (
            <ZoneSection zone="diagram" t={t} refs={zoneRefs} wide current={currentZone === 'diagram'}>
              {settings.ui === 'visual' ? (
                <Telaino
                  project={project}
                  lang={lang}
                  t={t}
                  selectedId={selected?.id}
                  troubled={new Set(problems.map((p) => p.moduleId))}
                  onSelect={(id) => setFocusRequest({ moduleId: id })}
                  run={{ ...runView, waiting: !!(inputRequest || review || stepAsk) }}
                  motion={motion}
                  caption={diagramDescription(project, t)}
                />
              ) : (
                <Diagram
                  project={project}
                  lang={lang}
                  t={t}
                  selectedId={selected?.id}
                  troubled={new Set(problems.map((p) => p.moduleId))}
                  onSelect={(id) => setFocusRequest({ moduleId: id })}
                />
              )}
            </ZoneSection>
          )}
        </div>
      </main>
      {renderDialog()}
      {/* Fuori da main e dalle finestre, che non sono aria-modal: si sentono sempre. */}
      <div className="visually-hidden" aria-live="assertive" aria-atomic="true" data-channel="urgent">
        {alarm}
      </div>
      <div className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>
    </DialogTexts.Provider>
  )
}
