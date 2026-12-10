// Il cancello degli strumenti: nel processo principale, prima di ogni uso, controlla che lo strumento
// sia attivo nel modulo che agisce, che la cartella sia autorizzata per quel progetto, e chiede alla persona
// con una finestra di sistema quando la regola lo vuole. L'interfaccia può mostrare le stesse richieste,
// ma non può aggirarle: un suo errore, o uno script estraneo, non basta a scrivere file o usare un server.
import { randomUUID } from 'node:crypto'
import type { McpPolicy } from '../shared/mcp'
import {
  allowedUse,
  moduleAt,
  needsApproval,
  needsSiteApproval,
  readsLocalData,
  sanitizeProject,
  siteOf,
  type Dropped,
  type WebState,
} from '../shared/policy'
import { loadProject, type Project } from '../shared/project'
import { toolDef } from '../shared/tools'
import type { Grants } from './grants'

/** Che cosa chiedere alla persona. */
export type Confirmation =
  | { kind: 'write'; module: string; path: string; content: string }
  | { kind: 'server-tool'; module: string; server: string; tool: string; args: Record<string, unknown> }
  | { kind: 'site'; module: string; url: string; site: string }
  /** Aggiungere un server che è un programma: verrà eseguito sul computer. */
  | { kind: 'server-command'; name: string; command: string }
  /** "Consenti sempre" per uno strumento di un server, in un progetto. */
  | { kind: 'server-always'; project: string; server: string; tool: string; target: string }
  /** La prima esecuzione di un progetto ricevuto: il riepilogo di ciò che può fare. */
  | { kind: 'consent'; project: string; lines: string[] }

export interface GateDeps {
  grants: Grants
  mcp: { knows(server: string, tool: string): boolean; policy(server: string, tool: string): McpPolicy }
  /** Chiede alla persona con una finestra di sistema. true se consente. */
  confirm(question: Confirmation): Promise<boolean>
}

export type RefusalCode =
  | 'unknown-run'
  | 'bad-request'
  | 'unknown-module'
  | 'not-allowed'
  | 'outside-limits'
  | 'folder-not-approved'
  | 'unknown-tool'
  | 'refused'

export type Allowed = {
  ok: true
  runId: string
  name: string
  args: Record<string, unknown>
  folder: string
  server?: string
}
export type Refused = { ok: false; code: RefusalCode; message: string }

interface Run {
  project: Project
  web: WebState
  /** Le esecuzioni delle automazioni non si scartano: restano finché il motore non manda gate.end. */
  kind: 'manual' | 'automation'
}

/** Limite di sicurezza delle esecuzioni registrate insieme (docs/tappa-3.md, 2.6, punto 1). */
const MAX_RUNS = 256
/** Quanto testo mostrare nella finestra che chiede il permesso di scrivere. */
const PREVIEW = 1500

const isString = (value: unknown): value is string => typeof value === 'string'
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

const MESSAGES: Record<RefusalCode, string> = {
  'unknown-run': 'This run is not registered.',
  'bad-request': 'The request is not valid.',
  'unknown-module': 'The module is not part of the project.',
  'not-allowed': 'This module is not allowed to use this tool.',
  'outside-limits': 'The project limits do not allow this tool or folder.',
  'folder-not-approved': '',
  'unknown-tool': 'This tool is not available.',
  'refused': 'The user refused. Do not try again.',
}
const refuse = (code: RefusalCode): Refused => ({ ok: false, code, message: MESSAGES[code] })

export class ToolGate {
  private runs = new Map<string, Run>()

  constructor(private deps: GateDeps) {}

