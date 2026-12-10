// Ciò che l'interfaccia può chiedere al sistema. Nell'app lo fornisce il preload;
// nelle prove automatiche lo sostituisce un finto.
import type { ModelCall, ToolRequest } from '../../shared/engine'
import type { DiscoverResult, McpPolicy, McpServerInfo, SaveMcpInput, SaveMcpResult } from '../../shared/mcp'
import type { ChatResult } from '../../shared/openai'
import type { Settings } from '../../shared/settings'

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
}

export interface Draft {
  path: string | null
  text: string
}

export interface LlmFailure {
  code: string
  message: string
  status?: number
}

export interface Services {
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
  listProfiles(): Promise<ProfileInfo[]>
  /** Senza id crea un servizio; con id ne cambia nome, indirizzo o chiave. */
  saveProfile(input: { id?: string; name?: string; baseUrl?: string; key?: string }): Promise<SaveProfileResult>
  removeProfile(id: string): Promise<void>
  listModels(profile: string): Promise<ModelsResult>
  /** Rifiuta con un LlmFailure. */
  chat(call: ModelCall, onDelta: (text: string) => void, signal: AbortSignal): Promise<ChatResult>
  /** Fa scegliere una cartella di lavoro con la finestra di sistema e la autorizza. null se la persona rinuncia. */
  chooseFolder(): Promise<string | null>
  /** Fa scegliere un file di progetto da includere in un altro e ne restituisce il testo, senza aprirlo. */
  readProjectFile(): Promise<OpenedFile | null>
  /** Esegue uno strumento di un agente. Rifiuta con un ToolFailure. */
  runTool(request: ToolRequest, signal: AbortSignal): Promise<string>
  /** I server MCP configurati su questo computer, con gli strumenti letti l'ultima volta. */
  listServers(): Promise<McpServerInfo[]>
  saveServer(input: SaveMcpInput): Promise<SaveMcpResult>
  removeServer(id: string): Promise<void>
  /** Si collega al server e ne legge gli strumenti. Con `fresh` chiude prima il collegamento aperto. */
  discoverServer(id: string, fresh: boolean): Promise<DiscoverResult>
  setToolPolicy(id: string, tool: string, policy: McpPolicy): Promise<McpServerInfo | null>
  /** Se la finestra non è in primo piano, mostra una notifica di sistema: il progetto aspetta la persona. */
  notify(title: string, body: string): void
}

export interface ToolFailure {
  /** 'folder-not-approved' se la cartella non è stata scelta su questo computer. */
  code: string
  message: string
}

interface Bridge extends Omit<Services, 'chat' | 'runTool'> {
  runTool(
    request: ToolRequest & { requestId: string },
  ): Promise<{ ok: true; text: string } | ({ ok: false } & ToolFailure)>
  chat(
    request: ModelCall & { requestId: string },
    onDelta: (text: string) => void,
  ): Promise<({ ok: true } & ChatResult) | ({ ok: false } & LlmFailure)>
  abortChat(requestId: string): void
}

let counter = 0

export function bridgeServices(): Services | null {
  const bridge = (globalThis as { arnia?: Bridge }).arnia
  if (!bridge?.chat) return null
  return {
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
    chooseFolder: () => bridge.chooseFolder(),
    readProjectFile: () => bridge.readProjectFile(),
    listServers: () => bridge.listServers(),
    saveServer: (input) => bridge.saveServer(input),
    removeServer: (id) => bridge.removeServer(id),
    discoverServer: (id, fresh) => bridge.discoverServer(id, fresh),
    setToolPolicy: (id, tool, policy) => bridge.setToolPolicy(id, tool, policy),
    notify: (title, body) => bridge.notify(title, body),
    runTool: async (request, signal) => {
      const requestId = `t${Date.now()}-${++counter}`
      // Stessa via delle richieste ai modelli: il processo principale tiene un solo elenco.
      const abort = () => bridge.abortChat(requestId)
      signal.addEventListener('abort', abort)
      try {
        const result = await bridge.runTool({ ...request, requestId })
        if (!result.ok) throw { code: result.code, message: result.message } satisfies ToolFailure
        return result.text
      } finally {
        signal.removeEventListener('abort', abort)
      }
    },
  }
}
