// Editor di Arnia: cinque zone, vista struttura, comandi da tastiera, annunci.
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MutableRefObject,
  type ReactNode,
} from 'react'
import assistente from '../../../examples/assistente.arnia.json'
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
import {
  COMMANDS,
  conflictOf,
  keysFromEvent,
  keysOf,
  keysText,
  matchesCommand,
  shortcutText,
  type CommandId,
  type CommandInfo,
} from '../../shared/commands'
import { runProject, type Usage, type ReviewRequest, type ReviewVerdict, type RunEvent, type ServerTool } from '../../shared/engine'
import type { McpPolicy, McpServerInfo } from '../../shared/mcp'
import { createHistory, record, redo, undo } from '../../shared/history'
import { layout, NODE } from '../../shared/layout'
import { testModel } from '../../shared/modeltest'
import { toolDef } from '../../shared/tools'
import { powersOf, type Power } from '../../shared/powers'
import type { KnowledgeResult, KnowledgeSummary } from '../../shared/knowledge'
import { ChatDialog, type ChatLine } from './Chat'
import type { ChatMessage } from '../../shared/openai'
import { builtinModules, ERROR_PORT, type FieldDef, type Lang, type ModuleDefinition } from '../../shared/modules'
import { definitionOf, fieldNeeded } from '../../shared/modules'
import { PRESETS, PROFILES } from '../../shared/openai'
import { loadProject, serializeProject, type Project } from '../../shared/project'
import { DEFAULT_SETTINGS, type Settings } from '../../shared/settings'
import { templates, type Template } from '../../shared/templates'
import { ChoiceDialog, Dialog, FormDialog, PromptDialog, ReviewDialog, StepDialog, type Choice } from './Dialog'
import { keepable, keptValues, type Checkpoint } from '../../shared/resume'
import { formatVariables, parseVariables } from '../../shared/variables'
import { judge, type TestCase } from '../../shared/cases'
import { buildProject, planPrompt, readPlan, type Plan } from '../../shared/describe'
import { translator, type Translate } from './i18n'
import {
  bridgeServices,
  type Draft,
  type LlmFailure,
  type OpenedFile,
  type ProfileInfo,
  type Services,
  type ToolFailure,
} from './services'

const ZONES = ['library', 'structure', 'properties', 'problems', 'log', 'diagram'] as const
type Zone = (typeof ZONES)[number]
type ZoneRefs = MutableRefObject<Partial<Record<Zone, HTMLElement | null>>>
type DialogKind = 'add' | 'connect' | 'disconnect' | 'goto' | 'rename' | 'palette' | 'template' | 'settings' | 'recent' | 'shortcuts' | 'capture' | 'help' | 'chat' | 'powers' | 'limits' | 'variables'
/** I passi della gestione dei servizi AI. */
type ServiceStep =
  | { step: 'list' }
  | { step: 'actions'; id: string }
  | { step: 'preset' }
  | { step: 'form'; preset: string }
  | { step: 'key'; id: string }
  | { step: 'remove'; id: string }

type McpStep =
  | { step: 'list' }
  | { step: 'kind' }
  | { step: 'form'; kind: 'stdio' | 'http' }
  | { step: 'actions'; id: string }
  | { step: 'tools'; id: string }
  | { step: 'policy'; id: string; tool: string }
  | { step: 'remove'; id: string }

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path
const isMac = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform)
const COMMAND_IDS = Object.keys(COMMANDS) as CommandId[]

function emptyProject(name: string): Project {
  return {
    format: 'arnia.project',
    version: 1,
    id: 'nuovo-agente',
    name,
    description: '',
    modules: [],
    connections: [],
    permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
  }
}

function initialProject(): Project {
  const loaded = loadProject(assistente)
  if (!loaded.ok) throw new Error(`Esempio non valido: ${loaded.details.join('; ')}`)
  return loaded.project
}

interface FlatNode {
  key: string
  node: OutlineNode
  parentKey: string | null
}

