// Le automazioni nel processo principale (docs/tappa-3.md, 2.6, punti 3-6, e decisione 11.2).
// - Attivarne una chiede una finestra di sistema e registra l'impronta della copia congelata del progetto:
//   il motore può eseguire solo quella copia (gate.begin).
// - Le conferme delle loro esecuzioni vanno in coda; la persona sceglie la voce e il principale apre la finestra.
// - "Approvato" su un'Approvazione umana di un'automazione vale solo dopo una finestra di sistema.
// Non dipende da Electron: ogni ingresso arriva dall'interfaccia o dal motore ed è trattato come non fidato.
import { z } from 'zod'
import type { Lang } from '../../shared/modules'
import { cycleRiskOf } from '../../shared/cycle'
import { includedProjectIds } from '../../shared/memory'
import { sanitizeProject } from '../../shared/policy'
import { powerLines } from '../../shared/powers'
import { loadProject, type Project } from '../../shared/project'
import { askAnswer, automationOptions, historyFilter } from '../../shared/protocol'
import { describe, parseRule } from '../../shared/schedule'
import { canonical, sha256, type Confirmation, type ToolGate } from '../gate'
import type { AutomationGrant, Grants } from '../grants'

export interface AutomationHandlerDeps {
  gate: ToolGate
  grants: Grants
  /** La finestra di sistema del principale. true se la persona consente. */
  confirm(question: Confirmation): Promise<boolean>
  lang(): Lang
  engine: {
    request(type: string, body: Record<string, unknown>, timeout?: number): Promise<unknown>
    send(type: string, body?: Record<string, unknown>): void
  }
  /** La coda delle conferme è cambiata: l'icona ricalcola "Approvazioni in attesa (n)" (pacchetto Y). */
  queueChanged?(): void
  /** Le automazioni sono cambiate per mano della persona (pausa, accesa o spenta): l'icona richiede l'elenco. */
  automationsChanged?(): void
  /** Gli inneschi che hanno segreti nel principale (W, E): chiave del webhook e indirizzo dell'account di posta. */
  triggers?: {
    /** La chiave del webhook dell'automazione: c'è già, o si crea ora. Falso se il sistema non sa cifrare. */
    ensureWebhookKey(id: string): boolean
    /** L'indirizzo dell'account di posta, per la finestra di sistema. */
    accountAddress(id: string): string | null
    /** Togliere un'automazione toglie anche la sua chiave. */
    forget(id: string): void
  }
}

export const TRIGGER_KINDS = ['schedule', 'file', 'webhook', 'email'] as const
/** Solo l'orario non porta dati da fuori: gli altri (e uno sconosciuto) partono come non fidati (2.6, punto 5). */
const trusted = (trigger: Record<string, unknown>) => trigger.kind === 'schedule'

/** Quanto testo approvato mostrare nella finestra di sistema (decisione 11.2). */
const REVIEW_PREVIEW = 600

const code = z.string().min(1).max(200).refine((value) => value !== '__proto__' && value !== 'constructor' && value !== 'prototype')
const activation = z.strictObject({
  id: code,
  name: z.string().trim().min(1).max(200),
  trigger: z.looseObject({ kind: z.enum(TRIGGER_KINDS) }),
  /** La copia del progetto; null: tieni quella già consentita (modifica di nome o innesco senza "Aggiorna"). */
  project: z.unknown(),
  options: automationOptions.optional(),
})
/** Solo le scelte di un'automazione (automation:options): nessuna cambia che cosa può fare. */
const optionsRequest = automationOptions.extend({ id: code })
const effects = z.strictObject({ id: code, on: z.boolean() })
/** Gli eventi del sistema per la Cronologia (voce 15): periodo in ms e quante righe, al massimo 500. */
const systemQuery = z.strictObject({ from: z.number().optional(), to: z.number().optional(), limit: z.number().int().min(1).max(500).optional() })
const historyQuery = z.strictObject({ filter: historyFilter, cursor: z.string().min(1).max(200).optional(), limit: z.number().int().min(1).max(100).optional() })

const INVALID = { ok: false as const, code: 'invalid' }
const pendingAnswer = z.strictObject({ pendingId: code, answer: askAnswer })
const beginMessage = z.looseObject({
  runId: code,
  project: z.unknown(),
  automationId: code,
  /** L'innesco come l'ha salvato il motore: tipo e configurazione. */
  trigger: z.strictObject({ kind: z.enum(TRIGGER_KINDS), config: z.unknown() }),
  web: z.looseObject({ readLocal: z.boolean() }).optional(),
})
const authorizeMessage = z.looseObject({ runId: code, requestId: code, request: z.record(z.string(), z.unknown()) })

