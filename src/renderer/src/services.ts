// Ciò che l'interfaccia può chiedere al sistema. Nell'app lo fornisce il preload;
// nelle prove automatiche lo sostituisce un finto.
import type { ModelCall, RunEvent } from '../../shared/engine'
import type { DiscoverResult, McpPolicy, McpServerInfo, SaveMcpInput, SaveMcpResult } from '../../shared/mcp'
import type { ChatResult } from '../../shared/openai'
import type { Origin } from '../../shared/policy'
import type { AskAnswer, memoryRow, UiRunAsk, UiRunEnded, UiRunEvent, UiStartRequest } from '../../shared/protocol'
import { DEFAULT_SETTINGS, mergeSettings, type Settings } from '../../shared/settings'
import type { AutomationServices } from './automations/api'
import type { IdentityNotice, ProjectsApi } from '../../shared/project-files'
import type { indexStatus } from '../../shared/documents-protocol'
import type { z } from 'zod'
import { automationServices, type AutomationBridge } from './automations/bridge'

export type ModelsResult =
  | { ok: true; models: string[] }
  | { ok: false; code: string; message: string; status?: number }

/** Un servizio AI come lo vede l'interfaccia: la chiave non c'è mai, solo se esiste. */
export interface ProfileInfo {
  id: string
  name: string
  baseUrl: string
  local: boolean
  hasKey: boolean
  builtin: boolean
}

export type SaveProfileResult = { ok: true; profile: ProfileInfo } | { ok: false; code: string }

export interface OpenedFile {
  path: string
  text: string | null
  missing?: boolean
  /** Da dove viene il file: salvato da Arnia su questo computer, oppure ricevuto (scaricato, copiato). */
  origin?: Origin
  /** Il file aveva il codice di un altro progetto (o lo avevano suoi Sotto-agenti): nel testo ci sono già quelli nuovi. */
  identity?: IdentityNotice
}

/**
 * Come si è conclusa la richiesta di un'esecuzione. Senza `ok` non è partita: `no-consent` (la persona non ha
 * confermato un progetto ricevuto), `invalid`, `busy`, `nothing-to-resume`, `engine-stopped`, `failed`.
 * Con `ok` è partita e finita: `code` dice perché è finita senza un evento finale (per esempio `engine-stopped`).
 */
export type RunResult = { ok: true; outcome: 'done' | 'stopped' | 'error'; code?: string } | { ok: false; code: string }

/** Ciò che l'interfaccia vede di un'esecuzione nel motore: la partenza, gli eventi, le domande alla persona. */
export interface RunWatcher {
  /** L'esecuzione è partita: `kept` sono i moduli tenuti dall'esecuzione precedente. Arriva prima di ogni evento. */
  started(runId: string, kept: string[]): void
  event(event: RunEvent): void
  ask(ask: UiRunAsk): void
}

export interface Draft {
  path: string | null
  text: string
}

/**
 * Lo stato dell'archivio dei Documenti di un progetto, come lo manda il processo dei documenti. `vectors`, se c'è,
 * dice come cerca per significato: 'memoria' più lenta, 'assenti' solo per parole.
 */
export type DocumentsIndexStatus = z.infer<typeof indexStatus>
/** Una cartella collegata, con l'autorizzazione su questo computer. */
export interface DocumentFolderInfo {
  path: string
  recursive: boolean
  authorized: boolean
}
export type DocumentsFailure = { ok: false; message: string }
export interface SkippedDocument {
  name: string
  reason: string
  folder?: string | null
  /** Letto solo in parte (oltre il limite dell'OCR, o senza la lingua per l'OCR): è pronto, ma non tutto. */
  partial?: true
}
/** Lo stato chiesto: anche quando il processo non risponde arrivano cartelle e caricati, per mostrare le fonti. */
export type DocumentsStatusReply =
  | { ok: true; status: DocumentsIndexStatus; folders: DocumentFolderInfo[]; uploads: string[] }
  | (DocumentsFailure & { folders?: DocumentFolderInfo[]; uploads?: string[] })

