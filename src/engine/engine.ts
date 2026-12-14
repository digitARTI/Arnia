// Il motore: riceve i messaggi del processo principale, esegue i progetti, salva eventi e domande
// nell'archivio, chiede al principale strumenti, segreti e permessi. Non sa nulla del trasporto
// (src/engine/index.ts lo collega a parentPort o, nelle prove, a process.send) e non importa Electron.
// Esecuzione affidabile (pacchetto R, docs/tappa-3.md, sezione 4): ogni chiamata a un modello si ripete dal
// registro (replay.ts), ogni strumento passa dal diario (journal.ts), ogni domanda dalla coda (pending.ts);
// all'avvio si riprende ciò che era a metà (recovery.ts); le automazioni passano dal distributore (automations.ts).
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { MemoryVectors, ModelCall, RunEvent, RunMemory, RunNotebooks, ServerTool, ToolRequest } from '../shared/engine'
import { saveSite } from '../shared/engine'
import { fuse, keywordWeight } from '../shared/documents'
import { clampMemory, normalizeNotebook, type MemoryOrigin, type RecalledMemory } from '../shared/memory'
import { LlmError, streamChat, type ChatMessage } from '../shared/openai'
import { readsLocalData, untrustedNotice, wrapUntrusted, type UntrustedSource } from '../shared/policy'
import { loadProject, type Project } from '../shared/project'
import { DOCUMENT_TEXT_TIMEOUT, parseFromMain, parseReply, PROTOCOL_VERSION, type AskAnswer, type FromEngine, type FromMain, type ReplyType, type RunAsk } from '../shared/protocol'
import type { Checkpoint } from '../shared/resume'
import { Automations, type NotifyKind } from './automations'
import { draftIdOf, journalTool, type Verify } from './journal'
import { PendingQueue, type Outcome, type PendingItem, type UnknownEffectAnswer } from './pending'
import { checkpointOf, fileVerifier, planRecovery, resumePoint, settleIntents, unknownQuestion, type Verifier } from './recovery'
import { replayChat } from './replay'
import { pruneArchive, retentionDays } from './retention'
import { dayKey, spendGuard } from './spend'
import { executeRun, resumePlan, type RunPorts } from './runner'
import { SCHEMA_VERSION } from './migrations'
import { openStore, type EffectRow, type RunKind, type RunRow, type RunStatus, type Store } from './store'
import { loginFromSecret, testLogin } from './mail/account'
import { checkAddress } from '../shared/mail'
import { ENGINE_TOOLS, runEngineTool, type EngineToolContext } from './tools'
import { imapSource } from './mail/imap'
import { findDraft } from './mail/draft'
import type { MailSource } from './mail/source'
import { createWebhookHub, DEFAULT_PORT, type WebhookHub } from './triggers/webhook'
import type { Clock } from './triggers/types'

/** Un messaggio verso il principale, senza la versione (la aggiunge `send`). */
type Outgoing = FromEngine extends infer M ? (M extends { v: 1 } ? Omit<M, 'v'> : never) : never

export interface EngineDeps {
  send(message: unknown): void
  /** L'orologio: finto nelle prove. Se manca, quello vero. */
  clock?: Clock
  /** Solo con l'orologio spostabile di sviluppo (dev-clock.ts): porta l'ora avanti. */
  advanceClock?(to: number): void
  now?: () => number
  /** Il collegamento ai servizi AI: finto nelle prove. */
  streamChat?: typeof streamChat
  /** Il file dell'archivio; se manca, `<userData>/archivio.db`. ':memory:' nelle prove. */
  archive?: string
  /** Il controllo degli effetti verificabili dopo un arresto: finto nelle prove. */
  verify?: Verifier
  /** La sorgente di posta (innesco email e mail.test): quella vera (imapflow) se manca, una finta nelle prove. */
  mailSource?: MailSource
  /**
   * Applica a tutto il processo il fuso nuovo che il principale ha letto (voce 4): assegnare process.env.TZ fa
   * rileggere il fuso a Node, anche se ne aveva letto un altro all'avvio. Nelle prove si finge.
   */
  applyZone?(zone: string): void
  /** Quanto aspettare i vettori dei ricordi (memory.nearest) prima di cercare solo per parole: 3 secondi se manca. */
  memoryWait?: number
}

/** Vero se `zone` è un fuso IANA che Intl conosce. */
function knownZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

/** La porta del webhook dalle impostazioni: 47321 se manca o non è valida. 0 (una porta libera) solo per le prove. */
function webhookPortOf(settings: Record<string, unknown>): number {
  const port = settings.webhookPort
  return typeof port === 'number' && Number.isInteger(port) && port >= 0 && port <= 65535 ? port : DEFAULT_PORT
}

/** L'impronta di una chiave del webhook come la dà il principale: 64 cifre esadecimali, 32 byte. */
function digestOf(hex: string): Uint8Array | null {
  return /^[0-9a-f]{64}$/.test(hex) ? new Uint8Array(Buffer.from(hex, 'hex')) : null
}

interface LiveRun {
  controller: AbortController
  seq: number
  automationId: string | null
  /** Perché si è fermata, se non è stata la persona: domanda scaduta. */
  detail?: string
}

interface Profile {
  id: string
  baseUrl: string
  local: boolean
}

/** Quanto aspettare una risposta del principale a una richiesta che non è uno strumento. */
const REQUEST_TIMEOUT = 30_000
/** Quante volte al massimo si chiede la stessa conferma in un punto prima di rinunciare (un principale che non consente mai). */
const MAX_CONFIRM_ROUNDS = 5
/** Quanto aspettare i vettori dei ricordi prima di cercare solo per parole. */
const MEMORY_WAIT = 3_000
/** Quanti ricordi chiedere per parole e per significato prima di fondere i due elenchi. */
const MEMORY_CANDIDATES = 50
/**
 * Al più quanti ricordi del quaderno passano come candidati a memory.nearest (il limite dello schema): in un quaderno
 * più grande passano i più recenti, e i più vecchi si trovano solo per parole.
 */
const MEMORY_SCOPE = 5_000

/** Le esecuzioni che sono prove: dall'editor (anche le riprese) e i Casi di prova. */
const TEST_KINDS: ReadonlySet<RunKind> = new Set(['manual', 'case', 'rerun'])

/** Da dove viene un ricordo, secondo da dove parte l'esecuzione. */
function originOf(kind: RunKind): MemoryOrigin {
  if (kind === 'automation') return 'automation'
  if (kind === 'chat') return 'chat'
  if (kind === 'case') return 'case'
  return 'editor'
}

