// Il protocollo tra processo principale e motore (docs/tappa-3.md, 2.5), e le richieste dell'interfaccia
// che riguardano le esecuzioni. Solo schemi e tipi: ogni lato valida con questi ogni messaggio in arrivo.
// Un messaggio non valido si scarta; una richiesta non valida riceve { ok: false, code: 'bad-message' }.
import { z } from 'zod'
import type { RunEvent } from './engine'
import { MEMORY_MAX_CHARS, NOTEBOOK_MAX, RECALL_MAX } from './memory'
import { isAbsolutePath } from './paths'

export const PROTOCOL_VERSION = 1

/**
 * document.text: le pagine da leggere al massimo con l'OCR, e quanto il motore aspetta la risposta (l'estrazione nel
 * principale ha già il suo limite: 60 s più 60 s per pagina).
 */
export const DOCUMENT_TEXT_OCR_PAGES = 5
export const DOCUMENT_TEXT_TIMEOUT = 7 * 60_000

const v = z.literal(PROTOCOL_VERSION)
/** Numero di una richiesta: la risposta lo ripete in `re`. */
const id = z.number().int().nonnegative()
/** Codici: brevi, mai vuoti. */
const code = z.string().min(1).max(200)
const text = (max = 100_000) => z.string().max(max)
const lang = z.enum(['it', 'en'])
const answers = z.record(z.string().max(200), z.string().max(100_000))

// La memoria (modulo Memoria): i ricordi stanno nell'archivio del motore, i vettori nel processo dei Documenti.
/** Un progetto: lo stesso identificativo di src/shared/project.ts (minuscole, cifre, trattini). */
const projectId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
/**
 * I limiti dei ricordi contano i caratteri come clampMemory e normalizeNotebook (punti di codice), non le unità
 * UTF-16 di zod: un testo di 8000 emoji passa. Il tetto in unità UTF-16 è il doppio, per non leggere testi enormi.
 */
const notebook = z.string().min(1).max(2 * NOTEBOOK_MAX).refine((s) => [...s].length <= NOTEBOOK_MAX, 'too long')
const memoryText = z.string().max(2 * MEMORY_MAX_CHARS).refine((s) => [...s].length <= MEMORY_MAX_CHARS, 'too long')
const memoryId = code
const fingerprint = z.string().regex(/^[0-9a-f]{64}$/)
const timestamp = z.number().int().nonnegative()
const count = z.number().int().nonnegative()
/** Come si cerca per significato (la regola di searchProject). */
export const memoryVectors = z.enum(['sqlite-vec', 'memoria', 'assenti'])
const memoryOrigin = z.enum(['automation', 'chat', 'editor', 'case', 'manual'])
/** Un ricordo così come lo dà l'archivio del motore (MemoryRow). */
export const memoryRow = z.strictObject({
  id: memoryId,
  projectId,
  notebook,
  text: memoryText,
  createdAt: timestamp,
  updatedAt: timestamp,
  origin: memoryOrigin,
  originName: text(200).nullable(),
  runId: code.nullable(),
  test: z.boolean(),
  fingerprint,
})

/** Ciò che il motore sa di un servizio AI: mai la chiave, che chiede con secret.get. */
const profile = z.strictObject({ id: code, baseUrl: text(2000), local: z.boolean() })
const mcpServer = z.strictObject({ id: code, name: text(200) })

export const RUN_KINDS = ['manual', 'chat', 'case'] as const
export const runMode = z.strictObject({ step: z.boolean(), resume: z.boolean(), from: code.optional() })
export type RunMode = z.infer<typeof runMode>

/** Le risposte alla persona: testo di un Ingresso (null: ha rinunciato), verdetto, passo per passo. */
export const askAnswer = z.union([
  text(),
  z.null(),
  z.strictObject({ approved: z.boolean(), text: text() }),
  z.boolean(),
  /** Passo per passo: prosegui fino alla fine senza fermarti. */
  z.literal('all'),
])
export type AskAnswer = z.infer<typeof askAnswer>