/**
 * La sezione Documenti di un progetto (window.arnia.documents). Il progetto si indica con il nome del suo file nella
 * cartella dei progetti. Gli errori arrivano già come frasi nella lingua dell'app.
 */
export interface DocumentsApi {
  status(projectFile: string): Promise<DocumentsStatusReply>
  /** I non letti, con la cartella collegata da cui vengono (null: tra i file caricati). */
  skipped(projectFile: string): Promise<{ ok: true; skipped: SkippedDocument[] } | DocumentsFailure>
  /** Finestra di sistema; `added` null se la persona rinuncia. Scrive la cartella nel file del progetto. */
  addFolder(projectFile: string): Promise<{ ok: true; added: string | null } | DocumentsFailure>
  /**
   * Autorizza su questo computer una cartella già collegata: la finestra di sistema si apre su quella cartella, e
   * vale solo se la persona sceglie proprio lei. `authorized` false se la persona annulla. Il progetto non cambia.
   */
  authorize(projectFile: string, path: string): Promise<{ ok: true; authorized: boolean } | DocumentsFailure>
  /** Toglie il collegamento (mai i file) dal file del progetto. */
  removeFolder(projectFile: string, path: string): Promise<{ ok: true } | DocumentsFailure>
  upload(projectFile: string): Promise<{ ok: true; added: string[]; refused: { name: string; reason: string }[] } | DocumentsFailure>
  /** Cancella la copia nei dati di Arnia; l'originale non si tocca. */
  removeUpload(projectFile: string, name: string): Promise<{ ok: true } | DocumentsFailure>
  pause(projectFile: string): Promise<{ ok: true } | DocumentsFailure>
  resume(projectFile: string): Promise<{ ok: true } | DocumentsFailure>
  rebuild(projectFile: string): Promise<{ ok: true } | DocumentsFailure>
  /** Gli aggiornamenti dello stato, con il file del progetto a cui si riferiscono. */
  onStatus(handler: (projectFile: string, status: DocumentsIndexStatus) => void): () => void
}

/** Un ricordo, come lo manda l'archivio del motore. */
export type MemoryEntry = z.infer<typeof memoryRow>
/** Un quaderno di un progetto: quanti ricordi ha e quanti sono di prova. */
export interface NotebookInfo {
  notebook: string
  count: number
  tests: number
}
/**
 * Una risposta sbagliata dei canali memory:*: `no-project` (con la frase in `message`), `memory-bad-notebook`,
 * `memory-bad-text`, `memory-not-found`, `engine-unavailable`. Le frasi degli altri codici le ha l'interfaccia.
 */
export type MemoryFailure = { ok: false; code: string; message?: string }
/** Il punto da cui riprende l'elenco dei ricordi: `next` della pagina precedente. */
export type MemoryCursor = { at: number; id: string }

/**
 * La sezione Memoria di un progetto (window.arnia.memory): quaderni e ricordi. Il progetto si indica con il nome del
 * suo file nella cartella dei progetti, come per i Documenti. I nomi dei quaderni arrivano già normalizzati.
 */