  /**
   * Registra il progetto di un'esecuzione, ripulito dalle chiavi non dichiarate.
   * `runId` dato: solo dal codice del principale per conto del motore (ripresa dopo un riavvio), mai dall'interfaccia.
   */
  begin(
    raw: unknown,
    given: { runId?: string; kind?: 'manual' | 'automation' } = {},
  ): { ok: true; runId: string; projectId: string; dropped: Dropped[] } | { ok: false; code: 'invalid' | 'busy' } {
    const loaded = loadProject(raw)
    if (!loaded.ok) return { ok: false, code: 'invalid' }
    if (given.runId !== undefined && (!given.runId || this.runs.has(given.runId))) return { ok: false, code: 'busy' }
    const { project, dropped } = sanitizeProject(loaded.project)
    // Le esecuzioni a mano dimenticate (interfaccia ricaricata a metà) non si accumulano: si scarta la più vecchia.
    // Quelle delle automazioni no: un'automazione può aspettare una risposta per ore.
    while (this.runs.size >= MAX_RUNS) {
      const oldest = [...this.runs].find(([, run]) => run.kind === 'manual')
      if (!oldest) return { ok: false, code: 'busy' }
      this.runs.delete(oldest[0])
    }
    const runId = given.runId ?? randomUUID()
    this.runs.set(runId, { project, web: { readLocal: false, sites: new Set() }, kind: given.kind ?? 'manual' })
    return { ok: true, runId, projectId: project.id, dropped }
  }

  end(runId: unknown): void {
    if (isString(runId)) this.runs.delete(runId)
  }

  /** Il progetto registrato (ripulito) di un'esecuzione. */
  projectFor(runId: string): Project | null {
    return this.runs.get(runId)?.project ?? null
  }

  /** Il codice del progetto di un'esecuzione registrata. */
  projectOf(runId: string): string | null {
    return this.runs.get(runId)?.project.id ?? null
  }

  async authorize(input: unknown): Promise<Allowed | Refused> {
    if (!isRecord(input)) return refuse('bad-request')
    const { runId, name, args, folder, server, path, inner } = input
    if (!isString(runId) || !isString(name) || !isRecord(args) || !isString(folder)) return refuse('bad-request')
    if (server !== undefined && !isString(server)) return refuse('bad-request')
    if (!Array.isArray(path) || path.length === 0 || path.length > 6 || !path.every(isString)) return refuse('bad-request')
    // Il flag "incluso" deve dire il vero: si ricava dal percorso e i due devono coincidere.
    if (inner !== path.length > 1) return refuse('bad-request')
    const run = this.runs.get(runId)
    if (!run) return refuse('unknown-run')
    const module = moduleAt(run.project, path)
    if (!module) return refuse('unknown-module')
    const names = path.map((_, i) => moduleAt(run.project, path.slice(0, i + 1))?.name ?? '').join(' › ')
    const projectId = run.project.id

    const refusal = allowedUse(run.project, module, { name, folder, server })
    if (refusal) return refuse(refusal)

    if (server) {
      if (!this.deps.mcp.knows(server, name) || this.deps.mcp.policy(server, name) === 'off') return refuse('unknown-tool')
    } else {
      const usesFolder = name === 'knowledge' || toolDef(name)?.enabledBy !== 'web'
      if (usesFolder && !this.deps.grants.hasFolder(projectId, folder)) return refuse('folder-not-approved')
    }

    const serverAlways = server ? this.deps.grants.hasServerTool(projectId, server, name) : false
    if (needsApproval({ name, server, inner: path.length > 1, config: module.config, serverAlways })) {
      const question: Confirmation = server
        ? { kind: 'server-tool', module: names, server, tool: name, args }
        : { kind: 'write', module: names, path: isString(args.path) ? args.path : '', content: isString(args.content) ? args.content.slice(0, PREVIEW) : '' }
      if (!(await this.deps.confirm(question))) return refuse('refused')
    }

    if (!server && name === 'fetch_url') {
      const url = isString(args.url) ? args.url : ''
      if (needsSiteApproval(run.web, url)) {
        const site = siteOf(url) ?? ''
        if (!(await this.deps.confirm({ kind: 'site', module: names, url: url.slice(0, 2000), site }))) return refuse('refused')
        if (site) run.web.sites.add(site)
      }
    }
    return { ok: true, runId, name, args, folder, server }
  }

  /** Dopo un uso riuscito: ricorda se l'esecuzione ha letto dati locali. */
  done(allowed: Allowed): void {
    const run = this.runs.get(allowed.runId)
    if (run && readsLocalData({ name: allowed.name, server: allowed.server })) run.web.readLocal = true
  }
}