function flatten(nodes: OutlineNode[], parentKey: string | null = null): FlatNode[] {
  return nodes.flatMap((node, i) => {
    const key = parentKey ? `${parentKey}/${i}` : String(i)
    return [{ key, node, parentKey }, ...flatten(node.children, key)]
  })
}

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
  const [steps, setSteps] = useState<{ name: string; received: string[]; produced: string; note?: string }[]>([])
  const [capture, setCapture] = useState<CommandId | null>(null)
  const dirty = project !== file.saved
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState('')
  const [inputRequest, setInputRequest] = useState<{ moduleId: string; question: string } | null>(null)
  const runRef = useRef<{
    controller: AbortController
    resolveInput: ((value: string | null) => void) | null
    resolveApproval?: ((allowed: boolean) => void) | null
    resolveReview?: ((verdict: ReviewVerdict | null) => void) | null
    resolveStep?: ((go: boolean) => void) | null
    stepping?: boolean
  } | null>(null)
  // La conversazione: i messaggi mostrati, ciò che i moduli ricordano, e il progetto con cui è cominciata.
  const [chatLines, setChatLines] = useState<ChatLine[]>([])
  const chatMemory = useRef(new Map<string, ChatMessage[]>())
  const chatProject = useRef<Project | null>(null)
  /** Un agente chiede di scrivere un file: l'esecuzione aspetta la risposta. */
  const [review, setReview] = useState<(ReviewRequest & { name: string; turn: number }) | null>(null)
  const [stepAsk, setStepAsk] = useState<{ moduleId: string; received: string[]; turn: number } | null>(null)
  // Casi di prova: la finestra aperta, l'esito dell'ultima esecuzione di ogni caso, e ciò che è stato scritto agli Ingressi l'ultima volta.
  const [caseStep, setCaseStep] = useState<{ step: 'list' } | { step: 'menu'; index: number } | { step: 'edit'; index: number | null } | { step: 'results' } | null>(null)
  const [caseResults, setCaseResults] = useState<{ name: string; passed: boolean; why: string; output: string }[]>([])
  const lastAnswers = useRef<Record<string, string>>({})
  /** Creazione da descrizione: il modello che leggerà la descrizione, mentre la finestra è aperta. */
  const [describeWith, setDescribeWith] = useState<{ profile: string; service: string; model: string; local: boolean } | null>(null)
  /** Ciò che resta dell'ultima esecuzione di questo progetto: serve a riprenderla. Sta solo in memoria. */
  const checkpoint = useRef<Checkpoint | null>(null)
  const [approval, setApproval] = useState<{ moduleId: string; path: string; content: string; tool?: { server: string; name: string } } | null>(null)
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
  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])
  const problems = useMemo(() => validate(project, builtinModules), [project])
  const tree = useMemo(() => outline(project), [project])
  const flat = useMemo(() => flatten(tree), [tree])
  const [activeKey, setActiveKey] = useState('0')
  const [focusRequest, setFocusRequest] = useState<{ moduleId: string; fieldId?: string } | null>(null)
  const [dialog, setDialog] = useState<DialogKind | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [log, setLog] = useState<string[]>([])
  const zoneRefs: ZoneRefs = useRef({})

  // Uno spazio finale alternato fa rileggere due annunci uguali di seguito.
  const announce = useCallback((text: string, keep = true) => {
    setAnnouncement((previous) => (previous === text ? `${text} ` : text))
    if (keep) setLog((entries) => [...entries, text])
  }, [])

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

  useEffect(() => {
    let cancelled = false
    void services?.listServers().then((list) => {
      if (!cancelled) setMcpServers(list)
    })
    return () => {
      cancelled = true
    }
  }, [services])
  const putServer = (server: McpServerInfo) =>
    setMcpServers((list) => (list.some((s) => s.id === server.id) ? list.map((s) => (s.id === server.id ? server : s)) : [...list, server]))
  const testServer = async (id: string, name: string) => {
    if (!services) return
    announce(t('mcp.testing', { name }))
    const r = await services.discoverServer(id, true)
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
    const parts = [
      plan.readFiles || plan.writeFiles ? t('describe.part.readFiles') : '',
      plan.writeFiles ? t('describe.part.writeFiles') : '',
      plan.web ? t('describe.part.web') : '',
      plan.documents ? t('describe.part.documents') : '',
      plan.conditionWords ? t('describe.part.condition', { words: plan.conditionWords }) : '',
      plan.approval ? t('describe.part.approval') : '',
    ].filter(Boolean)
    const todo = validate(next, builtinModules).length
    replaceProject(next, null)
    announce(
      [
        t('describe.created', {
          name: next.name,
          modules: String(next.modules.length),
          what: parts.length > 0 ? t('describe.what', { parts: parts.join('; ') }) : t('describe.what.plain'),
        }),
        todo === 0 ? '' : t(todo === 1 ? 'describe.todo.one' : 'describe.todo.other', { n: String(todo) }),
        t('describe.check'),
      ]
        .filter(Boolean)
        .join(' '),
    )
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
    replaceProject(loaded.project, opened.path)
    const count = validate(loaded.project, builtinModules).length
    announce(
      t(count === 1 ? 'file.opened.one' : 'file.opened.other', {
        name: loaded.project.name,
        modules: String(loaded.project.modules.length),
        problems: String(count),
      }),
    )
  }

  /** Con `message` è un turno di conversazione: il messaggio va all'Ingresso e i moduli ricordano i turni precedenti. */
  type RunReport = { outcome: 'done' | 'stopped' | 'error' | 'none'; outputs: string[]; reason?: string }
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
    const conclude = (text: string) => (mode.answers ? setLog((entries) => [...entries, text]) : announce(text))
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
    if (plainRun) checkpoint.current = saved
    const snapshot = project
    const moduleOf = (id?: string) => snapshot.modules.find((m) => m.id === id)
    const session = {
      controller: new AbortController(),
      resolveInput: null as ((value: string | null) => void) | null,
      resolveApproval: null as ((allowed: boolean) => void) | null,
      resolveReview: null as ((verdict: ReviewVerdict | null) => void) | null,
      resolveStep: null as ((go: boolean) => void) | null,
      stepping: mode.step === true,
    }
    runRef.current = session
    // Una domanda alla volta: con più elementi eseguiti insieme le richieste si mettono in fila.
    let line: Promise<unknown> = Promise.resolve()
    let turn = 0
    const inTurn = <T,>(ask: () => Promise<T>): Promise<T> => {
      const next = line.then(ask)
      line = next.catch(() => undefined)
      return next
    }
    const final = { has: false, name: '', text: '' }
    let warnedLocal = false
    setRunning(true)
    setResult('')
    setSteps([])
    if (plainRun) announce(t(mode.step ? 'step.started' : 'run.started'))
    /** Dopo un'esecuzione fermata o interrotta: ricorda che i moduli riusciti non vanno rifatti per forza. */
    const hint = () => {
      if (plainRun && saved.done.length > 0) {
        setSteps((list) => [...list, { name: t('resume.title'), received: [], produced: '', note: t('resume.hint') }])
      }
    }

    /** Il nome del modulo, seguito dal modulo del progetto incluso quando il passo viene da lì. */
    const fullName = (event: { moduleId: string; via?: string }): string =>
      [moduleOf(event.moduleId)?.name ?? event.moduleId, event.via].filter(Boolean).join(' › ')
    // Ciò che si sa dei server usati in questa esecuzione: nomi e permessi dei loro strumenti.
    const serverNames = new Map<string, string>()
    const policies = new Map<string, McpPolicy>()
    /** Quanto è stato usato un modello, in parole: richieste, token e spesa. */
    const spent = (u: Usage): string => {
      const n = (value: number) => value.toLocaleString(lang, { useGrouping: 'always' as unknown as boolean })
      const cost =
        u.cost === null
          ? t('usage.cost.unknown')
          : u.cost === 0
            ? t('usage.cost.none')
            : t('usage.cost', { amount: money(u.cost, lang) })
      return t(u.calls === 1 ? 'usage.step.one' : 'usage.step', {
        calls: n(u.calls),
        input: n(u.inputTokens),
        output: n(u.outputTokens),
        estimated: u.measured ? '' : t('usage.estimated'),
        cost,
      })
    }
    /** Che cosa ha trovato un modulo Conoscenza, con i limiti incontrati. Senza nome è la nota del passo. */
    const told = (k: KnowledgeSummary, name: string): string => {
      const n = (value: number) => String(value)
      const names = (list: string[], count: number) => [...list, ...(count > list.length ? [t('knowledge.more')] : [])].join(', ')
      const head =
        k.files === 0
          ? t('knowledge.empty', { name })
          : k.mode === 'all'
            ? t('knowledge.all', { name, docs: n(k.used.length), files: n(k.files) })
            : k.passages === 0
              ? t('knowledge.none', { name, files: n(k.files) })
              : t('knowledge.search', { name, files: n(k.files), passages: n(k.passages), docs: k.used.join(', ') })
      return [
        name ? head : head.replace(/^: /, '').replace(/^./, (c) => c.toUpperCase()),
        k.tooLargeCount > 0 ? t('knowledge.tooLarge', { n: n(k.tooLargeCount), names: names(k.tooLarge, k.tooLargeCount) }) : '',
        k.notTextCount > 0 ? t('knowledge.notText', { n: n(k.notTextCount), names: names(k.notText, k.notTextCount) }) : '',
        k.truncated ? t('knowledge.truncated') : '',
        k.cut ? t('knowledge.cut', { max: n(k.maxChars) }) : '',
      ]
        .filter(Boolean)
        .join(' ')
    }
    const reason = (event: Extract<RunEvent, { type: 'error' }>): string =>
      [why(event), event.attempts ? t('run.error.attempts', { n: String(event.attempts) }) : ''].filter(Boolean).join(' ')
    const why = (event: Extract<RunEvent, { type: 'error' }>): string => {
      const module = [moduleOf(event.moduleId)?.name ?? '', event.via].filter(Boolean).join(' › ')
      if (event.code !== 'module') return t(`run.error.${event.code}`, { module, message: event.code === 'missing-data' ? String(event.cause) : '' })
      const cause = event.cause as Partial<LlmFailure> | undefined
      const message = cause?.message ?? String(event.cause)
      if (cause?.code === 'folder-not-approved') return t('run.error.folder', { module })
      if (cause?.code === 'not-found' && moduleOf(event.moduleId)?.type === 'knowledge') return t('run.error.folderGone', { module })
      const server = String((cause as { server?: unknown } | undefined)?.server ?? '')
      if (cause?.code === 'server-missing') return t('run.error.serverMissing', { module, server })
      if (cause?.code === 'server-failed') return t('run.error.serverFailed', { module, server, message })
      if (cause?.code === 'http' && /tool/i.test(message) && /support/i.test(message)) return t('run.error.noTools', { module })
      if (cause?.code === 'unreachable') return t('run.error.unreachable', { module })
      if (cause?.code === 'unknown-profile') return t('run.error.unknown-profile', { module })
      if (cause?.status === 401 || cause?.status === 403) return t('run.error.auth', { module })
      if (cause?.code === 'http') return t('run.error.http', { module, message })
      return t('run.error.other', { module, message })
    }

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
            const r = await services.discoverServer(id, false)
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
          const { folder, ...args } = request
          return JSON.parse(await services.runTool({ name: 'knowledge', args, folder }, signal)) as KnowledgeResult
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
          const module = moduleOf(moduleId)
          const name = module?.name ?? moduleId
          const path = typeof request.args.path === 'string' ? request.args.path : ''
          const remote = request.server
            ? { server: serverNames.get(request.server) ?? request.server, name: request.name }
            : undefined
          // Uno strumento di un server passa senza chiedere solo se la persona l'ha deciso, e mai da un progetto incluso.
          const asks = remote
            ? policies.get(`${request.server}/${request.name}`) !== 'always' || module?.type !== 'agent'
            : toolDef(request.name)?.sideEffects === true && module?.config.confirmWrites !== 'always'
          if (asks) {
            const allowed = await inTurn(async () => {
              if (signal.aborted) return false
              services.notify(t('approve.notify', { name }), remote ? remote.name : path)
              const answer = await new Promise<boolean>((resolve) => {
                session.resolveApproval = resolve
                setApproval({
                  moduleId,
                  path,
                  content: remote ? JSON.stringify(request.args, null, 2) : typeof request.args.content === 'string' ? request.args.content : '',
                  tool: remote,
                })
              })
              session.resolveApproval = null
              setApproval(null)
              return answer
            })
            if (!allowed) {
              announce(remote ? t('mcp.refused', { name, tool: remote.name }) : t('approve.refused', { name }))
              throw new Error(
                remote
                  ? 'The user refused to let you use this tool. Do not try again.'
                  : 'The user refused to let you write this file. Do not try again.',
              )
            }
          }
          try {
            const text = await services.runTool(request, signal)
            if (request.name === 'write_file') announce(t('approve.written', { name, path }))
            return text
          } catch (error) {
            const failure = error as Partial<ToolFailure>
            // Una cartella non autorizzata non è un errore che il modello possa aggirare: l'esecuzione si ferma.
            if (failure?.code === 'folder-not-approved') throw { ...failure, fatal: true }
            throw new Error(failure?.message || String(error))
          }
        },
        emit: (event) => {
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
            setSteps((list) => [...list, { name: t('resume.title'), received: [], produced: '', note: t('resume.kept', { names }) }])
            announce(t('resume.announce', { names }))
          } else if (event.type === 'usage') {
            const limit = event.maxCostUsd === null ? '' : t('usage.limit', { max: money(event.maxCostUsd, lang) })
            setSteps((list) => [...list, { name: t('usage.total'), received: [], produced: '', note: [spent(event.total), limit].filter(Boolean).join(' ') }])
          } else if (event.type === 'retry') {
            setResult('')
            announce(
              t('retry.announce', { name: fullName(event), reason: reason(event.failure), attempt: String(event.attempt), of: String(event.of) }),
            )
          } else if (event.type === 'skipped') {
            const name = fullName(event)
            setSteps((list) => [...list, { name, received: [], produced: '', note: t('steps.skipped') }])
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
            setSteps((list) => [...list, { name: t('tool.step', { name, tool }), received: [args], produced: event.result }])
            // Un rifiuto è già stato detto con parole sue.
            if (!event.ok && (event.server || toolDef(event.name)) && !event.result.startsWith('Error: The user refused')) {
              announce(t('tool.failed', { name, message: event.result.replace(/^Error: /, '') }))
            }
          } else if (event.type === 'delta') {
            // Il testo compare mentre arriva, ma viene annunciato solo per intero alla fine.
            setResult((text) => text + event.text)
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
              conclude(final.has ? t('run.done', { name: final.name, text: final.text }) : t(hasOutput ? 'run.doneNoOutput' : 'run.doneEmpty'))
            }
            report.outcome = 'done'
          } else if (event.type === 'stopped') {
            say('note', t('run.stopped'))
            hint()
            conclude(t('run.stopped'))
            report.outcome = 'stopped'
          } else if (event.type === 'error') {
            say('note', t('run.error', { reason: reason(event) }))
            hint()
            conclude(t('run.error', { reason: reason(event) }))
            Object.assign(report, { outcome: 'error', reason: reason(event) })
          }
        },
      },
      session.controller.signal,
    )
    runRef.current = null
    setRunning(false)
    setInputRequest(null)
    setApproval(null)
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
      const why =
        run.outcome === 'stopped'
          ? t('cases.why.stopped')
          : run.outcome === 'error'
            ? t('cases.why.error', { reason: run.reason ?? '' })
            : [
                verdict.empty ? t('cases.why.empty') : '',
                verdict.missing.length > 0 ? t('cases.why.missing', { list: verdict.missing.join(', ') }) : '',
                verdict.unwanted.length > 0 ? t('cases.why.unwanted', { list: verdict.unwanted.join(', ') }) : '',
              ]
                .filter(Boolean)
                .join(' ')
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
      const yesNo = (value: boolean) => t(value ? 'mt.yes' : 'mt.no')
      const verdict = [
        !r.answers ? t('mt.silent') : r.followsInstructions ? t('mt.fit') : t('mt.unfit'),
        r.answers ? t(r.tools ? 'mt.tools.yes' : 'mt.tools.no') : '',
      ]
        .filter(Boolean)
        .join(' ')
      announce(
        `${t('mt.result', {
          model,
          seconds: String(r.seconds),
          instructions: yesNo(r.followsInstructions),
          structured: yesNo(r.structured),
          tools: yesNo(r.tools),
        })} ${verdict}`,
      )
    } catch (error) {
      if (session.controller.signal.aborted) announce(t('mt.stopped'))
      else {
        const cause = error as Partial<LlmFailure>
        const reason =
          cause?.code === 'unreachable'
            ? t('run.error.unreachable', { module: module.name })
            : cause?.status === 401 || cause?.status === 403
              ? t('run.error.auth', { module: module.name })
              : t('run.error.other', { module: module.name, message: cause?.message ?? String(error) })
        announce(t('mt.failed', { reason }))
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
    session.resolveApproval?.(false)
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
    announce(t('announce.zone', { name: t(`zone.${zones[next]}`) }), false)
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
  }
  const saveAndClose = async () => {
    if (await doSave(false)) services?.closeWindow()
  }

  const overrides = settings.shortcuts
  const live = useRef({ actions, saveAndClose, busy: false, overrides })
  const busy =
    dialog !== null || inputRequest !== null || approval !== null || review !== null || stepAsk !== null || caseStep !== null || describeWith !== null || serviceStep !== null || mcpStep !== null
  live.current = { actions, saveAndClose, busy, overrides }

  // Una finestra aperta da un'altra finestra (per esempio dall'elenco dei comandi) non sa dove
  // riportare il focus quando si chiude. Qui si ricorda l'ultimo elemento attivo dell'interfaccia
  // e, se alla chiusura il focus è rimasto senza posto, lo si riporta lì o sulla Struttura.
  const mainRef = useRef<HTMLElement>(null)
  const lastFocus = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const remember = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement && mainRef.current?.contains(event.target)) lastFocus.current = event.target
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
          matchesCommand(candidate, event, live.current.overrides) && (info.scope === 'structure' ? inStructure : !inField || info.inFields)
        )
      })
      if (!id) return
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

  const describe = (node: OutlineNode): string => {
    const name = nameOf(node.moduleId)
    if (node.reference) return t('structure.reference', { name })
    const typeLabel = defOf(node.moduleId)?.label[lang]
    const targets = sendsTo(project, node.moduleId).map(nameOf)
    const outputs = defOf(node.moduleId)?.outputs ?? []
    // Con più uscite si dice dove porta ciascuna strada.
    const paths = outputs
      .map((port) => ({
        port,
        list: project.connections.filter((c) => c.from.module === node.moduleId && c.from.port === port.id).map((c) => nameOf(c.to.module)),
      }))
      .filter((path) => path.list.length > 0)
      .map((path) => t('structure.port', { port: path.port.label[lang], list: path.list.join(', ') }))
    const flow =
      targets.length === 0
        ? t('structure.end')
        : outputs.length > 1
          ? paths.join('; ')
          : t('structure.sendsTo', { list: targets.join(', ') })
    const count = problems.filter((p) => p.moduleId === node.moduleId).length
    const trouble =
      count === 0 ? '' : count === 1 ? t('structure.problems.one') : t('structure.problems.other', { n: String(count) })
    const module = project.modules.find((m) => m.id === node.moduleId)
    const remote =
      module && usesModel(module) && profiles.some((p) => p.id === module.config.profile && !p.local)
        ? t('structure.dataLeaves')
        : ''
    if (settings.verbosity === 'brief') return [name, trouble].filter(Boolean).join('. ')
    const content =
      settings.verbosity === 'detailed' && module ? (defOf(node.moduleId)?.summarize(module.config, lang) ?? '') : ''
    return [name, typeLabel === name ? '' : typeLabel, content, flow, remote, trouble].filter(Boolean).join('. ')
  }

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

  const renderServices = (current: ServiceStep): ReactNode => {
    const closeServices = () => setServiceStep(null)
    const base = { ...common, onClose: closeServices, hint: t('dialog.listHint') }
    const profile = 'id' in current ? profiles.find((p) => p.id === current.id) : undefined
    if (current.step === 'list') {
      const kind = (p: ProfileInfo) => t(p.local ? 'svc.local' : p.hasKey ? 'svc.keySaved' : 'svc.keyMissing')
      return (
        <ChoiceDialog
          key="svc-list"
          {...base}
          title={t('svc.title')}
          emptyText=""
          choices={[
            ...profiles.map((p) => ({ id: p.id, label: `${p.name}. ${kind(p)}` })),
            { id: '+', label: t('svc.add') },
          ]}
          onChoose={(id) => setServiceStep(id === '+' ? { step: 'preset' } : { step: 'actions', id })}
        />
      )
    }
    if (current.step === 'preset') {
      return (
        <ChoiceDialog
          key="svc-preset"
          {...base}
          title={t('svc.preset.title')}
          emptyText=""
          choices={PRESETS.map((p) => ({ id: p.id, label: p.name[lang] }))}
          onChoose={(preset) => setServiceStep({ step: 'form', preset })}
        />
      )
    }
    if (current.step === 'form') {
      const preset = PRESETS.find((p) => p.id === current.preset) ?? PRESETS[PRESETS.length - 1]
      const custom = preset.baseUrl === ''
      return (
        <FormDialog
          key="svc-form"
          title={t('svc.form.title', { name: preset.name[lang] })}
          fields={[
            { id: 'name', label: t('svc.form.name'), type: 'text', required: true },
            { id: 'baseUrl', label: t('svc.form.url'), help: t('svc.form.urlHelp'), type: 'text', required: true },
            { id: 'key', label: t('svc.form.key'), help: t('svc.form.keyHelp'), type: 'password', required: !custom },
          ]}
          initial={{ name: custom ? '' : preset.name[lang], baseUrl: preset.baseUrl, key: '' }}
          okText={t('dialog.ok')}
          cancelText={t('dialog.cancel')}
          onClose={closeServices}
          onSubmit={(v) => void saveService({ name: v.name, baseUrl: v.baseUrl, key: v.key })}
        />
      )
    }
    if (!profile) return null
    if (current.step === 'key') {
      return (
        <FormDialog
          key="svc-key"
          title={t('svc.key.title', { name: profile.name })}
          fields={[{ id: 'key', label: t('svc.form.key'), help: t('svc.form.keyHelp'), type: 'password', required: true }]}
          initial={{ key: '' }}
          okText={t('dialog.ok')}
          cancelText={t('dialog.cancel')}
          onClose={closeServices}
          onSubmit={(v) => void saveService({ id: profile.id, key: v.key })}
        />
      )
    }
    if (current.step === 'remove') {
      return (
        <ChoiceDialog
          key="svc-remove"
          {...base}
          title={t('svc.remove.title', { name: profile.name })}
          hint={t('svc.remove.hint')}
          emptyText=""
          choices={[{ id: 'yes', label: t('svc.remove.confirm') }]}
          onChoose={() => void removeService(profile)}
        />
      )
    }
    return (
      <ChoiceDialog
        key="svc-actions"
        {...base}
        title={t('svc.actions', { name: profile.name })}
        emptyText=""
        choices={[
          { id: 'test', label: t('svc.test') },
          ...(profile.builtin
            ? []
            : [
                { id: 'key', label: t('svc.changeKey') },
                { id: 'remove', label: t('svc.remove') },
              ]),
        ]}
        onChoose={(action) => {
          if (action === 'test') {
            closeServices()
            void testService(profile.id, profile.name)
          } else setServiceStep({ step: action === 'key' ? 'key' : 'remove', id: profile.id })
        }}
      />
    )
  }

  const renderServers = (current: McpStep): ReactNode => {
    const closeServers = () => setMcpStep(null)
    const base = { ...common, onClose: closeServers, hint: t('dialog.listHint') }
    const count = (n: number) => (n === 1 ? t('mcp.tools.one') : t('mcp.tools.other', { n: String(n) }))
    const server = 'id' in current ? mcpServers.find((s) => s.id === current.id) : undefined
    if (current.step === 'list') {
      return (
        <ChoiceDialog
          key="mcp-list"
          {...base}
          title={t('mcp.title')}
          emptyText=""
          choices={[
            ...mcpServers.map((s) => ({ id: s.id, label: `${s.name}. ${t(`mcp.kind.${s.kind}`)}, ${count(s.tools.length)}` })),
            { id: '+', label: t('mcp.add') },
          ]}
          onChoose={(id) => setMcpStep(id === '+' ? { step: 'kind' } : { step: 'actions', id })}
        />
      )
    }
    if (current.step === 'kind') {
      return (
        <ChoiceDialog
          key="mcp-kind"
          {...base}
          title={t('mcp.kind.title')}
          emptyText=""
          choices={[
            { id: 'stdio', label: t('mcp.kind.stdio') },
            { id: 'http', label: t('mcp.kind.http') },
          ]}
          onChoose={(kind) => setMcpStep({ step: 'form', kind: kind === 'http' ? 'http' : 'stdio' })}
        />
      )
    }
    if (current.step === 'form') {
      const http = current.kind === 'http'
      return (
        <FormDialog
          key="mcp-form"
          title={t('mcp.form.title', { kind: t(`mcp.kind.${current.kind}`) })}
          fields={[
            { id: 'name', label: t('mcp.form.name'), type: 'text', required: true },
            http
              ? { id: 'target', label: t('mcp.form.url'), help: t('mcp.form.urlHelp'), type: 'text', required: true }
              : { id: 'target', label: t('mcp.form.command'), help: t('mcp.form.commandHelp'), type: 'text', required: true },
            ...(http ? [{ id: 'token', label: t('mcp.form.token'), help: t('mcp.form.tokenHelp'), type: 'password' as const }] : []),
          ]}
          initial={{ name: '', target: '', token: '' }}
          okText={t('dialog.ok')}
          cancelText={t('dialog.cancel')}
          onClose={closeServers}
          onSubmit={(v) => void saveServer({ name: v.name, kind: current.kind, target: v.target, token: v.token })}
        />
      )
    }
    if (!server) return null
    if (current.step === 'remove') {
      return (
        <ChoiceDialog
          key="mcp-remove"
          {...base}
          title={t('mcp.remove.title', { name: server.name })}
          hint={t('mcp.remove.hint')}
          emptyText=""
          choices={[{ id: 'yes', label: t('mcp.remove.confirm') }]}
          onChoose={() => void removeServer(server)}
        />
      )
    }
    if (current.step === 'tools') {
      return (
        <ChoiceDialog
          key="mcp-tools"
          {...base}
          title={t('mcp.toolsOf', { name: server.name })}
          emptyText={t('mcp.toolsOf.empty')}
          choices={server.tools.map((tool) => ({
            id: tool.name,
            label: [`${tool.name}. ${t(`mcp.policy.${tool.policy}`)}.`, tool.readOnly ? t('mcp.readOnly') : '', clip(tool.description, 160)]
              .filter(Boolean)
              .join(' '),
          }))}
          onChoose={(tool) => setMcpStep({ step: 'policy', id: server.id, tool })}
        />
      )
    }
    if (current.step === 'policy') {
      const tool = server.tools.find((item) => item.name === current.tool)
      if (!tool) return null
      return (
        <ChoiceDialog
          key="mcp-policy"
          {...base}
          onClose={() => setMcpStep({ step: 'tools', id: server.id })}
          title={t('mcp.policy.title', { tool: tool.name })}
          emptyText=""
          choices={(['ask', 'always', 'off'] as const).map((policy) => ({ id: policy, label: t(`mcp.policy.${policy}`) }))}
          onChoose={(policy) => {
            void services?.setToolPolicy(server.id, tool.name, policy as McpPolicy).then((updated) => {
              if (updated) putServer(updated)
              announce(t('mcp.policy.set', { tool: tool.name, policy: t(`mcp.policy.${policy as McpPolicy}`) }))
              setMcpStep({ step: 'tools', id: server.id })
            })
          }}
        />
      )
    }
    return (
      <ChoiceDialog
        key="mcp-actions"
        {...base}
        title={t('mcp.actions', { name: server.name })}
        emptyText=""
        choices={[
          { id: 'test', label: t('mcp.test') },
          { id: 'tools', label: t('mcp.manage') },
          { id: 'remove', label: t('mcp.remove') },
        ]}
        onChoose={(action) => {
          if (action === 'test') {
            closeServers()
            void testServer(server.id, server.name)
          } else setMcpStep({ step: action === 'tools' ? 'tools' : 'remove', id: server.id })
        }}
      />
    )
  }

  const renderDialog = (): ReactNode => {
    if (describeWith) {
      const using = describeWith
      return (
        <FormDialog
          key="describe"
          title={t('describe.title')}
          fields={[
            {
              id: 'text',
              label: t('describe.label'),
              help: t(using.local ? 'describe.help.local' : 'describe.help.remote', { model: using.model, service: using.service }),
              type: 'text',
              multiline: true,
            },
          ]}
          initial={{ text: '' }}
          okText={t('dialog.ok')}
          cancelText={t('dialog.cancel')}
          onClose={() => setDescribeWith(null)}
          onSubmit={(v) => {
            setDescribeWith(null)
            void doDescribe(v.text ?? '', using)
          }}
        />
      )
    }
    if (caseStep && !stepAsk && !review && !approval && !inputRequest) {
      const shut = () => setCaseStep(null)
      if (caseStep.step === 'results') {
        return (
          <Dialog title={t('cases.results.title')} onClose={shut}>
            <div className="guide" tabIndex={0} data-autofocus>
              <ul className="case-results">
                {caseResults.map((r) => (
                  <li key={r.name} data-passed={r.passed}>
                    <strong>
                      {r.name}. {t(r.passed ? 'cases.passed' : 'cases.failed')}
                    </strong>{' '}
                    {r.why} {r.output ? t('cases.results.answer', { text: clip(r.output, 300) }) : t('cases.results.noAnswer')}
                  </li>
                ))}
              </ul>
            </div>
          </Dialog>
        )
      }
      if (caseStep.step === 'list') {
        const outcome = (name: string) => {
          const last = caseResults.find((r) => r.name === name)
          return last ? `${t(last.passed ? 'cases.passed' : 'cases.failed')} ${last.why}`.trim() : t('cases.never')
        }
        return (
          <ChoiceDialog
            key="cases-list"
            {...common}
            onClose={shut}
            title={t('cases.title', { name: project.name })}
            hint={t('dialog.listHint')}
            emptyText=""
            choices={[
              ...(cases.length > 0 ? [{ id: 'all', label: t('cases.runAll') }] : []),
              { id: 'new', label: t('cases.new') },
              ...cases.map((c, i) => ({ id: `case-${i}`, label: t('cases.item', { name: c.name, result: outcome(c.name) }) })),
            ]}
            onChoose={(id) => {
              if (id === 'all') {
                shut()
                void runCases()
              } else if (id === 'new') setCaseStep({ step: 'edit', index: null })
              else setCaseStep({ step: 'menu', index: Number(id.slice(5)) })
            }}
          />
        )
      }
      const current = caseStep.index === null ? undefined : cases[caseStep.index]
      if (caseStep.step === 'menu' && current) {
        const index = caseStep.index
        return (
          <ChoiceDialog
            key="cases-menu"
            {...common}
            onClose={() => setCaseStep({ step: 'list' })}
            title={t('cases.menu.title', { name: current.name })}
            hint={t('dialog.listHint')}
            emptyText=""
            choices={[
              { id: 'run', label: t('cases.menu.run') },
              { id: 'edit', label: t('cases.menu.edit') },
              { id: 'delete', label: t('cases.menu.delete') },
            ]}
            onChoose={(id) => {
              if (id === 'run') {
                shut()
                void runCases(index)
              } else if (id === 'edit') setCaseStep({ step: 'edit', index })
              else {
                setCases(cases.filter((_, i) => i !== index))
                setCaseResults((old) => old.filter((r) => r.name !== current.name))
                announce(t('cases.deleted', { name: current.name }))
                setCaseStep({ step: 'list' })
              }
            }}
          />
        )
      }
      if (caseStep.step === 'edit') {
        const index = caseStep.index
        const entries = project.modules.filter((m) => m.type === 'input')
        return (
          <FormDialog
            key="cases-edit"
            title={current ? t('cases.form.edit', { name: current.name }) : t('cases.form.new')}
            fields={[
              { id: 'name', label: t('cases.form.name'), type: 'text', required: true },
              ...entries.map((m) => ({ id: `in-${m.id}`, label: t('cases.form.input', { module: m.name }), type: 'text' as const })),
              { id: 'contains', label: t('cases.form.contains'), help: t('cases.form.containsHelp'), type: 'text' },
              { id: 'excludes', label: t('cases.form.excludes'), help: t('cases.form.excludesHelp'), type: 'text' },
            ]}
            initial={{
              name: current?.name ?? '',
              contains: current?.contains ?? '',
              excludes: current?.excludes ?? '',
              // Un caso nuovo parte da ciò che è stato scritto nell'ultima esecuzione.
              ...Object.fromEntries(entries.map((m) => [`in-${m.id}`, (current ? current.inputs[m.id] : lastAnswers.current[m.id]) ?? ''])),
            }}
            okText={t('dialog.ok')}
            cancelText={t('dialog.cancel')}
            onClose={() => setCaseStep({ step: 'list' })}
            onSubmit={(v) => {
              // Due casi non hanno lo stesso nome: l'esito si riconosce dal nome.
              let name = v.name.trim()
              for (let k = 2; cases.some((c, i) => i !== index && c.name === name); k++) name = `${v.name.trim()} ${k}`
              const made: TestCase = {
                name,
                inputs: Object.fromEntries(entries.map((m) => [m.id, v[`in-${m.id}`] ?? ''])),
                contains: (v.contains ?? '').trim(),
                excludes: (v.excludes ?? '').trim(),
              }
              const next = index === null ? [...cases, made] : cases.map((c, i) => (i === index ? made : c))
              setCases(next)
              announce(t('cases.saved', { name, n: String(next.length) }))
              setCaseStep({ step: 'list' })
            }}
          />
        )
      }
    }
    if (stepAsk) {
      const module = project.modules.find((m) => m.id === stepAsk.moduleId)
      const told = { name: module?.name ?? stepAsk.moduleId, type: (module && definitionOf(builtinModules, module)?.label[lang]) || '' }
      const received = stepAsk.received.filter(Boolean).map((text) => clip(text, 300))
      return (
        <StepDialog
          key={`step-${stepAsk.turn}`}
          title={t('step.title', { name: told.name })}
          message={t(received.length > 0 ? 'step.next' : 'step.nothing', told)}
          received={received}
          receivedTitle={t('step.receives')}
          keysText={t('step.keys')}
          goText={t('step.go')}
          allText={t('step.all')}
          stopText={t('review.stop')}
          onAnswer={(answer) => {
            const session = runRef.current
            if (answer === 'stop') session?.controller.abort()
            if (answer === 'all' && session) session.stepping = false
            session?.resolveStep?.(answer !== 'stop')
          }}
        />
      )
    }
    if (review) {
      return (
        <ReviewDialog
          key={`review-${review.turn}`}
          title={t('review.title', { name: review.name })}
          message={review.message}
          label={t(review.allowEdit ? 'review.text.edit' : 'review.text')}
          text={review.text}
          allowEdit={review.allowEdit}
          keysText={t('review.keys')}
          yesText={t('review.yes')}
          noText={t('review.no')}
          stopText={t('review.stop')}
          onAnswer={(verdict) => {
            const session = runRef.current
            if (verdict === null) session?.controller.abort()
            session?.resolveReview?.(verdict)
          }}
        />
      )
    }
    if (approval) {
      const answer = (allowed: boolean) => runRef.current?.resolveApproval?.(allowed)
      return (
        <Dialog
          title={
            approval.tool
              ? t('mcp.approve.title', { name: nameOf(approval.moduleId), tool: approval.tool.name })
              : t('approve.title', { name: nameOf(approval.moduleId) })
          }
          onClose={() => answer(false)}
        >
          <p tabIndex={0} data-autofocus>
            {approval.tool
              ? t('mcp.approve.text', { tool: approval.tool.name, server: approval.tool.server })
              : t('approve.text', { path: approval.path, n: String(approval.content.length) })}
          </p>
          <h3>{t(approval.tool ? 'mcp.approve.args' : 'approve.content')}</h3>
          <pre className="preview" tabIndex={0}>
            {clip(approval.content, 2000)}
          </pre>
          <div className="dialog-actions">
            <button type="button" onClick={() => answer(true)}>
              {t('approve.yes')}
            </button>
            <button type="button" onClick={() => answer(false)}>
              {t('approve.no')}
            </button>
          </div>
        </Dialog>
      )
    }
    if (inputRequest) {
      const answer = (value: string | null) => {
        setInputRequest(null)
        runRef.current?.resolveInput?.(value)
      }
      return (
        <PromptDialog
          key="input"
          title={t('input.title', { name: nameOf(inputRequest.moduleId) })}
          label={inputRequest.question}
          initial=""
          okText={t('dialog.ok')}
          cancelText={t('dialog.cancel')}
          onClose={() => answer(null)}
          onSubmit={answer}
        />
      )
    }
    if (serviceStep) return renderServices(serviceStep)
    if (mcpStep) return renderServers(mcpStep)
    if (!dialog) return null
    if (dialog === 'palette') {
      const choices = COMMAND_IDS.filter((id) => id !== 'palette').map((id) => ({
        id,
        label: [COMMANDS[id].label[lang], shortcutText(id, lang, isMac, overrides)].filter(Boolean).join(', '),
      }))
      return (
        <ChoiceDialog
          key="palette"
          {...common}
          title={t('palette.title')}
          hint={t('dialog.listHint')}
          filterLabel={t('dialog.filter')}
          emptyText={t('palette.empty')}
          choices={choices}
          onChoose={(id) => {
            close()
            actions[id as CommandId]()
          }}
        />
      )
    }
    if (dialog === 'chat') {
      return (
        <ChatDialog
          title={t('chat.title', { name: project.name })}
          lines={chatLines}
          running={running}
          labels={{
            messages: t('chat.messages'),
            empty: t('chat.empty'),
            you: t('chat.you'),
            agent: project.name,
            note: t('chat.note'),
            message: t('chat.message'),
            hint: t('chat.hint'),
            send: t('chat.send'),
            stop: t('chat.stop'),
            fresh: t('chat.new'),
            close: t('chat.close'),
          }}
          onSend={(text) => {
            setChatLines((lines) => [...lines, { role: 'user', text }])
            void doRun(text)
          }}
          onStop={doStop}
          onNew={() => {
            if (running) doStop()
            newChat()
            announce(t('chat.restarted'))
          }}
          onClose={close}
        />
      )
    }
    if (dialog === 'variables') {
      return (
        <FormDialog
          key="variables"
          title={t('variables.title', { name: project.name })}
          fields={[{ id: 'text', label: t('variables.label'), help: t('variables.help'), type: 'text', multiline: true }]}
          initial={{ text: formatVariables(project.variables ?? {}) }}
          okText={t('dialog.ok')}
          cancelText={t('dialog.cancel')}
          onClose={close}
          onSubmit={(v) => {
            const parsed = parseVariables(v.text ?? '')
            close()
            if (!parsed.ok) return announce(t('variables.invalid', { line: String(parsed.line) }), false)
            const names = Object.keys(parsed.variables)
            const { variables: _old, ...rest } = project
            commit(names.length > 0 ? { ...rest, variables: parsed.variables } : rest, t('action.variables'))
            announce(
              t(names.length === 0 ? 'variables.saved.none' : names.length === 1 ? 'variables.saved.one' : 'variables.saved.other', {
                n: String(names.length),
                names: names.join(', '),
              }),
            )
          }}
        />
      )
    }
    if (dialog === 'limits') {
      const now = project.permissions
      return (
        <FormDialog
          key="limits"
          title={t('limits.title', { name: project.name })}
          fields={[
            { id: 'steps', label: t('limits.steps'), type: 'text', required: true },
            { id: 'minutes', label: t('limits.minutes'), type: 'text', required: true },
            { id: 'cost', label: t('limits.cost'), help: t('limits.cost.help'), type: 'text' },
          ]}
          initial={{ steps: String(now.maxSteps), minutes: String(now.maxMinutes), cost: now.maxCostUsd === null ? '' : String(now.maxCostUsd) }}
          okText={t('dialog.ok')}
          cancelText={t('dialog.cancel')}
          onClose={close}
          onSubmit={(v) => {
            const number = (value: string) => Number(value.trim().replace(',', '.'))
            const [steps, minutes] = [number(v.steps), number(v.minutes)]
            const cost = (v.cost ?? '').trim() === '' ? null : number(v.cost)
            const good = Number.isInteger(steps) && steps > 0 && minutes > 0 && Number.isFinite(minutes) && (cost === null || (Number.isFinite(cost) && cost > 0))
            close()
            if (!good) return announce(t('limits.invalid'), false)
            commit({ ...project, permissions: { ...now, maxSteps: steps, maxMinutes: minutes, maxCostUsd: cost } }, t('action.limits'))
            announce(
              t('limits.saved', {
                steps: String(steps),
                minutes: String(minutes),
                cost: cost === null ? t('limits.saved.nocost') : t('limits.saved.cost', { max: money(cost, lang) }),
              }),
            )
          }}
        />
      )
    }
    if (dialog === 'powers') {
      const all = powersOf(project)
      const pick = <K extends Power['kind']>(kind: K) => all.filter((p): p is Extract<Power, { kind: K }> => p.kind === kind)
      const folder = (value: string) => value || t('powers.folder.none')
      const models = pick('model').map((p) => {
        const service = profiles.find((x) => x.id === p.profile)
        if (!p.profile || !p.model) return { out: false, text: t('powers.model.unset', { module: p.module }) }
        if (!service) return { out: true, text: t('powers.model.unknown', { module: p.module }) }
        return {
          out: !service.local,
          text: t(service.local ? 'powers.model.local' : 'powers.model.remote', { module: p.module, model: p.model, service: service.name }),
        }
      })
      const servers = pick('server').map((p) => {
        const server = mcpServers.find((s) => s.id === p.server)
        if (!server) return { out: false, text: t('powers.server.missing', { module: p.module, server: p.server }) }
        // Da un progetto incluso nessuno strumento passa senza chiedere.
        const count = (policy: McpPolicy) => String(server.tools.filter((tool) => (p.inner && tool.policy === 'always' ? 'ask' : tool.policy) === policy).length)
        const tools = [
          server.tools.length > 0 ? t('powers.server.tools', { ask: count('ask'), always: count('always'), off: count('off') }) : t('powers.server.unread'),
          p.inner ? t('powers.server.inner') : '',
        ]
          .filter(Boolean)
          .join(' ')
        return {
          out: server.kind === 'http',
          text: t(`powers.server.${server.kind}`, { module: p.module, server: server.name, target: server.target, tools }),
        }
      })
      const writes = pick('write')
      const leaves = models.some((m) => m.out) || servers.some((s) => s.out) || pick('web').length > 0
      const used = new Set(pick('server').map((p) => p.server)).size
      const brief = [
        t(leaves ? 'powers.brief.out' : used > 0 ? 'powers.brief.servers' : 'powers.brief.local'),
        pick('read').length > 0 ? t('powers.brief.read') : '',
        writes.length > 0 ? t(writes.every((p) => p.asks) ? 'powers.brief.write.asks' : 'powers.brief.write.free') : '',
        pick('read').length + writes.length === 0 ? t('powers.brief.nofiles') : '',
        used > 0 ? t(used === 1 ? 'powers.brief.servers.one' : 'powers.brief.servers.other', { n: String(used) }) : '',
        pick('review').length > 0 ? t('powers.brief.review') : '',
      ].filter(Boolean)
      const files = [
        ...pick('read').map((p) => t('powers.read', { module: p.module, folder: folder(p.folder) })),
        ...writes.map((p) => t(p.asks ? 'powers.write.asks' : 'powers.write.free', { module: p.module, folder: folder(p.folder) })),
      ]
      const groups: { id: 'models' | 'files' | 'web' | 'servers' | 'review' | 'limits'; lines: string[] }[] = [
        { id: 'models', lines: models.length > 0 ? models.map((m) => m.text) : [t('powers.models.none')] },
        { id: 'files', lines: files.length > 0 ? [...files, t('powers.files.note')] : [t('powers.files.none')] },
        { id: 'web', lines: pick('web').length > 0 ? pick('web').map((p) => t('powers.web', { module: p.module })) : [t('powers.web.none')] },
        { id: 'servers', lines: servers.length > 0 ? servers.map((s) => s.text) : [t('powers.servers.none')] },
        {
          id: 'review',
          lines: pick('review').length > 0 ? pick('review').map((p) => t('powers.review', { module: p.module })) : [t('powers.review.none')],
        },
        {
          id: 'limits',
          lines: [
            t('powers.limits', { steps: String(project.permissions.maxSteps), minutes: String(project.permissions.maxMinutes) }),
            project.permissions.maxCostUsd === null
              ? t('powers.limits.nocost')
              : t('powers.limits.cost', { max: money(project.permissions.maxCostUsd, lang) }),
          ],
        },
      ]
      return (
        <Dialog title={t('powers.title', { name: project.name })} onClose={close}>
          <div className="guide" tabIndex={0} data-autofocus>
            <p className="brief">{t('powers.brief', { parts: brief.join('; ') })}</p>
            {groups.map((group) => (
              <div key={group.id} className="guide-part" data-powers={group.id}>
                <h3>{t(`powers.h.${group.id}`)}</h3>
                <ul>
                  {group.lines.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <div className="dialog-actions">
            <button type="button" onClick={close}>
              {t('powers.close')}
            </button>
          </div>
        </Dialog>
      )
    }
    if (dialog === 'help') {
      return (
        <Dialog title={t('help.title')} onClose={close}>
          <div className="guide" tabIndex={0} data-autofocus>
            {([1, 2, 3, 4, 5] as const).map((n) => (
              <div key={n} className="guide-part">
                <h3>{t(`help.${n}.h`)}</h3>
                <p>{t(`help.${n}.p`)}</p>
              </div>
            ))}
          </div>
          <div className="dialog-actions">
            <button type="button" onClick={close}>
              {t('help.close')}
            </button>
          </div>
        </Dialog>
      )
    }
    if (dialog === 'shortcuts') {
      const changed = Object.keys(overrides).length > 0
      return (
        <ChoiceDialog
          key="shortcuts"
          {...common}
          title={t('keys.title')}
          hint={t('dialog.listHint')}
          filterLabel={t('dialog.filter')}
          emptyText={t('palette.empty')}
          choices={[
            ...COMMAND_IDS.map((id) => ({
              id,
              label: t(overrides[id] ? 'keys.itemChanged' : 'keys.item', {
                command: COMMANDS[id].label[lang],
                keys: shortcutText(id, lang, isMac, overrides) || t('keys.none'),
              }),
            })),
            ...(changed ? [{ id: '*', label: t('keys.resetAll') }] : []),
          ]}
          onChoose={(id) => {
            if (id === '*') {
              close()
              changeSettings({ shortcuts: {} })
              announce(t('keys.resetDone'))
            } else {
              setCapture(id as CommandId)
              setDialog('capture')
            }
          }}
        />
      )
    }
    if (dialog === 'capture' && capture) {
      const command = COMMANDS[capture].label[lang]
      const without = Object.fromEntries(Object.entries(overrides).filter(([id]) => id !== capture))
      return (
        <CaptureDialog
          t={t}
          title={t('keys.capture.title', { command })}
          current={shortcutText(capture, lang, isMac, overrides) || t('keys.none')}
          canReset={capture in overrides}
          onClose={() => setDialog('shortcuts')}
          onReset={() => {
            changeSettings({ shortcuts: without })
            announce(t('keys.reset', { command, keys: shortcutText(capture, lang, isMac) || t('keys.none') }))
            setDialog('shortcuts')
          }}
          onKeys={(keys) => {
            if (!keys) return announce(t('keys.invalid'), false)
            const text = keysText(keys, lang, isMac)
            const other = conflictOf(capture, keys, overrides)
            if (other) return announce(t('keys.conflict', { keys: text, command: COMMANDS[other].label[lang] }), false)
            // Riassegnare la combinazione predefinita equivale a ripristinarla.
            const isDefault = keysOf(capture)[0]?.toLowerCase() === keys.toLowerCase()
            changeSettings({ shortcuts: isDefault ? without : { ...without, [capture]: keys } })
            announce(t('keys.set', { command, keys: text }))
            setDialog('shortcuts')
          }}
        />
      )
    }
    if (dialog === 'settings') {
      return (
        <SettingsDialog
          t={t}
          settings={settings}
          onClose={close}
          onChange={(patch) => {
            changeSettings(patch)
            const next = { ...settings, ...patch }
            if (patch.theme || patch.textSize) announce(t('settings.changed.generic'), false)
            else if (patch.verbosity) announce(t(`settings.changed.verbosity.${patch.verbosity}`), false)
            else if (patch.lang) announce(translator(next.lang === 'system' ? props.lang : next.lang)('settings.changed.lang'), false)
            else if (patch.mode) announce(t(`settings.changed.${patch.mode}`), false)
            else if (patch.diagram !== undefined) announce(t(patch.diagram ? 'diagram.shown' : 'diagram.hidden'), false)
          }}
        />
      )
    }
    if (dialog === 'recent') {
      return (
        <ChoiceDialog
          key="recent"
          {...common}
          title={t('recent.title')}
          hint={t('dialog.listHint')}
          emptyText=""
          choices={recentList.map((path) => ({
            id: path,
            label: t('recent.item', { file: fileName(path), folder: fileName(path.replace(/[\\/][^\\/]*$/, '')) }),
          }))}
          onChoose={(path) => {
            close()
            void openRecent(path)
          }}
        />
      )
    }
    if (dialog === 'template') {
      const list = templates(lang)
      return (
        <ChoiceDialog
          key="template"
          {...common}
          title={t('tpl.title')}
          hint={t('dialog.listHint')}
          emptyText=""
          choices={list.map((x) => ({ id: x.id, label: `${x.name}. ${x.description}` }))}
          onChoose={(id) => {
            close()
            const chosen = list.find((x) => x.id === id)
            if (chosen) void doTemplate(chosen)
          }}
        />
      )
    }
    if (dialog === 'add') {
      const defs = [...builtinModules.values()]
      return (
        <ChoiceDialog
          key="add"
          {...common}
          title={t('add.title')}
          hint={t('dialog.listHint')}
          filterLabel={t('dialog.filter')}
          emptyText={t('dialog.count.none')}
          choices={defs.map((d) => ({ id: d.type, label: `${d.label[lang]}. ${d.description[lang]}` }))}
          onChoose={(type) => {
            close()
            const def = builtinModules.get(type)
            if (def) add(def)
          }}
        />
      )
    }
    if (!selected) return null
    if (dialog === 'rename') {
      return (
        <PromptDialog
          key="rename"
          title={t('rename.title', { name: selected.name })}
          label={t('rename.label')}
          initial={selected.name}
          okText={t('dialog.ok')}
          cancelText={t('dialog.cancel')}
          onClose={close}
          onSubmit={(name) => {
            close()
            doRename(name)
          }}
        />
      )
    }
    if (dialog === 'goto') {
      const choices: Choice[] = [
        ...sendsTo(project, selected.id).map((id) => ({ id, label: t('goto.to', { module: nameOf(id) }) })),
        ...receivesFrom(project, selected.id).map((id) => ({ id, label: t('goto.from', { module: nameOf(id) }) })),
      ]
      return (
        <ChoiceDialog
          key="goto"
          {...common}
          title={t('goto.title', { name: selected.name })}
          hint={t('dialog.listHint')}
          emptyText={t('goto.empty')}
          choices={choices}
          onChoose={(id) => {
            close()
            announce(t('announce.moved', { name: nameOf(id) }), false)
            setFocusRequest({ moduleId: id })
          }}
        />
      )
    }
    const outgoing = (o: ConnectionOption) => o.from.module === selected.id
    const options =
      dialog === 'connect'
        ? connectionOptions(project, builtinModules, selected.id)
        : project.connections.filter((c) => c.from.module === selected.id || c.to.module === selected.id)
    const label = (o: ConnectionOption): string => {
      const params = {
        module: nameOf(outgoing(o) ? o.to.module : o.from.module),
        fromPort: portLabel(o.from.module, o.from.port, 'outputs'),
        toPort: portLabel(o.to.module, o.to.port, 'inputs'),
      }
      if (dialog === 'connect') return t(outgoing(o) ? 'connect.out' : 'connect.in', params)
      const manyOutputs = (defOf(o.from.module)?.outputs.length ?? 0) > 1
      return t(outgoing(o) ? (manyOutputs ? 'disconnect.outPort' : 'disconnect.out') : 'disconnect.in', params)
    }
    return (
      <ChoiceDialog
        key={dialog}
        {...common}
        title={t(dialog === 'connect' ? 'connect.title' : 'disconnect.title', { name: selected.name })}
        hint={t('dialog.listHint')}
        emptyText={t(dialog === 'connect' ? 'connect.empty' : 'disconnect.empty')}
        choices={options.map((o, i) => ({ id: String(i), label: label(o) }))}
        onChoose={(id) => {
          close()
          const option = options[Number(id)]
          if (dialog === 'connect') doConnect(option)
          else doDisconnect(option)
        }}
      />
    )
  }

  return (
    <>
      <main ref={mainRef} inert={busy} aria-busy={running || undefined}>
        <h1>Arnia</h1>
        <p className="hint">{t('zones.hint')}</p>
        <div className="zones">
          <ZoneSection zone="library" t={t} refs={zoneRefs}>
            <Library lang={lang} t={t} onAdd={add} />
          </ZoneSection>
          <ZoneSection zone="structure" t={t} refs={zoneRefs}>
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
              />
            )}
          </ZoneSection>
          <ZoneSection zone="properties" t={t} refs={zoneRefs}>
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
                    const sub = loaded.project
                    commit(
                      updateConfig(project, selected.id, field.id, sub),
                      t('action.edit', { field: field.label[lang], name: selected.name }),
                    )
                    return announce(
                      [
                        t('sub.embedded', { name: sub.name, n: String(sub.modules.length) }),
                        sub.modules.some((m) => m.type === 'agent') ? t('sub.embedded.tools') : '',
                      ]
                        .filter(Boolean)
                        .join(' '),
                    )
                  }
                  const folder = await services.chooseFolder()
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
          <ZoneSection zone="problems" t={t} refs={zoneRefs}>
            {problems.length === 0 ? (
              <p>{t('problems.none')}</p>
            ) : (
              <>
                <p className="hint">{t('problems.hint')}</p>
                <ul className="problems">
                  {problems.map((p, i) => (
                    <li key={i}>
                      <button
                        type="button"
                        disabled={!p.moduleId}
                        onClick={() => p.moduleId && setFocusRequest({ moduleId: p.moduleId, fieldId: p.fieldId })}
                      >
                        {problemText(p)}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </ZoneSection>
          <ZoneSection zone="log" t={t} refs={zoneRefs}>
            {result && (
              <>
                <h3>{t('result.title')}</h3>
                <p className="result" tabIndex={0}>
                  {result}
                </p>
              </>
            )}
            {steps.length > 0 && (
              <>
                <h3>{t('steps.title')}</h3>
                <ol className="steps">
                  {steps.map((s, i) => (
                    <li key={i}>
                      <strong>{s.name}.</strong>{' '}
                      {[
                        ...s.received.filter(Boolean).map((text) => t('steps.received', { text: clip(text, 300) })),
                        s.produced ? t('steps.produced', { text: clip(s.produced, 300) }) : '',
                        s.note ?? '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    </li>
                  ))}
                </ol>
              </>
            )}
            {log.length === 0 ? (
              <p>{t('log.empty')}</p>
            ) : (
              <ol className="log">
                {log.map((entry, i) => (
                  <li key={i}>{entry}</li>
                ))}
              </ol>
            )}
          </ZoneSection>
          {showDiagram && (
            <ZoneSection zone="diagram" t={t} refs={zoneRefs} wide>
              <Diagram
                project={project}
                lang={lang}
                t={t}
                selectedId={selected?.id}
                troubled={new Set(problems.map((p) => p.moduleId))}
                onSelect={(id) => setFocusRequest({ moduleId: id })}
              />
            </ZoneSection>
          )}
        </div>
      </main>
      {renderDialog()}
      <div className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>
    </>
  )
}

function ZoneSection(props: { zone: Zone; t: Translate; refs: ZoneRefs; wide?: boolean; children: ReactNode }) {
  const headingId = useId()
  return (
    <section
      aria-labelledby={headingId}
      className={props.wide ? 'zone-wide' : undefined}
      tabIndex={-1}
      ref={(el) => {
        props.refs.current[props.zone] = el
      }}
    >
      <h2 id={headingId}>{props.t(`zone.${props.zone}`)}</h2>
      {props.children}
    </section>
  )
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

// Il diagramma è un'immagine del flusso per chi vede. Chi usa uno screen reader trova
// le stesse informazioni nella Struttura e, in breve, nella descrizione sotto il disegno.
function Diagram(props: {
  project: Project
  lang: Lang
  t: Translate
  selectedId: string | undefined
  troubled: Set<string | undefined>
  onSelect: (id: string) => void
}) {
  const { project, lang, t } = props
  const plan = useMemo(() => layout(project), [project])
  if (project.modules.length === 0) return <p>{t('diagram.empty')}</p>
  const name = (id: string) => project.modules.find((m) => m.id === id)?.name ?? id
  const linked = new Set(plan.edges.flatMap((e) => [e.from, e.to]))
  const description = [
    t(plan.edges.length === 1 ? 'diagram.summary.one' : 'diagram.summary.other', {
      name: project.name,
      modules: String(project.modules.length),
      n: String(plan.edges.length),
    }),
    ...plan.edges.map((e) => t('diagram.link', { from: name(e.from), to: name(e.to) })),
    ...project.modules.filter((m) => !linked.has(m.id)).map((m) => t('diagram.alone', { name: m.name })),
  ].join(' ')
  return (
    <figure className="diagram">
      <svg width={plan.width} height={plan.height} viewBox={`0 0 ${plan.width} ${plan.height}`} aria-hidden="true">
        <defs>
          <marker id="diagram-arrow" markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto">
            <path className="diagram-arrow" d="M 0 0 L 10 4 L 0 8 z" />
          </marker>
        </defs>
        {plan.edges.map((e, i) => (
          <path key={i} className="diagram-edge" d={e.path} markerEnd="url(#diagram-arrow)" />
        ))}
        {plan.nodes.map((n) => {
          const module = project.modules.find((m) => m.id === n.id)!
          const type = builtinModules.get(module.type)?.label[lang] ?? module.type
          const classes = [
            'diagram-node',
            n.id === props.selectedId ? 'is-selected' : '',
            props.troubled.has(n.id) ? 'has-problem' : '',
          ]
          return (
            <g
              key={n.id}
              className={classes.filter(Boolean).join(' ')}
              data-module={n.id}
              transform={`translate(${n.x} ${n.y})`}
              onClick={() => props.onSelect(n.id)}
            >
              <rect width={NODE.width} height={NODE.height} rx="6" />
              <text x="12" y="24">
                {clip(module.name, 20)}
              </text>
              <text className="diagram-type" x="12" y="43">
                {clip(type, 24)}
              </text>
            </g>
          )
        })}
      </svg>
      <figcaption>
        {description} {t('diagram.note')}
      </figcaption>
    </figure>
  )
}

function Library({ lang, t, onAdd }: { lang: Lang; t: Translate; onAdd: (def: ModuleDefinition) => void }) {
  const all = useMemo(() => [...builtinModules.values()], [])
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const items = useRef<(HTMLLIElement | null)[]>([])
  const hintId = useId()
  const searchId = useId()
  const wanted = query.trim().toLowerCase()
  // Come nella finestra "Aggiungi modulo": prima i moduli il cui nome comincia così, poi quelli
  // che lo contengono nel nome, poi quelli che lo citano solo nella descrizione.
  const rank = (d: ModuleDefinition): number => {
    const name = d.label[lang].toLowerCase()
    return name.startsWith(wanted) ? 0 : name.includes(wanted) ? 1 : 2
  }
  const found = all.filter((d) => `${d.label[lang]} ${d.description[lang]}`.toLowerCase().includes(wanted))
  const defs = wanted ? [...found].sort((a, b) => rank(a) - rank(b)) : found
  const current = Math.min(index, Math.max(0, defs.length - 1))

  const move = (to: number) => {
    const next = Math.max(0, Math.min(defs.length - 1, to))
    setIndex(next)
    items.current[next]?.focus()
  }
  const onKeyDown = (event: KeyboardEvent, def: ModuleDefinition) => {
    const keys: Record<string, () => void> = {
      ArrowDown: () => move(current + 1),
      ArrowUp: () => move(current - 1),
      Home: () => move(0),
      End: () => move(defs.length - 1),
      Enter: () => onAdd(def),
      ' ': () => onAdd(def),
    }
    const action = keys[event.key]
    if (!action || event.ctrlKey || event.metaKey || event.altKey) return
    event.preventDefault()
    action()
  }
  // Dalla ricerca: Freccia giù entra nell'elenco, Invio aggiunge il primo risultato.
  const onSearchKey = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' && defs.length) {
      event.preventDefault()
      move(0)
    } else if (event.key === 'Enter' && defs.length) {
      event.preventDefault()
      onAdd(defs[0])
    } else if (event.key === 'Escape' && query) {
      event.preventDefault()
      setQuery('')
    }
  }
  const count =
    defs.length === 0
      ? t('library.none')
      : defs.length === 1
        ? t('dialog.count.one')
        : t('dialog.count.other', { n: String(defs.length) })

  return (
    <>
      <label htmlFor={searchId}>{t('library.search')}</label>
      <input
        id={searchId}
        type="search"
        autoComplete="off"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setIndex(0)
        }}
        onKeyDown={onSearchKey}
      />
      <p className="hint" role="status">
        {wanted ? count : ''}
      </p>
      <p className="hint" id={hintId}>
        {t('library.hint')}
      </p>
      <ul role="listbox" aria-label={t('zone.library')} aria-describedby={hintId}>
        {defs.map((def, i) => (
          <li
            key={def.type}
            role="option"
            aria-selected={i === current}
            aria-label={`${def.label[lang]}. ${def.description[lang]}`}
            tabIndex={i === current ? 0 : -1}
            ref={(el) => {
              items.current[i] = el
            }}
            onFocus={() => setIndex(i)}
            onClick={() => move(i)}
            onDoubleClick={() => onAdd(def)}
            onKeyDown={(event) => onKeyDown(event, def)}
          >
            {def.label[lang]}
            <small>{def.description[lang]}</small>
          </li>
        ))}
      </ul>
    </>
  )
}

function Tree(props: {
  label: string
  nodes: OutlineNode[]
  flat: FlatNode[]
  activeKey: string
  onActivate: (key: string) => void
  describe: (node: OutlineNode) => string
}) {
  const { flat, activeKey, onActivate, describe } = props
  const root = useRef<HTMLUListElement>(null)

  const go = (key: string | null | undefined) => {
    if (!key) return
    onActivate(key)
    root.current?.querySelector<HTMLElement>(`[data-key="${key}"]`)?.focus()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const i = flat.findIndex((f) => f.key === activeKey)
    if (i === -1) return
    const current = flat[i]
    const keys: Record<string, () => void> = {
      ArrowDown: () => go(flat[i + 1]?.key),
      ArrowUp: () => go(flat[i - 1]?.key),
      ArrowRight: () => go(flat.find((f) => f.parentKey === current.key)?.key),
      ArrowLeft: () => go(current.parentKey),
      Home: () => go(flat[0]?.key),
      End: () => go(flat[flat.length - 1]?.key),
    }
    const action = keys[event.key]
    if (!action) return
    event.preventDefault()
    action()
  }

  const render = (nodes: OutlineNode[], parentKey: string | null, level: number): ReactNode =>
    nodes.map((node, i) => {
      const key = parentKey ? `${parentKey}/${i}` : String(i)
      const text = describe(node)
      return (
        <li
          key={key}
          role="treeitem"
          data-key={key}
          aria-label={text}
          aria-level={level}
          aria-posinset={i + 1}
          aria-setsize={nodes.length}
          aria-selected={key === activeKey}
          aria-expanded={node.children.length ? true : undefined}
          tabIndex={key === activeKey ? 0 : -1}
          onFocus={(event) => {
            if (event.target === event.currentTarget) onActivate(key)
          }}
          onClick={(event) => {
            event.stopPropagation()
            // La selezione non deve dipendere dall'arrivo del focus, che manca se la finestra non è in primo piano.
            onActivate(key)
            go(key)
          }}
        >
          <span className="tree-label">{text}</span>
          {node.children.length > 0 && <ul role="group">{render(node.children, key, level + 1)}</ul>}
        </li>
      )
    })

  return (
    <ul role="tree" aria-label={props.label} ref={root} onKeyDown={onKeyDown}>
      {render(props.nodes, null, 1)}
    </ul>
  )
}

function Properties(props: {
  lang: Lang
  t: Translate
  title: string
  def: ModuleDefinition
  /** In modalità semplice i campi avanzati non compaiono. */
  advanced: boolean
  config: Record<string, unknown>
  choices: (field: FieldDef) => { value: string; label: string }[] | undefined
  note: (field: FieldDef) => string
  /** I server MCP configurati su questo computer. */
  servers: { id: string; label: string }[]
  onChange: (field: FieldDef, value: unknown) => void
  onPick: (field: FieldDef) => void
}) {
  const { lang, t, def, config, onChange } = props
  const baseId = useId()
  const fields = def.fields.filter((f) => props.advanced || !f.advanced)
  const hidden = def.fields.length - fields.length
  const needed = (f: FieldDef) => fieldNeeded(f, config)
  const control = (f: FieldDef) => {
    const id = `${baseId}-${f.id}`
    const value = config[f.id] ?? ''
    const common = {
      id,
      'data-field': f.id,
      'aria-describedby': `${id}-help`,
      'aria-required': needed(f) || undefined,
      'aria-invalid': (needed(f) && value === '') || undefined,
    }
    if (f.kind === 'folder' || f.kind === 'project') {
      const isProject = f.kind === 'project'
      // Di un progetto incluso si mostra il nome.
      const shown = isProject ? (typeof value === 'object' ? String((value as { name?: unknown }).name ?? '') : '') : String(value)
      return (
        <>
          <input
            {...common}
            type="text"
            readOnly
            value={shown}
            placeholder={t(isProject ? 'properties.noProject' : 'properties.noFolder')}
          />
          <button type="button" data-pick={f.id} onClick={() => props.onPick(f)}>
            {t(isProject ? 'properties.chooseProject' : 'properties.chooseFolder')}
          </button>
        </>
      )
    }
    if (f.kind === 'multiline') {
      return <textarea {...common} rows={4} value={String(value)} onChange={(e) => onChange(f, e.target.value)} />
    }
    if (f.kind === 'select') {
      const listed = props.choices(f) ?? []
      // Il valore scritto nel progetto resta scelto anche se il sistema ora non lo elenca.
      const current = String(value)
      const options =
        current === '' || listed.some((o) => o.value === current)
          ? listed
          : [{ value: current, label: current }, ...listed]
      return (
        <select {...common} value={String(value)} onChange={(e) => onChange(f, e.target.value)}>
          {value === '' && <option value="">{t('properties.choose')}</option>}
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )
    }
    if (f.kind === 'boolean') {
      return <input {...common} type="checkbox" checked={value === true} onChange={(e) => onChange(f, e.target.checked)} />
    }
    if (f.kind === 'number') {
      return (
        <input
          {...common}
          type="number"
          step="any"
          value={String(value)}
          onChange={(e) => onChange(f, e.target.value === '' ? '' : Number(e.target.value))}
        />
      )
    }
    return <input {...common} type="text" value={String(value)} onChange={(e) => onChange(f, e.target.value)} />
  }
  return (
    <form aria-label={props.title} onSubmit={(e) => e.preventDefault()}>
      <p className="hint">{def.description[lang]}</p>
      {fields.map((f) => {
        if (f.kind !== 'servers') return null
        // Un gruppo di caselle: una per server. Resta visibile anche un server scelto che qui non c'è.
        const chosen = Array.isArray(config[f.id]) ? (config[f.id] as unknown[]).filter((s): s is string => typeof s === 'string') : []
        const entries = [
          ...props.servers,
          ...chosen.filter((id) => !props.servers.some((s) => s.id === id)).map((id) => ({ id, label: t('mcp.field.missing', { id }) })),
        ]
        return (
          <fieldset key={f.id} data-field={f.id} aria-describedby={`${baseId}-${f.id}-help`}>
            <legend>{f.label[lang]}</legend>
            {entries.length === 0 && <p className="hint">{t('mcp.field.none')}</p>}
            {entries.map((entry) => (
              <label key={entry.id} className="check">
                <input
                  type="checkbox"
                  data-server={entry.id}
                  checked={chosen.includes(entry.id)}
                  onChange={(e) => onChange(f, e.target.checked ? [...chosen, entry.id] : chosen.filter((id) => id !== entry.id))}
                />{' '}
                {entry.label}
              </label>
            ))}
            <p className="help" id={`${baseId}-${f.id}-help`}>
              {f.help[lang]}
            </p>
          </fieldset>
        )
      })}
      {fields.filter((f) => f.kind !== 'servers').map((f) => (
        <div key={f.id}>
          <label htmlFor={`${baseId}-${f.id}`}>
            {f.label[lang]}
            {needed(f) ? ` (${t('properties.required')})` : ''}
          </label>
          {control(f)}
          <p className="help" id={`${baseId}-${f.id}-help`}>
            {[f.help[lang], props.note(f)].filter(Boolean).join(' ')}
          </p>
        </div>
      ))}
      {hidden > 0 && (
        <p className="hint">
          {hidden === 1 ? t('properties.more.one') : t('properties.more.other', { n: String(hidden) })}
        </p>
      )}
    </form>
  )
}

/** Vero per i moduli che interrogano un modello: hanno un servizio e un modello da scegliere. */
/** Una cifra in dollari: fino a sei decimali, perché una richiesta costa spesso molto meno di un centesimo. */
const money = (value: number, lang: Lang): string => value.toLocaleString(lang, { minimumFractionDigits: 2, maximumFractionDigits: 6 })

const usesModel = (module: { type: string }): boolean => module.type === 'model' || module.type === 'agent'

// Aspetta la nuova combinazione di tasti per un comando. Tab ed Esc restano liberi,
// così dalla finestra si esce sempre.
function CaptureDialog(props: {
  t: Translate
  title: string
  current: string
  canReset: boolean
  onKeys: (keys: string | null) => void
  onReset: () => void
  onClose: () => void
}) {
  const { t } = props
  const id = useId()
  return (
    <Dialog title={props.title} onClose={props.onClose}>
      <label htmlFor={id}>{t('keys.capture.label')}</label>
      <input
        id={id}
        data-autofocus
        readOnly
        value={props.current}
        aria-describedby={`${id}-help`}
        onKeyDown={(event) => {
          if (event.key === 'Tab' || event.key === 'Escape') return
          if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return
          event.preventDefault()
          event.stopPropagation()
          props.onKeys(keysFromEvent(event))
        }}
      />
      <p className="help" id={`${id}-help`}>
        {t('keys.capture.help')}
      </p>
      <div className="dialog-actions">
        {props.canReset && (
          <button type="button" onClick={props.onReset}>
            {t('keys.capture.reset')}
          </button>
        )}
        <button type="button" onClick={props.onClose}>
          {t('dialog.cancel')}
        </button>
      </div>
    </Dialog>
  )
}

function SettingsDialog(props: {
  t: Translate
  settings: Settings
  onChange: (patch: Partial<Settings>) => void
  onClose: () => void
}) {
  const { t, settings, onChange } = props
  const id = useId()
  return (
    <Dialog title={t('settings.title')} onClose={props.onClose}>
      <p className="hint">{t('settings.hint')}</p>
      <label htmlFor={`${id}-lang`}>{t('settings.lang')}</label>
      <select
        id={`${id}-lang`}
        data-autofocus
        value={settings.lang}
        onChange={(e) => onChange({ lang: e.target.value as Settings['lang'] })}
      >
        <option value="system">{t('settings.lang.system')}</option>
        <option value="it" lang="it">
          Italiano
        </option>
        <option value="en" lang="en">
          English
        </option>
      </select>
      <label htmlFor={`${id}-mode`}>{t('settings.mode')}</label>
      <select
        id={`${id}-mode`}
        aria-describedby={`${id}-mode-help`}
        value={settings.mode}
        onChange={(e) => onChange({ mode: e.target.value as Settings['mode'] })}
      >
        <option value="simple">{t('settings.mode.simple')}</option>
        <option value="advanced">{t('settings.mode.advanced')}</option>
      </select>
      <p className="help" id={`${id}-mode-help`}>
        {t('settings.mode.help')}
      </p>
      <label htmlFor={`${id}-theme`}>{t('settings.theme')}</label>
      <select
        id={`${id}-theme`}
        aria-describedby={`${id}-display-help`}
        value={settings.theme}
        onChange={(e) => onChange({ theme: e.target.value as Settings['theme'] })}
      >
        <option value="system">{t('settings.theme.system')}</option>
        <option value="light">{t('settings.theme.light')}</option>
        <option value="dark">{t('settings.theme.dark')}</option>
      </select>
      <label htmlFor={`${id}-size`}>{t('settings.textSize')}</label>
      <select
        id={`${id}-size`}
        aria-describedby={`${id}-display-help`}
        value={settings.textSize}
        onChange={(e) => onChange({ textSize: e.target.value as Settings['textSize'] })}
      >
        <option value="normal">{t('settings.textSize.normal')}</option>
        <option value="large">{t('settings.textSize.large')}</option>
        <option value="larger">{t('settings.textSize.larger')}</option>
      </select>
      <p className="help" id={`${id}-display-help`}>
        {t('settings.display.help')}
      </p>
      <label htmlFor={`${id}-verbosity`}>{t('settings.verbosity')}</label>
      <select
        id={`${id}-verbosity`}
        aria-describedby={`${id}-verbosity-help`}
        value={settings.verbosity}
        onChange={(e) => onChange({ verbosity: e.target.value as Settings['verbosity'] })}
      >
        <option value="brief">{t('settings.verbosity.brief')}</option>
        <option value="normal">{t('settings.verbosity.normal')}</option>
        <option value="detailed">{t('settings.verbosity.detailed')}</option>
      </select>
      <p className="help" id={`${id}-verbosity-help`}>
        {t('settings.verbosity.help')}
      </p>
      <label className="check">
        <input type="checkbox" checked={settings.diagram} onChange={(e) => onChange({ diagram: e.target.checked })} />{' '}
        {t('settings.diagram')}
      </label>
      <div className="dialog-actions">
        <button type="button" onClick={props.onClose}>
          {t('settings.close')}
        </button>
      </div>
    </Dialog>
  )
}