const EVENT_TYPES = [
  'module-start',
  'module-end',
  'step',
  'resumed',
  'values',
  'usage',
  'retry',
  'skipped',
  'tool-start',
  'tool',
  'delta',
  'output',
  'error',
  'done',
  'stopped',
  // Riservati ai pacchetti R e H (docs/tappa-3.md, 4.3 e 3.13).
  'fallback',
  'recovered',
  // Un dato dell'innesco tagliato prima del modello (docs/tappa-3-rifiniture-motore.md, voce 8).
  'trimmed',
] as const
/** Un evento del motore: lo produce il codice di Arnia, quindi se ne controlla solo il tipo. */
const runEvent = z.looseObject({ type: z.enum(EVENT_TYPES) })

/** Una richiesta di strumento così come la dà il motore (ToolRequest), senza runId. */
const toolRequest = z.strictObject({
  name: code,
  args: z.record(z.string(), z.unknown()),
  folder: text(4000),
  server: code.optional(),
  path: z.array(code).min(1).max(6).optional(),
  inner: z.boolean().optional(),
  site: text(2000).optional(),
})

const reviewRequest = z.strictObject({
  message: text(),
  text: text(1_000_000),
  allowEdit: z.boolean(),
  notify: z.boolean(),
  via: text(2000).optional(),
  viaType: text(200).optional(),
  viaName: text(2000).optional(),
  viaPath: text(2000).optional(),
})

/** Nome e tipo del modulo che chiede: per l'intestazione delle finestre, anche nella coda del pannello. */
const asking = { name: text().optional(), type: text(200).optional() }

export const runAsk = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('input'), payload: z.strictObject({ moduleId: code, ...asking, question: text() }) }),
  z.strictObject({ kind: z.literal('review'), payload: z.strictObject({ moduleId: code, ...asking, request: reviewRequest }) }),
  z.strictObject({ kind: z.literal('step'), payload: z.strictObject({ moduleId: code, ...asking, received: z.array(text(1_000_000)) }) }),
  /**
   * Un effetto di cui non si sa l'esito, alla ripresa (4.3, punto 6): la risposta è 'redo' (rifalla), 'done'
   * (considerala fatta) o 'stop'. `args` sono gli argomenti registrati nel diario, solo da mostrare.
   */
  z.strictObject({ kind: z.literal('unknown-effect'), payload: z.strictObject({ moduleId: code, tool: text(200), server: code.nullable(), args: z.unknown() }) }),
])
export type RunAsk = z.infer<typeof runAsk>

/**
 * Le scelte di un'automazione oltre a nome, innesco e progetto, come l'interfaccia le manda con
 * `automation:activate` (campo `options`). Il principale le passa al motore in `automation.save`; il motore
 * le controlla di nuovo (`automationDefinition` in src/engine/automations.ts). Nessuna è un permesso: quelli
 * li decidono la copia del progetto e l'innesco, registrati con la finestra di sistema.
 */
const capUsd = z.number().nonnegative().max(100_000).nullable()
export const automationOptions = z.strictObject({
  /** Il file da cui "Aggiorna alla versione attuale del progetto". */
  sourcePath: z.string().max(4000).nullable().optional(),
  /** Quale campo dell'innesco va a quale Ingresso: codice del modulo → nome del campo. */
  inputs: z.record(code, z.string().max(200)).optional(),
  /** Solo per l'orario: "Recupera una volta" o "Salta". */
  missed: z.enum(['catch-up', 'skip']).optional(),
  concurrency: z.enum(['queue', 'skip', 'parallel']).optional(),
  maxParallel: z.number().int().min(1).max(3).optional(),
  /** Le caselle delle notifiche: `success` (spenta se manca), `error` e `approval` (accese se mancano). */
  notify: z.strictObject({ success: z.boolean().optional(), error: z.boolean().optional(), approval: z.boolean().optional() }).optional(),
  dayCapUsd: capUsd.optional(),
  monthCapUsd: capUsd.optional(),
  maxRunsDay: z.number().int().min(1).max(10_000).optional(),
  pendingHours: z.number().int().min(1).max(24 * 365).optional(),
})
export type AutomationOptions = z.infer<typeof automationOptions>