export interface MemoryApi {
  notebooks(projectFile: string): Promise<{ ok: true; items: NotebookInfo[] } | MemoryFailure>
  /** Una pagina da 100, dal più recente; `next` null se non ce ne sono altri. */
  list(projectFile: string, notebook: string, before?: MemoryCursor | null): Promise<{ ok: true; items: MemoryEntry[]; next: MemoryCursor | null } | MemoryFailure>
  get(projectFile: string, memoryId: string): Promise<{ ok: true; memory: MemoryEntry } | MemoryFailure>
  /** Un ricordo scritto a mano: mai di prova. Il testo oltre il limite si taglia. */
  add(projectFile: string, notebook: string, text: string): Promise<{ ok: true; memory: MemoryEntry } | MemoryFailure>
  update(projectFile: string, memoryId: string, text: string): Promise<{ ok: true; memory: MemoryEntry } | MemoryFailure>
  delete(projectFile: string, memoryId: string): Promise<{ ok: true } | MemoryFailure>
  /** La stessa ricerca del modulo Ricordi, con anche i ricordi di prova: le righe dal più pertinente. */
  search(projectFile: string, notebook: string, question: string, limit?: number): Promise<{ ok: true; items: MemoryEntry[] } | MemoryFailure>
  createNotebook(projectFile: string, notebook: string): Promise<{ ok: true; created: boolean } | MemoryFailure>
  deleteTests(projectFile: string, notebook: string): Promise<{ ok: true; removed: number } | MemoryFailure>
  /** `moved`: quanti ricordi hanno il nome nuovo. Se il quaderno nuovo c'è già, i ricordi si uniscono. */
  renameNotebook(projectFile: string, from: string, to: string): Promise<{ ok: true; moved: number } | MemoryFailure>
  deleteNotebook(projectFile: string, notebook: string): Promise<{ ok: true; removed: number } | MemoryFailure>
}

export interface LlmFailure {
  code: string
  message: string
  status?: number
}

export interface Services {
  /** La cartella dei progetti. Assente nelle prove che non la usano. */
  projects?: ProjectsApi
  /** Se sul computer è acceso uno screen reader: null se il sistema non lo dice. */
  screenReader?(): Promise<boolean | null>
  /** Solo nelle prove: 'editor' fa partire sempre dall'editor, saltando benvenuto e progetti. */
  forcedStart?(): Promise<'editor' | null>
  /** null se la persona ha rinunciato; text null se il file è troppo grande. */
  openProject(): Promise<OpenedFile | null>
  /** I percorsi degli ultimi progetti, dal più recente. */
  recentProjects(): Promise<string[]>
  /** `missing` se il file non esiste più. */
  openRecent(path: string): Promise<OpenedFile | null>
  /** Con path null chiede dove salvare. Restituisce il percorso, o null se la persona ha rinunciato. */
  saveProject(path: string | null, text: string, suggestedName: string): Promise<string | null>
  confirmDiscard(projectName: string): Promise<'save' | 'discard' | 'cancel'>
  /** Il nome del progetto se ha modifiche non salvate, altrimenti null. */
  setDirty(projectName: string | null): void
  closeWindow(): void
  onMenuCommand(handler: (id: string) => void): () => void
  /** Il progetto con modifiche non salvate rimasto da un arresto anomalo, se c'è. */
  getDraft(): Promise<Draft | null>
  /** null toglie la bozza. */
  setDraft(draft: Draft | null): void
  getSettings(): Promise<Settings>
  setSettings(patch: Partial<Settings>): Promise<Settings>
  /** Le impostazioni cambiate in un'altra finestra, intere e già salvate. Manca nelle prove che non lo usano. */
  onSettingsChanged?(handler: (settings: Settings) => void): () => void
  listProfiles(): Promise<ProfileInfo[]>
  /** Senza id crea un servizio; con id ne cambia nome, indirizzo o chiave. */
  saveProfile(input: { id?: string; name?: string; baseUrl?: string; key?: string }): Promise<SaveProfileResult>
  removeProfile(id: string): Promise<void>
  listModels(profile: string): Promise<ModelsResult>
  /** Rifiuta con un LlmFailure. */
  chat(call: ModelCall, onDelta: (text: string) => void, signal: AbortSignal): Promise<ChatResult>
  /**
   * Fa scegliere una cartella di lavoro con la finestra di sistema e la autorizza per quel progetto soltanto.
   * null se la persona rinuncia.
   */
  chooseFolder(projectId: string): Promise<string | null>
  /** Fa scegliere un file di progetto da includere in un altro e ne restituisce il testo, senza aprirlo. */
  readProjectFile(): Promise<OpenedFile | null>
  /**
   * Esegue un progetto nel motore, a mano, come turno di conversazione o come caso di prova. Il processo principale
   * registra il progetto (per un progetto ricevuto chiede prima conferma con una finestra di sistema) e lo passa
   * al motore; l'interfaccia ne vede solo gli eventi. Si risolve alla fine dell'esecuzione.
   */
  startRun(request: UiStartRequest, view: RunWatcher): Promise<RunResult>
  /** La risposta della persona a una domanda dell'esecuzione: testo, verdetto, passo per passo. Mai un permesso. */
  answerRun(runId: string, askId: string, answer: AskAnswer): void
  stopRun(runId: string): void
  /**
   * I server MCP configurati su questo computer, con gli strumenti letti l'ultima volta.
   * Con il codice di un progetto, le scelte "Consenti sempre" sono quelle di quel progetto.
   */
  listServers(projectId?: string): Promise<McpServerInfo[]>
  saveServer(input: SaveMcpInput): Promise<SaveMcpResult>
  removeServer(id: string): Promise<void>
  /** Si collega al server e ne legge gli strumenti. Con `fresh` chiude prima il collegamento aperto. */
  discoverServer(id: string, fresh: boolean, projectId?: string): Promise<DiscoverResult>
  /** Un server letto dal motore durante un'esecuzione, con le scelte di quel progetto. Manca nelle prove che non lo usano. */
  onServerSeen?(handler: (projectId: string, server: McpServerInfo) => void): () => void
  /**
   * "Consenti sempre" vale solo per il progetto indicato, e il processo principale chiede conferma con una finestra di sistema.
   * null se nulla è cambiato (la persona ha rifiutato, o manca il progetto).
   */
  setToolPolicy(id: string, tool: string, policy: McpPolicy, projectId?: string): Promise<McpServerInfo | null>
  /** Se la finestra non è in primo piano, mostra una notifica di sistema: il progetto aspetta la persona. */
  notify(title: string, body: string): void
  /** Le automazioni: il pannello, la cronologia, la coda. Manca nelle prove che non le usano. */
  automations?: AutomationServices
  /** I Documenti dei progetti. Manca nelle prove che non li usano: allora la sezione non c'è. */
  documents?: DocumentsApi
  /** La Memoria dei progetti. Manca nelle prove che non la usano: allora la sezione non c'è. */
  memory?: MemoryApi
}