const KIND_WORDS: Record<Lang, Record<(typeof TRIGGER_KINDS)[number], string>> = {
  it: { schedule: 'A orario', file: 'Su file o cartella', webhook: 'Webhook locale', email: 'Nuova email' },
  en: { schedule: 'On a schedule', file: 'On a file or folder', webhook: 'Local webhook', email: 'New email' },
}

/**
 * L'innesco in righe semplici, ricavate dall'innesco vero e non da un testo dell'interfaccia. I segreti non si
 * mostrano; per l'email l'account si mostra con il suo indirizzo, se si conosce.
 */
export function triggerLines(trigger: Record<string, unknown>, lang: Lang, accountAddress?: (id: string) => string | null): string[] {
  const kind = trigger.kind as (typeof TRIGGER_KINDS)[number]
  const lines = [KIND_WORDS[lang][kind] ?? String(kind)]
  if (kind === 'email' && typeof trigger.accountId === 'string' && accountAddress) {
    const address = accountAddress(trigger.accountId)
    if (address) trigger = { ...trigger, accountId: address }
  }
  // L'orario in parole (O), calcolato dalla regola vera; una regola non valida si mostra campo per campo.
  if (kind === 'schedule') {
    const { kind: _kind, ...config } = trigger
    const rule = parseRule(config)
    if (rule) return [...lines, describe(rule, lang)]
  }
  for (const [key, value] of Object.entries(trigger)) {
    if (key === 'kind' || value === undefined) continue
    const shown = /secret|token|password|key/i.test(key) ? '•••' : typeof value === 'string' ? value : JSON.stringify(value)
    lines.push(`${key}: ${shown.length > 200 ? `${shown.slice(0, 200)}…` : shown}`)
  }
  return lines
}

/** L'impronta che lega un'automazione alla sua copia ripulita del progetto e al suo innesco. */
export function automationFingerprint(id: string, project: Project, trigger: Record<string, unknown>): string {
  return sha256(canonical({ id, project, trigger }))
}

/** La copia del progetto così come si conserva e si confronta: caricata e ripulita dalle chiavi non dichiarate. */
function snapshotOf(raw: unknown): Project | null {
  const loaded = loadProject(raw)
  return loaded.ok ? sanitizeProject(loaded.project).project : null
}