/** Il filtro della cronologia: lo stesso per il motore e per il canale dell'interfaccia. */
export const historyFilter = z.strictObject({
  automationId: code.optional(),
  /** Solo le esecuzioni a mano (senza automazione). */
  manual: z.boolean().optional(),
  status: code.optional(),
  from: z.number().optional(),
  to: z.number().optional(),
  text: text(200).optional(),
})

/**
 * Gli eventi del sistema che il motore annota nell'archivio (tabella `system_events`): sospensione e risveglio del
 * computer, cambio di fuso, motore avviato e chiuso. La prova di una settimana e il pannello li leggono con
 * `system.events`. Lo sblocco dello schermo (`unlock`) fa solo controllare gli orari, senza riga.
 */
export const SYSTEM_EVENTS = ['suspend', 'resume', 'timezone', 'start', 'stop'] as const
export type SystemEventKind = (typeof SYSTEM_EVENTS)[number]
export const systemEvent = z.strictObject({
  at: z.number(),
  event: z.enum(SYSTEM_EVENTS),
  /** Per `timezone` il fuso nuovo (IANA), per `stop` il motivo; altrimenti null. */
  detail: text(200).nullable(),
})
export type SystemEvent = z.infer<typeof systemEvent>

/**
 * Il rischio di ciclo di un'automazione su cartella (C): le cartelle in cui il progetto scrive o sposta file e che si
 * sovrappongono alla cartella osservata (dentro, o che la contengono). Vuoto: nessun rischio.
 */
export const cycleRisk = z.array(text(4096)).max(50)