export interface ToolFailure {
  /**
   * 'folder-not-approved': la cartella non è stata scelta per questo progetto. 'refused': la persona ha rifiutato
   * nella finestra di sistema. 'not-allowed' e 'outside-limits': il modulo o i limiti del progetto non lo consentono.
   * 'unknown-run', 'bad-request', 'unknown-module': errori di programma.
   */
  code: string
  message: string
}

interface Bridge extends Omit<Services, 'chat' | 'startRun' | 'onSettingsChanged' | 'onServerSeen' | 'documents'> {
  documents?: Omit<DocumentsApi, 'onStatus'> & { onStatus(handler: (message: unknown) => void): () => void }
  onServerSeen?(handler: (message: unknown) => void): () => void
  onSettingsChanged?(handler: (message: unknown) => void): () => void
  chat(
    request: ModelCall & { requestId: string },
    onDelta: (text: string) => void,
  ): Promise<({ ok: true } & ChatResult) | ({ ok: false } & LlmFailure)>
  abortChat(requestId: string): void
  startRun(request: UiStartRequest): Promise<{ ok: true; runId: string; kept: string[] } | { ok: false; code: string }>
  onRunEvent(handler: (message: UiRunEvent) => void): () => void
  onRunAsk(handler: (message: UiRunAsk) => void): () => void
  onRunEnded(handler: (message: UiRunEnded) => void): () => void
}

