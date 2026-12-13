// I gestori delle richieste dell'interfaccia che riguardano esecuzioni, strumenti, cartelle e server MCP.
// Non dipendono da Electron: ricevono tutto ciò che serve in `deps`, così si provano con dati malformati o ostili.
// Ogni argomento arriva dall'interfaccia e va trattato come non fidato.
import type { Lang } from '../../shared/modules'
import { needsConsent, type Origin } from '../../shared/policy'
import { powerLines } from '../../shared/powers'
import { loadProject } from '../../shared/project'
import type { DiscoverResult, McpPolicy, McpServerInfo, SaveMcpInput, SaveMcpResult } from '../../shared/mcp'
import type { KnowledgeResult } from '../../shared/knowledge'
import type { Project } from '../../shared/project'
import type { DocumentsTools } from '../tools'
import type { Confirmation, ToolGate } from '../gate'
import type { Grants } from '../grants'

const isString = (value: unknown): value is string => typeof value === 'string'
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

export interface ToolHandlerDeps {
  gate: ToolGate
  grants: Grants
  mcp: {
    list(): McpServerInfo[]
    get(id: string): { name: string; kind: 'stdio' | 'http'; target: string } | null
    save(input: SaveMcpInput): SaveMcpResult
    setPolicy(id: string, tool: string, policy: McpPolicy): McpServerInfo | null
    knows(id: string, tool: string): boolean
  }
  hub: {
    callTool(server: string, tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string>
    discover(id: string, signal?: AbortSignal): Promise<McpServerInfo>
    close(id: string): void
  }
  runTool(name: string, args: Record<string, unknown>, ctx: { folder?: string; signal?: AbortSignal; documents?: DocumentsTools }): Promise<string>
  knowledge(folder: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<KnowledgeResult>
  /**
   * I Documenti del progetto in esecuzione (quello esterno): la Conoscenza con `source: 'project'` e, per read_file e
   * search_files, i PDF, i Word e le immagini. Senza, la Conoscenza sui Documenti risponde `not-available`.
   */
  documents?: {
    /**
     * `project`: la copia registrata per l'esecuzione `runId` (per un'automazione, quella approvata). Il progetto si
     * segue per conto dell'esecuzione finché questa non finisce (services.ts, documents-follow.ts).
     */
    search(
      project: Project,
      req: { query: string; mode: 'search' | 'all'; maxChars: number; roots: string[] },
      signal: AbortSignal | undefined,
      runId: string,
    ): Promise<KnowledgeResult>
    /** Le radici delle fonti in cui la copia `project` può cercare (documents-access.ts, searchRoots). */
    roots(project: Project): string[]
    tools(project: Project): DocumentsTools | undefined
  }
  /** Chiede alla persona con una finestra di sistema. */
  confirm(question: Confirmation): Promise<boolean>
  /** La finestra di sistema per scegliere una cartella. null se la persona rinuncia. */
  chooseFolder(): Promise<string | null>
  /**
   * Legge la cartella appena scelta (C): sul Mac la domanda di permesso per Scrivania, Documenti e Download (TCC)
   * compare adesso, mentre la persona c'è, e non più tardi quando un'automazione parte da sola. Mai un errore.
   */
  probeFolder?(folder: string): void
  /** Da dove viene il file di progetto aperto a quel percorso, e come ricordare che la persona ha confermato. */
  origins: { of(path: string): Origin | null; trust(path: string): void }
  /** Le richieste in corso, da fermare con llm:abort. */
  running: Map<string, AbortController>
  lang(): Lang
}

type Failure = { ok: false; code: string; message: string }
const failure = (code: string, message = ''): Failure => ({ ok: false, code, message })

export function createToolHandlers(deps: ToolHandlerDeps) {
  /** Il codice di errore di uno strumento, se ne ha uno. */
  const codeOf = (error: unknown): string => {
    const code = (error as { code?: unknown } | null)?.code
    return isString(code) ? code : 'failed'
  }
  const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

  /** Esegue un lavoro che si può fermare con llm:abort, sotto il codice di richiesta dato. */
  const abortable = async (requestId: string, work: (signal: AbortSignal) => Promise<string>) => {
    const controller = new AbortController()
    deps.running.set(requestId, controller)
    try {
      return { ok: true as const, text: await work(controller.signal) }
    } catch (error) {
      if (controller.signal.aborted) return failure('aborted')
      return failure(codeOf(error), messageOf(error))
    } finally {
      deps.running.delete(requestId)
    }
  }

  /**
   * La Conoscenza sui Documenti del progetto. Un errore del processo arriva con il suo codice soltanto: il suo
   * messaggio non va al motore né al Registro (potrebbe contenere il testo della domanda).
   */
  const searchDocuments = async (runId: string, args: Record<string, unknown>, signal: AbortSignal): Promise<KnowledgeResult> => {
    const fail = (code: string) => Object.assign(new Error(''), { code })
    if (!deps.documents) throw fail('not-available')
    // La copia del progetto registrata per l'esecuzione, non il file di oggi: le sue cartelle sono quelle approvate.
    const project = deps.gate.projectFor(runId)
    if (!project) throw fail('unknown-run')
    const maxChars = typeof args.maxChars === 'number' && Number.isInteger(args.maxChars) && args.maxChars > 0 ? Math.min(args.maxChars, 10_000_000) : 6000
    const req = {
      query: isString(args.query) ? args.query.slice(0, 10_000) : '',
      mode: args.mode === 'all' ? ('all' as const) : ('search' as const),
      maxChars,
      roots: deps.documents.roots(project),
    }
    try {
      return await deps.documents.search(project, req, signal, runId)
    } catch (error) {
      throw fail(codeOf(error))
    }
  }

  /** Le scelte sugli strumenti dei server viste da un progetto: "Consenti sempre" vale solo per quello. */
  const listFor = (project: unknown): McpServerInfo[] =>
    deps.mcp.list().map((server) => ({
      ...server,
      tools: server.tools.map((tool) => {
        if (isString(project) && deps.grants.hasServerTool(project, server.id, tool.name)) return { ...tool, policy: 'always' as const }
        // Un "Consenti sempre" globale, di prima che valesse per progetto, ora chiede di nuovo.
        return { ...tool, policy: tool.policy === 'always' ? ('ask' as const) : tool.policy }
      }),
    }))

  return {
    /**
     * Registra un'esecuzione. `path` è il file del progetto, se è stato aperto da un file: se il file è stato
     * ricevuto e la persona non ha ancora confermato, prima chiede con il riepilogo di ciò che il progetto può fare.
     */
    'run:begin': async (req: unknown) => {
      if (!isRecord(req)) return { ok: false as const, code: 'invalid' }
      const loaded = loadProject(req.project)
      if (!loaded.ok) return { ok: false as const, code: 'invalid' }
      const path = isString(req.path) ? req.path : null
      const origin = path ? deps.origins.of(path) : null
      if (path && origin && needsConsent(origin, false)) {
        const lines = powerLines(loaded.project, deps.lang())
        if (!(await deps.confirm({ kind: 'consent', project: loaded.project.name, lines }))) return { ok: false as const, code: 'no-consent' }
        deps.origins.trust(path)
      }
      return deps.gate.begin(loaded.project)
    },

    'run:end': (runId: unknown) => {
      deps.gate.end(runId)
    },

    'tool:run': async (req: unknown) => {
      if (!isRecord(req) || !isString(req.requestId)) return failure('bad-request', 'The request is not valid.')
      const requestId = req.requestId
      const allowed = await deps.gate.authorize(req)
      if (!allowed.ok) return failure(allowed.code, allowed.message)
      const result = await abortable(requestId, async (signal) => {
        if (allowed.server) return deps.hub.callTool(allowed.server, allowed.name, allowed.args, signal)
        if (allowed.name === 'knowledge' && allowed.documents) return JSON.stringify(await searchDocuments(allowed.runId, allowed.args, signal))
        if (allowed.name === 'knowledge') return JSON.stringify(await deps.knowledge(allowed.folder, allowed.args, signal))
        const project = allowed.name === 'read_file' || allowed.name === 'search_files' ? deps.gate.projectFor(allowed.runId) : null
        const documents = project ? deps.documents?.tools(project) : undefined
        return deps.runTool(allowed.name, allowed.args, { folder: allowed.name === 'fetch_url' ? undefined : allowed.folder, signal, ...(documents ? { documents } : {}) })
      })
      if (result.ok) deps.gate.done(allowed)
      return result
    },

    /** Sceglie una cartella con la finestra di sistema e la autorizza per quel progetto soltanto. */
    'folder:choose': async (project: unknown) => {
      if (!isString(project) || !project) return null
      const folder = await deps.chooseFolder()
      if (!folder) return null
      deps.grants.addFolder(project, folder)
      try {
        deps.probeFolder?.(folder)
      } catch {
        // Permesso negato o cartella sparita: lo dirà l'innesco o lo strumento, con la spiegazione.
      }
      return folder
    },

    'mcp:list': (project?: unknown) => listFor(project),

    /** Un server che è un programma si aggiunge solo dopo che la persona ha visto il comando che verrà eseguito. */
    'mcp:save': async (input: unknown) => {
      const clean: SaveMcpInput = {}
      if (isRecord(input)) {
        for (const field of ['name', 'kind', 'target', 'token'] as const) if (isString(input[field])) clean[field] = input[field]
      }
      if (clean.kind !== 'http' && isString(clean.target) && clean.target.trim() && isString(clean.name) && clean.name.trim()) {
        if (!(await deps.confirm({ kind: 'server-command', name: clean.name.trim(), command: clean.target.trim() }))) {
          return { ok: false as const, code: 'refused' as const }
        }
      }
      return deps.mcp.save(clean)
    },

    /**
     * "Chiedi" ed "Escludi" valgono per tutti i progetti; "Consenti sempre" solo per il progetto indicato,
     * e solo dopo una conferma che mostra il server e il suo comando o indirizzo.
     */
    'mcp:policy': async (req: unknown) => {
      if (!isRecord(req) || !isString(req.id) || !isString(req.tool) || !['ask', 'always', 'off'].includes(req.policy as string)) return null
      const { id, tool } = req
      const policy = req.policy as McpPolicy
      const server = deps.mcp.get(id)
      if (!server || !deps.mcp.knows(id, tool)) return null
      if (policy === 'always') {
        if (!isString(req.project) || !req.project) return null
        if (!(await deps.confirm({ kind: 'server-always', project: req.project, server: server.name, tool, target: server.target }))) return null
        deps.mcp.setPolicy(id, tool, 'ask')
        deps.grants.setServerTool(req.project, id, tool, true)
      } else {
        deps.mcp.setPolicy(id, tool, policy)
        if (isString(req.project)) deps.grants.setServerTool(req.project, id, tool, false)
      }
      return listFor(req.project).find((s) => s.id === id) ?? null
    },

    'mcp:discover': async (req: unknown): Promise<DiscoverResult> => {
      if (!isRecord(req) || !isString(req.id) || !deps.mcp.get(req.id)) {
        return { ok: false, code: 'unknown-server', message: String(isRecord(req) ? req.id : req) }
      }
      if (req.fresh === true) deps.hub.close(req.id)
      try {
        const info = await deps.hub.discover(req.id)
        return { ok: true, server: listFor(req.project).find((s) => s.id === info.id) ?? info }
      } catch (error) {
        return { ok: false, code: 'failed', message: messageOf(error) }
      }
    },
  }
}

export type ToolHandlers = ReturnType<typeof createToolHandlers>