// Dal principale al motore.
const fromMain = z.discriminatedUnion('type', [
  z.strictObject({
    v,
    type: z.literal('hello'),
    id,
    userData: text(4000),
    lang,
    settings: z.record(z.string(), z.unknown()),
    profiles: z.array(profile),
    mcpServers: z.array(mcpServer),
  }),
  z.strictObject({
    v,
    type: z.literal('config.update'),
    lang: lang.optional(),
    settings: z.record(z.string(), z.unknown()).optional(),
    profiles: z.array(profile).optional(),
    mcpServers: z.array(mcpServer).optional(),
  }),
  z.strictObject({
    v,
    type: z.literal('run.start'),
    id,
    runId: code,
    /** Già ripulito dal principale; il motore lo carica di nuovo con loadProject. */
    project: z.unknown(),
    kind: z.enum(RUN_KINDS),
    mode: runMode,
    answers: answers.optional(),
    message: text().optional(),
    conversationId: code.optional(),
    lang: lang.optional(),
  }),
  z.strictObject({ v, type: z.literal('run.answer'), runId: code, askId: code, answer: askAnswer }),
  z.strictObject({ v, type: z.literal('run.stop'), runId: code }),
  z.strictObject({ v, type: z.literal('runs.stopAll'), id }),
  z.strictObject({ v, type: z.literal('automations.pause'), paused: z.boolean() }),
  z.strictObject({ v, type: z.literal('automation.save'), id, definition: z.unknown(), snapshot: z.unknown(), ledger: code }),
  z.strictObject({ v, type: z.literal('automation.remove'), id, automationId: code }),
  z.strictObject({ v, type: z.literal('automation.setEnabled'), id, automationId: code, enabled: z.boolean() }),
  z.strictObject({ v, type: z.literal('automation.runNow'), id, automationId: code }),
  z.strictObject({ v, type: z.literal('automations.list'), id }),
  z.strictObject({ v, type: z.literal('history.query'), id, filter: historyFilter, cursor: code.optional(), limit: z.number().int().min(1).max(100).optional() }),
  z.strictObject({ v, type: z.literal('history.run'), id, runId: code }),
  z.strictObject({ v, type: z.literal('pending.list'), id }),
  z.strictObject({ v, type: z.literal('pending.answer'), id, pendingId: code, answer: askAnswer }),
  /** Lo manda solo il codice del principale, dopo una finestra di sistema. Nessun canale dell'interfaccia porta qui. */
  z.strictObject({ v, type: z.literal('confirm.answer'), pendingId: code, allowed: z.boolean() }),
  z.strictObject({ v, type: z.literal('mail.test'), id, accountId: code }),
  /** Solo in sviluppo: porta avanti l'orologio spostabile del motore (ARNIA_OROLOGIO=manuale). Altrimenti si ignora. */
  z.strictObject({ v, type: z.literal('dev.clock'), to: z.number().int().nonnegative() }),
  /**
   * La chiave di un webhook è cambiata (webhook:renew): l'impronta nuova, SHA-256 in esadecimale. La vecchia chiave
   * smette di valere subito. La chiave in chiaro resta nel principale.
   */
  z.strictObject({ v, type: z.literal('webhook.rekey'), automationId: code, digest: z.string().regex(/^[0-9a-f]{64}$/) }),
  /** "Chiedi prima delle azioni con effetti esterni" cambiata nel registro del principale: il pannello mostra il valore nuovo. */
  z.strictObject({ v, type: z.literal('automation.setAskEffects'), id, automationId: code, askEffects: z.boolean() }),
  /** Le scelte di un'automazione che non cambiano che cosa può fare (automation:options): senza finestra di sistema. */
  z.strictObject({ v, type: z.literal('automation.setOptions'), id, automationId: code, options: z.unknown() }),
  /**
   * La copia del progetto salvata per un'automazione: per cambiarne nome o innesco senza "Aggiorna". Il principale
   * la usa solo se la sua impronta torna con quella consentita dalla persona.
   */
  z.strictObject({ v, type: z.literal('automation.snapshot'), id, automationId: code }),
  /** "Esegui di nuovo" dalla cronologia: un'esecuzione nuova della stessa automazione, con gli stessi dati. */
  z.strictObject({ v, type: z.literal('history.rerun'), id, runId: code }),
  /**
   * Un evento del sistema. `zone`: solo con `timezone`, il fuso nuovo (IANA) letto dal principale; il motore lo usa
   * anche se il suo processo ha letto un altro fuso all'avvio. `unlock`: lo schermo sbloccato, come un risveglio ma
   * senza riga nell'archivio.
   */
  z.strictObject({ v, type: z.literal('system'), event: z.enum(['resume', 'suspend', 'timezone', 'shutdown', 'unlock']), zone: z.string().min(1).max(100).optional() }),
  /** Gli eventi del sistema annotati nell'archivio, dal più recente: `from` e `to` in ms, compresi. */
  z.strictObject({ v, type: z.literal('system.events'), id, from: z.number().optional(), to: z.number().optional(), limit: z.number().int().min(1).max(500).optional() }),
  // La memoria: le richieste della sezione e dell'allineamento dei vettori, con i campi dei metodi dello Store.
  z.strictObject({ v, type: z.literal('memory.notebooks'), id, projectId }),
  z.strictObject({
    v,
    type: z.literal('memory.list'),
    id,
    projectId,
    notebook,
    before: z.strictObject({ at: timestamp, id: memoryId }).nullable(),
    limit: z.number().int().min(1).max(200),
  }),
  z.strictObject({ v, type: z.literal('memory.get'), id, memoryId }),
  z.strictObject({
    v,
    type: z.literal('memory.add'),
    id,
    projectId,
    notebook,
    text: memoryText,
    origin: memoryOrigin,
    originName: text(200).nullable(),
    runId: code.nullable(),
    test: z.boolean(),
    at: timestamp,
  }),
  z.strictObject({ v, type: z.literal('memory.update'), id, memoryId, text: memoryText, at: timestamp }),
  z.strictObject({ v, type: z.literal('memory.delete'), id, memoryId }),
  z.strictObject({
    v,
    type: z.literal('memory.search'),
    id,
    projectId,
    notebook,
    question: text(10_000),
    limit: z.number().int().min(1).max(RECALL_MAX),
    excludeRun: code.nullable(),
    includeTests: z.boolean(),
  }),
  z.strictObject({ v, type: z.literal('memory.createNotebook'), id, projectId, notebook, at: timestamp }),
  z.strictObject({ v, type: z.literal('memory.deleteTests'), id, projectId, notebook }),
  z.strictObject({ v, type: z.literal('memory.renameNotebook'), id, projectId, from: notebook, to: notebook }),
  z.strictObject({ v, type: z.literal('memory.deleteNotebook'), id, projectId, notebook }),
  z.strictObject({ v, type: z.literal('memory.purge'), id, projectId }),
  /** I codici dei progetti che hanno ricordi o quaderni (per la pulizia di quelli cancellati). */
  z.strictObject({ v, type: z.literal('memory.projects'), id }),
  z.strictObject({ v, type: z.literal('memory.fingerprints'), id, projectId, after: memoryId.nullable(), limit: z.number().int().min(1).max(5000) }),
  /** I ricordi con questi codici (MemoryStore.memoryById), nell'ordine dei codici. */
  z.strictObject({ v, type: z.literal('memory.texts'), id, ids: z.array(memoryId).max(5000) }),
  z.strictObject({ v, type: z.literal('shutdown'), id, reason: text(200) }),
  z.strictObject({ v, type: z.literal('ping'), id }),
  z.strictObject({ v, type: z.literal('reply'), re: id, body: z.unknown() }),
])
export type FromMain = z.infer<typeof fromMain>

