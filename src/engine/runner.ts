// Un'esecuzione nel motore: costruisce il RunHost da "porte" (modello, strumento, domanda alla persona),
// così lo stesso codice gira nel processo del motore e, nelle prove, in memoria (tests/fixtures/motore-locale.ts).
// Non importa né Electron né node:sqlite.
import { runProject, type ModelCall, type RunEvent, type RunHost, type RunMemory, type RunNotebooks, type RunOutcome, type ServerTool, type ToolRequest } from '../shared/engine'
import type { KnowledgeResult } from '../shared/knowledge'
import type { ChatMessage, ChatResult } from '../shared/openai'
import type { Project } from '../shared/project'
import type { AskAnswer, RunAsk, RunMode } from '../shared/protocol'
import { keepable, keptValues, type Checkpoint } from '../shared/resume'

/** Errori di programma: il modello non può farci niente, l'esecuzione si ferma. */
const PROGRAM_ERRORS = ['unknown-run', 'bad-request', 'unknown-module']

export interface RunPorts {
  /** Rifiuta con { code, message, status? }. */
  chat(call: ModelCall, onDelta: (text: string) => void, signal: AbortSignal): Promise<ChatResult>
  /** Uno strumento o la Conoscenza, autorizzato dal processo principale. Rifiuta con { code, message }. */
  tool(request: ToolRequest, signal: AbortSignal): Promise<string>
  /** Gli strumenti consentiti dei server. Rifiuta con { code, message, server }. */
  serverTools(servers: string[], signal: AbortSignal): Promise<ServerTool[]>
  /** Una domanda alla persona. Con l'esecuzione fermata risponde null (o false per il passo per passo). */
  ask(ask: RunAsk, site: string, signal: AbortSignal): Promise<AskAnswer>
  emit(event: RunEvent): void
  /** Vero se il servizio è un programma su questo computer. */
  local(profile: string): boolean
  /** I quaderni della memoria, per questa esecuzione. Senza, i moduli della memoria non riescono. */
  notebooks?: RunNotebooks
}

export interface RunSpec {
  project: Project
  kind: 'manual' | 'chat' | 'case' | 'automation'
  mode: RunMode
  /** Un turno di conversazione: il messaggio va all'Ingresso. */
  message?: string
  /** Un caso di prova: i testi degli Ingressi. */
  answers?: Record<string, string>
  lang?: 'it' | 'en'
  resume?: { done: string[]; values: Record<string, unknown> }
  memory?: RunMemory
  now?: () => number
  budgetMs?: number
  onBudget?: (leftMs: number) => void
}

/**
 * Che cosa tenere dell'esecuzione precedente. 'nothing': si è chiesto di riprendere ma non c'è nulla da tenere
 * (ripartire dal primo modulo vuol dire rifare tutto). Con `from` si riparte da quel modulo anche senza nulla da tenere.
 */
export function resumePlan(before: Checkpoint | null, project: Project, mode: RunMode): { done: string[]; values: Record<string, unknown> } | null | 'nothing' {
  if (!mode.resume) return null
  const keep = before ? keepable(before, project, mode.from) : []
  if (keep.length === 0) return mode.from ? null : 'nothing'
  return { done: keep, values: keptValues(before!, keep) }
}

/** Una memoria di conversazione semplice, per codice di conversazione. */
export function memoryOf(store: Map<string, ChatMessage[]>): RunMemory {
  return { get: (key) => store.get(key), set: (key, messages) => void store.set(key, messages) }
}

export async function executeRun(spec: RunSpec, ports: RunPorts, signal: AbortSignal): Promise<RunOutcome> {
  // Una domanda alla volta: con più elementi eseguiti insieme le richieste si mettono in fila.
  let line: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(ask: () => Promise<T>): Promise<T> => {
    const next = line.then(ask)
    line = next.catch(() => undefined)
    return next
  }
  let stepping = spec.mode.step
  /** Nome e tipo del modulo che chiede, per l'intestazione delle finestre (anche nella coda del pannello). */
  const who = (moduleId: string): { name?: string; type?: string } => {
    const m = spec.project.modules.find((x) => x.id === moduleId)
    return m ? { name: m.name, type: m.type } : {}
  }

  const host: RunHost = {
    memory: spec.memory,
    notebooks: ports.notebooks,
    language: spec.lang,
    resume: spec.resume,
    now: spec.now,
    budgetMs: spec.budgetMs,
    onBudget: spec.onBudget,
    joinsInstructions: (id) => ports.local(id),
    local: (id) => ports.local(id),
    emit: (event) => ports.emit(event),
    chat: (call, onDelta, s) => ports.chat(call, onDelta, s),
    askInput: async (moduleId, question, site) => {
      if (spec.message !== undefined) return spec.message
      // In un'automazione un Ingresso senza dato dell'innesco chiede alla persona, dalla coda.
      if (spec.answers && (spec.kind !== 'automation' || Object.hasOwn(spec.answers, moduleId))) return spec.answers[moduleId] ?? ''
      const answer = await inTurn(() => ports.ask({ kind: 'input', payload: { moduleId, ...who(moduleId), question } }, site ?? `${moduleId}#input`, signal))
      return typeof answer === 'string' ? answer : null
    },
    pause: spec.mode.step
      ? (moduleId, received, site) => {
          if (!stepping) return Promise.resolve(true)
          return inTurn(async () => {
            if (signal.aborted) return false
            const answer = await ports.ask({ kind: 'step', payload: { moduleId, ...who(moduleId), received } }, site ?? `${moduleId}#pause`, signal)
            // "Prosegui fino alla fine": non si ferma più.
            if (answer === 'all') stepping = false
            return answer === true || answer === 'all'
          })
        }
      : undefined,
    review: (moduleId, request, s) =>
      inTurn(async () => {
        if (s.aborted) return null
        const { site, ...shown } = request
        const answer = await ports.ask({ kind: 'review', payload: { moduleId, ...who(moduleId), request: shown } }, site ?? `${moduleId}#review`, s)
        return answer && typeof answer === 'object' ? answer : null
      }),
    serverTools: (ids, s) => ports.serverTools(ids, s),
    knowledge: async (_moduleId, request, s) => {
      // Il percorso e l'identificativo restano fuori dagli argomenti: il processo principale li controlla.
      const { folder, path, site, ...args } = request
      return JSON.parse(await ports.tool({ name: 'knowledge', args, folder, path, inner: (path?.length ?? 1) > 1, site }, s)) as KnowledgeResult
    },
    callTool: async (_moduleId, request, s) => {
      try {
        return await ports.tool(request, s)
      } catch (error) {
        const failure = (error ?? {}) as { code?: string; message?: string; fatal?: boolean }
        // Una cartella non autorizzata non è un errore che il modello possa aggirare: l'esecuzione si ferma.
        // Così anche una ripresa che non corrisponde al diario (pacchetto R).
        if (failure.fatal === true || failure.code === 'folder-not-approved' || PROGRAM_ERRORS.includes(failure.code ?? '')) throw { ...failure, fatal: true }
        if (failure.code === 'refused') {
          const write = request.name === 'write_file' && !request.server
          throw new Error(
            request.server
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
  }
  return runProject(spec.project, host, signal)
}
