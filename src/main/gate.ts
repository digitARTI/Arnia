// Il cancello degli strumenti: nel processo principale, prima di ogni uso, controlla che lo strumento
// sia attivo nel modulo che agisce, che la cartella sia autorizzata per quel progetto, e chiede alla persona
// con una finestra di sistema quando la regola lo vuole. L'interfaccia può mostrare le stesse richieste,
// ma non può aggirarle: un suo errore, o uno script estraneo, non basta a scrivere file o usare un server.
import { createHash, randomUUID } from 'node:crypto'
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
import { knowledgeSource } from '../shared/knowledge'
import { loadProject, type Project } from '../shared/project'
import { toolDef, usesFolder } from '../shared/tools'
import type { Grants } from './grants'

/** Che cosa chiedere alla persona. */
export type Confirmation =
  | { kind: 'write'; module: string; path: string; content: string }
  /** Spostare un file in una sottocartella (Sposta file, voce 3.15). */
  | { kind: 'move'; module: string; from: string; to: string }
  /** Salvare una bozza nella casella di posta (Salva bozza email, voce 3.15): destinatario, oggetto, inizio del testo. */
  | { kind: 'draft'; module: string; to: string; subject: string; text: string }
  | { kind: 'server-tool'; module: string; server: string; tool: string; args: Record<string, unknown> }
  | { kind: 'site'; module: string; url: string; site: string }
  /** Aggiungere un server che è un programma: verrà eseguito sul computer. */
  | { kind: 'server-command'; name: string; command: string }
  /** "Consenti sempre" per uno strumento di un server, in un progetto. */
  | { kind: 'server-always'; project: string; server: string; tool: string; target: string }
  /** La prima esecuzione di un progetto ricevuto: il riepilogo di ciò che può fare. */
  | { kind: 'consent'; project: string; lines: string[] }
  /** Attivare un'automazione o aggiornarne la copia: nome, innesco in righe, che cosa può fare (2.6, punto 6). */
  /** `cycle`: le cartelle in cui scrive o sposta file e che si sovrappongono a quella osservata (src/shared/cycle.ts). */
  | { kind: 'automation'; name: string; trigger: string[]; lines: string[]; effects: boolean; cycle?: string[] }
  /** Spegnere "Chiedi prima di ogni azione con effetti esterni" per un'automazione (2.6, punto 4). */
  | { kind: 'automation-effects'; name: string }
  /** "Approvato" su un'Approvazione umana di un'automazione: l'inizio del testo approvato (decisione 11.2). */
  | { kind: 'review'; text: string }

export interface GateDeps {
  grants: Grants
  mcp: { knows(server: string, tool: string): boolean; policy(server: string, tool: string): McpPolicy }
  /** Chiede alla persona con una finestra di sistema. true se consente. */
  confirm(question: Confirmation): Promise<boolean>
  /**
   * Vero se c'è una finestra di Arnia aperta. Senza, una conferma non compare da sola: va in coda
   * come quelle delle automazioni (pacchetto S). Se manca si considera aperta.
   */
  windowOpen?(): boolean
}

/** Una conferma in attesa che la persona scelga la voce nella coda (docs/tappa-3.md, 2.6, punto 3). */
export interface QueuedConfirm {
  id: string
  runId: string
  automationId?: string
  question: Confirmation
  /** Quando è entrata in coda (ms). */
  at: number
}

/** Come si registra un'esecuzione. */
export interface BeginOptions {
  /** Solo dal codice del principale per conto del motore (ripresa dopo un riavvio), mai dall'interfaccia. */
  runId?: string
  /** 'automation': senza una persona davanti, le conferme vanno in coda e le approvazioni sono accese di default. */
  kind?: 'manual' | 'automation'
  automationId?: string
  /** L'opzione dell'automazione "Chiedi prima di ogni azione con effetti esterni" (accesa se manca). */
  confirmEffects?: boolean
  /** Vero se l'esecuzione riceve dati di un innesco da fuori (email, webhook, file): parte con readLocal. */
  untrusted?: boolean
  /** Per la ripresa: l'esecuzione aveva già letto dati locali. Vale il valore più prudente. */
  readLocal?: boolean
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
  /** Serve una conferma, messa in coda: `message` è il codice della voce (confirm.answer lo ripete come pendingId). */
  | 'needs-confirm'

export type Allowed = {
  ok: true
  runId: string
  name: string
  args: Record<string, unknown>
  folder: string
  server?: string
  /** Il progetto dell'esecuzione: quello esterno, anche per un modulo di un progetto incluso. */
  projectId: string
  /** Conoscenza sui Documenti del progetto (`source: 'project'`): si cerca nel processo dei documenti. */
  documents?: true
}
export type Refused = { ok: false; code: RefusalCode; message: string }

interface Run {
  project: Project
  web: WebState
  /** Nessuna esecuzione si scarta: resta finché non arriva gate.end. */
  kind: 'manual' | 'automation'
  automationId?: string
  confirmEffects: boolean
}

/** Una risposta già data dalla persona a una voce della coda, che vale una volta per quella esatta richiesta. */
interface Decision {
  runId: string
  kind: 'manual' | 'automation'
  allowed: boolean
}

/** Il massimo delle voci in coda: oltre si rifiuta (un motore che chiede senza fine non riempie la memoria). */
const MAX_QUEUED = 512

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
  'needs-confirm': '',
}
const refuse = (code: RefusalCode): Refused => ({ ok: false, code, message: MESSAGES[code] })