// Dal motore al principale.
const fromEngine = z.discriminatedUnion('type', [
  z.strictObject({ v, type: z.literal('run.event'), runId: code, seq: z.number().int().nonnegative(), event: runEvent }),
  z.strictObject({ v, type: z.literal('run.ended'), runId: code, outcome: z.enum(['done', 'stopped', 'error']), summary: text(2000) }),
  /**
   * `trigger` è l'innesco salvato nel motore (tipo e configurazione): il principale lo confronta con quello consentito,
   * così un innesco cambiato a mano nell'archivio non parte.
   */
  z.strictObject({
    v,
    type: z.literal('gate.begin'),
    id,
    runId: code,
    project: z.unknown(),
    automationId: code,
    trigger: z.strictObject({ kind: z.enum(['schedule', 'file', 'webhook', 'email']), config: z.unknown() }),
    web: z.strictObject({ readLocal: z.boolean() }).optional(),
  }),
  z.strictObject({ v, type: z.literal('gate.authorize'), id, runId: code, requestId: code, request: toolRequest }),
  z.strictObject({ v, type: z.literal('gate.end'), runId: code }),
  /**
   * Fondazione: il principale autorizza ed esegue lo strumento in un solo passo (cancello, server MCP e
   * segreti restano lì). gate.authorize è pronto per quando l'esecuzione degli strumenti passerà al motore.
   */
  z.strictObject({ v, type: z.literal('tool.run'), id, runId: code, requestId: code, request: toolRequest }),
  z.strictObject({ v, type: z.literal('tool.abort'), requestId: code }),
  /** Gli strumenti consentiti dei server scelti da un Agente, per un'esecuzione registrata. */
  z.strictObject({ v, type: z.literal('mcp.tools'), id, runId: code, servers: z.array(code).max(50) }),
  /**
   * Un segreto custodito dal principale. `webhook-digest`: solo l'impronta SHA-256 (esadecimale) della chiave di un
   * webhook, per un'automazione registrata; la chiave in chiaro non attraversa mai il motore.
   */
  z.strictObject({ v, type: z.literal('secret.get'), id, kind: z.enum(['profile', 'mcp', 'imap', 'webhook-digest']), of: code, runId: code.optional() }),
  /**
   * Il testo di un PDF, Word o immagine arrivato in una cartella osservata (automazione su cartella): lo estrae il
   * processo dei documenti, dal principale, solo per un file dentro la cartella di un'automazione su cartella consentita.
   */
  z.strictObject({ v, type: z.literal('document.text'), id, path: z.string().min(1).max(4000).refine(isAbsolutePath) }),
  z.strictObject({
    v,
    type: z.literal('notify'),
    kind: z.enum(['success', 'error', 'approval', 'engine']),
    automationId: code.optional(),
    runId: code.optional(),
    title: text(200),
    body: text(500),
  }),
  /**
   * I ricordi più vicini alla domanda per significato (chiede al processo dei Documenti, tramite il principale).
   * `candidates`: i codici tra cui scegliere (null: tutto il quaderno).
   */
  z.strictObject({
    v,
    type: z.literal('memory.nearest'),
    id,
    projectId,
    notebook,
    question: text(10_000),
    limit: z.number().int().min(1).max(200),
    candidates: z.array(memoryId).max(5000).nullable(),
  }),
  /**
   * Un modulo Ricordi ha portato almeno un ricordo nell'esecuzione: per il cancello conta come lettura di dati del
   * computer (come la Conoscenza), quindi prima di ogni sito nuovo si chiede. Nessuna risposta (senza `id`).
   */
  z.strictObject({ v, type: z.literal('run.readLocal'), runId: code }),
  /** Ricordi cambiati nell'archivio: il principale allinea i vettori. Nessuna risposta (senza `id`). */
  z.strictObject({
    v,
    type: z.literal('memory.changed'),
    projectId,
    upserts: z.array(z.strictObject({ id: memoryId, text: memoryText, fingerprint })).max(200),
    deletes: z.array(memoryId).max(5000),
  }),
  z.strictObject({ v, type: z.literal('pending.changed'), count: z.number().int().nonnegative() }),
  z.strictObject({ v, type: z.literal('automations.changed') }),
  /**
   * Il motore lavora (un'esecuzione in corso, o un orario entro pochi minuti): il principale tiene sveglio il
   * processo (powerSaveBlocker, App Nap sul Mac, docs/tappa-3.md 2.9). false quando non serve più.
   */
  z.strictObject({ v, type: z.literal('busy'), busy: z.boolean() }),
  z.strictObject({ v, type: z.literal('log'), level: z.enum(['info', 'warn', 'error']), text: text(4000) }),
  z.strictObject({ v, type: z.literal('reply'), re: id, body: z.unknown() }),
])