/**
 * Gli eventi del motore per esecuzione. Possono arrivare prima della risposta a startRun: finché un avvio è in
 * corso, quelli di un'esecuzione ancora sconosciuta si tengono da parte e si consegnano appena si sa di chi sono.
 */
type Delivery = { kind: 'event'; message: UiRunEvent } | { kind: 'ask'; message: UiRunAsk } | { kind: 'ended'; message: UiRunEnded }
const MAX_HELD = 10_000

function runRouter(bridge: Bridge) {
  const views = new Map<string, { view: RunWatcher; finish: (result: RunResult) => void }>()
  const held = new Map<string, Delivery[]>()
  let starting = 0
  const deliver = (runId: string, delivery: Delivery) => {
    const live = views.get(runId)
    if (!live) {
      if (starting === 0) return
      const list = held.get(runId) ?? []
      if (list.length < MAX_HELD) list.push(delivery)
      held.set(runId, list)
      return
    }
    if (delivery.kind === 'event') live.view.event(delivery.message.event)
    else if (delivery.kind === 'ask') live.view.ask(delivery.message)
    else {
      views.delete(runId)
      const { outcome, code } = delivery.message
      live.finish(code ? { ok: true, outcome, code } : { ok: true, outcome })
    }
  }
  bridge.onRunEvent((message) => deliver(message.runId, { kind: 'event', message }))
  bridge.onRunAsk((message) => deliver(message.runId, { kind: 'ask', message }))
  bridge.onRunEnded((message) => deliver(message.runId, { kind: 'ended', message }))

  return async (request: UiStartRequest, view: RunWatcher): Promise<RunResult> => {
    starting++
    let begun: Awaited<ReturnType<Bridge['startRun']>>
    try {
      begun = await bridge.startRun(request)
    } catch {
      begun = { ok: false, code: 'failed' }
    } finally {
      starting--
    }
    if (!begun.ok) return { ok: false, code: begun.code }
    const { runId } = begun
    return new Promise<RunResult>((resolve) => {
      views.set(runId, { view, finish: resolve })
      view.started(runId, begun.kept)
      const waiting = held.get(runId) ?? []
      held.delete(runId)
      for (const delivery of waiting) deliver(runId, delivery)
      if (starting === 0) held.clear()
    })
  }
}

let counter = 0

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** `{ projectId, server }` dal principale, solo se ha la forma giusta: un server senza codice o senza strumenti non passa. */
export function serverSeenOf(message: unknown): { projectId: string; server: McpServerInfo } | null {
  if (!isRecord(message) || typeof message.projectId !== 'string' || !isRecord(message.server)) return null
  const server = message.server
  if (typeof server.id !== 'string' || typeof server.name !== 'string' || !Array.isArray(server.tools)) return null
  if (!server.tools.every((tool) => isRecord(tool) && typeof tool.name === 'string')) return null
  return { projectId: message.projectId, server: server as unknown as McpServerInfo }
}

const COUNTS = ['ready', 'reading', 'skipped', 'total'] as const
const FLAGS = ['paused', 'needsVectors', 'truncated', 'ocrUnavailable'] as const

/** Un evento `documents:status` valido, o null: un messaggio storto non cambia la sezione. */
export function documentsStatusOf(message: unknown): { projectFile: string; status: DocumentsIndexStatus } | null {
  if (!isRecord(message) || typeof message.projectFile !== 'string' || !isRecord(message.status)) return null
  const status = message.status
  if (!COUNTS.every((k) => Number.isInteger(status[k]) && (status[k] as number) >= 0)) return null
  if (!FLAGS.every((k) => typeof status[k] === 'boolean')) return null
  if (status.current !== null && typeof status.current !== 'string') return null
  if (status.vectors !== undefined && !['sqlite-vec', 'memoria', 'assenti'].includes(status.vectors as string)) return null
  return { projectFile: message.projectFile, status: status as unknown as DocumentsIndexStatus }
}

