// Editor di Arnia: cinque zone, vista struttura, comandi da tastiera, annunci.
// Qui stanno lo stato, le azioni e la disposizione; le zone, le finestre e le parole
// delle esecuzioni sono nelle cartelle zones, dialogs e run.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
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
import type { McpServerInfo } from '../../shared/mcp'
import { createHistory, mapHistory, record, redo, undo } from '../../shared/history'
import { testModel } from '../../shared/modeltest'
import type { ChatLine } from './Chat'
import { builtinModules, type FieldContext, type FieldTab, type Lang, type ModuleDefinition } from '../../shared/modules'
import { definitionOf } from '../../shared/modules'
import { PROFILES } from '../../shared/openai'
import { loadProject, serializeProject, type Project } from '../../shared/project'
import { notebookOf } from '../../shared/memory'
import { DEFAULT_SETTINGS, type Settings } from '../../shared/settings'
import type { Template } from '../../shared/templates'
import { judge, type TestCase } from '../../shared/cases'
import { buildProject, planPrompt, readPlan, type Plan } from '../../shared/describe'
import { sanitizeProject, unpricedBackups, unpricedModels, type Dropped } from '../../shared/policy'
import { translator, type Translate } from './i18n'
import {
  bridgeServices,
  type DocumentFolderInfo,
  type Draft,
  type OpenedFile,
  type ProfileInfo,
  type Services,
} from './services'
import { newProjectId } from '../../shared/project-files'
import { COMMAND_IDS, emptyProject, fileName, identityText, initialProject, isMac, isWindows, stopper, usesModel } from './util'
import { ZONES, ZoneSection, type Zone, type ZoneRefs } from './zones/ZoneSection'
import { Library } from './zones/Library'
import { Documents, projectFileOf } from './zones/Documents'
import { Memory } from './zones/Memory'
import { signsOf } from '../../shared/module-card'
import { describeNode, flatten, nodeView, Tree } from './zones/Tree'
import { Properties } from './zones/Properties'
import { Problems } from './zones/Problems'
import { LogZone } from './zones/LogZone'
import { Diagram, diagramDescription } from './zones/Diagram'
import { AppBar, type BarCommand } from './experience/AppBar'
import { StatusBar, type StatusCommand } from './experience/StatusBar'
import { Telaino } from './experience/Telaino'
import { IDLE, nextView, type RunSignal, type RunView } from './experience/runView'
import { switchExperience, useExperience } from './experience/useExperience'
import { cancelFocusReturn, DialogTexts } from './Dialog'
import type { DialogKind } from './dialogs/common'
import { servicesFlow, type ServiceStep } from './dialogs/ServicesFlow'
import { serversFlow, type McpStep } from './dialogs/ServersFlow'
import { casesFlow, type CaseResult, type CaseStep } from './dialogs/CasesFlow'
import { chatDialog, runDialog } from './dialogs/RunDialogs'
import { powersDialog } from './dialogs/PowersDialog'
import { helpDialog } from './dialogs/HelpDialog'
import { settingsDialog } from './dialogs/SettingsDialog'
import { useEditorAutomations } from './automations/useEditorAutomations'
import { captureDialog, paletteDialog, shortcutsDialog } from './dialogs/CommandDialogs'
import { describeDialog, limitsDialog, recentDialog, templateDialog, variablesDialog, type DescribeWith } from './dialogs/ProjectDialogs'
import { addDialog, gotoDialog, linkDialog, renameDialog } from './dialogs/ModuleDialogs'
import type { InputRequest, ReviewAsk, RunReport, RunSession, RunStep, StepAsk, UnknownAsk } from './run/session'
import { followRun } from './run/events'
import type { AskAnswer, UiRunAsk } from '../../shared/protocol'
import { caseWhy, describedText, modelTestFailure, modelTestText } from './run/words'