// run.ask ha tre forme: si convalida a parte, perché discriminatedUnion vuole un solo oggetto per tipo.
const runAskMessage = z.strictObject({ v, type: z.literal('run.ask'), runId: code, askId: code, kind: z.string(), payload: z.unknown(), automationId: code.optional() })

export type FromEngine = Exclude<z.infer<typeof fromEngine>, { type: 'run.ask' }> | ({ v: 1; type: 'run.ask'; runId: string; askId: string; automationId?: string } & RunAsk)

export type Parsed<T> = { ok: true; message: T } | { ok: false; error: string }

const fail = (error: z.ZodError): { ok: false; error: string } => ({ ok: false, error: error.issues[0]?.message ?? 'invalid' })

export function parseFromMain(raw: unknown): Parsed<FromMain> {
  const r = fromMain.safeParse(raw)
  return r.success ? { ok: true, message: r.data } : fail(r.error)
}

export function parseFromEngine(raw: unknown): Parsed<FromEngine> {
  if (typeof raw === 'object' && raw !== null && (raw as { type?: unknown }).type === 'run.ask') {
    const r = runAskMessage.safeParse(raw)
    if (!r.success) return fail(r.error)
    const ask = runAsk.safeParse({ kind: r.data.kind, payload: r.data.payload })
    if (!ask.success) return fail(ask.error)
    const { v: _v, type: _t, kind: _k, payload: _p, ...rest } = r.data
    return { ok: true, message: { ...rest, ...ask.data, v: 1, type: 'run.ask' } }
  }
  const r = fromEngine.safeParse(raw)
  return r.success ? { ok: true, message: r.data as FromEngine } : fail(r.error)
}

const serverTool = z.strictObject({ server: code, serverName: text(200), name: code, description: text(4000), parameters: z.record(z.string(), z.unknown()) })

