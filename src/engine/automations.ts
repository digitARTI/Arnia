// Le automazioni nel motore (docs/tappa-3.md, 4.6): definizioni, pausa, inneschi accesi e spenti, e il
// distributore che riceve ogni `fire` di un innesco e decide se l'esecuzione parte, aspetta in fila,
// si salta o si rifiuta (valvola delle esecuzioni al giorno, limiti di spesa, concorrenza).
// Ogni pacchetto di innesco riempie il suo file in triggers/ (il registro è triggers/index.ts).
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { z } from 'zod'
import { automationOptions } from '../shared/protocol'
import { cycleRiskOf } from '../shared/cycle'
import { projectNeeds, type ProjectNeeds } from '../shared/powers'
import { loadProject } from '../shared/project'
import { describe, describeInstant, parseRule } from '../shared/schedule'
import { canStart, globalLimit, onArrival } from './concurrency'
import { capReached, firstNotice, startOfDay } from './spend'
import type { AutomationRow, RunRow, Store } from './store'
import { TRIGGER_FACTORIES } from './triggers'
import type { MailSource } from './mail/source'
import type { MailLogin } from '../shared/mail'
import { createEmailTrigger, type EmailNote, type EmailTrigger } from './triggers/email'
import { createFileTrigger, type FileNote, type FileTrigger } from './triggers/file'
import { createScheduleTrigger, type ScheduleNote, type ScheduleTrigger } from './triggers/schedule'
import { createWebhookTrigger, type WebhookOptions } from './triggers/webhook'
import type { AutomationDef, Clock, Trigger, TriggerKind, TriggerPayload } from './triggers/types'

export { TRIGGER_FACTORIES } from './triggers'

const id = z.string().min(1).max(200)
const cap = z.number().nonnegative().max(100_000).nullable()

/** La definizione di un'automazione come la manda il principale con `automation.save`. */
export const automationDefinition = z.strictObject({
  /** Manca per un'automazione nuova: il codice lo sceglie il motore. */
  id: id.optional(),
  name: z.string().min(1).max(200),
  /** Il file da cui "Aggiorna alla versione attuale del progetto", se c'è. */
  sourcePath: z.string().max(4000).nullable().optional(),
  trigger: z.strictObject({ kind: z.enum(['schedule', 'file', 'webhook', 'email']), config: z.unknown() }),
  /** Quale campo dell'innesco va a quale Ingresso: codice del modulo → nome del campo. */
  inputs: z.record(id, z.string().max(200)).default({}),
  missed: z.enum(['catch-up', 'skip']).default('catch-up'),
  concurrency: z.enum(['queue', 'skip', 'parallel']).default('queue'),
  maxParallel: z.number().int().min(1).max(3).default(1),
  askEffects: z.boolean().default(true),
  notify: z.record(z.string().max(50), z.boolean()).default({}),
  dayCapUsd: cap.default(null),
  monthCapUsd: cap.default(null),
  maxRunsDay: z.number().int().min(1).max(10_000).default(100),
  pendingHours: z.number().int().min(1).max(24 * 365).default(72),
  enabled: z.boolean().default(false),
})
export type AutomationDefinition = z.infer<typeof automationDefinition>

/** Ciò che il pannello riceve per ogni automazione (`automations.list`). */
export interface AutomationItem {
  id: string
  name: string
  projectId: string
  projectName: string
  triggerKind: TriggerKind
  trigger: unknown
  inputs: Record<string, string>
  missed: 'catch-up' | 'skip'
  concurrency: 'queue' | 'skip' | 'parallel'
  maxParallel: number
  askEffects: boolean
  dayCapUsd: number | null
  monthCapUsd: number | null
  maxRunsDay: number
  pendingHours: number
  enabled: boolean
  state: 'ok' | 'error'
  stateDetail: string | null
  /** La prossima esecuzione (ms UTC) per l'orario, se l'innesco gira; altrimenti quella salvata o null. */
  nextDue: number | null
  /** La prossima esecuzione in parole, nell'ora locale ("oggi alle 8:30"); null se non c'è. */
  nextDueText: string | null
  /** L'innesco in parole per la tabella: per l'orario la regola ("Ogni giorno alle 8:30"), per gli altri null. */
  triggerText: string | null
  lastFired: number | null
  running: number
  queued: number
  /**
   * Solo per la cartella: le cartelle in cui il progetto scrive o sposta file e che si sovrappongono a quella
   * osservata (src/shared/cycle.ts). Il pannello lo mostra tra i Problemi. Vuoto: nessun rischio.
   */
  cycleRisk?: string[]
  /** Che cosa può fare la copia congelata del progetto, se il motore lo sa. */
  needs?: ProjectNeeds
}