/** Errori di `tool:run` che vengono da un errore di Arnia, non dal modello: fermano l'esecuzione. */
/** Un codice nuovo per ogni conversazione: il motore ricorda i turni con questo. */
const newConversation = () => `c${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

/** I modelli installati in un servizio, con la nota da leggere quando non ce ne sono o il servizio non risponde. */
function useModels(services: Services | null, profileId: string, t: Translate, version: number): { list: string[]; note: string } {
  // Il risultato porta con sé la richiesta da cui viene: cambiato il servizio, quello vecchio non si mostra più.
  const asked = `${profileId}\n${version}`
  const [models, setModels] = useState<{ asked: string; list: string[]; note: string }>({ asked: '', list: [], note: '' })
  useEffect(() => {
    if (!profileId || !services) return
    let cancelled = false
    void services.listModels(profileId).then((r) => {
      if (cancelled) return
      if (r.ok) setModels({ asked, list: r.models, note: r.models.length ? '' : t('models.none') })
      else setModels({ asked, list: [], note: r.code === 'unreachable' ? t('models.unreachable') : t('models.error', { message: r.message }) })
    })
    return () => {
      cancelled = true
    }
  }, [asked, profileId, services, t])
  return models.asked === asked && profileId && services ? models : NO_MODELS
}

const NO_MODELS = { list: [] as string[], note: '' }
/** Quanto l'annuncio di apertura aspetta le autorizzazioni delle cartelle dei Documenti, prima di contare i problemi. */
const FOLDERS_WAIT_MS = 3000
/** Quanto al più si aspetta che il fuoco entri nella finestra appena aperta, prima di dire la frase dell'apertura. */
const DIALOG_FOCUS_WAIT_MS = 2000
/** Dopo che il fuoco è nella finestra: il tempo per i lettori di dirne titolo e ruolo, prima della frase. */
const DIALOG_SPEAK_DELAY_MS = 500

export function App(props: {
  lang: Lang
  initial?: Project
  services?: Services | null
  settings?: Settings
  /** Un progetto con modifiche non salvate rimasto da un arresto anomalo. */
  draft?: Draft
  /** Un progetto della cartella da aprire subito (dalla pagina Progetti o all'avvio). */
  opened?: OpenedFile
  /** Torna alla pagina Progetti; `new` apre subito la richiesta del nome di un progetto nuovo, `welcome` la configurazione guidata. */
  onProjects?: (action?: 'new' | 'welcome') => void
  /** `describe`: appena aperto, chiede la descrizione che riempirà il progetto vuoto. */
  startWith?: 'describe'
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
  // Un progetto passato all'apertura si mostra subito, senza far vedere prima l'esempio.
  const [fromFile] = useState(() => {
    if (!props.opened?.text) return null
    try {
      const loaded = loadProject(JSON.parse(props.opened.text))
      return loaded.ok ? sanitizeProject(loaded.project).project : null
    } catch {
      return null
    }
  })
  const [start] = useState(() => recovered ?? fromFile ?? props.initial ?? initialProject())
  const [history, setHistory] = useState(() => createHistory(start))
  const project = history.present
  // Il progetto com'era all'ultimo salvataggio: se è lo stesso oggetto, non ci sono modifiche.
  // Un progetto recuperato ha modifiche non salvate: per questo "saved" è una copia diversa.
  const [file, setFile] = useState<{ path: string | null; saved: Project }>(() => ({
    path: recovered ? (props.draft?.path ?? null) : fromFile ? (props.opened?.path ?? null) : null,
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
  /** La conversazione in corso: il motore ricorda i turni precedenti con questo codice. */
  const chatConversation = useRef(newConversation())
  const chatProject = useRef<Project | null>(null)
  /** Un agente chiede di scrivere un file: l'esecuzione aspetta la risposta. */
  const [review, setReview] = useState<ReviewAsk | null>(null)
  const [stepAsk, setStepAsk] = useState<StepAsk | null>(null)
  const [unknownAsk, setUnknownAsk] = useState<UnknownAsk | null>(null)
  // Casi di prova: la finestra aperta, l'esito dell'ultima esecuzione di ogni caso, e ciò che è stato scritto agli Ingressi l'ultima volta.
  const [caseStep, setCaseStep] = useState<CaseStep | null>(null)
  const [caseResults, setCaseResults] = useState<CaseResult[]>([])
  const [lastAnswers, setLastAnswers] = useState<Record<string, string>>({})
  /** Creazione da descrizione: il modello che leggerà la descrizione, mentre la finestra è aperta. */
  const [describeWith, setDescribeWith] = useState<DescribeWith | null>(null)
  /** La finestra "Che cosa può fare" aperta da sola, per un progetto ricevuto: in cima dice perché. */
  const [powersLead, setPowersLead] = useState(false)
  const [mcpStep, setMcpStep] = useState<McpStep | null>(null)
  const [mcpServers, setMcpServers] = useState<McpServerInfo[]>([])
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
  // Un'impostazione cambiata nel pannello Automazioni arriva qui già salvata: si prende così com'è.
  useEffect(() => {
    if (typeof services?.onSettingsChanged !== 'function') return
    return stopper(
      services.onSettingsChanged((next) => {
        setSettings((s) => {
          if (next.lang !== s.lang) setProfilesVersion((v) => v + 1)
          return next
        })
      }),
    )
  }, [services])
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
  /** Le cartelle dei Documenti con la loro autorizzazione su questo computer, come le dice la sezione Documenti. */
  const [documentFolders, setDocumentFolders] = useState<DocumentFolderInfo[] | null>(null)
  /** Che cosa si sa dei servizi di questo computer: un servizio che non c'è più vale "non lo so". */
  const fieldCtx = useMemo(
    (): FieldContext => ({
      localProfile: (id) => profiles.find((p) => p.id === id)?.local,
      // Una cartella che la sezione non ha ancora visto: non si sa, quindi nessun problema.
      folderAuthorized: (path) => documentFolders?.find((f) => f.path === path)?.authorized,
      // Sul Mac e su Windows le maiuscole nei percorsi di solito non contano.
      ignoreCase: isMac || isWindows,
    }),
    [profiles, documentFolders],
  )
  // I problemi del progetto, più i moduli che il limite di spesa fermerebbe: servizi in rete senza prezzo.
  /** I problemi di un progetto, più i moduli che il limite di spesa fermerebbe: servizi in rete senza prezzo.
   *  Lo stesso conto per la barra di stato e per gli annunci di apertura e di creazione. */
  const problemsWith = useCallback(
    (of: Project, ctx: FieldContext): Problem[] => {
      const isLocal = (id: string) => ctx.localProfile(id) === true
      // Un modulo in cima porta al campo del prezzo; uno dentro un progetto incluso porta al modulo che lo contiene.
      const priceProblem = (code: 'no-price' | 'backup-no-price', fieldId: string) => (full: string): Problem => {
        const outer = of.modules.find((m) => m.name === full.split(' › ')[0])
        return { code, moduleId: outer?.id, detail: full, ...(full.includes(' › ') ? {} : { fieldId }) }
      }
      const unpriced = unpricedModels(of, isLocal).map(priceProblem('no-price', 'priceIn'))
      const backups = unpricedBackups(of, isLocal).map(priceProblem('backup-no-price', 'backupPriceIn'))
      return [...validate(of, builtinModules, 0, ctx), ...unpriced, ...backups]
    },
    [],
  )
  const problemsOf = useCallback((of: Project): Problem[] => problemsWith(of, fieldCtx), [problemsWith, fieldCtx])
  const problems = useMemo(() => problemsOf(project), [project, problemsOf])
  const tree = useMemo(() => outline(project), [project])
  const flat = useMemo(() => flatten(tree), [tree])
  const [activeKey, setActiveKey] = useState('0')
  /** La scheda delle Proprietà: una sola per tutti i moduli. */
  const [propertiesTab, setPropertiesTab] = useState<FieldTab>('main')
  const [focusRequest, setFocusRequest] = useState<{ moduleId: string; fieldId?: string; say?: string } | null>(null)
  // I campi in più aperti o chiusi a mano, modulo per modulo, finché il programma resta aperto.
  const [moreOpen, setMoreOpen] = useState<ReadonlyMap<string, boolean>>(new Map())
  const [dialog, setDialog] = useState<DialogKind | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [alarm, setAlarm] = useState('')
  const [log, setLog] = useState<string[]>([])
  const zoneRefs: ZoneRefs = useRef({})
  const registerZone = useCallback((zone: Zone, el: HTMLElement | null) => {
    zoneRefs.current[zone] = el
  }, [])

  // Un solo annunciatore, con due canali: cortese per tutto, urgente per ciò che ferma il lavoro.
  // Lo stesso testo due volte di seguito: la seconda volta finisce con uno spazio indivisibile,
  // così la regione cambia davvero e anche VoiceOver la rilegge (svuotarla e riscriverla non bastava).
  const announce = useCallback((text: string, keep = true, urgent = false) => {
    const set = urgent ? setAlarm : setAnnouncement
    // Un canale alla volta: una notizia nuova svuota l'altro, così non resta niente di vecchio.
    ;(urgent ? setAnnouncement : setAlarm)('')
    set((previous) => (previous === text ? `${text}\u00a0` : text))
    if (keep) setLog((entries) => [...entries, text])
  }, [])

  const dialogTexts = useMemo(
    () => ({ required: (field: string) => t('form.required', { field }), current: (value: string) => t('form.current', { value }) }),
    [t],
  )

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
  // Le modifiche di stato qui sono i passi del passaggio del fuoco: prima si apre il nodo, poi, dopo il disegno,
  // il fuoco ci arriva davvero. Per questo stanno in un effetto, che vede la pagina già aggiornata.
  /* eslint-disable react-hooks/set-state-in-effect -- vedi sopra */
  useEffect(() => {
    if (!focusRequest) return
    cancelFocusReturn()
    const key = flat.find((f) => f.node.moduleId === focusRequest.moduleId && !f.node.reference)?.key
    if (key !== undefined && key !== activeKey) {
      setActiveKey(key)
      return
    }
    if (key !== undefined) {
      const selector = focusRequest.fieldId ? `[data-field="${focusRequest.fieldId}"]` : `[data-key="${key}"]`
      document.querySelector<HTMLElement>(selector)?.focus()
    }
    // L'annuncio arriva dopo che il fuoco è al suo posto: uno screen reader che sente il fuoco spostarsi
    // interrompe quello che stava dicendo, e l'annuncio fatto prima andrebbe perso.
    if (focusRequest.say) announce(focusRequest.say)
    setFocusRequest(null)
  }, [focusRequest, activeKey, flat, announce])

  // All'avvio il focus va sul primo modulo della Struttura: si può lavorare subito con la tastiera.
  useEffect(() => {
    if (start.modules[0]) setFocusRequest({ moduleId: start.modules[0].id })
    if (recovered) announce(t('draft.recovered', { name: recovered.name }))
    // Solo all'avvio.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start])
  /* eslint-enable react-hooks/set-state-in-effect */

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
    setFocusRequest({
      moduleId: added.id,
      say: link && selected ? t('announce.addedConnected', { name, other: selected.name }) : t('announce.added', { name }),
    })
  }

  const doConnect = (option: ConnectionOption) => {
    const names = { from: nameOf(option.from.module), to: nameOf(option.to.module) }
    commit(connect(project, option), t('action.connect', names))
    if (selected) setFocusRequest({ moduleId: selected.id, say: t('announce.connected', names) })
    else announce(t('announce.connected', names))
  }

  const doDisconnect = (option: ConnectionOption) => {
    const names = { from: nameOf(option.from.module), to: nameOf(option.to.module) }
    commit(disconnect(project, option), t('action.disconnect', names))
    if (selected) setFocusRequest({ moduleId: selected.id, say: t('announce.disconnected', names) })
    else announce(t('announce.disconnected', names))
  }

  const doRename = (name: string) => {
    if (!selected) return
    commit(renameModule(project, selected.id, name), t('action.rename', { name: selected.name }))
    setFocusRequest({ moduleId: selected.id, say: t('announce.renamed', { name }) })
  }

  const doDelete = () => {
    if (!selected) return announce(t('announce.noSelection'), false)
    const others = flat.filter((f) => f.node.moduleId !== selected.id && !f.node.reference)
    const position = flat.findIndex((f) => f.key === active?.key)
    const neighbour =
      flat.slice(0, position).reverse().find((f) => others.includes(f)) ??
      flat.slice(position + 1).find((f) => others.includes(f))
    commit(removeModule(project, selected.id), t('action.delete', { name: selected.name }))
    const said = t('announce.deleted', { name: selected.name })
    if (neighbour) setFocusRequest({ moduleId: neighbour.node.moduleId, say: said })
    else {
      zoneRefs.current.library?.querySelector<HTMLElement>('[tabindex="0"]')?.focus()
      announce(said)
    }
  }

  const doDuplicate = () => {
    if (!selected) return announce(t('announce.noSelection'), false)
    let copy = `${selected.name} 2`
    for (let n = 3; project.modules.some((m) => m.name === copy); n++) copy = `${selected.name} ${n}`
    const result = duplicateModule(project, selected.id, copy)
    if (!result) return
    commit(result.project, t('action.duplicate', { name: selected.name }))
    setFocusRequest({ moduleId: result.id, say: t('announce.duplicated', { name: selected.name, copy }) })
  }

  // Sposta il modulo prima o dopo il vicino dello stesso livello della struttura.
  const doMove = (step: 1 | -1) => {
    if (!selected || !active) return announce(t('announce.noSelection'), false)
    const siblings = flat.filter((f) => f.parentKey === active.parentKey)
    const other = siblings[siblings.findIndex((f) => f.key === active.key) + step]
    if (!other) return announce(t(step < 0 ? 'announce.first' : 'announce.last', { name: selected.name }), false)
    const parent = flat.find((f) => f.key === active.parentKey)?.node.moduleId ?? null
    commit(swapSiblings(project, parent, selected.id, other.node.moduleId), t('action.move', { name: selected.name }))
    setFocusRequest({
      moduleId: selected.id,
      say: t(step < 0 ? 'announce.movedBefore' : 'announce.movedAfter', { name: selected.name, other: nameOf(other.node.moduleId) }),
    })
  }

  // Dopo Annulla o Ripeti il modulo con il focus può non esistere più:
  // il focus resta nella struttura, sullo stesso modulo o sul primo.
  const keepStructureFocus = (next: Project, say: string) => {
    if (!zoneRefs.current.structure?.contains(document.activeElement)) return announce(say)
    // Se il modulo con il focus sparisce, il focus va su un modulo a cui era collegato.
    const near = selected ? [...receivesFrom(project, selected.id), ...sendsTo(project, selected.id)] : []
    const target =
      next.modules.find((m) => m.id === selected?.id) ?? next.modules.find((m) => near.includes(m.id)) ?? next.modules[0]
    if (target) setFocusRequest({ moduleId: target.id, say })
    else announce(say)
  }

  const doUndo = () => {
    const result = undo(history)
    if (!result) return announce(t('announce.nothingToUndo'), false)
    setHistory(result.history)
    keepStructureFocus(result.history.present, t('announce.undone', { action: result.label }))
  }

  const doRedo = () => {
    const result = redo(history)
    if (!result) return announce(t('announce.nothingToRedo'), false)
    setHistory(result.history)
    keepStructureFocus(result.history.present, t('announce.redone', { action: result.label }))
  }

  useEffect(() => {
    document.title = `${dirty ? '• ' : ''}${project.name} — Arnia`
    services?.setDirty(dirty ? project.name : null)
  }, [dirty, project.name, services])

  useEffect(() => () => (runRef.current?.stop ?? (() => runRef.current?.controller.abort()))(), [])

  // I modelli installati nel servizio del modulo selezionato, e in quello di riserva.
  const profileId = selected && usesModel(selected) && typeof selected.config.profile === 'string' ? selected.config.profile : ''
  const backupId = selected && usesModel(selected) && typeof selected.config.backupProfile === 'string' ? selected.config.backupProfile : ''
  const models = useModels(services, profileId, t, profilesVersion)
  const backupModels = useModels(services, backupId, t, profilesVersion)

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

  // Durante un'esecuzione il motore legge i server (gli strumenti, le scelte di questo progetto): l'elenco si aggiorna.
  useEffect(() => {
    if (typeof services?.onServerSeen !== 'function') return
    return stopper(
      services.onServerSeen((projectId, server) => {
        if (projectId !== project.id) return
        setMcpServers((list) => (list.some((s) => s.id === server.id) ? list.map((s) => (s.id === server.id ? server : s)) : [...list, server]))
      }),
    )
  }, [services, project.id])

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

  /** `changed`: il progetto è diverso dal suo file (ha ricevuto un codice nuovo), quindi ha modifiche da salvare. */
  const replaceProject = (next: Project, path: string | null, changed = false) => {
    setLastAnswers({})
    setCaseResults([])
    setHistory(createHistory(next))
    setFile({ path, saved: changed ? { ...next } : next })
    setActiveKey('0')
    setResult('')
    if (next.modules[0]) setFocusRequest({ moduleId: next.modules[0].id })
    else zoneRefs.current.library?.querySelector<HTMLElement>('[tabindex="0"]')?.focus()
  }

  // I Documenti: ci sono solo se i servizi li offrono (nelle prove dell'editor di solito no).
  const documentsApi = typeof services?.documents?.status === 'function' ? services.documents : undefined
  // La Memoria: come i Documenti, c'è solo se i servizi la offrono.
  const memoryApi = typeof services?.memory?.notebooks === 'function' ? services.memory : undefined
  const [projectsDir, setProjectsDir] = useState<string | null>(null)
  useEffect(() => {
    if ((!documentsApi && !memoryApi) || typeof services?.projects?.dir !== 'function') return
    let alive = true
    services.projects
      .dir()
      .then((dir) => alive && setProjectsDir(dir))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [documentsApi, memoryApi, services])
  /** Il principale riconosce il progetto dal nome del suo file nella cartella dei progetti. */
  const projectFile = documentsApi || memoryApi ? projectFileOf(file.path, projectsDir) : null
  const [documentsDialog, setDocumentsDialog] = useState(false)
  const [memoryDialog, setMemoryDialog] = useState(false)
  /** I quaderni della Memoria del progetto: i suggerimenti del campo Quaderno nelle Proprietà. */
  const [notebookNames, setNotebookNames] = useState<string[]>([])
  /** I quaderni nominati dai moduli del primo livello: la sezione mostra anche quelli ancora vuoti. */
  const usedNotebooks = useMemo(
    () =>
      [
        ...new Set(
          project.modules.flatMap((m) => {
            const nb = m.type === 'memoryRecall' || m.type === 'memorySave' ? notebookOf(m.config) : null
            return nb === null ? [] : [nb]
          }),
        ),
      ].sort(),
    [project.modules],
  )
  /** I moduli del primo livello che usano il quaderno (quelli di un Sotto-agente usano i quaderni del suo progetto). */
  const notebookUsers = (notebook: string) =>
    project.modules.filter((m) => (m.type === 'memoryRecall' || m.type === 'memorySave') && notebookOf(m.config) === notebook).map((m) => m.name)
  /**
   * Il quaderno ha cambiato nome nella Memoria: i moduli che lo usano prendono il nome nuovo, in un passo che si
   * annulla. È una modifica del progetto: le automazioni che lo usano chiederanno una nuova approvazione.
   */
  const renameNotebook = (from: string, to: string): number => {
    const uses = (m: Project['modules'][number]) => (m.type === 'memoryRecall' || m.type === 'memorySave') && notebookOf(m.config) === from
    const changed = project.modules.filter(uses).length
    if (changed === 0) return 0
    commit(
      { ...project, modules: project.modules.map((m) => (uses(m) ? { ...m, config: { ...m.config, notebook: to } } : m)) },
      t('action.notebook', { from }),
    )
    return changed
  }
  const projectFileRef = useRef(projectFile)
  useLayoutEffect(() => {
    projectFileRef.current = projectFile
  })

  /**
   * Dopo aver collegato o tolto una cartella il file su disco è cambiato: se ne rileggono le cartelle e si mettono in
   * ogni stato ricordato, senza un passo da annullare. Così né un salvataggio né Annulla le riportano indietro.
   * Lo stesso progetto dà sempre lo stesso progetto nuovo: "salvato" e "presente" restano uguali se lo erano.
   */
  const reloadDocuments = async () => {
    const asked = projectFile
    if (!asked || typeof services?.projects?.open !== 'function') return
    const opened = await services.projects.open(asked).catch(() => null)
    let documents: Project['documents']
    let id: string
    try {
      const loaded = opened ? loadProject(JSON.parse(opened.text)) : null
      if (!loaded?.ok) return
      documents = loaded.project.documents
      id = loaded.project.id
    } catch {
      return
    }
    // Nel frattempo l'editor è passato a un altro file: le cartelle lette non sono più sue.
    if (projectFileRef.current !== asked) return
    const done = new WeakMap<Project, Project>()
    const withDocuments = (p: Project): Project => {
      // Solo lo stesso progetto: un file che ora contiene un altro progetto non porta qui le sue cartelle.
      if (p.id !== id) return p
      const known = done.get(p)
      if (known) return known
      const next: Project = { ...p, documents }
      if (!documents) delete next.documents
      done.set(p, next)
      return next
    }
    setHistory((h) => mapHistory(h, withDocuments))
    setFile((f) => ({ ...f, saved: withDocuments(f.saved) }))
  }

  const doSave = async (asNew: boolean): Promise<boolean> => {
    if (!services) {
      announce(t('file.unavailable'), false)
      return false
    }
    try {
      // Un progetto senza file, con la cartella dei progetti: nasce lì, senza chiedere dove.
      if (!asNew && !file.path && services.projects) {
        const created = await services.projects.create(project)
        if (created) {
          setFile({ path: created.path, saved: project })
          announce(t('file.saved', { file: created.file }))
          return true
        }
      }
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
    await placeNew(emptyProject(t('project.new')))
    announce(t('file.created'))
  }

  /** Un progetto appena nato: con la cartella dei progetti nasce subito lì, così Salva non chiede dove. */
  const placeNew = async (next: Project) => {
    const created = services?.projects ? await services.projects.create(next).catch(() => null) : null
    replaceProject(next, created?.path ?? null)
  }

  /** Lascia l'editor per la pagina Progetti, dopo aver chiesto che cosa fare delle modifiche. */
  const leaveToProjects = async (action?: 'new' | 'welcome') => {
    if (!props.onProjects) return announce(t('file.unavailable'), false)
    if (runRef.current) return announce(t('run.already'), false)
    if (!(await mayLeave())) return
    services?.setDraft(null)
    services?.setDirty(null)
    props.onProjects(action)
  }

  /** Salva una copia altrove, con la finestra di sistema: il progetto aperto resta quello di prima. */
  const doSaveCopy = async () => {
    if (!services) return announce(t('file.unavailable'), false)
    try {
      // La copia ha un id suo: riaperta più tardi, non condivide cartelle e strumenti autorizzati con questo progetto.
      const copy = { ...project, id: newProjectId() }
      const path = await services.saveProject(null, serializeProject(copy), copy.id)
      if (path) announce(t('file.copySaved', { file: path.split(/[\\/]/).pop() ?? path }))
    } catch (error) {
      announce(t('file.error.write', { message: error instanceof Error ? error.message : String(error) }))
    }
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
    // Un id nuovo: due progetti descritti con lo stesso nome non devono condividere i permessi.
    const built = buildProject(plan, lang, { profile: using.profile, model: using.model })
    // Il progetto vuoto appena creato dalla pagina Progetti si riempie lì: stesso file, stesso nome, stesso id.
    const fill = project.modules.length === 0 && file.path !== null && services
    const next = fill ? { ...built, id: project.id, name: project.name } : { ...built, id: newProjectId() }
    const todo = problemsOf(next).length
    if (fill && file.path) {
      const path = await services.saveProject(file.path, serializeProject(next), next.id).catch(() => null)
      replaceProject(next, path ?? file.path)
    } else await placeNew(next)
    announce(describedText(plan, next, todo, t))
  }

  const doTemplate = async (template: Template) => {
    if (!(await mayLeave())) return
    // Un id nuovo per ogni progetto nato da un modello; `template` ricorda da quale.
    let next: Project = { ...template.project, id: newProjectId() }
    // Se il programma sul computer ha già un modello, lo sceglie: resta solo da premere F5.
    const found = await services?.listModels('ollama').catch(() => null)
    const model = found?.ok ? found.models[0] : undefined
    if (model) for (const id of template.modelModules) next = updateConfig(next, id, 'model', model)
    // Se resta altro da scegliere, per esempio una cartella, lo dice invece di invitare a eseguire.
    const todo = model ? problemsOf(next).length : 0
    await placeNew(next)
    announce(
      `${t('tpl.created', { name: template.name, modules: String(next.modules.length) })} ${
        !model ? t('tpl.noModel') : todo === 0 ? t('tpl.model', { model }) : t(todo === 1 ? 'tpl.todo.one' : 'tpl.todo.other', { model, n: String(todo) })
      }${template.automation ? ` ${t('tpl.automation')}` : ''}`,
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

  /** Quante aperture ci sono state: un conto dei problemi arrivato tardi vale solo per l'ultima. */
  const openings = useRef(0)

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
    // Un codice nuovo (era quello di un altro progetto) vale da modifica: si scrive nel file al prossimo salvataggio.
    replaceProject(sane, opened.path, !!opened.identity)
    const opening = ++openings.current
    // Un progetto ricevuto apre la finestra «Che cosa può fare»: un annuncio di stato nello stesso momento lo
    // zittirebbe il cambio di fuoco (NVDA) o lo coprirebbe (VoiceOver, Grillo). Allora la frase dell'apertura, con
    // l'avviso del codice nuovo, si dice una volta sola dopo, quando il fuoco è nella finestra e i lettori ne hanno
    // detto titolo e ruolo. La frase del progetto ricevuto no: è la descrizione della finestra, NVDA la legge già.
    const received = opened.origin === 'received'
    const notice = identityText(opened.identity, t)
    const sayInDialog = (text: string) => {
      let waited = 0
      const look = () => {
        if (opening !== openings.current) return
        if (!document.activeElement?.closest('[role="dialog"]') && waited < DIALOG_FOCUS_WAIT_MS) {
          waited += 50
          setTimeout(look, 50)
          return
        }
        setTimeout(() => opening === openings.current && announce(text, false), DIALOG_SPEAK_DELAY_MS)
      }
      setTimeout(look, 0)
    }
    const countWith = (folders: DocumentFolderInfo[] | null) => {
      const ctx = folders ? { ...fieldCtx, folderAuthorized: (path: string) => folders.find((f) => f.path === path)?.authorized } : fieldCtx
      return problemsWith(sane, ctx).length
    }
    /** L'annuncio di apertura, con i problemi contati sapendo (se si sa) quali cartelle sono autorizzate qui. */
    const said = (folders: DocumentFolderInfo[] | null) => {
      const count = countWith(folders)
      const openedText = [
        t(count === 1 ? 'file.opened.one' : 'file.opened.other', {
          name: sane.name,
          modules: t(sane.modules.length === 1 ? 'count.modules.one' : 'count.modules.other', { n: String(sane.modules.length) }),
          problems: String(count),
        }),
        droppedText(dropped),
      ]
        .filter(Boolean)
        .join(' ')
      if (!received) return announce([openedText, notice].filter(Boolean).join(' '))
      // Nel Registro subito, l'avviso come voce sua; a voce dopo, con la finestra.
      setLog((entries) => [...entries, openedText, ...(notice ? [notice] : [])])
      sayInDialog([openedText, notice].filter(Boolean).join(' '))
    }
    // Con cartelle collegate ai Documenti, il numero dei problemi dipende dalle autorizzazioni su questo computer:
    // le si chiede prima di contare (al più un attimo), così il numero detto è quello che resta nella barra.
    if ((sane.documents?.folders.length ?? 0) > 0 && documentsApi && typeof services?.projects?.dir === 'function') {
      const dirOf = services.projects.dir
      void (async () => {
        let folders: DocumentFolderInfo[] | null = null
        try {
          const file = projectFileOf(opened.path, await dirOf())
          if (file) {
            let timer: ReturnType<typeof setTimeout> | undefined
            const asked = documentsApi.status(file)
            const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), FOLDERS_WAIT_MS)))
            const reply = await Promise.race([asked, late]).finally(() => clearTimeout(timer))
            if (reply?.folders) folders = reply.folders
            else if (reply === null) {
              // Il processo dei documenti è lento (appena partito): si apre ora, e se le autorizzazioni cambiano il
              // conto lo si dice una volta quando arrivano, solo se nel frattempo non si è aperto altro.
              const before = countWith(null)
              said(null)
              const got = await asked.catch(() => null)
              if (!got?.folders || opening !== openings.current) return
              const now = countWith(got.folders)
              if (now !== before) announce(t(now === 1 ? 'file.problemsNow.one' : 'file.problemsNow.other', { problems: String(now) }))
              return
            }
          }
        } catch {
          // Il processo dei documenti non risponde: si conta senza, come prima.
        }
        if (folders) setDocumentFolders(folders)
        said(folders)
      })()
    } else said(null)
    // Un progetto ricevuto (scaricato, copiato): prima di eseguirlo si legge che cosa può fare.
    if (received) {
      setFocusRequest(null)
      setPowersLead(true)
      setDialog('powers')
    }
  }

  // Un progetto della cartella passato all'apertura: si carica come uno aperto con Apri.
  useEffect(() => {
    // Il file passato dalla Shell si carica una volta, all'avvio dell'editor.
    if (props.opened) loadOpened(props.opened)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- dalla pagina Progetti: la richiesta della descrizione si apre subito.
    if (props.startWith === 'describe') void openDescribe()
    // Solo all'avvio.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  /** Le impostazioni sconosciute tolte all'apertura, in parole. Vuoto se non ce n'erano. */
  const droppedText = (dropped: Dropped[]): string =>
    dropped.length === 0 ? '' : t('file.dropped', { list: dropped.map((d) => `${d.module} (${d.keys.join(', ')})`).join('; ') })

  /** Con `message` è un turno di conversazione: il messaggio va all'Ingresso e i moduli ricordano i turni precedenti. */
  /** `answers`: un caso di prova. Gli Ingressi ricevono quei testi e l'esito non viene annunciato qui. */
  /** L'esecuzione la fa il motore, in un processo a parte: qui si mostrano i suoi eventi e si risponde alle sue domande. */
  const doRun = async (
    message?: string,
    mode: { step?: boolean; resume?: boolean; from?: string; answers?: Record<string, string> } = {},
  ): Promise<RunReport> => {
    const none = (text: string): RunReport => {
      announce(text, false)
      return { outcome: 'none', outputs: [] }
    }
    const plainRun = message === undefined && !mode.answers
    const say = (role: ChatLine['role'], text: string) => {
      if (message !== undefined) setChatLines((lines) => [...lines, { role, text }])
    }
    if (!services) return none(t('run.unavailable'))
    if (runRef.current) return none(t('run.already'))
    if (project.modules.length === 0) return none(t('run.empty'))
    if (problems.length > 0) {
      return none(problems.length === 1 ? t('run.problems.one') : t('run.problems.other', { n: String(problems.length) }))
    }
    const snapshot = project
    const moduleOf = (id?: string) => snapshot.modules.find((m) => m.id === id)
    const session: RunSession = { controller: new AbortController(), runId: null, resolveInput: null, resolveReview: null, resolveStep: null }
    session.stop = () => {
      session.controller.abort()
      if (session.runId) services.stopRun(session.runId)
    }
    runRef.current = session
    let turn = 0
    const follow = followRun({
      t,
      lang,
      project: snapshot,
      profiles,
      chat: message !== undefined,
      speakStream: settings.speakStream && !mode.answers && message === undefined,
      portLabel,
      announce,
      conclude: (text, urgent = false) => (mode.answers ? setLog((entries) => [...entries, text]) : announce(text, true, urgent)),
      say,
      signal,
      setSteps,
      setResult,
      hint: () => {
        if (plainRun) setSteps((list) => [...list, { name: t('resume.title'), state: 'note', received: [], produced: '', note: t('resume.hint') }])
      },
    })
    /** Una domanda del motore alla persona: la finestra giusta, e la risposta torna al motore. */
    const ask = (asked: UiRunAsk) => {
      const answer = (value: AskAnswer) => services.answerRun(asked.runId, asked.askId, value)
      if (asked.kind === 'input') {
        const { moduleId, question } = asked.payload
        session.resolveInput = (value) => {
          session.resolveInput = null
          setInputRequest(null)
          // Ricordato per proporlo quando si crea un caso di prova.
          if (value !== null) setLastAnswers((answers) => ({ ...answers, [moduleId]: value }))
          answer(value)
        }
        setInputRequest({ moduleId, question })
      } else if (asked.kind === 'review') {
        const { moduleId, request } = asked.payload
        const name = [moduleOf(moduleId)?.name ?? moduleId, request.via].filter(Boolean).join(' › ')
        // Ogni richiesta ha la sua finestra: quella di prima non deve lasciare il suo testo alla successiva.
        const shown = { ...request, moduleId, name, turn: ++turn, message: request.message || t('review.default') }
        if (request.notify) services.notify(t('review.notify', { name }), shown.message)
        session.resolveReview = (verdict) => {
          session.resolveReview = null
          setReview(null)
          if (verdict) {
            const edited = verdict.approved && request.allowEdit && verdict.text !== request.text
            announce(t(!verdict.approved ? 'review.rejected' : edited ? 'review.edited' : 'review.approved', { name }))
          }
          answer(verdict)
        }
        setReview(shown)
      } else if (asked.kind === 'unknown-effect') {
        session.resolveUnknown = (choice) => {
          session.resolveUnknown = null
          setUnknownAsk(null)
          answer(choice)
        }
        setUnknownAsk({ ...asked.payload, turn: ++turn })
      } else {
        const { moduleId, received } = asked.payload
        session.resolveStep = (go) => {
          session.resolveStep = null
          setStepAsk(null)
          answer(go)
        }
        setStepAsk({ moduleId, received, turn: ++turn })
      }
    }

    // Il processo principale registra il progetto: senza, rifiuta ogni strumento. Per un progetto ricevuto
    // chiede prima conferma con una finestra di sistema, che mostra che cosa il progetto può fare.
    const ended = await services.startRun(
      {
        project: snapshot,
        path: file.path,
        kind: message !== undefined ? 'chat' : mode.answers ? 'case' : 'manual',
        mode: { step: mode.step === true, resume: mode.resume === true, ...(mode.from ? { from: mode.from } : {}) },
        ...(mode.answers ? { answers: mode.answers } : {}),
        ...(message !== undefined ? { message, conversationId: chatConversation.current } : {}),
        lang,
      },
      {
        started: (runId, kept) => {
          session.runId = runId
          // Fermata mentre partiva: il motore lo sa subito.
          if (session.controller.signal.aborted) services.stopRun(runId)
          follow.kept(kept.length)
          setRunning(true)
          setResult('')
          setSteps([])
          signal({ type: 'start' })
          if (plainRun) announce(t(mode.step ? 'step.started' : 'run.started'))
        },
        event: follow.handle,
        ask,
      },
    )
    runRef.current = null
    setRunning(false)
    setInputRequest(null)
    setReview(null)
    setStepAsk(null)
    setUnknownAsk(null)
    if (!ended.ok) {
      // Ripartire dal primo modulo vuol dire rifare tutto: non è un errore.
      if (ended.code === 'nothing-to-resume') return none(t('resume.none'))
      const text = t(
        ended.code === 'no-consent'
          ? 'run.noConsent'
          : ended.code === 'engine-stopped'
            ? 'run.engineStopped'
            : ended.code === 'busy'
              ? 'run.already'
              : 'run.invalid',
      )
      say('note', text)
      return none(text)
    }
    if (ended.code) follow.lost()
    return follow.report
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
    chatConversation.current = newConversation()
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
    session.stop?.()
    session.controller.abort()
    session.resolveInput?.(null)
    session.resolveReview?.(null)
    session.resolveStep?.(false)
    session.resolveUnknown?.('stop')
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
    // Il nome della zona lo dice lo screen reader entrando nella regione; non è una notizia, e non va nella cronologia.
    target.focus()
  }

  const needsSelection = (kind: DialogKind) => () => {
    if (selected) setDialog(kind)
    else announce(t('announce.noSelection'), false)
  }

  // Le prove dell'editor danno servizi finti senza automazioni: qui si controlla che ci siano davvero.
  const automationServices = typeof services?.automations?.onPendingCount === 'function' ? services.automations : undefined
  const { actions: automationActions, form: automationForm } = useEditorAutomations({
    automations: automationServices,
    t,
    lang,
    settings,
    project,
    path: file.path,
    announce,
    approvalsKeys: shortcutText('approvals', lang, isMac, settings.shortcuts),
    localProfile: fieldCtx.localProfile,
  })
  const actions: Record<CommandId, () => void> = {
    ...automationActions,
    projects: () => void leaveToProjects(),
    welcome: () => void leaveToProjects('welcome'),
    new: () => void (props.onProjects ? leaveToProjects('new') : doNew()),
    describe: () => void openDescribe(),
    template: () => setDialog('template'),
    open: () => void doOpen(),
    recent: () => void doRecent(),
    save: () => void doSave(false),
    saveAs: () => void doSaveCopy(),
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
    dialog !== null || inputRequest !== null || review !== null || stepAsk !== null || unknownAsk !== null || caseStep !== null || describeWith !== null || serviceStep !== null || mcpStep !== null || documentsDialog || memoryDialog
  // Le scorciatoie leggono sempre i valori dell'ultimo disegno.
  useLayoutEffect(() => {
    live.current = { actions, saveAndClose, busy, overrides }
  })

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
  // Sistemato l'ultimo problema, se ne vanno la zona Problemi, i problemi in cima alle Proprietà e il
  // pulsante della barra di stato. Se il fuoco era su uno di loro, va alle Proprietà e non si perde.
  const hasProblems = problems.length > 0
  const onProblem = useRef(false)
  useEffect(() => {
    const track = (event: FocusEvent) => {
      onProblem.current = event.target instanceof Element && !!event.target.closest('[data-zone="problems"], .module-problems, .status-problems')
    }
    document.addEventListener('focusin', track)
    return () => document.removeEventListener('focusin', track)
  }, [])
  useLayoutEffect(() => {
    if (hasProblems || !onProblem.current) return
    if (document.activeElement && document.activeElement !== document.body) return
    onProblem.current = false
    zoneRefs.current.properties?.focus()
  }, [hasProblems])
  useEffect(() => {
    // Con una richiesta di fuoco in corso (il modulo appena aggiunto) il posto è già deciso: qui non si tocca.
    if (busy || focusRequest || (document.activeElement && document.activeElement !== document.body)) return
    const target = lastFocus.current?.isConnected
      ? lastFocus.current
      : (zoneRefs.current.structure?.querySelector<HTMLElement>('[tabindex="0"]') ??
        zoneRefs.current.library?.querySelector<HTMLElement>('[tabindex="0"]'))
    target?.focus()
  }, [busy, focusRequest])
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
  const view = (node: OutlineNode) => nodeView(node, { t, lang, project, problems, nameOf, defOf })

  /** Porta a un modulo, o a un suo campo; un campo in più chiuso viene aperto. */
  const goTo = (request: { moduleId: string; fieldId?: string }) => {
    const module = project.modules.find((m) => m.id === request.moduleId)
    const field = module && defOf(module.id)?.fields.find((f) => f.id === request.fieldId)
    if (field?.advanced) setMoreOpen((now) => new Map(now).set(request.moduleId, true))
    // Il campo sta in un'altra scheda: si apre quella. Un modulo senza schede non tocca la scheda scelta per gli altri.
    if (field && module && defOf(module.id)?.mainTab) setPropertiesTab(field.tab ?? 'main')
    setFocusRequest(request)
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

  const renderDialog = (): ReactNode => {
    if (describeWith) return describeDialog({ t, describeWith, setDescribeWith, doDescribe })
    if (caseStep && !stepAsk && !review && !inputRequest && !unknownAsk) {
      const shown = casesFlow(caseStep, {
        t,
        common,
        project,
        cases,
        caseResults,
        lastAnswers,
        setCaseStep,
        setCases,
        setCaseResults,
        runCases,
        announce,
      })
      if (shown !== undefined) return shown
    }
    // Poi le domande di un'esecuzione in corso.
    const asked = runDialog({ t, lang, project, stepAsk, review, inputRequest, unknownAsk, session: () => runRef.current, nameOf, setInputRequest })
    if (asked !== undefined) return asked
    if (serviceStep) {
      return servicesFlow(serviceStep, { t, lang, common, profiles, setServiceStep, saveService, removeService, testService })
    }
    if (mcpStep) {
      return serversFlow(mcpStep, { t, common, services, projectId: project.id, mcpServers, setMcpStep, putServer, saveServer, removeServer, testServer, announce })
    }
    if (automationForm) return automationForm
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
    if (dialog === 'settings') {
      return settingsDialog({
        t,
        settings,
        systemLang: props.lang,
        close,
        changeSettings,
        announce,
        automations: automationServices ? { services: automationServices } : undefined,
        projects: typeof services?.projects?.dir === 'function' ? services.projects : undefined,
        // Come il comando del menu: le Impostazioni si chiudono e si aprono i servizi.
        onServices: () => {
          close()
          setServiceStep({ step: 'list' })
        },
      })
    }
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
          keysOf={(command) => shortcutText(command, lang, isMac, overrides)}
          onCommand={(command: BarCommand) => actions[command]()}
        />
        <p className="visually-hidden zones-hint">{t('zones.hint', { palette: shortcutText('palette', lang, isMac, overrides) })}</p>
        <div className={['zones', showDiagram ? '' : 'no-diagram', problems.length > 0 ? 'has-problems' : '', documentsApi ? 'has-documents' : '', memoryApi ? 'has-memory' : ''].filter(Boolean).join(' ')}>
          <ZoneSection zone="library" t={t} register={registerZone} current={currentZone === 'library'}>
            <Library lang={lang} t={t} onAdd={add} />
          </ZoneSection>
          <ZoneSection zone="structure" t={t} register={registerZone} current={currentZone === 'structure'}>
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
                view={view}
                pathName={(port) => t('structure.viaPath', { port })}
                onEnter={() => {
                  // Invio porta al primo campo del modulo; se non ne ha, alla zona Proprietà.
                  const zone = zoneRefs.current.properties
                  const field = zone?.querySelector<HTMLElement>('input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled])')
                  ;(field ?? zone)?.focus()
                }}
              />
            )}
          </ZoneSection>
          {documentsApi && (
            <ZoneSection zone="documents" t={t} register={registerZone} current={currentZone === 'documents'}>
              <Documents
                t={t}
                api={documentsApi}
                projectFile={projectFile}
                // Prima di cambiare il file del progetto si salvano le modifiche: un salvataggio dopo lo riscriverebbe.
                beforeChange={async () => (dirty ? doSave(false) : true)}
                afterChange={reloadDocuments}
                onFolders={setDocumentFolders}
                onDialog={setDocumentsDialog}
              />
            </ZoneSection>
          )}
          {memoryApi && (
            <ZoneSection zone="memory" t={t} register={registerZone} current={currentZone === 'memory'}>
              <Memory
                t={t}
                lang={lang}
                api={memoryApi}
                projectFile={projectFile}
                users={notebookUsers}
                used={usedNotebooks}
                onRename={renameNotebook}
                onNotebooks={setNotebookNames}
                onDialog={setMemoryDialog}
                running={running}
              />
            </ZoneSection>
          )}
          <ZoneSection zone="properties" t={t} register={registerZone} current={currentZone === 'properties'}>
            {selected && selectedDef ? (
              <Properties
                key={selected.id}
                lang={lang}
                t={t}
                title={t('properties.title', { name: selected.name })}
                def={selectedDef}
                name={selected.name}
                signs={signsOf(selected, fieldCtx)}
                problems={problems
                  .filter((p) => p.moduleId === selected.id)
                  .map((p) => ({ text: problemText(p), fieldId: p.fieldId }))}
                onProblem={(fieldId) => goTo({ moduleId: selected.id, fieldId })}
                fieldCtx={fieldCtx}
                tab={propertiesTab}
                onTab={setPropertiesTab}
                announce={(text) => announce(text, false)}
                onAddServer={() => (services ? setMcpStep({ step: 'list' }) : announce(t('run.unavailable'), false))}
                moreOpen={moreOpen.get(selected.id) ?? settings.mode === 'advanced'}
                onMore={() =>
                  setMoreOpen((now) => new Map(now).set(selected.id, !(now.get(selected.id) ?? settings.mode === 'advanced')))
                }
                config={selected.config}
                choices={(field) =>
                  field.source === 'profiles'
                    ? profiles.map((p) => ({ value: p.id, label: p.name }))
                    : field.source === 'models'
                      ? (field.profileField === 'backupProfile' ? backupModels : models).list.map((m) => ({ value: m, label: m }))
                      : field.source === 'notebooks'
                        ? notebookNames.map((name) => ({ value: name, label: name }))
                        : field.options?.map((o) => ({ value: o.value, label: o.label[lang] }))
                }
                note={(field) => (field.source === 'models' ? (field.profileField === 'backupProfile' ? backupModels : models).note : '')}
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
                        // Le cartelle dei Documenti di un incluso non si portano (sanitizeProject): lo si dice.
                        (loaded.project.documents?.folders.length ?? 0) > 0 ? t('sub.embedded.noFolders') : '',
                        droppedText(dropped),
                        identityText(opened.identity, t, { name: selected.name, kind: selected.type === 'loop' ? 'loop' : 'subagent' }),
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
          {/* La zona Problemi c'è solo quando c'è qualcosa da sistemare: altrimenti lo dice la barra di stato. */}
          {problems.length > 0 && (
            <ZoneSection zone="problems" t={t} register={registerZone} current={currentZone === 'problems'}>
              <Problems t={t} problems={problems} text={problemText} onGo={goTo} />
            </ZoneSection>
          )}
          <ZoneSection zone="log" t={t} register={registerZone} current={currentZone === 'log'}>
            <LogZone t={t} lang={lang} verbosity={settings.verbosity} result={result} steps={steps} log={log} />
          </ZoneSection>
          {showDiagram && (
            <ZoneSection zone="diagram" t={t} register={registerZone} wide current={currentZone === 'diagram'}>
              {settings.ui === 'visual' ? (
                <Telaino
                  project={project}
                  lang={lang}
                  t={t}
                  selectedId={selected?.id}
                  troubled={new Set(problems.map((p) => p.moduleId))}
                  onSelect={(id) => setFocusRequest({ moduleId: id })}
                  run={{ ...runView, waiting: !!(inputRequest || review || stepAsk || unknownAsk) }}
                  motion={motion}
                  caption={diagramDescription(project, t, undefined, { lang, detailed: settings.verbosity === 'detailed' })}
                />
              ) : (
                <Diagram
                  project={project}
                  lang={lang}
                  t={t}
                  selectedId={selected?.id}
                  troubled={new Set(problems.map((p) => p.moduleId))}
                  onSelect={(id) => setFocusRequest({ moduleId: id })}
                  detailed={settings.verbosity === 'detailed'}
                />
              )}
            </ZoneSection>
          )}
        </div>
        <StatusBar
          t={t}
          run={inputRequest || review || stepAsk || unknownAsk ? 'waiting' : runView.status}
          problems={problems.length}
          ui={settings.ui}
          onProblems={() => problems[0]?.moduleId && goTo({ moduleId: problems[0].moduleId, fieldId: problems[0].fieldId })}
          onCommand={(command: StatusCommand) => actions[command]()}
        />
      </main>
      {/* Le finestre si costruiscono con funzioni che ricevono i gestori: i ref si leggono solo dentro i gestori,
          quando la persona risponde o sceglie, mai durante il disegno. La regola non lo può sapere. */}
      {/* eslint-disable-next-line react-hooks/refs -- vedi sopra */}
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
