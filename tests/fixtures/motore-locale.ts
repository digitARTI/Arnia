// Il motore in memoria, per le prove dell'interfaccia: lo stesso codice del processo del motore
// (src/engine/runner.ts), con le porte prese dai servizi finti di ogni prova. Fa quello che nell'app
// fanno il processo principale e il motore insieme: registra l'esecuzione (beginRun), la esegue,
// manda gli eventi e le domande all'interfaccia, ricorda la ripresa e la conversazione, chiude (endRun).
import { executeRun, memoryOf, resumePlan } from '../../src/engine/runner'
import type { RunEvent, ServerTool, ToolRequest } from '../../src/shared/engine'
import type { Dropped } from '../../src/shared/policy'
import type { ChatMessage } from '../../src/shared/openai'
import type { Project } from '../../src/shared/project'
import type { AskAnswer, RunAsk } from '../../src/shared/protocol'
import type { Checkpoint } from '../../src/shared/resume'
import type { RunResult, Services } from '../../src/renderer/src/services'

/** Ciò che il processo principale faceva per l'interfaccia prima del motore: nelle prove lo fanno i finti. */
export interface LocalHost {
  /** La registrazione nel cancello: `no-consent` se la persona non conferma un progetto ricevuto. */
  beginRun(project: Project, path: string | null): Promise<{ ok: true; runId: string; projectId: string; dropped: Dropped[] } | { ok: false; code: string }>
  endRun(runId: string): void
  /** Uno strumento autorizzato dal cancello. Rifiuta con { code, message }. */
  runTool(request: ToolRequest & { runId: string }, signal: AbortSignal): Promise<string>
}

export type LocalServices = Omit<Services, 'startRun' | 'answerRun' | 'stopRun'> & LocalHost

/** Aggiunge ai servizi finti di una prova le esecuzioni nel motore in memoria. Cambiare beginRun dopo vale ancora. */
export function motoreLocale(fake: LocalServices): LocalServices & Services {
  const target = fake as LocalServices & Services
  // Il punto di ripresa dell'ultima esecuzione a mano di ogni progetto, come nell'archivio del motore.
  const archive = new Map<string, Checkpoint>()
  const conversations = new Map<string, Map<string, ChatMessage[]>>()
  const live = new Map<string, { controller: AbortController; asks: Map<string, (answer: AskAnswer) => void> }>()
  let counter = 0

  target.startRun = async (request, view): Promise<RunResult> => {
    // Nell'app il progetto lo convalida e lo ripulisce il cancello del processo principale.
    const project = request.project as Project
    let begun: Awaited<ReturnType<LocalHost['beginRun']>>
    try {
      begun = await target.beginRun(project, request.path)
    } catch {
      begun = { ok: false, code: 'invalid' }
    }
    if (!begun.ok) return { ok: false, code: begun.code }
    const runId = begun.runId
    const plan = resumePlan(request.kind === 'manual' ? (archive.get(project.id) ?? null) : null, project, request.mode)
    if (plan === 'nothing') {
      target.endRun(runId)
      return { ok: false, code: 'nothing-to-resume' }
    }
    const kept = plan?.done ?? []
    const saved: Checkpoint = {
      project,
      done: [...kept],
      values: Object.fromEntries(
        kept.map((id) => [id, Object.fromEntries(Object.entries(plan!.values).filter(([key]) => key.startsWith(`${id}.`)))]),
      ),
    }
    if (request.kind === 'manual') archive.set(project.id, saved)
    const profiles = await target.listProfiles().catch(() => [])
    const servers = await target.listServers(project.id).catch(() => [])
    let memory = undefined
    if (request.kind === 'chat' && request.conversationId) {
      if (!conversations.has(request.conversationId)) conversations.set(request.conversationId, new Map())
      memory = memoryOf(conversations.get(request.conversationId)!)
    }
    const controller = new AbortController()
    const asks = new Map<string, (answer: AskAnswer) => void>()
    live.set(runId, { controller, asks })
    view.started(runId, kept)
    let outcome: 'done' | 'stopped' | 'error' = 'error'
    try {
      outcome = await executeRun(
        {
          project,
          kind: request.kind,
          mode: request.mode,
          message: request.message,
          answers: request.answers,
          lang: request.lang,
          resume: plan ?? undefined,
          memory,
        },
        {
          emit: (event: RunEvent) => {
            if (event.type === 'values') {
              saved.values[event.moduleId] = event.values
              if (!saved.done.includes(event.moduleId)) saved.done.push(event.moduleId)
            }
            view.event(event)
          },
          local: (id) => profiles.find((p) => p.id === id)?.local === true,
          chat: (call, onDelta, signal) => target.chat(call, onDelta, signal),
          tool: (toolRequest, signal) => target.runTool({ ...toolRequest, runId }, signal),
          serverTools: async (ids) => {
            const found: ServerTool[] = []
            for (const id of ids) {
              const r = await target.discoverServer(id, false, project.id)
              if (!r.ok) {
                throw {
                  code: r.code === 'unknown-server' ? 'server-missing' : 'server-failed',
                  message: r.message,
                  server: servers.find((s) => s.id === id)?.name ?? id,
                }
              }
              for (const tool of r.server.tools) {
                if (tool.policy !== 'off') {
                  found.push({ server: id, serverName: r.server.name, name: tool.name, description: tool.description, parameters: tool.parameters })
                }
              }
            }
            return found
          },
          ask: (ask: RunAsk, _site, signal) =>
            new Promise<AskAnswer>((resolve) => {
              const stopped: AskAnswer = ask.kind === 'step' ? false : null
              if (signal.aborted) return resolve(stopped)
              const askId = `domanda-${++counter}`
              const done = (answer: AskAnswer) => {
                asks.delete(askId)
                signal.removeEventListener('abort', abort)
                resolve(answer)
              }
              const abort = () => done(stopped)
              signal.addEventListener('abort', abort)
              asks.set(askId, done)
              view.ask({ runId, askId, ...ask })
            }),
        },
        controller.signal,
      )
    } catch (error) {
      view.event({ type: 'error', code: 'module', cause: { message: String(error) } } as RunEvent)
    } finally {
      live.delete(runId)
      target.endRun(runId)
    }
    return { ok: true, outcome }
  }
  target.answerRun = (runId, askId, answer) => live.get(runId)?.asks.get(askId)?.(answer)
  target.stopRun = (runId) => live.get(runId)?.controller.abort()
  return target
}