/** JSON con le chiavi in ordine: la stessa richiesta dà sempre la stessa impronta. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

export class ToolGate {
  private runs = new Map<string, Run>()
  /** Le conferme in coda, per codice della voce. */
  private queue = new Map<string, QueuedConfirm & { key: string; kind: 'manual' | 'automation' }>()
  /** Pre-consensi e rifiuti dati dalla coda, per (esecuzione, punto, impronta della domanda): valgono una volta. */
  private decisions = new Map<string, Decision>()

  constructor(private deps: GateDeps) {}

  /**
   * Registra il progetto di un'esecuzione, ripulito dalle chiavi non dichiarate.
   * `runId` dato: solo dal codice del principale per conto del motore (ripresa dopo un riavvio), mai dall'interfaccia.
   */
  begin(
    raw: unknown,
    given: BeginOptions = {},
  ): { ok: true; runId: string; projectId: string; dropped: Dropped[] } | { ok: false; code: 'invalid' | 'busy' } {
    const loaded = loadProject(raw)
    if (!loaded.ok) return { ok: false, code: 'invalid' }
    if (given.runId !== undefined && (!given.runId || this.runs.has(given.runId))) return { ok: false, code: 'busy' }
    const { project, dropped } = sanitizeProject(loaded.project)
    // Nessuna esecuzione registrata si scarta: una può aspettare una risposta per ore, e perderla vorrebbe dire
    // rifiutarle ogni strumento. Le finite le toglie gate.end (fine, finestra chiusa, motore fermato). Pieno: si rifiuta.
    if (this.runs.size >= MAX_RUNS) return { ok: false, code: 'busy' }
    const runId = given.runId ?? randomUUID()
    this.runs.set(runId, {
      project,
      web: { readLocal: given.untrusted === true || given.readLocal === true, sites: new Set() },
      kind: given.kind ?? 'manual',
      automationId: given.automationId,
      confirmEffects: given.confirmEffects !== false,
    })
    return { ok: true, runId, projectId: project.id, dropped }
  }

  /** I codici delle esecuzioni registrate adesso (a mano, di finestre chiuse, di automazioni). */
  runIds(): string[] {
    return [...this.runs.keys()]
  }

  end(runId: unknown): void {
    if (!isString(runId)) return
    this.runs.delete(runId)
    for (const [id, item] of this.queue) if (item.runId === runId) this.queue.delete(id)
    for (const [key, decision] of this.decisions) if (decision.runId === runId) this.decisions.delete(key)
  }

  /**
   * Il motore si è fermato: nessuna registrazione resta, perché il motore riparte e registra di nuovo le automazioni
   * con lo stesso codice. Le loro voci in coda e i pre-consensi restano; quelli delle esecuzioni a mano no.
   */
  engineStopped(): void {
    this.runs.clear()
    for (const [id, item] of this.queue) if (item.kind === 'manual') this.queue.delete(id)
    for (const [key, decision] of this.decisions) if (decision.kind === 'manual') this.decisions.delete(key)
  }

  /** Le conferme in coda, dalla più vecchia. */
  queued(): QueuedConfirm[] {
    return [...this.queue.values()].map(({ id, runId, automationId, question, at }) => ({ id, runId, question, at, ...(automationId ? { automationId } : {}) }))
  }

  /**
   * La persona ha scelto una voce della coda: solo ora si apre la finestra di sistema. La risposta vale una volta,
   * per quella esecuzione, quel punto del progetto e quella esatta richiesta. Il chiamante la manda al motore
   * (confirm.answer); il motore ripete la richiesta. La voce lascia la coda prima della finestra: si apre una volta.
   */
  async answerQueued(id: unknown): Promise<{ ok: true; runId: string; allowed: boolean } | { ok: false }> {
    const item = isString(id) ? this.queue.get(id) : undefined
    if (!item) return { ok: false }
    this.queue.delete(item.id)
    const allowed = await this.deps.confirm(item.question)
    this.decisions.set(item.key, { runId: item.runId, kind: item.kind, allowed })
    return { ok: true, runId: item.runId, allowed }
  }

  /**
   * Chiede alla persona: subito con la finestra di sistema se c'è qualcuno davanti, altrimenti in coda.
   * Un pre-consenso si toglie appena trovato: due richieste uguali insieme non lo usano due volte.
   * Una richiesta ha al massimo una domanda (scrittura, strumento di un server, oppure sito).
   */
  private async ask(run: Run, runId: string, key: string, question: Confirmation): Promise<'yes' | 'no' | Refused> {
    // Una risposta già data dalla coda vale prima di tutto: non si chiede due volte la stessa cosa.
    const decided = this.decisions.get(key)
    if (decided) {
      this.decisions.delete(key)
      return decided.allowed ? 'yes' : 'no'
    }
    const attended = run.kind === 'manual' && (this.deps.windowOpen?.() ?? true)
    if (attended) return (await this.deps.confirm(question)) ? 'yes' : 'no'
    const existing = [...this.queue.values()].find((item) => item.key === key)
    if (existing) return { ok: false, code: 'needs-confirm', message: existing.id }
    if (this.queue.size >= MAX_QUEUED) return refuse('refused')
    const id = randomUUID()
    this.queue.set(id, { id, runId, question, at: Date.now(), key, kind: run.kind, ...(run.automationId ? { automationId: run.automationId } : {}) })
    return { ok: false, code: 'needs-confirm', message: id }
  }

  /** Il progetto registrato (ripulito) di un'esecuzione. */
  projectFor(runId: string): Project | null {
    return this.runs.get(runId)?.project ?? null
  }

  /** L'automazione di un'esecuzione registrata, o null (a mano, o non registrata). */
  automationOf(runId: string): string | null {
    return this.runs.get(runId)?.automationId ?? null
  }

  /** Il codice del progetto di un'esecuzione registrata. */
  projectOf(runId: string): string | null {
    return this.runs.get(runId)?.project.id ?? null
  }

  async authorize(input: unknown): Promise<Allowed | Refused> {
    if (!isRecord(input)) return refuse('bad-request')
    const { runId, name, args, folder, server, path, inner, site } = input
    if (!isString(runId) || !isString(name) || !isRecord(args) || !isString(folder)) return refuse('bad-request')
    if (server !== undefined && !isString(server)) return refuse('bad-request')
    if (site !== undefined && !isString(site)) return refuse('bad-request')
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
    // allowedUse ha già controllato che il modulo sia una Conoscenza e che la cartella sia vuota.
    const documents = name === 'knowledge' && !server && knowledgeSource(module.config) === 'project'

    if (server) {
      if (!this.deps.mcp.knows(server, name) || this.deps.mcp.policy(server, name) === 'off') return refuse('unknown-tool')
    } else {
      const def = toolDef(name)
      const folderUsed = name === 'knowledge' ? !documents : def === undefined || usesFolder(def)
      if (folderUsed && !this.deps.grants.hasFolder(projectId, folder)) return refuse('folder-not-approved')
    }

    // L'impronta della richiesta intera (non solo dell'inizio mostrato): un pre-consenso vale solo per questa.
    const print = sha256(canonical({ name, server, folder, path, args }))
    const keyOf = (question: Confirmation['kind']) => `${runId}\u0000${isString(site) ? site : ''}\u0000${question}\u0000${print}`
    const unattended = run.kind === 'automation'

    const serverAlways = server ? this.deps.grants.hasServerTool(projectId, server, name) : false
    if (needsApproval({ name, server, inner: path.length > 1, config: module.config, serverAlways, unattended, confirmEffects: run.confirmEffects })) {
      const arg = (key: string, max = PREVIEW) => (isString(args[key]) ? args[key].slice(0, max) : '')
      const question: Confirmation = server
        ? { kind: 'server-tool', module: names, server, tool: name, args }
        : name === 'move_file'
          ? { kind: 'move', module: names, from: arg('path', 2000), to: arg('to', 200) }
          : name === 'save_draft'
            ? { kind: 'draft', module: names, to: arg('to', 300), subject: arg('subject', 300), text: arg('text') }
            : { kind: 'write', module: names, path: arg('path'), content: arg('content') }
      const answer = await this.ask(run, runId, keyOf(question.kind), question)
      if (answer === 'no') return refuse('refused')
      if (answer !== 'yes') return answer
    }

    let newSite: string | null = null
    if (!server && name === 'fetch_url') {
      const url = isString(args.url) ? args.url : ''
      if (needsSiteApproval(run.web, url)) {
        newSite = siteOf(url) ?? ''
        const answer = await this.ask(run, runId, keyOf('site'), { kind: 'site', module: names, url: url.slice(0, 2000), site: newSite })
        if (answer === 'no') return refuse('refused')
        if (answer !== 'yes') return answer
      }
    }
    if (newSite) run.web.sites.add(newSite)
    return { ok: true, runId, name, args, folder, server, projectId, ...(documents ? { documents: true as const } : {}) }
  }

  /** L'esecuzione ha ricevuto dati del computer senza uno strumento (i ricordi di un modulo Ricordi, dal motore). */
  readLocal(runId: unknown): void {
    const run = typeof runId === 'string' ? this.runs.get(runId) : undefined
    if (run) run.web.readLocal = true
  }

  /** Dopo un uso riuscito: ricorda se l'esecuzione ha letto dati locali. */
  done(allowed: Allowed): void {
    const run = this.runs.get(allowed.runId)
    if (run && readsLocalData({ name: allowed.name, server: allowed.server })) run.web.readLocal = true
  }
}