/** Le parole di un testo, in minuscolo: per riconoscere la frase intera della domanda in un ricordo. */
const wordsOf = (text: string): string[] => text.normalize('NFC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/** Vero se le parole della domanda stanno, di seguito, nel testo: come la ricerca della frase intera. */
function holdsPhrase(text: string, question: string): boolean {
  const phrase = wordsOf(question)
  if (phrase.length === 0) return false
  return ` ${wordsOf(text).join(' ')} `.includes(` ${phrase.join(' ')} `)
}

/** Ogni quanto il motore scrive il tempo rimasto e controlla le domande scadute e la manutenzione. */
const TICK = 30_000

/** Quanto prima di un orario il motore chiede di restare sveglio (App Nap sul Mac, 2.9). */
const BUSY_AHEAD = 3 * 60_000

/** Quanto testo di un file arriva al modello (come `read_file` nel principale, src/main/tools.ts). */
export const MAX_FILE_TEXT = 30_000

/**
 * Il `testo` di un file già nell'involucro, tagliato a `MAX_FILE_TEXT` caratteri con una riga che lo dice al modello.
 * Null se non serve tagliare (o se non è un involucro intero: allora non si tocca).
 */
export function trimFileText(value: string, lang: 'it' | 'en'): { text: string; total: number } | null {
  const match = /^(<file(?:\s[^>\n]*)?>)\n([\s\S]*)\n<\/file>$/.exec(value)
  if (!match || match[2].length <= MAX_FILE_TEXT) return null
  const inner = match[2]
  const rest = inner.length - MAX_FILE_TEXT
  const note = lang === 'it' ? `[Testo tagliato: altri ${rest} caratteri non mostrati.]` : `[Text cut: ${rest} more characters not shown.]`
  return { text: `${match[1]}\n${inner.slice(0, MAX_FILE_TEXT)}\n${note}\n</file>`, total: inner.length }
}

/** Un testo che l'innesco ha già chiuso nell'involucro, con niente fuori e nessun altro tag dentro. */
function alreadyWrapped(value: string, source: UntrustedSource): boolean {
  const match = new RegExp(`^<${source}(?:\\s[^>\\n]*)?>\\n([\\s\\S]*)\\n</${source}>$`).exec(value)
  return match !== null && !/<\s*\/?\s*(?:email|webhook|file)/i.test(match[1])
}

/** L'avviso sui dati da fuori in testa alle istruzioni del modello (2.6, punto 5). */
function withNotice(messages: ChatMessage[], notice: string): ChatMessage[] {
  const [first, ...rest] = messages
  if (first?.role === 'system') return [{ ...first, content: `${notice}\n\n${first.content}` }, ...rest]
  return [{ role: 'system', content: notice }, ...messages]
}

/** Il modulo del progetto a cui appartiene un punto: «ciclo[2]/agente#3» → «ciclo», «agente#3» → «agente». */
/** Gli stati di un'esecuzione che una ripresa continua (stessa serie, stesse chiavi dei ricordi). */
const SERIES = new Set<RunStatus>(['stopped', 'interrupted', 'error'])

export function moduleOfSite(site: string): string {
  return site.split('/')[0].replace(/#.*$/, '').replace(/\[.*\]$/, '')
}

const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

const TEXTS = {
  it: {
    approval: (name: string) => [`${name} ti chiede una risposta`, 'Apri le approvazioni in attesa.'],
    failed: (name: string) => [`${name} non è riuscita`, 'Apri la cronologia per sapere perché.'],
    unknownTitle: 'Arnia si è fermata a metà di un’azione',
    unknown: (moduleId: string, tool: string) =>
      `Arnia si è fermata mentre ${moduleId} stava usando ${tool}. Non sa se l’azione è avvenuta. Approva per rifarla, rifiuta per fermare l’esecuzione.`,
    tooManyRecoveries: (name: string) => [`${name} si è fermata`, 'Si è fermata più volte durante la ripresa.'],
  },
  en: {
    approval: (name: string) => [`${name} needs an answer`, 'Open the pending approvals.'],
    failed: (name: string) => [`${name} did not succeed`, 'Open the history to find out why.'],
    unknownTitle: 'Arnia stopped in the middle of an action',
    unknown: (moduleId: string, tool: string) =>
      `Arnia stopped while ${moduleId} was using ${tool}. It does not know whether the action happened. Approve to do it again, reject to stop the run.`,
    tooManyRecoveries: (name: string) => [`${name} has stopped`, 'It stopped several times while recovering.'],
  },
}

/** Le caselle delle notifiche di un'automazione: `success` spenta se manca, le altre accese. */
function wants(json: string, kind: NotifyKind): boolean {
  let choices: Record<string, unknown> = {}
  try {
    choices = (JSON.parse(json) as Record<string, unknown> | null) ?? {}
  } catch {
    // Caselle illeggibili: valgono quelle predefinite.
  }
  if (kind === 'engine') return true
  return kind === 'success' ? choices.success === true : choices[kind] !== false
}

export class Engine {
  private store: Store | null = null
  private pending: PendingQueue | null = null
  private automations: Automations | null = null
  private profiles = new Map<string, Profile>()
  private settings: Record<string, unknown> = {}
  private lang: 'it' | 'en' = 'it'
  private runs = new Map<string, LiveRun>()
  private requests = new Map<number, { type: ReplyType; resolve: (body: unknown) => void; reject: (error: unknown) => void }>()
  private nextId = 1
  private clock: Clock
  private now: () => number
  private chatWith: typeof streamChat
  private verify: Verifier
  /** Il server del webhook (W), creato all'apertura dell'archivio e passato al distributore. */
  private hub: WebhookHub | null = null
  private ticker: unknown = null
  /** L'ultimo `busy` mandato al principale. */
  private busy = false
  /** Il tempo rimasto di ogni esecuzione: l'ultimo detto e quando. */
  private budgets = new Map<string, { left: number; at: number }>()
  /** Il fuso detto dal principale con `system timezone`; prima, quello del processo. */
  private zone: string | null = null

  constructor(private deps: EngineDeps) {
    this.clock = deps.clock ?? (deps.now ? { ...realClock, now: deps.now } : realClock)
    this.now = () => this.clock.now()
    this.chatWith = deps.streamChat ?? streamChat
    this.verify = deps.verify ?? fileVerifier
  }

  private send(message: Outgoing): void {
    this.deps.send({ v: PROTOCOL_VERSION, ...message })
  }

  private log(level: 'info' | 'warn' | 'error', text: string): void {
    this.send({ type: 'log', level, text: text.slice(0, 4000) })
  }

  private reply(re: number, body: unknown): void {
    this.send({ type: 'reply', re, body })
  }

  /**
   * Una notifica per il sistema (pacchetto Y). Per un'automazione valgono le sue caselle ("Quando riesce" spenta se
   * manca, "Quando non riesce" e "Quando chiede un'approvazione" accese, decisione 11.6), e il titolo è il suo nome:
   * il principale mostra solo quello, perché una notifica si legge anche a schermo bloccato.
   */
  private notify(kind: NotifyKind, title: string, body: string, ids: { automationId?: string; runId?: string } = {}): void {
    if (ids.automationId) {
      const automation = this.store?.automationOf(ids.automationId)
      if (automation) {
        if (!wants(automation.notify_json, kind)) return
        title = automation.name
      }
    }
    this.send({ type: 'notify', kind, title: title.slice(0, 200), body: body.slice(0, 500), ...ids })
  }

  private texts() {
    return TEXTS[this.lang]
  }

  /** Una richiesta al principale; la risposta si convalida con lo schema di quel tipo. */
  private request<T extends ReplyType>(type: T, body: Record<string, unknown>, timeout = REQUEST_TIMEOUT): Promise<unknown> {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = timeout > 0 ? setTimeout(() => (this.requests.delete(id), reject({ code: 'timeout', message: 'The main process did not answer.' })), timeout) : null
      this.requests.set(id, {
        type,
        resolve: (value) => (timer && clearTimeout(timer), resolve(value)),
        reject: (error) => (timer && clearTimeout(timer), reject(error)),
      })
      this.send({ type, id, ...body } as Outgoing)
    })
  }

  /** Un messaggio dal principale, non ancora convalidato. */
  receive(raw: unknown): void {
    const parsed = parseFromMain(raw)
    if (!parsed.ok) {
      console.error('[arnia] messaggio non valido', parsed.error)
      const id = (raw as { id?: unknown } | null)?.id
      if (typeof id === 'number' && Number.isInteger(id) && id >= 0) this.reply(id, { ok: false, code: 'bad-message' })
      return
    }
    void this.handle(parsed.message).catch((error: unknown) => this.log('error', `motore: ${String(error)}`))
  }

  private async handle(message: FromMain): Promise<void> {
    switch (message.type) {
      case 'reply': {
        const waiting = this.requests.get(message.re)
        if (!waiting) return
        this.requests.delete(message.re)
        const body = parseReply(waiting.type, message.body)
        if (body.ok) waiting.resolve(body.message)
        else waiting.reject({ code: 'bad-message', message: body.error })
        return
      }
      case 'hello':
        this.configure(message)
        return this.reply(message.id, this.open(message.userData))
      case 'config.update':
        return this.configure(message)
      case 'ping':
        return this.reply(message.id, { pong: true })
      case 'run.start':
        return this.reply(message.id, this.startRun(message))
      case 'run.answer':
        return this.answer(message.runId, message.askId, message.answer)
      case 'run.stop':
        return void this.stop(message.runId)
      case 'runs.stopAll':
        return this.reply(message.id, { stopped: this.stopAll() })
      case 'history.run':
        return this.reply(message.id, this.history(message.runId))
      case 'history.query':
        return this.reply(message.id, this.query(message.filter, message.cursor, message.limit ?? 50))
      case 'automations.list':
        return this.reply(message.id, { items: this.automations?.list() ?? [], paused: this.automations?.paused() ?? false })
      case 'automations.pause':
        return this.automations?.pause(message.paused)
      case 'automation.save':
        return this.reply(message.id, this.automations?.save(message.definition, message.snapshot, message.ledger) ?? { ok: false, code: 'no-archive' })
      case 'automation.remove':
        return this.reply(message.id, this.automations?.remove(message.automationId) ?? { ok: false })
      case 'automation.setEnabled':
        return this.reply(message.id, this.automations?.setEnabled(message.automationId, message.enabled) ?? { ok: false })
      case 'automation.runNow':
        return this.reply(message.id, this.automations?.runNow(message.automationId) ?? { ok: false, code: 'no-archive' })
      case 'pending.list':
        return this.reply(message.id, { items: this.pending?.list() ?? [] })
      case 'pending.answer':
        return this.reply(message.id, { ok: this.answerPending(message.pendingId, message.answer) })
      case 'confirm.answer':
        // Solo dal codice del principale, dopo una finestra di sistema (2.5).
        return void this.pending?.answer(message.pendingId, message.allowed, 'native')
      case 'shutdown':
        this.shutdown(message.reason)
        return this.reply(message.id, { ok: true })
      case 'system':
        return this.system(message.event, message.zone)
      case 'dev.clock':
        // Senza l'orologio spostabile (l'app installata) non succede niente.
        if (!this.deps.advanceClock) return
        this.deps.advanceClock(message.to)
        this.log('info', `orologio di prova portato a ${new Date(message.to).toISOString()}`)
        return
      case 'system.events':
        return this.reply(message.id, { items: this.systemEvents(message) })
      case 'mail.test':
        return this.reply(message.id, await this.mailTest(message.accountId))
      case 'webhook.rekey':
        return this.rekey(message.automationId, message.digest)
      case 'automation.setAskEffects':
        return this.reply(message.id, this.automations?.setAskEffects(message.automationId, message.askEffects) ?? { ok: false })
      case 'automation.setOptions':
        return this.reply(message.id, this.automations?.setOptions(message.automationId, message.options) ?? { ok: false, code: 'no-archive' })
      case 'automation.snapshot': {
        const row = this.store?.automationOf(message.automationId)
        const snapshot = row ? this.store!.snapshotOf(row.snapshot_hash) : null
        return this.reply(message.id, snapshot ? { ok: true, snapshot } : { ok: false, code: 'unknown-automation' })
      }
      case 'history.rerun':
        return this.reply(message.id, this.automations?.rerun(message.runId) ?? { ok: false, code: 'no-archive' })
      case 'memory.fingerprints':
        return this.reply(message.id, { items: this.store?.memoryFingerprints(message.projectId, message.after, message.limit) ?? [] })
      case 'memory.texts':
        return this.reply(message.id, { items: this.store?.memoryById(message.ids) ?? [] })
      case 'memory.notebooks':
        return this.reply(message.id, { items: this.store?.notebooksOf(message.projectId) ?? [] })
      case 'memory.list':
        return this.reply(message.id, { items: this.store?.memoriesOf(message.projectId, message.notebook, message.before, message.limit) ?? [] })
      case 'memory.get':
        return this.reply(message.id, this.store?.memoryById([message.memoryId])[0] ?? null)
      case 'memory.add': {
        const store = this.store
        if (!store) return this.reply(message.id, null)
        const { id: _id, type: _type, v: _v, ...entry } = message
        const row = store.addMemory(entry)
        this.memoryChanged(row.projectId, [row], [])
        return this.reply(message.id, row)
      }
      case 'memory.update': {
        const row = this.store?.updateMemory(message.memoryId, message.text, message.at, { byPerson: true }) ?? null
        if (row) this.memoryChanged(row.projectId, [row], [])
        return this.reply(message.id, row)
      }
      case 'memory.delete': {
        const row = this.store?.memoryById([message.memoryId])[0]
        const ok = row !== undefined && this.store!.deleteMemory(message.memoryId)
        if (row && ok) this.memoryChanged(row.projectId, [], [row.id])
        return this.reply(message.id, { ok })
      }
      case 'memory.search': {
        // Come il richiamo di un modulo: parole e significato fusi; nella sezione anche i ricordi di prova e di ogni esecuzione.
        const { memories } = await this.recall(
          message.projectId,
          message.notebook,
          message.question,
          message.limit,
          { excludeRun: message.excludeRun, includeTests: message.includeTests },
          new AbortController().signal,
        )
        return this.reply(message.id, { ids: memories.map((m) => m.id) })
      }
      case 'memory.createNotebook':
        return this.reply(message.id, { created: this.store?.createNotebook(message.projectId, message.notebook, message.at) ?? false })
      case 'memory.deleteTests': {
        const ids = this.store?.memoryIdsOf(message.projectId, message.notebook, true) ?? []
        const removed = this.store?.deleteTestMemories(message.projectId, message.notebook) ?? 0
        this.memoryChanged(message.projectId, [], ids)
        return this.reply(message.id, { removed })
      }
      case 'memory.renameNotebook':
        // I vettori stanno per codice del ricordo: cambiare quaderno non li tocca.
        return this.reply(message.id, { moved: this.store?.renameNotebook(message.projectId, message.from, message.to) ?? 0 })
      case 'memory.deleteNotebook': {
        const ids = this.store?.memoryIdsOf(message.projectId, message.notebook, false) ?? []
        const removed = this.store?.deleteNotebook(message.projectId, message.notebook) ?? 0
        this.memoryChanged(message.projectId, [], ids)
        return this.reply(message.id, { removed })
      }
      case 'memory.projects':
        return this.reply(message.id, { ids: this.store?.memoryProjects() ?? [] })
      case 'memory.purge':
        // I vettori di un progetto cancellato se ne vanno con il loro archivio (il principale, memory.drop): qui nessun avviso.
        return this.reply(message.id, { removed: this.store?.purgeMemories(message.projectId) ?? 0 })
      default: {
        // Ogni richiesta del protocollo ha il suo caso: qui non arriva niente (il compilatore lo controlla).
        const unexpected: never = message
        return unexpected
      }
    }
  }

  private configure(message: Extract<FromMain, { type: 'hello' } | { type: 'config.update' }>): void {
    if (message.lang) this.lang = message.lang
    if (message.profiles) {
      this.profiles = new Map(message.profiles.map((p) => [p.id, p]))
      // Un servizio passato da sul computer a in rete cambia quali scelte servono alle automazioni: il pannello rilegge.
      if (message.type === 'config.update' && this.automations) this.send({ type: 'automations.changed' })
    }
    if (message.settings) {
      const before = webhookPortOf(this.settings)
      this.settings = { ...this.settings, ...message.settings }
      // La porta del webhook cambiata nelle Impostazioni: il server si riaccende sulla nuova (W).
      if (this.store && webhookPortOf(this.settings) !== before) void this.hub?.setPort(webhookPortOf(this.settings))
    }
  }

  /**
   * Y inoltra sospensione e risveglio di powerMonitor, lo sblocco dello schermo e il cambio di fuso. Al risveglio
   * l'orario e l'email controllano subito e la cartella si rilegge (O, C, E); alla sospensione l'email chiude il
   * collegamento. Sospensione, risveglio e fuso lasciano una riga nell'archivio (voce 15); lo sblocco no.
   */
  private system(event: 'resume' | 'suspend' | 'timezone' | 'shutdown' | 'unlock', zone: string | undefined): void {
    if (event === 'timezone') {
      if (!zone || !knownZone(zone)) return
      const before = this.currentZone()
      this.zone = zone
      // Anche Date e Intl del processo: le frasi e i giorni delle spese seguono il fuso nuovo.
      ;(this.deps.applyZone ?? ((z: string) => void (process.env.TZ = z)))(zone)
      if (zone !== before) this.record('timezone', zone)
      this.automations?.wake()
      return
    }
    if (event === 'suspend' || event === 'resume') this.record(event, null)
    if (event === 'resume' || event === 'unlock') this.automations?.wake()
    else if (event === 'suspend') this.automations?.sleep()
  }

  /** Il fuso in uso: quello detto dal principale, altrimenti quello del processo. */
  private currentZone(): string {
    return this.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  }

  /** Una riga negli eventi del sistema; un archivio che non risponde non ferma niente. */
  private record(event: 'suspend' | 'resume' | 'timezone' | 'start' | 'stop', detail: string | null): void {
    try {
      this.store?.addSystemEvent(event, detail, this.now())
    } catch (error) {
      this.log('error', `archivio: ${String(error)}`)
    }
  }

  private systemEvents(filter: { from?: number; to?: number; limit?: number }): { at: number; event: string; detail: string | null }[] {
    try {
      return this.store?.systemEvents(filter) ?? []
    } catch (error) {
      this.log('error', `archivio: ${String(error)}`)
      return []
    }
  }

  /** La prova del collegamento di un account di posta (mail.test, E): la password la dà il principale solo per la prova. */
  private async mailTest(accountId: string): Promise<{ ok: true; folders: { path: string; name: string; specialUse?: string }[] } | { ok: false; code: string }> {
    const login = await this.mailLogin(accountId)
    if (!login) return { ok: false, code: 'no-account' }
    const result = await testLogin(this.deps.mailSource ?? imapSource(), login)
    if (!result.ok) return result
    // Al più 500 cartelle, con nomi corti: lo schema della risposta lo vuole.
    return {
      ok: true,
      folders: result.folders.slice(0, 500).map((f) => ({
        path: f.path.slice(0, 1000),
        name: f.name.slice(0, 1000),
        ...(f.specialUse ? { specialUse: f.specialUse.slice(0, 100) } : {}),
      })),
    }
  }

  /**
   * L'account di posta con la password, dal principale. Il valore non si scrive mai in archivio né nel registro.
   * `runId`: per la bozza di un'esecuzione, così il principale la concede anche a "Esegui ora" con l'automazione spenta.
   */
  private async mailLogin(accountId: string, runId?: string) {
    try {
      const secret = (await this.request('secret.get', { kind: 'imap', of: accountId, ...(runId ? { runId } : {}) })) as { ok: boolean; value?: string }
      return secret.ok && typeof secret.value === 'string' ? loginFromSecret(secret.value) : null
    } catch {
      return null
    }
  }

  /** Il testo di un PDF o Word arrivato in una cartella osservata, dal principale. null se non si legge. */
  private async documentText(path: string): Promise<{ text: string; more: number } | null> {
    try {
      const reply = (await this.request('document.text', { path }, DOCUMENT_TEXT_TIMEOUT)) as { text: string | null; more: number }
      return reply.text === null ? null : { text: reply.text, more: reply.more }
    } catch {
      return null
    }
  }

  /** L'impronta della chiave di un webhook, dal principale (solo per un'automazione registrata). */
  private async webhookDigest(automationId: string): Promise<Uint8Array | null> {
    try {
      const secret = (await this.request('secret.get', { kind: 'webhook-digest', of: automationId })) as { ok: boolean; value?: string }
      return secret.ok && typeof secret.value === 'string' ? digestOf(secret.value) : null
    } catch {
      return null
    }
  }

  /** Una chiave nuova per un webhook avviato: la vecchia smette di valere subito, senza fermare l'innesco. */
  private rekey(automationId: string, hex: string): void {
    const row = this.store?.automationOf(automationId)
    const digest = digestOf(hex)
    if (!row || row.trigger_kind !== 'webhook' || !digest) return
    const path = (JSON.parse(row.trigger_json) as { path?: unknown } | null)?.path
    if (typeof path === 'string') this.hub?.rekey(path, digest)
  }

  /** Apre l'archivio e fa la ripresa (4.3): le esecuzioni a mano diventano interrotte, le automazioni ripartono. */
  private open(userData: string): { schema: number | 'newer'; recovering: boolean } {
    if (this.store) return { schema: SCHEMA_VERSION, recovering: false }
    let schema: number | 'newer' = 1
    try {
      const opened = openStore(this.deps.archive ?? join(userData, 'archivio.db'), { now: this.now })
      if (opened.recovered) this.log('warn', `archivio: ${opened.recovered}`)
      this.store = opened.store
      schema = opened.schema
    } catch (error) {
      this.log('error', `archivio non aperto: ${String(error)}`)
    }
    // Senza archivio (o con uno più recente) le esecuzioni a mano funzionano lo stesso, ma non restano salvate.
    const durable = this.store !== null
    if (!this.store) this.store = openStore(':memory:', { now: this.now }).store!
    const store = this.store
    this.record('start', null)
    this.pending = new PendingQueue(store, this.now, (count) => this.send({ type: 'pending.changed', count }))
    // Il webhook locale (W): un solo server per motore, con la porta delle Impostazioni. Lingua, pausa e registro si
    // leggono a ogni uso; l'impronta delle chiavi la dà il principale. Passato al distributore come gli altri inneschi.
    if (this.hub) void this.hub.setPort(webhookPortOf(this.settings))
    else {
      const automationsOf = () => this.automations
      this.hub = createWebhookHub({
        port: webhookPortOf(this.settings),
        lang: () => this.lang,
        paused: () => automationsOf()?.paused() ?? false,
        log: (level, text) => this.log(level, `webhook: ${text}`),
      })
    }
    const hub = this.hub
    this.automations = new Automations({
      store,
      clock: this.clock,
      lang: () => this.lang,
      settings: () => this.settings,
      timeZone: () => this.currentZone(),
      launch: (run, recovered) => void this.launch(run, recovered),
      stopRun: (runId) => void this.stop(runId),
      notify: (kind, title, body, ids) => this.notify(kind, title, body, ids),
      changed: () => this.send({ type: 'automations.changed' }),
      log: (level, text) => this.log(level, text),
      local: (id) => this.profiles.get(id)?.local,
      mailLogin: (accountId) => this.mailLogin(accountId),
      documentText: (path) => this.documentText(path),
      ...(this.deps.mailSource ? { mailSource: this.deps.mailSource } : {}),
      webhook: { hub, secretDigest: (automationId) => this.webhookDigest(automationId) },
    })
    const plan = planRecovery(store, this.verify, this.now())
    if (plan.interrupted.length > 0) this.log('info', `archivio: ${plan.interrupted.length} esecuzioni interrotte`)
    for (const run of plan.failed) {
      const [title, body] = this.texts().tooManyRecoveries(run.project_name)
      this.notify('error', title, body, { runId: run.id, ...(run.automation_id ? { automationId: run.automation_id } : {}) })
    }
    const automations = this.automations
    // Prima la risposta a hello, poi la ripresa: il principale deve poter rispondere a gate.begin.
    const pending = this.pending
    setImmediate(() => {
      // Chiuso subito dopo l'apertura: niente da riprendere.
      if (this.store !== store) return
      // Il numero delle domande in coda per l'icona, subito (Y): poi a ogni cambiamento.
      this.send({ type: 'pending.changed', count: pending.count() })
      automations.resume(plan.resume)
      automations.pump()
      automations.startAll()
    })
    this.tick()
    return { schema: durable ? schema : schema === 'newer' ? 'newer' : SCHEMA_VERSION, recovering: plan.resume.length > 0 }
  }

  /** Il battito interno: tempo rimasto, domande scadute, manutenzione dell'archivio una volta al giorno. */
  private tick(): void {
    this.ticker = this.clock.setTimeout(() => {
      try {
        this.saveBudgets()
        for (const item of this.pending?.expire() ?? []) {
          const run = this.runs.get(item.runId)
          if (run) run.detail = 'expired'
        }
        this.maintain()
        this.updateBusy()
      } catch (error) {
        this.log('error', `archivio: ${String(error)}`)
      }
      this.tick()
    }, TICK)
  }

  /** Dice al principale se tenere sveglio il processo: un'esecuzione in corso, o un orario entro pochi minuti. */
  private updateBusy(): void {
    const due = this.automations?.nearestDue() ?? null
    const busy = this.runs.size > 0 || (due !== null && due - this.now() <= BUSY_AHEAD)
    if (busy === this.busy) return
    this.busy = busy
    this.send({ type: 'busy', busy })
  }

  /** Ogni 30 secondi di lavoro si scrive il tempo rimasto (4.4). Le attese della persona non contano. */
  private saveBudgets(): void {
    const at = this.now()
    for (const [runId, budget] of this.budgets) {
      if (this.pending?.waitingFor(runId)) {
        budget.at = at
        continue
      }
      budget.left = Math.max(budget.left - (at - budget.at), 0)
      budget.at = at
      this.store?.setBudget(runId, budget.left)
    }
  }

  /** Copia e pulizia una volta al giorno, quando nessuna esecuzione è in corso (3.4, 3.5). */
  private maintain(): void {
    const store = this.store
    if (!store || this.runs.size > 0) return
    const today = dayKey(this.now())
    if (store.meta('maintenance-day') === today) return
    store.setMeta('maintenance-day', today)
    const pruned = pruneArchive(store, this.now(), retentionDays(this.settings.historyDays))
    if (pruned.removed > 0) this.log('info', `archivio: ${pruned.removed} esecuzioni vecchie tolte${pruned.overCap ? ' (oltre il tetto di dimensione)' : ''}`)
    if (pruned.overCap) store.setMeta('pruned-over-cap', String(this.now()))
    store.backup()
  }

  /** Ciò che resta dell'ultima esecuzione a mano di questo progetto: serve a riprenderla, anche dopo un riavvio. */
  private checkpoint(projectId: string): { checkpoint: Checkpoint; last: { id: string; snapshotHash: string } } | null {
    const last = this.store?.lastRun(projectId, 'manual')
    if (!last || !this.store) return null
    const loaded = loadProject(this.store.snapshotOf(last.snapshotHash))
    if (!loaded.ok) return null
    return { checkpoint: checkpointOf(this.store, last.id, loaded.project), last }
  }

  private startRun(message: Extract<FromMain, { type: 'run.start' }>): { ok: true; kept: string[] } | { ok: false; code: string } {
    if (this.runs.has(message.runId)) return { ok: false, code: 'busy' }
    const loaded = loadProject(message.project)
    if (!loaded.ok) return { ok: false, code: 'invalid' }
    const project = loaded.project
    const before = message.kind === 'manual' ? this.checkpoint(project.id) : null
    const plan = resumePlan(before?.checkpoint ?? null, project, message.mode)
    if (plan === 'nothing') return { ok: false, code: 'nothing-to-resume' }

    const runId = message.runId
    const run: LiveRun = { controller: new AbortController(), seq: 0, automationId: null }
    this.runs.set(runId, run)
    this.updateBusy()
    const at = this.now()
    try {
      const hash = this.store?.saveSnapshot(project)
      if (hash) this.store!.insertRun({ id: runId, kind: message.kind, snapshotHash: hash, projectName: project.name, conversationId: message.conversationId, at })
      // "Riprendi" dopo un arresto o dopo Ferma, sulla stessa copia del progetto: il diario dell'esecuzione passa a
      // questa, così il modulo che era a metà non ripete effetti né richieste (decisioni 11.5 e 11). Gli intenti
      // rimasti senza esito si decidono come dopo un arresto: verificati fatti, oppure sconosciuti (si chiede).
      // Dopo un errore no: riprendere serve a ritentare. Con il progetto cambiato nemmeno: il modulo si rifà.
      const previous = before ? this.store!.runOf(before.last.id) : null
      const status = previous?.status
      // Una ripresa di un'esecuzione non finita (fermata, interrotta o in errore) continua la serie: i suoi Salva nella
      // memoria hanno le chiavi della prima esecuzione, così un ricordo già scritto si riscrive invece di raddoppiare.
      // Riparti da qui dopo un'esecuzione riuscita è un'esecuzione nuova: i suoi ricordi si aggiungono.
      if (hash && plan && previous && SERIES.has(previous.status)) this.store!.setMemoryScope(runId, previous.memory_scope ?? previous.id)
      if (hash && plan && before && before.last.snapshotHash === hash && (status === 'interrupted' || status === 'stopped')) {
        settleIntents(this.store!, before.last.id, this.verify, at)
        this.store!.adoptJournal(before.last.id, runId)
      }
      // I valori dei moduli tenuti restano nel punto di ripresa di questa esecuzione.
      for (const id of plan?.done ?? []) {
        const values = Object.fromEntries(Object.entries(plan!.values).filter(([key]) => key.startsWith(`${id}.`)))
        this.store?.appendEvent(runId, run.seq++, { type: 'values', moduleId: id, values }, at)
      }
    } catch (error) {
      this.log('error', `archivio: ${String(error)}`)
    }
    // La memoria della Conversazione sta nell'archivio, per codice di conversazione: un riavvio del motore non la perde.
    const memory = message.kind === 'chat' && message.conversationId ? this.memory(message.conversationId) : undefined
    // Prima la risposta a run.start, poi gli eventi: si comincia al giro successivo.
    setImmediate(() => void this.execute(runId, run, project, message, plan, memory))
    return { ok: true, kept: plan?.done ?? [] }
  }

  /** La memoria di una Conversazione nell'archivio. Un valore illeggibile vale come nessun messaggio. */
  private memory(conversationId: string): RunMemory {
    return {
      get: (key) => {
        try {
          const json = this.store?.memoryOf(conversationId, key)
          const messages = json ? (JSON.parse(json) as unknown) : null
          return Array.isArray(messages) ? (messages as ChatMessage[]) : undefined
        } catch {
          return undefined
        }
      },
      set: (key, messages) => {
        try {
          this.store?.setMemory(conversationId, key, JSON.stringify(messages), this.now())
        } catch (error) {
          this.log('error', `archivio: ${String(error)}`)
        }
      },
    }
  }

  /** Le porte di un'esecuzione, con ripetizione, diario e coda delle domande. */
  private ports(
    runId: string,
    run: LiveRun,
    options: { automationId: string | null; kind: RunKind; originName?: string; expiresAt?: () => number | null; guard?: ReturnType<typeof spendGuard>; untrusted?: boolean },
  ): RunPorts {
    const store = this.store!
    const notice = untrustedNotice(this.lang)
    // Per ogni modulo del progetto: quante risposte e quanti esiti del suo passo vengono dal registro, e quante azioni
    // con effetti si sono fatte davvero. Un passo con qualcosa dal registro e nessuna azione rifatta (una ripresa dopo
    // un arresto) esce con `replayed: true`. Una chiamata nuova al modello non è un'azione: non toglie il segno.
    const sources = new Map<string, { record: number; live: number }>()
    const onSource = (site: string, from: 'record' | 'live') => {
      const moduleId = moduleOfSite(site)
      const count = sources.get(moduleId) ?? { record: 0, live: 0 }
      count[from]++
      sources.set(moduleId, count)
    }
    const base: RunPorts = {
      emit: (event) => {
        if (event.type !== 'step') return this.emit(runId, run, event)
        const count = sources.get(event.moduleId)
        // Il passo di un modulo interno (via) non chiude il conto del modulo esterno che lo contiene.
        if (!event.via) sources.delete(event.moduleId)
        this.emit(runId, run, count && count.record > 0 && count.live === 0 ? ({ ...event, replayed: true } as RunEvent) : event)
      },
      local: (id) => this.profiles.get(id)?.local === true,
      // Dati da fuori: il modello riceve sempre l'avviso, anche alla ripresa (fa parte della richiesta registrata).
      chat: (call, onDelta, s) => this.chat(runId, options.untrusted ? { ...call, messages: withNotice(call.messages, notice) } : call, onDelta, s),
      tool: (request, s) => this.tool(runId, run, request, s),
      serverTools: (servers, s) => this.serverTools(runId, servers, s),
      ask: (ask, site, s) => this.ask(runId, run, ask, site, s, options),
      notebooks: this.notebooks(runId, options.kind, options.originName ?? null),
    }
    return {
      ...base,
      chat: replayChat({ store, runId, automationId: options.automationId, now: this.now, local: base.local, guard: options.guard, onSource }, base.chat),
      tool: journalTool(
        {
          store,
          runId,
          now: this.now,
          askUnknown: (effect, s) => this.askUnknown(runId, run, effect, s, options),
          stop: () => run.controller.abort(),
          check: (verify) => this.checkDraft(runId, run, verify),
          onSource,
        },
        base.tool,
      ),
    }
  }

  private async execute(
    runId: string,
    run: LiveRun,
    project: Project,
    message: Extract<FromMain, { type: 'run.start' }>,
    plan: { done: string[]; values: Record<string, unknown> } | null,
    memory: RunMemory | undefined,
  ): Promise<void> {
    const signal = run.controller.signal
    let outcome: 'done' | 'stopped' | 'error' = 'error'
    try {
      outcome = await executeRun(
        {
          project,
          kind: message.kind,
          mode: message.mode,
          message: message.message,
          answers: message.answers,
          lang: message.lang ?? this.lang,
          resume: plan ?? undefined,
          memory,
          now: this.now,
        },
        this.ports(runId, run, { automationId: null, kind: message.kind }),
        signal,
      )
    } catch (error) {
      this.log('error', `esecuzione ${runId}: ${String(error)}`)
      this.emit(runId, run, { type: 'error', code: 'module', cause: { message: String(error) } })
    } finally {
      this.runs.delete(runId)
      this.updateBusy()
      try {
        this.store?.endRun(runId, outcome, '', this.now())
      } catch (error) {
        this.log('error', `archivio: ${String(error)}`)
      }
      this.send({ type: 'run.ended', runId, outcome, summary: '' })
    }
  }

  /** Un'esecuzione di automazione: nuova dal distributore, o ripresa dopo un arresto (4.3, passi 7-10). */
  private async launch(row: RunRow, recovered: boolean): Promise<void> {
    const store = this.store!
    const runId = row.id
    const finish = (status: 'refused' | 'error', detail: string) => {
      if (this.store !== store) return
      store.setRunStatus(runId, status, detail, this.now())
      this.automations?.ended(runId)
    }
    const automation = row.automation_id ? store.automationOf(row.automation_id) : null
    if (!automation) return finish('refused', 'removed')
    const point = recovered ? resumePoint(store, row) : null
    const loaded = point ? { ok: true as const, project: point.project } : loadProject(store.snapshotOf(row.snapshot_hash ?? ''))
    if (!loaded.ok) return finish('error', 'invalid-snapshot')
    const project = loaded.project
    const trigger = (JSON.parse(row.trigger_json ?? 'null') ?? { fields: {}, untrusted: false }) as { fields?: Record<string, string>; untrusted?: boolean }

    // Passo 7: il principale registra l'esecuzione nel cancello con lo stesso codice. Lo stato web si ricostruisce.
    // Anche un richiamo di ricordi fatto prima dell'arresto: non lascia effetti, ma il suo passo è nel registro.
    const recalled = () => store.eventsOf(runId).some((e) => e.type === 'step' && ((e as { memory?: { recalled?: number } }).memory?.recalled ?? 0) > 0)
    const readLocal =
      trigger.untrusted === true ||
      store.effectsOf(runId).some((e) => e.status === 'done' && readsLocalData({ name: e.tool, server: e.server ?? undefined })) ||
      (recovered && recalled())
    let gate: { ok: boolean; code?: string }
    try {
      // Anche l'innesco salvato: il principale lo confronta con quello consentito dalla persona.
      const savedTrigger = { kind: automation.trigger_kind, config: JSON.parse(automation.trigger_json) as unknown }
      gate = (await this.request('gate.begin', {
        runId,
        project,
        automationId: automation.id,
        trigger: savedTrigger,
        ...(recovered || readLocal ? { web: { readLocal } } : {}),
      })) as { ok: boolean; code?: string }
    } catch (error) {
      gate = { ok: false, code: (error as { code?: string }).code ?? 'gate' }
    }
    if (!gate.ok) return finish('refused', gate.code ?? 'refused')
    if (this.store !== store) return

    const run: LiveRun = { controller: new AbortController(), seq: store.maxSeq(runId) + 1, automationId: automation.id }
    this.runs.set(runId, run)
    this.updateBusy()
    const budget = row.budget_left_ms ?? project.permissions.maxMinutes * 60_000
    store.runStarted(runId, budget, this.now())
    this.budgets.set(runId, { left: budget, at: this.now() })
    const options = {
      automationId: automation.id,
      kind: 'automation' as const,
      originName: automation.name,
      expiresAt: () => this.now() + automation.pending_hours * 3_600_000,
      guard: spendGuard(store, automation, this.now),
      untrusted: trigger.untrusted === true,
    }
    // Passo 10: il Registro dice che la ripresa ricostruisce i passi senza ripetere azioni.
    if (recovered) {
      this.emit(runId, run, { type: 'recovered', kept: point?.resume?.done ?? [] } as unknown as RunEvent)
      // Passo 6: una domanda per ogni effetto sconosciuto, subito in coda.
      for (const effect of store.effectsOf(runId).filter((e) => e.status === 'unknown')) {
        store.askOnce({ id: `${runId}:${effect.site}`, runId, site: effect.site, kind: 'unknown-effect', question: unknownQuestion(effect), at: this.now(), automationId: automation.id, expiresAt: options.expiresAt() })
        const [title] = this.texts().approval(automation.name)
        this.notify('approval', title, this.texts().unknownTitle, { automationId: automation.id, runId })
      }
    }
    const inputs = JSON.parse(automation.inputs_json) as Record<string, string>
    // Un testo da fuori arriva all'Ingresso chiuso nell'involucro, che il testo non può chiudere (2.6, punto 5).
    const source: UntrustedSource = automation.trigger_kind === 'email' || automation.trigger_kind === 'file' ? automation.trigger_kind : 'webhook'
    // L'eccezione: rispondi_a dell'innesco email è solo un indirizzo, ricontrollato qui; se non lo è, resta vuoto.
    const valueOf = (field: string, value: string) =>
      source === 'email' && field === 'rispondi_a'
        ? (checkAddress(value) ?? '')
        : trigger.untrusted !== true || alreadyWrapped(value, source)
          ? value
          : wrapUntrusted(source, { field }, value)
    const answers = Object.fromEntries(
      Object.entries(inputs)
        .filter(([, field]) => trigger.fields?.[field] !== undefined)
        .map(([moduleId, field]) => [moduleId, valueOf(field, trigger.fields![field])]),
    )
    // Il testo di un file oltre i 30.000 caratteri si taglia prima del modello, come read_file; il Registro lo dice.
    if (source === 'file') {
      for (const [moduleId, field] of Object.entries(inputs)) {
        const value = answers[moduleId]
        if (field !== 'testo' || typeof value !== 'string') continue
        const trimmed = trimFileText(value, this.lang)
        if (!trimmed) continue
        answers[moduleId] = trimmed.text
        if (!recovered) this.emit(runId, run, { type: 'trimmed', moduleId, field, kept: MAX_FILE_TEXT, total: trimmed.total })
      }
    }

    let outcome: 'done' | 'stopped' | 'error' = 'error'
    try {
      outcome = await executeRun(
        {
          project,
          kind: 'automation',
          mode: { step: false, resume: false },
          answers,
          lang: this.lang,
          resume: point?.resume ?? undefined,
          now: this.now,
          budgetMs: budget,
          onBudget: (left) => {
            this.budgets.set(runId, { left, at: this.now() })
            store.setBudget(runId, left)
          },
        },
        this.ports(runId, run, options),
        run.controller.signal,
      )
    } catch (error) {
      this.log('error', `esecuzione ${runId}: ${String(error)}`)
      this.emit(runId, run, { type: 'error', code: 'module', cause: { message: String(error) } })
    } finally {
      this.runs.delete(runId)
      this.budgets.delete(runId)
      this.updateBusy()
      // Dopo la chiusura del motore l'esecuzione resta "interrotta": riprenderà al prossimo avvio.
      if (this.store === store) this.finished(store, runId, run, outcome, automation)
    }
  }

  private finished(store: Store, runId: string, run: LiveRun, outcome: 'done' | 'stopped' | 'error', automation: { id: string; name: string }): void {
    try {
      store.setRunStatus(runId, outcome, run.detail ?? null, this.now())
      if (outcome === 'error') {
        const [title, body] = this.texts().failed(automation.name)
        this.notify('error', title, body, { automationId: automation.id, runId })
      } else if (outcome === 'done') this.notify('success', automation.name, '', { automationId: automation.id, runId })
    } catch (error) {
      this.log('error', `archivio: ${String(error)}`)
    }
    this.send({ type: 'gate.end', runId })
    this.send({ type: 'run.ended', runId, outcome, summary: run.detail ?? '' })
    this.automations?.ended(runId)
  }

  private emit(runId: string, run: LiveRun, event: RunEvent): void {
    const seq = run.seq++
    // Gli spezzoni di testo non si salvano: il testo intero arriva con il passo.
    if (event.type !== 'delta') {
      try {
        this.store?.appendEvent(runId, seq, event, this.now())
      } catch (error) {
        this.log('error', `archivio: ${String(error)}`)
      }
    }
    this.send({ type: 'run.event', runId, seq, event })
  }

  /** Consegna una domanda: alla finestra per le esecuzioni a mano, alla coda con una notifica per le automazioni. */
  private deliver(runId: string, item: PendingItem, ask: RunAsk | null, automationId: string | null): void {
    if (automationId) {
      const name = this.store?.automationOf(automationId)?.name ?? ''
      const [title, body] = this.texts().approval(name)
      this.notify('approval', title, body, { automationId, runId })
      return
    }
    if (ask) this.send({ type: 'run.ask', runId, askId: item.id, ...ask })
  }

  private async ask(runId: string, run: LiveRun, ask: RunAsk, site: string, signal: AbortSignal, options: { automationId: string | null; expiresAt?: () => number | null }): Promise<AskAnswer> {
    const stopped: AskAnswer = ask.kind === 'step' ? false : null
    const outcome = await this.pending!.ask(
      runId,
      site,
      ask.kind,
      ask.payload,
      { automationId: options.automationId, expiresAt: options.expiresAt?.() ?? null, deliver: (item) => this.deliver(runId, item, ask, options.automationId) },
      signal,
    )
    return this.settle(run, outcome, stopped) as AskAnswer
  }

  /** Una domanda scaduta ferma l'esecuzione come se la persona l'avesse fermata (4.5). */
  private settle(run: LiveRun, outcome: Outcome, stopped: unknown): unknown {
    if (outcome.status === 'answered') return outcome.answer
    if (outcome.status === 'expired') {
      run.detail = 'expired'
      run.controller.abort()
    }
    return stopped
  }

  /** Un effetto sconosciuto: si chiede alla persona (4.3, punto 6). Mai un nuovo tentativo da solo. */
  private async askUnknown(runId: string, run: LiveRun, effect: EffectRow, signal: AbortSignal, options: { automationId: string | null; expiresAt?: () => number | null }): Promise<UnknownEffectAnswer | null> {
    const question = unknownQuestion(effect)
    // La finestra del progetto ha la sua domanda: Rifalla, Considerala fatta, Ferma.
    const shown: RunAsk = { kind: 'unknown-effect', payload: question }
    const existing = this.store!.pendingAt(runId, effect.site, 'unknown-effect')
    const outcome = await this.pending!.ask(
      runId,
      effect.site,
      'unknown-effect',
      question,
      { automationId: options.automationId, expiresAt: options.expiresAt?.() ?? null, deliver: (item) => (existing && options.automationId ? undefined : this.deliver(runId, item, shown, options.automationId)) },
      signal,
    )
    return this.settle(run, outcome, null) as UnknownEffectAnswer | null
  }

  /** Una risposta della persona dalla finestra: vale solo per una domanda aperta di quell'esecuzione. */
  private answer(runId: string, askId: string, answer: AskAnswer): void {
    const row = this.store?.pendingOf(askId)
    // Un'automazione non ha finestra: le sue domande si rispondono solo dalla coda (pending.answer, dopo il principale).
    if (!row || row.run_id !== runId || row.automation_id !== null || row.kind === 'confirm') return
    if (!this.pending?.answer(askId, answer, 'window')) this.log('warn', `risposta non valida per ${askId}`)
  }

  /** Una risposta dalla coda delle approvazioni (pannello): input, review, step, unknown-effect. */
  private answerPending(pendingId: string, answer: AskAnswer): boolean {
    const row = this.store?.pendingOf(pendingId)
    if (!row || row.kind === 'confirm') return false
    return this.pending?.answer(pendingId, answer, 'window') ?? false
  }

  private stop(runId: string): boolean {
    const run = this.runs.get(runId)
    if (!run) return false
    run.controller.abort()
    try {
      this.pending?.cancelRun(runId)
    } catch {
      // L'archivio non risponde: l'esecuzione si ferma comunque.
    }
    return true
  }

  /** "Ferma tutto" (decisione 11.7): ogni esecuzione, anche a mano; le file si svuotano; automazioni in pausa. */
  private stopAll(): number {
    let stopped = 0
    for (const runId of [...this.runs.keys()]) if (this.stop(runId)) stopped++
    try {
      stopped += this.automations?.stopEverything() ?? 0
    } catch (error) {
      this.log('error', `archivio: ${String(error)}`)
    }
    return stopped
  }

  private history(runId: string): { ok: true; run: Record<string, unknown>; events: Record<string, unknown>[]; snapshot?: unknown } | { ok: false; code: string } {
    const run = this.store?.runOf(runId)
    if (!run) return { ok: false, code: 'unknown-run' }
    // La copia congelata dell'esecuzione: il Registro del dettaglio mostra i nomi dei moduli invece dei codici.
    const snapshot = run.snapshot_hash ? this.store!.snapshotOf(run.snapshot_hash) : null
    return { ok: true, run: { ...run }, events: this.store!.eventsOf(runId), ...(snapshot ? { snapshot } : {}) }
  }

  /** La cronologia a pagine: `cursor` è l'ultima riga della pagina prima ("orario:codice"). */
  private query(
    filter: Extract<FromMain, { type: 'history.query' }>['filter'],
    cursor: string | undefined,
    limit: number,
  ): { rows: Record<string, unknown>[]; next: string | null; prunedOverCap?: number } {
    const [at, ...rest] = (cursor ?? '').split(':')
    const before = cursor && Number.isFinite(Number(at)) ? { at: Number(at), id: rest.join(':') } : null
    const rows = this.store?.queryRuns(filter, before, limit + 1) ?? []
    const page = rows.slice(0, limit)
    const last = page.at(-1)
    const result = { rows: page.map((r) => ({ ...r })), next: rows.length > limit && last ? `${last.queued_at}:${last.id}` : null }
    // La prima pagina dice anche l'ultima pulizia oltre il tetto di spazio: il pannello lo spiega con una frase.
    const pruned = cursor ? NaN : Number(this.store?.meta('pruned-over-cap'))
    return Number.isSafeInteger(pruned) && pruned > 0 ? { ...result, prunedOverCap: pruned } : result
  }

  /** Dice al principale quali vettori rifare e quali togliere (a blocchi: lo schema ne accetta al più 200 e 5000). */
  private memoryChanged(projectId: string, upserts: { id: string; text: string; fingerprint: string }[], deletes: string[]): void {
    for (let i = 0; i < upserts.length; i += 200) {
      this.send({ type: 'memory.changed', projectId, upserts: upserts.slice(i, i + 200).map(({ id, text, fingerprint }) => ({ id, text, fingerprint })), deletes: [] })
    }
    for (let i = 0; i < deletes.length; i += 5000) this.send({ type: 'memory.changed', projectId, upserts: [], deletes: deletes.slice(i, i + 5000) })
  }

  /**
   * I quaderni della memoria per un'esecuzione. Il ricordo si scrive nell'archivio prima di tutto; poi i vettori si
   * aggiornano dal principale, senza aspettare (memory.changed). Il richiamo esclude sempre questa esecuzione.
   */
  private notebooks(runId: string, kind: RunKind, originName: string | null): RunNotebooks {
    const test = TEST_KINDS.has(kind)
    // La serie delle riprese di questa esecuzione (la prima), letta una volta: dà le chiavi e i ricordi da non richiamare.
    let series: string | undefined
    const scope = (): string => (series ??= this.store?.runOf(runId)?.memory_scope ?? runId)
    return {
      // Nelle prove i ricordi di prova si vedono sempre.
      recall: async (req, signal) => {
        const found = await this.recall(req.projectId, req.notebook, req.question, req.limit, { excludeRun: scope(), includeTests: test || req.includeTests }, signal)
        // I ricordi possono contenere dati arrivati da fuori o letti dal computer: per le pagine web valgono come la
        // Conoscenza. Il principale lo sa prima di ogni strumento che segue (i messaggi arrivano in ordine).
        if (found.memories.length > 0) this.send({ type: 'run.readLocal', runId })
        return found
      },
      save: async (req) => {
        const store = this.store
        const notebook = normalizeNotebook(req.notebook)
        if (!store || notebook === null) throw { code: 'memory-unavailable', message: 'Memories cannot be saved now.' }
        const entry = {
          projectId: req.projectId,
          notebook,
          text: req.text,
          origin: originOf(kind),
          // Al più 200 caratteri (punti di codice, come lo schema del ricordo).
          originName: kind === 'automation' ? [...(originName ?? '')].slice(0, 200).join('') : null,
          runId,
          test,
          at: this.now(),
        }
        // Con il punto, una chiave: la stessa esecuzione (o la serie delle sue riprese), lo stesso progetto, lo stesso
        // quaderno e lo stesso Salva senza i segni dei tentativi. Un Salva rifatto riscrive il suo ricordo.
        // Una chiave trattenuta (la persona ha corretto o cancellato quel ricordo) non scrive niente.
        const key = req.site === undefined ? null : JSON.stringify([scope(), req.projectId, notebook, saveSite(req.site)])
        const { row, changed } = key === null ? { row: store.addMemory(entry), changed: true } : store.saveMemory({ ...entry, key })
        if (row && changed) this.memoryChanged(row.projectId, [row], [])
        return { cut: clampMemory(req.text).cut, ...(row === null ? { held: true } : {}) }
      },
    }
  }

  /**
   * I ricordi per una domanda: per parole nell'archivio e per significato dal processo dei Documenti (tramite il
   * principale), fusi come nei Documenti. Solo tra i ricordi del quaderno: i vettori stanno in un archivio per
   * progetto, quindi a memory.nearest passano sempre i candidati. Senza risposta entro `memoryWait`, solo parole.
   */
  private async recall(
    projectId: string,
    notebook: string,
    question: string,
    limit: number,
    scope: { excludeRun: string | null; includeTests: boolean },
    signal: AbortSignal,
  ): Promise<{ memories: RecalledMemory[]; vectors: MemoryVectors | null }> {
    const store = this.store
    const name = normalizeNotebook(notebook)
    if (!store || name === null) return { memories: [], vectors: 'assenti' }
    let order: string[]
    let vectors: MemoryVectors | null = 'assenti'
    if (question.trim() === '') {
      // Domanda vuota: i più recenti, senza cercare per significato (null: la ricerca per significato non serviva).
      order = store.memoryWords(projectId, name, '', { limit, ...scope })
      vectors = null
    } else {
      const byWords = store.memoryWords(projectId, name, question, { limit: MEMORY_CANDIDATES, ...scope })
      // I candidati: i ricordi del quaderno che si possono richiamare, dal più recente (al più MEMORY_SCOPE).
      const candidates = store.memoryWords(projectId, name, '', { limit: MEMORY_SCOPE, ...scope })
      let byMeaning: string[] = []
      // Nessun ricordo da richiamare: la ricerca per significato non serviva, e il Registro non dice «solo per parole».
      if (candidates.length === 0) vectors = null
      if (candidates.length > 0 && !signal.aborted) {
        // Un'esecuzione fermata non aspetta i vettori.
        let onAbort = (): void => {}
        const stopped = new Promise<never>((_resolve, reject) => {
          onAbort = () => reject({ code: 'stopped' })
          signal.addEventListener('abort', onAbort, { once: true })
        })
        try {
          const near = (await Promise.race([
            this.request(
              'memory.nearest',
              { projectId, notebook: name, question: question.slice(0, 10_000), limit: MEMORY_CANDIDATES, candidates },
              this.deps.memoryWait ?? MEMORY_WAIT,
            ),
            stopped,
          ])) as { items: { id: string; fingerprint: string }[]; vectors: MemoryVectors }
          // Un vettore conta solo se il suo ricordo è ancora tra i candidati di questo quaderno, con la stessa impronta:
          // il vettore di un ricordo cambiato dopo è del testo vecchio, e finché non si rifà non conta.
          const allowed = new Set(candidates)
          const hits = near.items.filter((hit) => allowed.has(hit.id))
          const current = new Map(store.memoryById(hits.map((hit) => hit.id)).map((m) => [m.id, m.fingerprint]))
          byMeaning = hits.filter((hit) => current.get(hit.id) === hit.fingerprint).map((hit) => hit.id)
          vectors = near.vectors
        } catch {
          // Processo dei Documenti assente, lento o senza modello (o esecuzione fermata): si cerca solo per parole.
        } finally {
          signal.removeEventListener('abort', onAbort)
        }
      }
      const numbers = new Map<string, number>()
      const numberOf = (id: string): number => {
        if (!numbers.has(id)) numbers.set(id, numbers.size)
        return numbers.get(id)!
      }
      const first = byWords.length > 0 ? store.memoryById([byWords[0]])[0] : undefined
      const weight = keywordWeight(question, first !== undefined && holdsPhrase(first.text, question))
      const fused = fuse(byWords.map(numberOf), byMeaning.map(numberOf), { keywordWeight: weight })
      const byNumber = new Map([...numbers].map(([id, n]) => [n, id]))
      order = fused.slice(0, limit).map((n) => byNumber.get(n)!)
    }
    const memories = store.memoryById(order).map((m) => ({ id: m.id, text: m.text, createdAt: m.createdAt, origin: m.origin, originName: m.originName, test: m.test }))
    return { memories, vectors }
  }

  private async chat(runId: string, call: ModelCall, onDelta: (text: string) => void, signal: AbortSignal) {
    const profile = this.profiles.get(call.profile)
    if (!profile) throw { code: 'unknown-profile', message: call.profile }
    // La chiave la tiene il processo principale: la dà una richiesta per volta, solo per un'esecuzione che usa quel servizio.
    const secret = (await this.request('secret.get', { kind: 'profile', of: profile.id, runId })) as { ok: boolean; value?: string }
    if (!secret.ok) throw { code: 'unknown-profile', message: call.profile }
    try {
      return await this.chatWith(
        {
          baseUrl: profile.baseUrl,
          apiKey: secret.value || undefined,
          model: call.model,
          messages: call.messages,
          temperature: call.temperature,
          tools: call.tools,
          json: call.json === true,
        },
        onDelta,
        signal,
      )
    } catch (error) {
      if (signal.aborted) throw error
      throw {
        code: error instanceof LlmError ? error.code : 'unknown',
        message: error instanceof Error ? error.message : String(error),
        status: error instanceof LlmError ? error.status : undefined,
      }
    }
  }

  private async tool(runId: string, run: LiveRun, request: ToolRequest, signal: AbortSignal): Promise<string> {
    const once = async (): Promise<{ ok: true; text: string } | { ok: false; code: string; message: string }> => {
      const requestId = randomUUID()
      // Sposta file e Salva bozza email: il principale dà solo il permesso (lo stesso cancello, la stessa conferma),
      // il motore esegue. Così la bozza usa la casella dell'innesco senza che la password passi altrove.
      if (!request.server && ENGINE_TOOLS.has(request.name)) {
        const allowed = (await this.request('gate.authorize', { runId, requestId, request }, 0)) as
          | { ok: true }
          | { ok: false; code: string; message?: string; confirmId?: string }
        if (!allowed.ok) return { ok: false, code: allowed.code, message: allowed.code === 'needs-confirm' ? (allowed.confirmId ?? '') : (allowed.message ?? '') }
        try {
          const draftId = request.name === 'save_draft' && this.store ? draftIdOf(this.store, runId, request.site) : undefined
          return { ok: true, text: await runEngineTool(request, { ...this.engineToolContext(runId, run), ...(draftId ? { draftId } : {}) }) }
        } catch (error) {
          const code = (error as { code?: unknown }).code
          return { ok: false, code: typeof code === 'string' ? code : 'unknown', message: error instanceof Error ? error.message : String(error) }
        }
      }
      const abort = () => this.send({ type: 'tool.abort', requestId })
      signal.addEventListener('abort', abort)
      try {
        // Una conferma della persona può durare quanto vuole: nessun limite di tempo.
        return (await this.request('tool.run', { runId, requestId, request }, 0)) as { ok: true; text: string } | { ok: false; code: string; message: string }
      } finally {
        signal.removeEventListener('abort', abort)
      }
    }
    let reply = await once()
    // Senza una persona davanti il principale non apre finestre: mette la conferma in coda e dice il codice della voce
    // (pacchetto S). La domanda diventa la riga `confirm` con quel codice; dopo il sì (confirm.answer) si ripete la
    // richiesta identica, che il pre-consenso lascia passare una volta. Un codice nuovo per lo stesso punto (il
    // principale è ripartito e ha perso la coda) rinnova la riga: si chiede di nuovo, mai un sì per conto della persona.
    for (let round = 0; !reply.ok && reply.code === 'needs-confirm' && request.site && round < MAX_CONFIRM_ROUNDS; round++) {
      const allowed = await this.confirmQueued(runId, run, request, request.site, reply.message, signal)
      if (signal.aborted) throw { code: 'stopped', message: 'Stopped.' }
      if (!allowed) throw { code: 'refused', message: 'The person refused.' }
      reply = await once()
    }
    if (!reply.ok) throw { code: reply.code === 'needs-confirm' ? 'refused' : reply.code, message: reply.message }
    // Consentita senza domanda (un pre-consenso rimasto nel principale dopo un riavvio del motore): la conferma è chiusa.
    if (request.site) this.closeConfirm(runId, request.site)
    return reply.text
  }

  /** Dopo un arresto: la bozza è nella cartella Bozze della casella dell'automazione? (voce 10) */
  private async checkDraft(runId: string, run: LiveRun, verify: Verify): Promise<'done' | 'unknown'> {
    if (verify.kind !== 'draft') return 'unknown'
    const mail = this.engineToolContext(runId, run).mail
    const login = mail ? await mail.login() : null
    if (!mail || !login) return 'unknown'
    const found = await findDraft(mail.source, login, verify.id)
    this.log('info', `bozza dopo un arresto: ${found === 'found' ? 'trovata nella cartella Bozze' : found === 'missing' ? 'non trovata' : 'non si può controllare'}`)
    return found === 'found' ? 'done' : 'unknown'
  }

  /** Per la bozza: la casella dell'innesco email dell'automazione, se l'esecuzione ne viene. */
  private engineToolContext(runId: string, run: LiveRun): EngineToolContext {
    const row = run.automationId ? this.store?.automationOf(run.automationId) : null
    if (row?.trigger_kind !== 'email') return {}
    let accountId: unknown
    try {
      accountId = (JSON.parse(row.trigger_json) as { accountId?: unknown } | null)?.accountId
    } catch {
      return {}
    }
    if (typeof accountId !== 'string' || !accountId) return {}
    return { mail: { source: this.deps.mailSource ?? imapSource(), login: () => this.mailLogin(accountId, runId) } }
  }

  /** Aspetta la risposta della persona a una conferma in coda: vero se ha consentito. */
  private async confirmQueued(runId: string, run: LiveRun, request: ToolRequest, site: string, confirmId: string, signal: AbortSignal): Promise<boolean> {
    const store = this.store!
    const automation = run.automationId ? store.automationOf(run.automationId) : null
    const expiresAt = this.now() + (automation?.pending_hours ?? 72) * 3_600_000
    const question = { request: { name: request.name, server: request.server ?? null, args: request.args } }
    const before = store.pendingAt(runId, site, 'confirm')
    if (before && before.id !== confirmId) store.renewPending(runId, site, 'confirm', { id: confirmId, question, at: this.now(), expiresAt })
    const outcome = await this.pending!.ask(
      runId,
      site,
      'confirm',
      question,
      { id: confirmId, automationId: run.automationId, expiresAt, deliver: (item) => this.deliver(runId, item, null, run.automationId) },
      signal,
    )
    return this.settle(run, outcome, false) === true
  }

  /** La conferma di quel punto, se è ancora aperta, si chiude: l'azione è già passata dal cancello. */
  private closeConfirm(runId: string, site: string): void {
    const row = this.store?.pendingAt(runId, site, 'confirm')
    if (row?.status === 'open') this.pending?.answer(row.id, true, 'native')
  }

  private async serverTools(runId: string, servers: string[], _signal: AbortSignal): Promise<ServerTool[]> {
    const reply = (await this.request('mcp.tools', { runId, servers }, 0)) as { ok: true; tools: ServerTool[] } | { ok: false; code: string; message: string; server: string }
    if (!reply.ok) throw { code: reply.code, message: reply.message, server: reply.server }
    return reply.tools
  }

  /** Chiusura: le esecuzioni in corso si fermano, l'archivio si chiude pulito. Le automazioni riprenderanno. */
  shutdown(reason = 'quit'): void {
    this.record('stop', reason)
    if (this.ticker !== null) this.clock.clearTimeout(this.ticker)
    this.ticker = null
    void this.automations?.close()
    // La porta del webhook si libera subito.
    void this.hub?.close()
    for (const [runId, run] of this.runs) {
      run.controller.abort()
      try {
        this.store?.endRun(runId, 'interrupted', 'shutdown', this.now())
      } catch {
        // Si chiude comunque.
      }
    }
    this.runs.clear()
    try {
      this.store?.close()
    } catch (error) {
      console.error('[arnia] archivio non chiuso', error)
    }
    this.store = null
  }

  /** Solo per le prove: come un arresto, senza scrivere nulla (il processo sparisce). */
  abandon(): void {
    if (this.ticker !== null) this.clock.clearTimeout(this.ticker)
    this.ticker = null
    this.store = null
    // Con il processo spariscono anche gli inneschi e il server del webhook.
    void this.automations?.close()
    void this.hub?.close()
  }

  /** Il server del webhook di questo motore, dopo l'apertura dell'archivio: per le prove. */
  webhookHub(): WebhookHub | null {
    return this.hub
  }
}