export type DispatchResult = { ok: true; runId: string } | { ok: false; code: string; runId?: string }

export type NotifyKind = 'success' | 'error' | 'approval' | 'engine'

export interface AutomationsDeps {
  store: Store
  clock: Clock
  lang: () => 'it' | 'en'
  /** Il limite globale dalle impostazioni ("Esecuzioni automatiche insieme al massimo"). */
  settings: () => Record<string, unknown>
  /** Il fuso del sistema: per l'orario e le sue frasi. Se manca, quello del processo. */
  timeZone?: () => string
  /** Fa partire davvero un'esecuzione (passi 7-10 della ripresa se `recovered`). */
  launch(run: RunRow, recovered: boolean): void
  /** Ferma un'esecuzione in corso. */
  stopRun(runId: string): void
  notify(kind: NotifyKind, title: string, body: string, ids: { automationId?: string; runId?: string }): void
  changed(): void
  log(level: 'info' | 'warn' | 'error', text: string): void
  /** L'account di posta con la password, chiesto al principale (`secret.get { kind: 'imap' }`): per l'innesco email (E). */
  mailLogin?(accountId: string): Promise<MailLogin | null>
  /** Il testo di un PDF o Word arrivato in una cartella osservata, chiesto al principale (document.text). */
  documentText?(path: string): Promise<{ text: string; more: number } | null>
  /** La sorgente di posta: quella vera (imapflow) se manca, una finta nelle prove. */
  mailSource?: MailSource
  /** Il webhook (W): il server del motore e l'impronta della chiave di un'automazione, chiesta al principale. */
  webhook?: WebhookOptions
  /** Vero se il servizio è su questo computer; `undefined` se non si conosce. */
  local?(profile: string): boolean | undefined
}

/** Quanto indietro guardare nel diario degli effetti per riconoscere un file scritto da Arnia (C, `ownWrite`). */
const OWN_WRITE_WINDOW = 24 * 3_600_000