/** La forma della risposta a ogni richiesta. */
const replies = {
  hello: z.strictObject({ schema: z.union([z.number().int(), z.literal('newer'), z.literal('broken')]), recovering: z.boolean() }),
  'run.start': z.union([z.strictObject({ ok: z.literal(true), kept: z.array(code) }), z.strictObject({ ok: z.literal(false), code })]),
  'runs.stopAll': z.strictObject({ stopped: z.number().int().nonnegative() }),
  'history.run': z.union([
    z.strictObject({
      ok: z.literal(true),
      run: z.record(z.string(), z.unknown()),
      events: z.array(z.record(z.string(), z.unknown())),
      /** La copia congelata del progetto dell'esecuzione: il Registro del dettaglio mostra i nomi dei moduli. */
      snapshot: z.unknown().optional(),
    }),
    z.strictObject({ ok: z.literal(false), code }),
  ]),
  shutdown: z.strictObject({ ok: z.boolean() }),
  ping: z.strictObject({ pong: z.literal(true) }),
  'gate.begin': z.union([z.strictObject({ ok: z.literal(true) }), z.strictObject({ ok: z.literal(false), code })]),
  // Sposta file e Salva bozza email: il principale dà solo il permesso; una conferma in coda dice il codice della voce.
  'gate.authorize': z.union([
    z.strictObject({ ok: z.literal(true) }),
    z.strictObject({ ok: z.literal(false), code: z.literal('needs-confirm'), confirmId: code }),
    z.strictObject({ ok: z.literal(false), code, message: text() }),
  ]),
  'tool.run': z.union([z.strictObject({ ok: z.literal(true), text: text(10_000_000) }), z.strictObject({ ok: z.literal(false), code, message: text() })]),
  'mcp.tools': z.union([
    z.strictObject({ ok: z.literal(true), tools: z.array(serverTool) }),
    z.strictObject({ ok: z.literal(false), code, message: text(), server: text(200) }),
  ]),
  'secret.get': z.union([z.strictObject({ ok: z.literal(true), value: text(100_000) }), z.strictObject({ ok: z.literal(false) })]),
  /** null: il testo non si è potuto leggere (documento rovinato, protetto, processo dei documenti fermo). */
  // Il principale taglia il testo a 1 MB di caratteri; `more`: quanti ne restano fuori.
  'document.text': z.strictObject({ text: text(1024 * 1024).nullable(), more: z.number().int().nonnegative() }),
  // Le automazioni (collegamenti della tappa 3): le risposte del motore che il principale passa all'interfaccia.
  'automation.save': z.union([
    z.strictObject({ ok: z.literal(true), id: code }),
    z.strictObject({ ok: z.literal(false), errors: z.array(text(500)).max(20) }),
    z.strictObject({ ok: z.literal(false), code }),
  ]),
  'automation.remove': z.strictObject({ ok: z.boolean() }),
  'automation.setEnabled': z.strictObject({ ok: z.boolean() }),
  'automation.runNow': z.union([z.strictObject({ ok: z.literal(true), runId: code }), z.strictObject({ ok: z.literal(false), code, runId: code.optional() })]),
  /** `cycleRisk` per le automazioni su cartella (vedi sopra); manca per gli altri inneschi. */
  'automations.list': z.strictObject({ items: z.array(z.looseObject({ id: code, cycleRisk: cycleRisk.optional() })).max(10_000), paused: z.boolean() }),
  'system.events': z.strictObject({ items: z.array(systemEvent).max(500) }),
  /** `prunedOverCap`: quando la pulizia ha tolto esecuzioni perché l'archivio era oltre il tetto (solo prima pagina). */
  'history.query': z.strictObject({ rows: z.array(z.record(z.string(), z.unknown())).max(101), next: code.nullable(), prunedOverCap: z.number().int().positive().optional() }),
  'pending.list': z.strictObject({ items: z.array(z.looseObject({ id: code, runId: code, kind: code })).max(10_000) }),
  'pending.answer': z.strictObject({ ok: z.boolean() }),
  'automation.setAskEffects': z.strictObject({ ok: z.boolean() }),
  'automation.snapshot': z.union([z.strictObject({ ok: z.literal(true), snapshot: z.unknown() }), z.strictObject({ ok: z.literal(false), code })]),
  'automation.setOptions': z.union([z.strictObject({ ok: z.literal(true) }), z.strictObject({ ok: z.literal(false), code })]),
  'history.rerun': z.union([z.strictObject({ ok: z.literal(true), runId: code }), z.strictObject({ ok: z.literal(false), code, runId: code.optional() })]),
  /** La prova del collegamento di un account di posta: le cartelle trovate, oppure il motivo. */
  'mail.test': z.union([
    z.strictObject({
      ok: z.literal(true),
      folders: z.array(z.strictObject({ path: text(1000), name: text(1000), specialUse: text(100).optional() })).max(500),
    }),
    z.strictObject({ ok: z.literal(false), code }),
  ]),
  // La memoria: le risposte del motore alle richieste del principale, e quella del principale a memory.nearest.
  /** Con l'impronta di ogni vettore: il motore scarta quelli di un ricordo cambiato dopo. */
  'memory.nearest': z.strictObject({ items: z.array(z.strictObject({ id: memoryId, fingerprint })).max(200), vectors: memoryVectors }),
  'memory.notebooks': z.strictObject({ items: z.array(z.strictObject({ notebook, count, tests: count })).max(100_000) }),
  'memory.list': z.strictObject({ items: z.array(memoryRow).max(200) }),
  'memory.get': memoryRow.nullable(),
  /** null: nessun archivio per scrivere. */
  'memory.add': memoryRow.nullable(),
  'memory.update': memoryRow.nullable(),
  'memory.delete': z.strictObject({ ok: z.boolean() }),
  'memory.search': z.strictObject({ ids: z.array(memoryId).max(RECALL_MAX) }),
  'memory.createNotebook': z.strictObject({ created: z.boolean() }),
  'memory.deleteTests': z.strictObject({ removed: count }),
  'memory.renameNotebook': z.strictObject({ moved: count }),
  'memory.deleteNotebook': z.strictObject({ removed: count }),
  'memory.purge': z.strictObject({ removed: count }),
  'memory.projects': z.strictObject({ ids: z.array(projectId).max(1_000_000) }),
  'memory.fingerprints': z.strictObject({ items: z.array(z.strictObject({ id: memoryId, fingerprint })).max(5000) }),
  'memory.texts': z.strictObject({ items: z.array(memoryRow).max(5000) }),
  /** Le richieste che un pacchetto successivo riempirà rispondono così finché non ci sono. */
  generic: z.union([z.strictObject({ ok: z.literal(false), code }), z.record(z.string(), z.unknown())]),
} as const

