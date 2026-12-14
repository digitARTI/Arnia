// Le esecuzioni: l'interfaccia chiede di avviarle, il principale le registra nel cancello e le passa al motore,
// poi instrada eventi e domande e risponde alle richieste del motore (strumenti, server, chiavi).
// Non dipende da Electron: i gestori si provano con dati malformati o ostili (tests/runs.test.ts).
import { embedded } from '../../shared/modules'
import type { Project } from '../../shared/project'
import { parseUiStart, type FromEngine } from '../../shared/protocol'
import type { ServerTool } from '../../shared/engine'
import type { McpServerInfo } from '../../shared/mcp'
import type { Broker, Sender } from '../broker'
import type { ToolGate } from '../gate'
import type { AutomationHandlers } from './automations'
import type { EngineNotice } from '../notify'
import type { ToolHandlers } from './tools'
import type { MemoryBridge } from '../memory-bridge'

/**
 * Ciò che il motore dice al sistema (pacchetto Y): notifiche, numero di domande in coda, automazioni cambiate,
 * motore che non si riavvia più. Lo collega index.ts all'icona e alle notifiche; finché non c'è, non fa nulla.
 */
export interface EngineNotices {
  notify(notice: EngineNotice): void
  pendingChanged(count: number): void
  automationsChanged(): void
  gaveUp(): void
  /** Il motore lavora o aspetta un orario vicino: il processo resta sveglio (App Nap, 2.9). */
  busy(on: boolean): void
}

const engineNotices: EngineNotices = { notify: () => {}, pendingChanged: () => {}, automationsChanged: () => {}, gaveUp: () => {}, busy: () => {} }

export function setEngineNotices(next: Partial<EngineNotices>): void {
  Object.assign(engineNotices, next)
}

/** Le automazioni sono cambiate per una scelta fatta nel principale (pausa, accesa, spenta): l'icona si aggiorna. */
export function automationsChangedHere(): void {
  engineNotices.automationsChanged()
}

/** Il motore si è fermato troppe volte (engine-host.ts, onGiveUp): lo si dice alla persona. */
export function engineGaveUp(): void {
  engineNotices.gaveUp()
}

export interface RunHandlerDeps {
  tools: Pick<ToolHandlers, 'run:begin' | 'tool:run' | 'mcp:discover'>
  gate: ToolGate
  broker: Broker
  /** Il lavoro in corso nel principale, per codice di richiesta: tool.abort lo ferma. */
  running: Map<string, AbortController>
  engine: {
    alive: boolean
    request(type: string, body: Record<string, unknown>, timeout?: number): Promise<unknown>
    send(type: string, body?: Record<string, unknown>): void
    reply(re: number, body: unknown): void
  }
  /**
   * Il custode dei segreti: la chiave di un servizio ('' se non ne ha), null se il servizio non esiste. `trigger`: i
   * segreti degli inneschi (impronta del webhook, account di posta), già controllati per automazione.
   */
  secrets: { profile(id: string): string | null; trigger?(kind: string, of: string, runId?: string): string | null }
  serverName(id: string): string
  /**
   * Un server letto per un'esecuzione (`mcp.tools`): l'interfaccia aggiorna l'elenco dei server, con gli strumenti e le
   * scelte di quel progetto. services.ts lo manda a tutte le finestre (`mcp:server`).
   */
  serverSeen?(projectId: string, server: McpServerInfo): void
  /**
   * Il testo di un documento arrivato in una cartella osservata (document.text): null se non si legge o se il file
   * non sta nella cartella di un'automazione su cartella consentita (services.ts lo controlla). Senza: sempre null.
   */
  documentText?(path: string): Promise<{ text: string; more: number } | null>
  /** Le automazioni (pacchetto S): gate.begin e gate.authorize del motore. Senza, rispondono not-implemented. */
  automations?: Pick<AutomationHandlers, 'gateBegin' | 'gateAuthorize'>
  /** Le automazioni del motore sono cambiate: i Documenti riallineano i progetti da seguire (documents-follow.ts). */
  automationsChanged?(): void
  /** Un'esecuzione è finita (a mano o di un'automazione): i Documenti non seguono più il progetto per lei. */
  runEnded?(runId: string): void
  /** Il ponte della memoria verso il processo dei Documenti (memory-bridge.ts). Senza: nessun vettore, solo parole. */
  memory?: Pick<MemoryBridge, 'nearest' | 'changed'>
}

type StartResult = { ok: true; runId: string; kept: string[] } | { ok: false; code: string }

/** I servizi AI che i moduli di un progetto usano, anche nei progetti inclusi. */
export function profilesOf(project: Project, found = new Set<string>(), depth = 0): Set<string> {
  if (depth > 6) return found
  for (const module of project.modules) {
    if (typeof module.config.profile === 'string') found.add(module.config.profile)
    // Anche il servizio di riserva (3.13): solo per Modello e Agente, dove il motore lo usa davvero.
    if ((module.type === 'model' || module.type === 'agent') && typeof module.config.backupProfile === 'string' && module.config.backupProfile) {
      found.add(module.config.backupProfile)
    }
    const inner = embedded(module.config)
    if (inner) profilesOf(inner, found, depth + 1)
  }
  return found
}