/** Il percorso vero di un file (sul Mac `/var` è `/private/var`): se non si risolve, quello dato. */
function realPath(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

const TEXTS = {
  it: {
    tooManyRuns: (name: string, n: number) => [`${name} si è fermata`, `Ha superato ${n} esecuzioni in un giorno. Controlla l'automazione e riattivala dal pannello.`],
    dayCap: (name: string) => [`${name}: limite di spesa del giorno raggiunto`, 'Le prossime esecuzioni di oggi non partiranno.'],
    monthCap: (name: string) => [`${name}: limite di spesa del mese raggiunto`, 'Le prossime esecuzioni di questo mese non partiranno.'],
    triggerFailed: (name: string, detail: string) => [`${name} si è fermata`, detail],
  },
  en: {
    tooManyRuns: (name: string, n: number) => [`${name} has stopped`, `It went over ${n} runs in one day. Check the automation and turn it back on from the panel.`],
    dayCap: (name: string) => [`${name}: daily spending limit reached`, "Today's next runs will not start."],
    monthCap: (name: string) => [`${name}: monthly spending limit reached`, "This month's next runs will not start."],
    triggerFailed: (name: string, detail: string) => [`${name} has stopped`, detail],
  },
}

export function defOf(row: AutomationRow): AutomationDef {
  return {
    id: row.id,
    name: row.name,
    projectId: row.project_id,
    snapshotHash: row.snapshot_hash,
    triggerKind: row.trigger_kind,
    trigger: JSON.parse(row.trigger_json) as unknown,
    missed: row.missed,
    concurrency: row.concurrency,
    maxParallel: row.max_parallel,
    enabled: row.enabled === 1,
    since: row.updated_at,
  }
}

const PAUSED = 'paused'

export class Automations {
  /** Esecuzioni di automazioni in corso: codice dell'esecuzione → automazione. */
  private running = new Map<string, string>()
  private triggers = new Map<string, Trigger>()
  /** Il motore si chiude: gli inneschi che finiscono un lavoro a metà non toccano più l'archivio. */
  private closed = false

  constructor(private deps: AutomationsDeps) {}

  private get store(): Store {
    return this.deps.store
  }

  private now(): number {
    return this.deps.clock.now()
  }

  private texts() {
    return TEXTS[this.deps.lang()]
  }

  paused(): boolean {
    return this.store.meta(PAUSED) === '1'
  }

  // Definizioni.

  save(raw: unknown, snapshot: unknown, ledger: string): { ok: true; id: string } | { ok: false; errors: string[] } {
    const parsed = automationDefinition.safeParse(raw)
    if (!parsed.success) return { ok: false, errors: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).slice(0, 20) }
    const loaded = loadProject(snapshot)
    if (!loaded.ok) return { ok: false, errors: ['snapshot: invalid'] }
    const d = parsed.data
    const at = this.now()
    const automationId = d.id ?? randomUUID()
    const before = d.id ? this.store.automationOf(d.id) : null
    const hash = this.store.saveSnapshot(loaded.project)
    this.store.saveAutomation({
      id: automationId,
      name: d.name,
      project_id: loaded.project.id,
      snapshot_hash: hash,
      source_path: d.sourcePath ?? null,
      trigger_kind: d.trigger.kind,
      trigger_json: JSON.stringify(d.trigger.config ?? null),
      inputs_json: JSON.stringify(d.inputs),
      missed: d.missed,
      concurrency: d.concurrency,
      max_parallel: d.maxParallel,
      ask_effects: d.askEffects ? 1 : 0,
      notify_json: JSON.stringify(d.notify),
      day_cap_usd: d.dayCapUsd,
      month_cap_usd: d.monthCapUsd,
      max_runs_day: d.maxRunsDay,
      pending_hours: d.pendingHours,
      enabled: d.enabled ? 1 : 0,
      state: 'ok',
      state_detail: null,
      next_due: null,
      last_fired: before?.last_fired ?? null,
      ledger,
      created_at: before?.created_at ?? at,
      updated_at: at,
    })
    // L'innesco riparte con la definizione nuova.
    void this.stopTrigger(automationId).then(() => this.startTrigger(automationId))
    this.deps.changed()
    return { ok: true, id: automationId }
  }

  remove(automationId: string): { ok: boolean } {
    for (const [runId, owner] of this.running) if (owner === automationId) this.deps.stopRun(runId)
    for (const run of this.store.runsWith(automationId, ['queued'])) this.store.setRunStatus(run.id, 'stopped', 'removed', this.now())
    void this.stopTrigger(automationId)
    const ok = this.store.removeAutomation(automationId)
    if (ok) this.deps.changed()
    return { ok }
  }

  setEnabled(automationId: string, enabled: boolean): { ok: boolean } {
    const ok = this.store.setAutomationEnabled(automationId, enabled, this.now())
    if (!ok) return { ok }
    if (enabled) this.startTrigger(automationId)
    else void this.stopTrigger(automationId)
    this.deps.changed()
    return { ok }
  }

  /** La copia congelata letta, una volta per impronta: la stessa impronta è sempre lo stesso progetto. */
  private loaded = new Map<string, ReturnType<typeof loadProject>>()
  private loadedOf(hash: string, project: unknown): ReturnType<typeof loadProject> {
    let found = this.loaded.get(hash)
    if (!found) {
      found = loadProject(project)
      this.loaded.set(hash, found)
    }
    return found
  }

  list(): AutomationItem[] {
    return this.store.automations().map((row) => {
      const project = this.store.snapshotOf(row.snapshot_hash) as { name?: unknown } | null
      const cycleRisk = row.trigger_kind === 'file' ? this.cycleRiskOf(row.trigger_json, project) : null
      // Che cosa può fare la copia congelata: il modulo dell'automazione nasconde le scelte che non servono.
      const loaded = project ? this.loadedOf(row.snapshot_hash, project) : null
      const needs = loaded?.ok ? projectNeeds(loaded.project, (id) => this.deps.local?.(id)) : null
      return {
        id: row.id,
        name: row.name,
        projectId: row.project_id,
        projectName: typeof project?.name === 'string' ? project.name : '',
        triggerKind: row.trigger_kind,
        trigger: JSON.parse(row.trigger_json) as unknown,
        inputs: JSON.parse(row.inputs_json) as Record<string, string>,
        missed: row.missed,
        concurrency: row.concurrency,
        maxParallel: row.max_parallel,
        askEffects: row.ask_effects === 1,
        dayCapUsd: row.day_cap_usd,
        monthCapUsd: row.month_cap_usd,
        maxRunsDay: row.max_runs_day,
        pendingHours: row.pending_hours,
        enabled: row.enabled === 1,
        state: row.state,
        stateDetail: row.state_detail,
        ...this.dueOf(row.id, row.trigger_kind, row.trigger_json, row.next_due),
        lastFired: row.last_fired,
        running: [...this.running.values()].filter((owner) => owner === row.id).length,
        queued: this.store.runsWith(row.id, ['queued']).length,
        ...(cycleRisk ? { cycleRisk } : {}),
        ...(needs ? { needs } : {}),
      }
    })
  }

  /** Il rischio di ciclo di un'automazione su cartella, dalla sua copia del progetto; una copia illeggibile non ne ha. */
  private cycleRiskOf(json: string, snapshot: unknown): string[] {
    const loaded = loadProject(snapshot)
    if (!loaded.ok) return []
    return cycleRiskOf('file', JSON.parse(json) as unknown, loaded.project) ?? []
  }

  /** Per la tabella: la prossima esecuzione e l'innesco in parole (O, docs/tappa-3-O.md, punto 5). */
  private dueOf(automationId: string, kind: TriggerKind, json: string, saved: number | null): Pick<AutomationItem, 'nextDue' | 'nextDueText' | 'triggerText'> {
    const lang = this.deps.lang()
    const trigger = this.triggers.get(automationId) as Partial<ScheduleTrigger> | undefined
    const nextDue = trigger?.nextDue?.() ?? saved
    if (kind !== 'schedule') return { nextDue, nextDueText: null, triggerText: null }
    const rule = parseRule(JSON.parse(json) as unknown)
    return {
      nextDue,
      nextDueText: nextDue === null ? null : describeInstant(nextDue, this.zone(), lang, this.now()),
      triggerText: rule ? describe(rule, lang) : null,
    }
  }

  private zone(): string {
    return this.deps.timeZone?.() ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  }

  /**
   * Crea l'innesco di un tipo, con le sue opzioni: l'orario (O) e la cartella (C) con lingua e note, la cartella
   * anche con il riconoscimento delle scritture di Arnia, l'email (E) con l'account chiesto al principale.
   * Il webhook (W) con il server del motore (`deps.webhook`): senza, il tipo non c'è.
   */
  private makeTrigger(kind: TriggerKind): Trigger | null {
    const lang = () => this.deps.lang()
    if (kind === 'schedule') return createScheduleTrigger({ timeZone: () => this.zone(), lang, note: (automation, note) => this.note(automation, note) })
    if (kind === 'file') {
      return createFileTrigger({ lang, note: (automation, note) => this.fileNote(automation, note), ownWrite: (path, sha256) => this.ownWrite(path, sha256) })
    }
    if (kind === 'email') {
      return createEmailTrigger({
        ...(this.deps.mailSource ? { source: this.deps.mailSource } : {}),
        login: async (accountId) => (this.deps.mailLogin ? await this.deps.mailLogin(accountId) : null),
        lang,
        timeZone: () => this.deps.timeZone?.(),
        note: (automation, note) => this.emailNote(automation, note),
      })
    }
    if (kind === 'webhook' && this.deps.webhook) return createWebhookTrigger(this.deps.webhook)
    // Un tipo futuro senza dipendenze può stare nel registro.
    const make = (TRIGGER_FACTORIES as Partial<Record<string, () => Trigger>>)[kind]
    return make ? make() : null
  }

  /**
   * Vero se il file con questo percorso e questa impronta l'ha scritto (o spostato lì) Arnia nelle ultime 24 ore: un'automazione su
   * cartella non riparte per colpa di sé stessa. I percorsi si confrontano risolti (collegamenti, `/private/var`).
   */
  private ownWrite(path: string, sha256: string): boolean {
    const since = this.now() - OWN_WRITE_WINDOW
    // Uno spostamento non cambia il contenuto: si riconosce dal percorso d'arrivo.
    const written = [...this.store.writtenFiles(sha256, since), ...this.store.movedFiles(since)]
    if (written.length === 0) return false
    const target = realPath(path)
    return written.some((other) => other === path || realPath(other) === target)
  }

  /** Una riga `skipped` della cronologia, con il testo pronto; la chiave evita i doppioni dopo un arresto. */
  private skippedRow(automation: AutomationDef, detail: string, trigger: Record<string, unknown>, dedupKey: string): void {
    const row = this.store.automationOf(automation.id)
    if (!row) return
    const project = this.store.snapshotOf(row.snapshot_hash) as { name?: unknown } | null
    const inserted = this.store.insertAutomationRun({
      id: randomUUID(),
      automationId: automation.id,
      snapshotHash: row.snapshot_hash,
      projectName: typeof project?.name === 'string' ? project.name : '',
      trigger: { fields: {}, untrusted: false, ...trigger },
      dedupKey,
      status: 'skipped',
      detail,
      at: this.now(),
    })
    if (inserted) this.deps.changed()
  }

  /** Una nota della cartella: i file arrivati con Arnia spenta e saltati vanno nella cronologia, il resto nel registro. */
  private fileNote(automation: AutomationDef, note: FileNote): void {
    if (note.kind === 'unstable') return this.deps.log('info', `${automation.name}: ${note.text}`)
    this.skippedRow(automation, 'missed', { count: note.count, text: note.text }, `skipped:files:${this.now()}`)
  }

  /** Una nota dell'email: la ripartenza da capo (UIDVALIDITY cambiato) va nella cronologia (5.4), il resto nel registro. */
  private emailNote(automation: AutomationDef, note: EmailNote): void {
    if (note.kind !== 'reset') return this.deps.log('info', `${automation.name}: ${note.text}`)
    this.skippedRow(automation, 'email-reset', { text: note.text }, `reset:${this.now()}`)
  }

  /**
   * Una nota dell'orario. Un salto diventa una riga `skipped` della cronologia, con la prima occorrenza persa, quante
   * erano e il testo pronto; la chiave evita una seconda riga se il motore si ferma prima di salvare lo stato.
   * Un cambio di fuso va nel registro del motore.
   */
  private note(automation: AutomationDef, note: ScheduleNote): void {
    if (note.kind === 'zone') return this.deps.log('info', `${automation.name}: ${note.text}`)
    this.skippedRow(automation, 'missed', { due: note.due, count: note.count, text: note.text }, `skipped:${note.due}`)
  }


  /**
   * Il computer si è svegliato (o il fuso è cambiato): l'orario e l'email controllano subito, la cartella si confronta
   * di nuovo con l'elenco di base (`fs.watch` di solito riferisce ciò che è successo durante la sospensione, ma non
   * è garantito).
   */
  wake(): void {
    for (const trigger of this.triggers.values()) {
      ;(trigger as Partial<ScheduleTrigger | EmailTrigger>).wake?.()
      const rescan = (trigger as Partial<FileTrigger>).rescan
      if (rescan) void rescan.call(trigger).catch((error: unknown) => this.deps.log('warn', `cartella: ${String(error)}`))
    }
  }

  /** Il computer va in sospensione: l'email chiude il collegamento e IDLE fino al risveglio. */
  sleep(): void {
    for (const trigger of this.triggers.values()) (trigger as Partial<EmailTrigger>).sleep?.()
  }

  /** "Chiedi prima delle azioni con effetti esterni" cambiata nel registro del principale: la tabella la mostra. */
  setAskEffects(automationId: string, askEffects: boolean): { ok: boolean } {
    const ok = this.store.setAskEffects(automationId, askEffects, this.now())
    if (ok) this.deps.changed()
    return { ok }
  }

  /** Le scelte che non cambiano che cosa l'automazione può fare (automation:options): niente finestra di sistema. */
  setOptions(automationId: string, raw: unknown): { ok: true } | { ok: false; code: string } {
    const parsed = automationOptions.safeParse(raw)
    if (!parsed.success) return { ok: false, code: 'invalid' }
    const o = parsed.data
    const ok = this.store.setAutomationOptions(
      automationId,
      {
        source_path: o.sourcePath,
        inputs_json: o.inputs === undefined ? undefined : JSON.stringify(o.inputs),
        missed: o.missed,
        concurrency: o.concurrency,
        max_parallel: o.maxParallel,
        notify_json: o.notify === undefined ? undefined : JSON.stringify(o.notify),
        day_cap_usd: o.dayCapUsd,
        month_cap_usd: o.monthCapUsd,
        max_runs_day: o.maxRunsDay,
        pending_hours: o.pendingHours,
      },
      this.now(),
    )
    if (!ok) return { ok: false, code: 'unknown-automation' }
    // "Se il computer era spento" vale per l'innesco: riparte con la scelta nuova.
    if (o.missed !== undefined) void this.stopTrigger(automationId).then(() => this.startTrigger(automationId))
    this.deps.changed()
    return { ok: true }
  }

  /** "Esegui di nuovo": un'esecuzione nuova della stessa automazione con gli stessi dati dell'innesco. */
  rerun(runId: string): DispatchResult {
    const run = this.store.runOf(runId)
    if (!run?.automation_id) return { ok: false, code: 'unknown-run' }
    let payload: TriggerPayload = { fields: {}, untrusted: false }
    try {
      const saved = JSON.parse(run.trigger_json ?? 'null') as Partial<TriggerPayload> | null
      if (saved && typeof saved.fields === 'object' && saved.fields !== null) payload = { fields: saved.fields, untrusted: saved.untrusted !== false }
    } catch {
      // Dati illeggibili: si riparte senza.
    }
    return this.dispatch(run.automation_id, payload, null, true)
  }

  /** La scadenza più vicina tra gli inneschi a orario accesi, oppure null. */
  nearestDue(): number | null {
    let nearest: number | null = null
    for (const trigger of this.triggers.values()) {
      const due = (trigger as Partial<ScheduleTrigger>).nextDue?.() ?? null
      if (due !== null && (nearest === null || due < nearest)) nearest = due
    }
    return nearest
  }

  // Inneschi.

  /** All'avvio del motore e dopo una pausa: accende gli inneschi delle automazioni attive. */
  startAll(): void {
    if (this.paused()) return
    for (const row of this.store.automations()) this.startTrigger(row.id)
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.triggers.keys()].map((automationId) => this.stopTrigger(automationId)))
  }

  /** Il motore si chiude: si fermano gli inneschi e nessuno tocca più l'archivio. */
  close(): Promise<void> {
    this.closed = true
    return this.stopAll()
  }

  private startTrigger(automationId: string): void {
    const row = this.store.automationOf(automationId)
    if (!row || row.enabled !== 1 || row.state !== 'ok' || this.paused() || this.triggers.has(automationId)) return
    const trigger = this.makeTrigger(row.trigger_kind)
    if (!trigger) return
    this.triggers.set(automationId, trigger)
    const automation = defOf(row)
    // Dopo la chiusura un innesco che finisce un lavoro a metà (una lettura, un'attesa) non tocca l'archivio chiuso.
    const open = () => !this.closed && this.triggers.get(automationId) === trigger
    trigger
      .start({
        automation,
        clock: this.deps.clock,
        state: {
          get: () => (this.closed ? null : this.store.triggerState(automationId)),
          set: (value) => {
            if (open()) this.store.setTriggerState(automationId, value)
          },
        },
        // Chiuso: "già vista", così l'innesco non parte. Il controllo non registra: registra `fire`.
        seen: (key) => (open() ? this.store.seen(automationId, key) : true),
        entries: {
          all: () => (this.closed ? new Map() : this.store.triggerEntries(automationId)),
          write: (changes, replace) => {
            if (open()) this.store.writeTriggerEntries(automationId, changes, replace)
          },
        },
        fire: (payload, dedupKey) => {
          if (!open()) return
          // La chiave diventa "vista" con l'esecuzione, nella stessa transazione: un arresto in mezzo non la perde.
          const result = this.dispatch(automationId, payload, dedupKey, false, true)
          // Non partita (in pausa, spenta, limiti, concorrenza): vista lo stesso, come prima, così non riparte al giro dopo.
          if (dedupKey !== null && !result.ok && result.code !== 'duplicate') this.store.markSeen(automationId, dedupKey, this.now())
        },
        fail: (code, detail) => {
          if (open()) this.fail(automationId, code, detail)
        },
        ...(this.deps.documentText ? { documentText: (path: string) => this.deps.documentText!(path) } : {}),
      })
      .catch((error: unknown) => {
        if (open()) this.fail(automationId, 'trigger-failed', String(error))
      })
  }

  private async stopTrigger(automationId: string): Promise<void> {
    const trigger = this.triggers.get(automationId)
    if (!trigger) return
    this.triggers.delete(automationId)
    try {
      await trigger.stop()
    } catch (error) {
      this.deps.log('warn', `innesco ${automationId}: ${String(error)}`)
    }
  }

  /** L'automazione va in errore, con notifica: resta ferma finché la persona non la riattiva. */
  fail(automationId: string, code: string, detail: string): void {
    const row = this.store.automationOf(automationId)
    if (!row) return
    this.store.setAutomationState(automationId, 'error', code, this.now())
    void this.stopTrigger(automationId)
    const [title, body] = this.texts().triggerFailed(row.name, detail)
    this.deps.notify('error', title, body, { automationId })
    this.deps.changed()
  }

  // Pausa e Ferma tutto.

  pause(paused: boolean): void {
    this.store.setMeta(PAUSED, paused ? '1' : null)
    if (paused) void this.stopAll()
    else {
      this.startAll()
      this.pump()
    }
    this.deps.changed()
  }

  /** "Ferma tutto": le file si svuotano e le automazioni vanno in pausa. Restituisce quante esecuzioni in fila sono state tolte. */
  stopEverything(): number {
    const queued = this.store.queuedRuns()
    for (const run of queued) this.store.setRunStatus(run.id, 'stopped', 'stop-all', this.now())
    this.pause(true)
    return queued.length
  }

  // Il distributore.

  /** "Esegui ora": anche con l'automazione spenta o in pausa, ma con limiti e concorrenza. */
  runNow(automationId: string): DispatchResult {
    return this.dispatch(automationId, { fields: {}, untrusted: false }, null, true)
  }

  /** Riceve ogni `fire` di un innesco. `markSeen`: la chiave diventa vista insieme all'esecuzione in fila. */
  dispatch(automationId: string, payload: TriggerPayload, dedupKey: string | null, byHand = false, markSeen = false): DispatchResult {
    const row = this.store.automationOf(automationId)
    if (!row) return { ok: false, code: 'unknown-automation' }
    if (!byHand && this.paused()) return { ok: false, code: 'paused' }
    if (!byHand && (row.enabled !== 1 || row.state !== 'ok')) return { ok: false, code: 'disabled' }
    const at = this.now()
    const project = this.store.snapshotOf(row.snapshot_hash) as { name?: unknown } | null
    const base = { automationId, snapshotHash: row.snapshot_hash, projectName: typeof project?.name === 'string' ? project.name : '', trigger: payload, at }

    // Valvola di sicurezza: troppe esecuzioni in un giorno vogliono dire un ciclo (per esempio una cartella che si scrive da sola).
    if (this.store.runsSince(automationId, startOfDay(at)) >= row.max_runs_day) {
      this.store.setAutomationState(automationId, 'error', 'too-many-runs', at)
      void this.stopTrigger(automationId)
      const [title, body] = this.texts().tooManyRuns(row.name, row.max_runs_day)
      this.deps.notify('error', title, body, { automationId })
      this.deps.changed()
      return { ok: false, code: 'too-many-runs' }
    }

    // Limite di spesa già raggiunto nel periodo: l'esecuzione si registra rifiutata, senza partire.
    const reached = capReached(this.store, row, at)
    if (reached) {
      const runId = randomUUID()
      this.store.insertAutomationRun({ ...base, id: runId, dedupKey: null, status: 'refused', detail: reached })
      if (firstNotice(this.store, automationId, reached, at)) {
        const [title, body] = reached === 'day-cap' ? this.texts().dayCap(row.name) : this.texts().monthCap(row.name)
        this.deps.notify('error', title, body, { automationId, runId })
      }
      this.deps.changed()
      return { ok: false, code: reached, runId }
    }

    const running = [...this.running.values()].filter((owner) => owner === automationId).length
    const queued = this.store.runsWith(automationId, ['queued']).length
    const decision = onArrival(row.concurrency, row.max_parallel, running, queued)
    if (decision !== 'queue') {
      const runId = randomUUID()
      this.store.insertAutomationRun({ ...base, id: runId, dedupKey: null, status: 'skipped', detail: decision === 'skip' ? 'busy' : 'queue-full' })
      this.deps.changed()
      return { ok: false, code: decision === 'skip' ? 'busy' : 'queue-full', runId }
    }

    const runId = randomUUID()
    const seenKey = markSeen && dedupKey !== null ? { seenKey: dedupKey } : {}
    if (!this.store.insertAutomationRun({ ...base, id: runId, dedupKey, status: 'queued', ...seenKey })) return { ok: false, code: 'duplicate' }
    this.store.markFired(automationId, at)
    this.deps.changed()
    this.pump()
    return { ok: true, runId }
  }

  /** Fa partire le esecuzioni in fila che possono partire, dalla più vecchia. */
  pump(): void {
    if (this.paused()) return
    const global = globalLimit(this.deps.settings().maxAutomationRuns)
    for (const run of this.store.queuedRuns()) {
      if (this.running.size >= global) return
      const automationId = run.automation_id
      const row = automationId ? this.store.automationOf(automationId) : null
      if (!row || !automationId) {
        this.store.setRunStatus(run.id, 'refused', 'removed', this.now())
        continue
      }
      const mine = [...this.running.values()].filter((owner) => owner === automationId).length
      if (!canStart(row.concurrency, row.max_parallel, mine, this.running.size, global)) continue
      this.running.set(run.id, automationId)
      this.deps.launch(run, false)
    }
  }

  /** Ripresa dopo un arresto (passi 7-10): le esecuzioni che lavoravano ripartono prima delle altre. */
  resume(runs: RunRow[]): void {
    for (const run of runs) {
      if (!run.automation_id) continue
      this.running.set(run.id, run.automation_id)
      this.deps.launch(run, true)
    }
  }

  /** Un'esecuzione di automazione è finita: si libera il posto. */
  ended(runId: string): void {
    if (!this.running.delete(runId)) return
    this.deps.changed()
    this.pump()
  }

  isAutomationRun(runId: string): boolean {
    return this.running.has(runId)
  }

  runningCount(): number {
    return this.running.size
  }
}