export function createAutomationHandlers(deps: AutomationHandlerDeps) {
  const { gate, grants, engine } = deps

  /** Una richiesta al motore per il pannello: un motore fermo o lento risponde con un codice, non resta appeso. */
  const ask = async (type: string, body: Record<string, unknown> = {}): Promise<unknown> => {
    try {
      return await engine.request(type, body, 30_000)
    } catch (error) {
      const failure = (error as { code?: unknown } | null)?.code
      return { ok: false, code: failure === 'timeout' ? 'timeout' : 'engine-stopped' }
    }
  }

  return {
    // --- Il pannello delle automazioni (pacchetto U): nessun permesso passa di qui, solo il motore ---------------

    'automations:list': () => ask('automations.list'),

    /** Metti in pausa o riprendi tutte le automazioni (anche dal menu dell'icona). */
    'automations:pause': async (paused: unknown) => {
      if (typeof paused !== 'boolean') return INVALID
      engine.send('automations.pause', { paused })
      deps.automationsChanged?.()
      return { ok: true }
    },

    /** Accendere un'automazione già consentita non chiede: il motore la esegue solo con la copia registrata (gateBegin). */
    'automation:enabled': async (raw: unknown) => {
      const parsed = effects.safeParse(raw)
      if (!parsed.success) return INVALID
      // Prima il registro: spenta, il motore non riceve più la password del suo account; accesa, l'innesco la può chiedere.
      grants.setAutomationEnabled(parsed.data.id, parsed.data.on)
      const reply = await ask('automation.setEnabled', { automationId: parsed.data.id, enabled: parsed.data.on })
      deps.automationsChanged?.()
      return reply
    },

    /** "Esegui ora". */
    'automation:run-now': (id: unknown) => (code.safeParse(id).success ? ask('automation.runNow', { automationId: id as string }) : Promise.resolve(INVALID)),

    /** "Ferma tutto" dall'interfaccia (decisione 11.7): anche le esecuzioni a mano; le automazioni vanno in pausa. */
    'runs:stop-all': () => ask('runs.stopAll'),

    'history:query': (raw: unknown) => {
      const parsed = historyQuery.safeParse(raw)
      return parsed.success ? ask('history.query', parsed.data) : Promise.resolve(INVALID)
    },

    /** Sospensioni, risvegli, cambi di fuso, avvio e chiusura del motore: righe di sistema per la Cronologia. */
    'history:system': async (raw: unknown): Promise<{ ok: true; items: unknown[] } | { ok: false; code: string }> => {
      const parsed = systemQuery.safeParse(raw ?? {})
      if (!parsed.success) return INVALID
      const reply = (await ask('system.events', parsed.data)) as { items?: unknown; ok?: unknown; code?: unknown }
      if (Array.isArray(reply.items)) return { ok: true, items: reply.items }
      return { ok: false, code: typeof reply.code === 'string' ? reply.code : 'engine-stopped' }
    },

    'history:run': (runId: unknown) => (code.safeParse(runId).success ? ask('history.run', { runId: runId as string }) : Promise.resolve(INVALID)),

    /** "Esegui di nuovo" con gli stessi dati: come "Esegui ora", la copia è quella consentita (gate.begin la controlla). */
    'history:rerun': (runId: unknown) => (code.safeParse(runId).success ? ask('history.rerun', { runId: runId as string }) : Promise.resolve(INVALID)),

    /**
     * Solo le scelte di un'automazione già consentita (Ingressi, concorrenza, limiti, notifiche, attese): nessuna
     * cambia che cosa può fare, quindi niente finestra di sistema.
     */
    'automation:options': async (raw: unknown): Promise<{ ok: true } | { ok: false; code: string }> => {
      const parsed = optionsRequest.safeParse(raw)
      if (!parsed.success) return INVALID
      const { id, ...options } = parsed.data
      if (!grants.automation(id)) return { ok: false, code: 'unknown' }
      const reply = (await ask('automation.setOptions', { automationId: id, options })) as { ok?: unknown; code?: unknown }
      if (reply.ok !== true) return { ok: false, code: typeof reply.code === 'string' ? reply.code : 'failed' }
      deps.automationsChanged?.()
      return { ok: true }
    },

    /** Le domande di contenuto in coda. Le conferme di sicurezza sono in confirms:list. */
    'pending:list': () => ask('pending.list'),

    /**
     * Attivare un'automazione, o aggiornarne la copia o l'innesco: sempre con la finestra di sistema.
     * Uno script nell'interfaccia può proporla, non attivarla.
     */
    'automation:activate': async (raw: unknown): Promise<{ ok: true; ledger: string } | { ok: false; code: string }> => {
      const parsed = activation.safeParse(raw)
      if (!parsed.success) return { ok: false, code: 'invalid' }
      const { id, name, trigger, options } = parsed.data
      const before = grants.automation(id)
      // Senza copia: quella già consentita, che il motore conserva. Vale solo se la sua impronta torna con il registro.
      let project: Project | null
      if (parsed.data.project === null) {
        if (!before) return { ok: false, code: 'invalid' }
        const reply = (await ask('automation.snapshot', { automationId: id })) as { ok?: unknown; snapshot?: unknown }
        if (reply.ok !== true) return { ok: false, code: reply.ok === false && (reply as { code?: unknown }).code === 'engine-stopped' ? 'engine-stopped' : 'invalid' }
        project = snapshotOf(reply.snapshot)
        if (!project || automationFingerprint(id, project, before.trigger) !== before.fingerprint) return { ok: false, code: 'invalid' }
      } else project = snapshotOf(parsed.data.project)
      if (!project) return { ok: false, code: 'invalid' }
      // Una cartella si osserva solo se la persona l'ha già scelta per questo progetto con la finestra di sistema (C).
      if (trigger.kind === 'file') {
        const folder = (trigger as { folder?: unknown }).folder
        if (typeof folder !== 'string' || !grants.hasFolder(project.id, folder)) return { ok: false, code: 'folder-not-allowed' }
      }
      const confirmEffects = before?.confirmEffects ?? true
      const lang = deps.lang()
      // Il rischio di ciclo (C): scrive o sposta file dove guarda. Lo si dice prima del sì, non dopo.
      const { kind: _kind, ...watched } = trigger
      const cycle = cycleRiskOf(trigger.kind, watched, project) ?? []
      const question: Confirmation = {
        kind: 'automation',
        name,
        trigger: triggerLines(trigger, lang, deps.triggers?.accountAddress),
        lines: powerLines(project, lang),
        effects: confirmEffects,
        ...(cycle.length > 0 ? { cycle } : {}),
      }
      if (!(await deps.confirm(question))) return { ok: false, code: 'refused' }
      // La chiave del webhook nasce con l'automazione, cifrata nel principale; il motore ne chiederà l'impronta (W).
      if (trigger.kind === 'webhook' && deps.triggers && !deps.triggers.ensureWebhookKey(id)) return { ok: false, code: 'no-keychain' }
      const ledger = automationFingerprint(id, project, trigger)
      const grant: AutomationGrant = { name, fingerprint: ledger, trigger, confirmEffects, enabled: true }
      grants.setAutomation(id, grant)
      // Per il motore l'innesco è tipo e configurazione; attivata vuol dire accesa. Le approvazioni le decide il
      // registro (grants), il motore le tiene solo per il pannello.
      const { kind, ...config } = trigger
      const definition = { ...options, id, name, trigger: { kind, config }, askEffects: confirmEffects, enabled: true }
      try {
        const reply = (await engine.request('automation.save', { definition, snapshot: project, ledger }, 30_000)) as { ok?: unknown } | null
        if (reply?.ok !== true) return { ok: false, code: 'invalid' }
      } catch {
        // Il motore fermo: l'automazione è consentita, e il motore la riceverà di nuovo dall'interfaccia.
        return { ok: false, code: 'engine-stopped' }
      }
      return { ok: true, ledger }
    },

    /** "Chiedi prima di ogni azione con effetti esterni": spegnerla chiede una seconda finestra di sistema. */
    'automation:effects': async (raw: unknown): Promise<{ ok: true } | { ok: false; code: string }> => {
      const parsed = effects.safeParse(raw)
      if (!parsed.success) return { ok: false, code: 'invalid' }
      const grant = grants.automation(parsed.data.id)
      if (!grant) return { ok: false, code: 'unknown' }
      if (!parsed.data.on && !(await deps.confirm({ kind: 'automation-effects', name: grant.name }))) return { ok: false, code: 'refused' }
      grants.setAutomation(parsed.data.id, { ...grant, confirmEffects: parsed.data.on })
      // Il registro decide; il motore lo tiene per mostrarlo nel pannello. Un motore fermo lo riceverà alla prossima attivazione.
      await ask('automation.setAskEffects', { automationId: parsed.data.id, askEffects: parsed.data.on })
      deps.automationsChanged?.()
      return { ok: true }
    },

    /** Togliere un'automazione: non chiede (va verso la sicurezza), e il motore non la può più eseguire. */
    'automation:forget': async (id: unknown): Promise<void> => {
      if (!code.safeParse(id).success) return
      grants.removeAutomation(id as string)
      deps.triggers?.forget(id as string)
      try {
        await engine.request('automation.remove', { automationId: id as string }, 30_000)
      } catch {
        // Il motore fermo: alla prossima gate.begin l'automazione è comunque rifiutata.
      }
    },

    /**
     * La copia approvata di un'automazione consentita, chiesta al motore e controllata con l'impronta del registro;
     * null se manca, se il motore non risponde o se non torna. Per i Documenti (documents-follow.ts).
     */
    snapshot: async (id: string): Promise<Project | null> => {
      const grant = grants.automation(id)
      if (!grant) return null
      const reply = (await ask('automation.snapshot', { automationId: id })) as { ok?: unknown; snapshot?: unknown }
      const project = reply.ok === true ? snapshotOf(reply.snapshot) : null
      return project && automationFingerprint(id, project, grant.trigger) === grant.fingerprint ? project : null
    },

    /**
     * Per la pulizia della memoria (memory-sweep.ts): i codici delle copie approvate, accese o spente, e dei progetti
     * che includono a ogni livello. Un motore che non risponde è un errore: nel dubbio non si cancella nulla.
     */
    memoryLiveIds: async (): Promise<string[]> => {
      const ids = new Set<string>()
      for (const id of grants.automationIds()) {
        const reply = (await engine.request('automation.snapshot', { automationId: id }, 30_000)) as { ok?: unknown; snapshot?: unknown }
        const project = reply.ok === true ? snapshotOf(reply.snapshot) : null
        if (!project) continue
        ids.add(project.id)
        for (const inner of includedProjectIds(project)) ids.add(inner)
      }
      return [...ids]
    },

    /** Il motore registra un'esecuzione di un'automazione: solo con la copia esatta consentita dalla persona. */
    gateBegin: (raw: unknown): { ok: true } | { ok: false; code: string } => {
      const parsed = beginMessage.safeParse(raw)
      if (!parsed.success) return { ok: false, code: 'bad-message' }
      const { runId, automationId, web } = parsed.data
      const grant = grants.automation(automationId)
      const project = snapshotOf(parsed.data.project)
      // L'innesco del motore nella forma consentita ({ kind, ...campi }): conta per l'impronta come la copia del progetto.
      const saved = parsed.data.trigger
      const config = saved.config
      const trigger =
        typeof config === 'object' && config !== null && !Array.isArray(config) && !('kind' in config)
          ? { ...(config as Record<string, unknown>), kind: saved.kind }
          : null
      // Una sola risposta per ogni differenza: il motore non impara che cosa non torna.
      if (!grant || !project || !trigger || automationFingerprint(automationId, project, trigger) !== grant.fingerprint) return { ok: false, code: 'not-allowed' }
      const begun = gate.begin(project, {
        runId,
        kind: 'automation',
        automationId,
        confirmEffects: grant.confirmEffects,
        untrusted: !trusted(grant.trigger),
        readLocal: web?.readLocal === true,
      })
      return begun.ok ? { ok: true } : { ok: false, code: begun.code }
    },

    /**
     * Il motore chiede se può usare uno strumento. Il cancello decide come per tool.run; una conferma va in coda
     * e la risposta dice il codice della voce. Consentito: si conta come usato (lo stato web resta prudente).
     */
    gateAuthorize: async (
      raw: unknown,
    ): Promise<{ ok: true } | { ok: false; code: 'needs-confirm'; confirmId: string } | { ok: false; code: string; message: string }> => {
      const parsed = authorizeMessage.safeParse(raw)
      if (!parsed.success) return { ok: false, code: 'bad-message', message: '' }
      const result = await gate.authorize({ ...parsed.data.request, runId: parsed.data.runId })
      if (result.ok) {
        gate.done(result)
        return { ok: true }
      }
      if (result.code === 'needs-confirm') return { ok: false, code: 'needs-confirm', confirmId: result.message }
      return { ok: false, code: result.code, message: result.message }
    },

    /** Le conferme in coda, per il pannello e il menu dell'icona. */
    'confirms:list': () =>
      gate.queued().map(({ id, runId, automationId, question, at }) => ({
        id,
        runId,
        ...(automationId ? { automationId } : {}),
        kind: question.kind,
        module: 'module' in question ? question.module : '',
        target:
          question.kind === 'write'
            ? question.path
            : question.kind === 'server-tool'
              ? `${question.server}/${question.tool}`
              : question.kind === 'site'
                ? question.site
                : question.kind === 'move'
                  ? `${question.from} → ${question.to}`
                  : question.kind === 'draft'
                    ? question.to
                    : '',
        at,
      })),

    /**
     * La persona ha scelto una voce della coda: il principale apre la finestra di sistema e dice la risposta al motore.
     * L'interfaccia non riceve né dà la risposta: nessun suo canale porta a confirm.answer.
     */
    'confirms:ask': async (id: unknown): Promise<{ ok: true; allowed: boolean } | { ok: false }> => {
      const answered = await gate.answerQueued(id)
      if (!answered.ok) return { ok: false }
      deps.queueChanged?.()
      engine.send('confirm.answer', { pendingId: id as string, allowed: answered.allowed })
      return { ok: true, allowed: answered.allowed }
    },

    /**
     * Una risposta di contenuto a una domanda in coda (Ingresso, Approvazione umana, passo per passo).
     * "Approvato", anche dopo una correzione, vale solo dopo una finestra di sistema con l'inizio del testo;
     * il rifiuto passa senza chiedere (decisione 11.2).
     */
    'pending:answer': async (raw: unknown): Promise<{ ok: true } | { ok: false; code: string }> => {
      const parsed = pendingAnswer.safeParse(raw)
      if (!parsed.success) return { ok: false, code: 'invalid' }
      const { pendingId, answer } = parsed.data
      if (typeof answer === 'object' && answer !== null && answer.approved) {
        if (!(await deps.confirm({ kind: 'review', text: answer.text.slice(0, REVIEW_PREVIEW) }))) return { ok: false, code: 'refused' }
      }
      try {
        const reply = (await engine.request('pending.answer', { pendingId, answer }, 30_000)) as { ok?: unknown; code?: unknown } | null
        if (reply && reply.ok === false) return { ok: false, code: typeof reply.code === 'string' ? reply.code : 'failed' }
      } catch {
        return { ok: false, code: 'engine-stopped' }
      }
      return { ok: true }
    },
  }
}

export type AutomationHandlers = ReturnType<typeof createAutomationHandlers>