export function createRunHandlers(deps: RunHandlerDeps) {
  const { gate, broker, engine } = deps

  /** Le domande di contenuto aperte nel motore (pending.changed); con le conferme in coda fanno il numero dell'icona. */
  let engineCount = 0
  let reported = -1
  const queueChanged = () => {
    const total = engineCount + gate.queued().length
    if (total === reported) return
    reported = total
    engineNotices.pendingChanged(total)
  }

  const end = (runId: string, outcome: 'done' | 'stopped' | 'error', code?: string) => {
    broker.ended(runId, outcome, code)
    gate.end(runId)
    deps.runEnded?.(runId)
    queueChanged()
  }

  /** Il progetto registrato di un'esecuzione: a mano (broker) o di un'automazione (solo nel cancello). */
  const projectOf = (runId: string) => broker.projectOf(runId) ?? gate.projectFor(runId)

  /** Le voci della coda già annunciate: una notifica per voce, non una per ogni richiesta ripetuta. */
  const announced = new Set<string>()
  /**
   * Una conferma è andata in coda. Per un'automazione la notifica la manda il motore (con le sue caselle); per
   * un'esecuzione a mano senza finestra aperta la manda il principale, con il nome del progetto, come per le
   * automazioni. Il clic porta alla coda delle approvazioni.
   */
  const confirmQueued = (runId: string, confirmId: string) => {
    queueChanged()
    if (announced.has(confirmId) || gate.automationOf(runId) !== null) return
    const item = gate.queued().find((q) => q.id === confirmId)
    if (!item || item.automationId) return
    announced.add(confirmId)
    // Le voci già risposte non servono più: il ricordo resta piccolo.
    const open = new Set(gate.queued().map((q) => q.id))
    for (const id of announced) if (!open.has(id)) announced.delete(id)
    engineNotices.notify({ kind: 'approval', runId, title: projectOf(runId)?.name ?? '', body: '' })
  }

  return {
    /** "Approvazioni in attesa (n)": le conferme in coda del principale più le domande aperte del motore. */
    queueChanged,

    /** L'interfaccia chiede di eseguire un progetto: a mano, un turno di conversazione o un caso di prova. */
    'run:start': async (sender: Sender, raw: unknown): Promise<StartResult> => {
      const parsed = parseUiStart(raw)
      if (!parsed.ok) return { ok: false, code: 'invalid' }
      const request = parsed.message
      if (!engine.alive) return { ok: false, code: 'engine-stopped' }
      // Consenso per un progetto ricevuto e registrazione nel cancello, come prima della tappa 3.
      const begun = await deps.tools['run:begin']({ project: request.project, path: request.path })
      if (!begun.ok) return { ok: false, code: begun.code }
      const runId = begun.runId
      const project = gate.projectFor(runId)!
      broker.register(runId, sender, project)
      try {
        const reply = (await engine.request(
          'run.start',
          {
            runId,
            project,
            kind: request.kind,
            mode: request.mode,
            ...(request.answers ? { answers: request.answers } : {}),
            ...(request.message !== undefined ? { message: request.message } : {}),
            ...(request.conversationId ? { conversationId: request.conversationId } : {}),
            ...(request.lang ? { lang: request.lang } : {}),
          },
          30_000,
        )) as { ok: true; kept: string[] } | { ok: false; code: string }
        if (!reply.ok) {
          broker.forget(runId)
          gate.end(runId)
          deps.runEnded?.(runId)
          return { ok: false, code: reply.code }
        }
        return { ok: true, runId, kept: reply.kept }
      } catch (error) {
        // Anche il tempo scaduto: l'esecuzione non c'è, i Documenti non la seguono più.
        broker.forget(runId)
        gate.end(runId)
        deps.runEnded?.(runId)
        const code = (error as { code?: unknown } | null)?.code
        return { ok: false, code: code === 'engine-stopped' ? 'engine-stopped' : 'failed' }
      }
    },

    /** Una risposta di contenuto: testo di un Ingresso, verdetto, passo per passo. Mai un permesso. */
    'run:answer': (sender: Sender, raw: unknown): void => {
      const answer = broker.answer(sender, raw)
      if (answer) engine.send('run.answer', { runId: answer.runId, askId: answer.askId, answer: answer.answer })
    },

    'run:stop': (sender: Sender, runId: unknown): void => {
      if (broker.owns(sender, runId)) engine.send('run.stop', { runId })
    },

    /** Una finestra chiusa: le sue esecuzioni a mano si fermano. */
    senderGone: (sender: Sender): void => {
      for (const runId of broker.runsOf(sender)) {
        engine.send('run.stop', { runId })
        broker.forget(runId)
      }
    },

    /** Il motore si è fermato: le esecuzioni a mano in corso finiscono con "il motore si è fermato". */
    engineStopped: (): void => {
      const withWindow = new Set(broker.all())
      for (const runId of withWindow) end(runId, 'error', 'engine-stopped')
      // Le altre (automazioni, finestre già chiuse) finiscono anche per i Documenti, che non le seguono più.
      for (const runId of gate.runIds()) if (!withWindow.has(runId)) deps.runEnded?.(runId)
      // Anche le registrazioni senza finestra (automazioni, finestre già chiuse): il motore le rifà ripartendo.
      gate.engineStopped()
      queueChanged()
    },

    /** Un messaggio del motore, già convalidato. */
    engineMessage: async (message: Exclude<FromEngine, { type: 'reply' }>): Promise<void> => {
      switch (message.type) {
        case 'run.event':
          return broker.event(message.runId, message.event)
        case 'run.ask': {
          const { runId, askId, kind, payload } = message
          return broker.ask(runId, askId, { kind, payload } as Parameters<Broker['ask']>[2])
        }
        case 'run.ended':
          return end(message.runId, message.outcome)
        case 'tool.run': {
          const result = await deps.tools['tool:run']({ ...message.request, runId: message.runId, requestId: message.requestId })
          if (!result.ok && result.code === 'needs-confirm') confirmQueued(message.runId, result.message)
          return engine.reply(message.id, result.ok ? { ok: true, text: result.text } : { ok: false, code: result.code, message: result.message })
        }
        case 'tool.abort':
          return void deps.running.get(message.requestId)?.abort()
        case 'mcp.tools': {
          const project = projectOf(message.runId)
          if (!project) return engine.reply(message.id, { ok: false, code: 'unknown-run', message: '', server: '' })
          const found: ServerTool[] = []
          for (const id of message.servers) {
            const r = await deps.tools['mcp:discover']({ id, fresh: false, project: project.id })
            if (!r.ok) {
              return engine.reply(message.id, {
                ok: false,
                code: r.code === 'unknown-server' ? 'server-missing' : 'server-failed',
                message: r.message.slice(0, 4000),
                server: deps.serverName(id).slice(0, 200),
              })
            }
            deps.serverSeen?.(project.id, r.server)
            for (const tool of r.server.tools) {
              if (tool.policy !== 'off') found.push({ server: id, serverName: r.server.name, name: tool.name, description: tool.description, parameters: tool.parameters })
            }
          }
          return engine.reply(message.id, { ok: true, tools: found })
        }
        case 'secret.get': {
          // Gli inneschi: l'impronta della chiave di un webhook, un account di posta (W, E). Mai nel registro.
          if (message.kind === 'webhook-digest' || message.kind === 'imap') {
            const value = deps.secrets.trigger?.(message.kind, message.of, message.runId) ?? null
            return engine.reply(message.id, value === null ? { ok: false } : { ok: true, value })
          }
          // Una chiave solo per un'esecuzione registrata che usa davvero quel servizio. Mai nel registro.
          const project = message.runId ? projectOf(message.runId) : null
          if (message.kind !== 'profile' || !project || !profilesOf(project).has(message.of)) return engine.reply(message.id, { ok: false })
          const value = deps.secrets.profile(message.of)
          return engine.reply(message.id, value === null ? { ok: false } : { ok: true, value })
        }
        case 'document.text': {
          // Un errore del processo dei documenti vale «non si legge»: il suo messaggio non si annota.
          const got = deps.documentText ? await deps.documentText(message.path).catch(() => null) : null
          return engine.reply(message.id, got ?? { text: null, more: 0 })
        }
        case 'memory.nearest': {
          const { projectId, question, limit, candidates } = message
          const found = deps.memory ? await deps.memory.nearest({ projectId, question, limit, candidates }) : { items: [], vectors: 'assenti' as const }
          return engine.reply(message.id, found)
        }
        case 'run.readLocal':
          return gate.readLocal(message.runId)
        case 'memory.changed':
          return deps.memory?.changed({ projectId: message.projectId, upserts: message.upserts, deletes: message.deletes })
        case 'gate.begin':
          return engine.reply(message.id, deps.automations ? deps.automations.gateBegin(message) : { ok: false, code: 'not-implemented' })
        case 'gate.authorize': {
          const result = deps.automations ? await deps.automations.gateAuthorize(message) : { ok: false as const, code: 'not-implemented' }
          if (!result.ok && result.code === 'needs-confirm' && 'confirmId' in result) confirmQueued(message.runId, result.confirmId)
          return engine.reply(message.id, result)
        }
        case 'gate.end':
          gate.end(message.runId)
          deps.runEnded?.(message.runId)
          return queueChanged()
        case 'log':
          return void (message.level === 'info' ? console.log : console.error)(`[arnia] motore: ${message.text}`)
        case 'notify': {
          // Il corpo del motore passa, ma notify.ts mostra solo il nome dell'automazione e che cosa è successo.
          const { kind, automationId, runId, title, body } = message
          return engineNotices.notify({ kind, title, body, ...(automationId ? { automationId } : {}), ...(runId ? { runId } : {}) })
        }
        case 'pending.changed':
          engineCount = message.count
          return queueChanged()
        case 'automations.changed':
          deps.automationsChanged?.()
          return engineNotices.automationsChanged()
        case 'busy':
          return engineNotices.busy(message.busy)
      }
    },
  }
}

export type RunHandlers = ReturnType<typeof createRunHandlers>