export function bridgeServices(): Services | null {
  const bridge = (globalThis as { arnia?: Bridge }).arnia
  if (!bridge?.chat) return null
  return {
    projects: bridge.projects,
    screenReader: () => bridge.screenReader?.() ?? Promise.resolve(null),
    forcedStart: () => bridge.forcedStart?.() ?? Promise.resolve(null),
    openProject: () => bridge.openProject(),
    recentProjects: () => bridge.recentProjects(),
    openRecent: (path) => bridge.openRecent(path),
    saveProject: (path, text, name) => bridge.saveProject(path, text, name),
    confirmDiscard: (name) => bridge.confirmDiscard(name),
    setDirty: (name) => bridge.setDirty(name),
    closeWindow: () => bridge.closeWindow(),
    onMenuCommand: (handler) => bridge.onMenuCommand(handler),
    getDraft: () => bridge.getDraft(),
    setDraft: (draft) => bridge.setDraft(draft),
    getSettings: () => bridge.getSettings(),
    setSettings: (patch) => bridge.setSettings(patch),
    // Si fida solo di ciò che mergeSettings riconosce: un messaggio storto non cambia niente.
    ...(typeof bridge.onSettingsChanged === 'function'
      ? {
          onSettingsChanged: (handler: (settings: Settings) => void) =>
            bridge.onSettingsChanged!((message) => {
              if (typeof message === 'object' && message !== null) handler(mergeSettings(DEFAULT_SETTINGS, message))
            }),
        }
      : {}),
    listProfiles: () => bridge.listProfiles(),
    saveProfile: (input) => bridge.saveProfile(input),
    removeProfile: (id) => bridge.removeProfile(id),
    listModels: (profile) => bridge.listModels(profile),
    chat: async (call, onDelta, signal) => {
      const requestId = `r${Date.now()}-${++counter}`
      const abort = () => bridge.abortChat(requestId)
      signal.addEventListener('abort', abort)
      try {
        const result = await bridge.chat({ ...call, requestId }, onDelta)
        if (!result.ok) throw { code: result.code, message: result.message, status: result.status } satisfies LlmFailure
        return { text: result.text, usage: result.usage, toolCalls: result.toolCalls }
      } finally {
        signal.removeEventListener('abort', abort)
      }
    },
    chooseFolder: (projectId) => bridge.chooseFolder(projectId),
    readProjectFile: () => bridge.readProjectFile(),
    startRun: runRouter(bridge),
    answerRun: (runId, askId, answer) => bridge.answerRun(runId, askId, answer),
    stopRun: (runId) => bridge.stopRun(runId),
    listServers: (projectId) => bridge.listServers(projectId),
    saveServer: (input) => bridge.saveServer(input),
    removeServer: (id) => bridge.removeServer(id),
    discoverServer: (id, fresh, projectId) => bridge.discoverServer(id, fresh, projectId),
    ...(typeof bridge.onServerSeen === 'function'
      ? {
          onServerSeen: (handler: (projectId: string, server: McpServerInfo) => void) =>
            bridge.onServerSeen!((message) => {
              const seen = serverSeenOf(message)
              if (seen) handler(seen.projectId, seen.server)
            }),
        }
      : {}),
    setToolPolicy: (id, tool, policy, projectId) => bridge.setToolPolicy(id, tool, policy, projectId),
    notify: (title, body) => bridge.notify(title, body),
    automations: automationServices(bridge as unknown as AutomationBridge),
    ...(bridge.memory ? { memory: bridge.memory } : {}),
    ...(bridge.documents
      ? {
          documents: {
            ...bridge.documents,
            onStatus: (handler: (projectFile: string, status: DocumentsIndexStatus) => void) =>
              bridge.documents!.onStatus((message) => {
                const event = documentsStatusOf(message)
                if (event) handler(event.projectFile, event.status)
              }),
          },
        }
      : {}),
  }
}