export type ReplyType = keyof typeof replies
export type Reply<T extends ReplyType> = z.infer<(typeof replies)[T]>

export function parseReply<T extends ReplyType>(type: T, body: unknown): Parsed<Reply<T>> {
  const r = replies[type].safeParse(body)
  return r.success ? { ok: true, message: r.data as Reply<T> } : fail(r.error)
}

// Dall'interfaccia al principale: le esecuzioni. L'interfaccia non sceglie mai il codice dell'esecuzione,
// né un'automazione: dice quale progetto eseguire e risponde alle domande di contenuto.
const uiStart = z.strictObject({
  project: z.unknown(),
  /** Il file da cui il progetto è stato aperto: un progetto ricevuto chiede conferma. */
  path: z.string().max(4000).nullable(),
  kind: z.enum(RUN_KINDS),
  mode: runMode,
  answers: answers.optional(),
  message: text().optional(),
  conversationId: code.optional(),
  lang: lang.optional(),
})
export type UiStartRequest = z.infer<typeof uiStart>

const uiAnswer = z.strictObject({ runId: code, askId: code, answer: askAnswer })
export type UiAnswer = z.infer<typeof uiAnswer>

export function parseUiStart(raw: unknown): Parsed<UiStartRequest> {
  const r = uiStart.safeParse(raw)
  return r.success ? { ok: true, message: r.data } : fail(r.error)
}

export function parseUiAnswer(raw: unknown): Parsed<UiAnswer> {
  const r = uiAnswer.safeParse(raw)
  return r.success ? { ok: true, message: r.data } : fail(r.error)
}

/** Ciò che l'interfaccia riceve: un evento, una domanda, la fine. */
export type UiRunEvent = { runId: string; event: RunEvent }
export type UiRunAsk = { runId: string; askId: string } & RunAsk
/** `code`: perché è finita senza un evento finale (per esempio 'engine-stopped'). */
export type UiRunEnded = { runId: string; outcome: 'done' | 'stopped' | 'error'; code?: string }
