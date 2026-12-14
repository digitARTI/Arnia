// Motore di esecuzione: percorre i moduli nell'ordine del flusso e passa i dati
// lungo i collegamenti. Non sa nulla di interfaccia né di rete: chiede tutto all'ospite.
import { backupOf, conditionHolds, embedded, errorPolicy, FALLIBLE, itemsOf, pricesOf, routeOf, SEPARATORS } from './modules'
import { fieldNames, fieldPort, fill, parseStructured, pick, slotOf } from './variables'
import { knowledgeSource, type KnowledgeRequest, type KnowledgeResult, type KnowledgeSummary } from './knowledge'
import type { ChatMessage, ChatResult, ToolSpec } from './openai'
import type { Project, ProjectModule } from './project'
import { plainName, specOf, TOOL_RULES, toolDef, toolsFor } from './tools'
import { checkAddress } from './mail'
import { memoryNotice, unwrapUntrusted, wrapUntrusted } from './policy'
import { autoMemoryText, autoSaveNotebooks, formatRecalled, notebookOf, RECALL_DEFAULT, RECALL_MAX, type RecalledMemory } from './memory'

export type RunErrorCode =
  | 'unknown-type'
  | 'max-steps'
  | 'timeout'
  | 'cycle'
  | 'module'
  /** Il progetto incluso manca o non si legge. */
  | 'sub-invalid'
  /** Troppi progetti uno dentro l'altro. */
  | 'nested'
  | 'too-many-items'
  /** Superato il limite di spesa del progetto. */
  | 'max-cost'
  /** Un Modello con campi della risposta non ha dato quei campi. */
  | 'bad-structure'
  /** Un modulo Trasforma chiede un campo che nel testo ricevuto non c'è. */
  | 'missing-data'

/** Quanti progetti possono stare uno dentro l'altro. */
const MAX_DEPTH = 5
/** Quanti elementi insieme, quando un ciclo lavora in parallelo. */
const PARALLEL = 3
/** Il ritardo più lungo che un timer accetta (circa 24,8 giorni): oltre, il timer si riarma. */
const MAX_TIMER_MS = 2 ** 31 - 1

export type RunEvent =
  | { type: 'module-start'; moduleId: string }
  | { type: 'module-end'; moduleId: string }
  /** Che cosa ha ricevuto e prodotto un modulo: serve a seguire l'esecuzione passo per passo. */
  /** `via`, qui e sotto: il modulo del progetto incluso a cui l'evento si riferisce. */
  /** `edited`: in un'Approvazione umana, la persona ha corretto il testo prima di approvarlo. */
  /** `memory`: per Ricordi e Salva nella memoria, il quaderno e che cosa è successo (per il Registro). */
  | { type: 'step'; moduleId: string; received: string[]; produced: string; route?: string; edited?: boolean; knowledge?: KnowledgeSummary; memory?: MemorySummary; failure?: RunFailure; usage?: Usage; via?: string }
  /** All'inizio di una ripresa: i moduli che non vengono rifatti. */
  | { type: 'resumed'; kept: string[] }
  /** Dopo ogni modulo riuscito: ciò che ha messo sulle sue uscite. Serve a riprendere senza rifarlo. */
  | { type: 'values'; moduleId: string; values: Record<string, unknown> }
  /** L'utilizzo dell'intera esecuzione, detto una volta prima dell'evento finale se un modello è stato interrogato. */
  | { type: 'usage'; total: Usage; maxCostUsd: number | null }
  /** Il modulo non è riuscito e riprova: `attempt` è il tentativo che sta per cominciare, `of` quanti ne può fare. */
  | { type: 'retry'; moduleId: string; attempt: number; of: number; failure: RunFailure; via?: string }
  /**
   * Il modulo passa al servizio di riserva (voce 3.13): `reason` è 'failed' dopo i tentativi falliti,
   * 'cap' al limite di spesa. `failure` è l'ultimo errore del servizio principale.
   */
  | { type: 'fallback'; moduleId: string; profile: string; model: string; reason: 'failed' | 'cap'; failure: RunFailure; via?: string }
  /** Il modulo non è stato eseguito: sta su una strada che una Condizione o uno Smista non hanno scelto. */
  | { type: 'skipped'; moduleId: string; via?: string }
  /**
   * Un dato dell'innesco troppo lungo è stato tagliato prima del modello (il `testo` di un file, come `read_file`):
   * all'Ingresso `moduleId`, dal campo `field`, arrivano `kept` caratteri dei `total`. Solo per il Registro.
   */
  | { type: 'trimmed'; moduleId: string; field: string; kept: number; total: number }
  /** Un agente sta per usare uno strumento. */
  /** `server`: il nome del server MCP da cui viene lo strumento, se non è uno di quelli integrati. */
  | { type: 'tool-start'; moduleId: string; name: string; server?: string; args: Record<string, unknown>; via?: string }
  /** Lo strumento ha risposto; ok falso se ha dato un errore, che il modello riceve come testo. */
  | { type: 'tool'; moduleId: string; name: string; server?: string; args: Record<string, unknown>; result: string; ok: boolean; via?: string }
  | { type: 'delta'; moduleId: string; text: string }
  | { type: 'output'; moduleId: string; text: string }
  /** `attempts`: quanti tentativi sono stati fatti, se più di uno. */
  | { type: 'error'; code: RunErrorCode; moduleId?: string; cause?: unknown; via?: string; attempts?: number }
  | { type: 'done' }
  | { type: 'stopped' }

/** Quanto un modulo, o un'intera esecuzione, ha usato i modelli. */
export interface Usage {
  /** Richieste fatte ai modelli. */
  calls: number
  inputTokens: number
  outputTokens: number
  /** In dollari. null se per almeno una richiesta manca il prezzo. */
  cost: number | null
  /** Falso se almeno un servizio non ha detto i token usati: in quel caso sono stimati dalla lunghezza dei testi. */
  measured: boolean
}

const NO_USAGE: Usage = { calls: 0, inputTokens: 0, outputTokens: 0, cost: 0, measured: true }
const sum = (a: Usage, b: Usage): Usage => ({
  calls: a.calls + b.calls,
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
  cost: a.cost === null || b.cost === null ? null : a.cost + b.cost,
  measured: a.measured && b.measured,
})

/** Perché un modulo non è riuscito: la stessa forma dell'evento di errore. */
export type RunFailure = Extract<RunEvent, { type: 'error' }>

/** Un errore già descritto, lanciato dentro l'esecuzione di un modulo. */
class Failure {
  constructor(public event: RunFailure) {}
}

/** Vero per gli errori che possono passare da soli: servizio che non risponde, troppo traffico, guasto del servizio. */
export function retryable(failure: RunFailure): boolean {
  // Un modello che non ha rispettato i campi può riuscirci al tentativo dopo.
  if (failure.code === 'bad-structure') return true
  if (failure.code !== 'module') return false
  const cause = failure.cause as { code?: unknown; status?: unknown } | null | undefined
  const status = typeof cause?.status === 'number' ? cause.status : undefined
  if (status !== undefined) return status === 408 || status === 429 || status >= 500
  const code = typeof cause?.code === 'string' ? cause.code : ''
  return !['folder-not-approved', 'unknown-profile', 'server-missing', 'not-found', 'http', 'replay-diverged'].includes(code)
}

export interface ModelCall {
  profile: string
  model: string
  temperature?: number
  messages: ChatMessage[]
  tools?: ToolSpec[]
  /** Chiede al servizio una risposta che sia un oggetto di dati. */
  json?: boolean
  /** Identificativo deterministico della chiamata: vedi `site` in ToolRequest. */
  site?: string
  /** Il prezzo scritto nel modulo, in dollari per milione di token: serve al motore per contare la spesa. */
  priceIn?: number
  priceOut?: number
}

/** Quanto costa una richiesta: 0 per un servizio sul computer, null se manca il prezzo. */
export function callCost(call: Pick<ModelCall, 'messages' | 'priceIn' | 'priceOut'>, result: ChatResult, free: boolean): { inputTokens: number; outputTokens: number; cost: number | null } {
  const inputTokens = result.usage?.inputTokens ?? Math.ceil(call.messages.reduce((n, m) => n + m.content.length, 0) / 4)
  const outputTokens = result.usage?.outputTokens ?? Math.ceil(result.text.length / 4)
  const { priceIn, priceOut } = call
  const cost = free ? 0 : priceIn === undefined && priceOut === undefined ? null : (inputTokens * (priceIn ?? 0) + outputTokens * (priceOut ?? 0)) / 1_000_000
  return { inputTokens, outputTokens, cost }
}

/**
 * Vero se dopo questo errore conviene passare alla riserva: un errore del servizio (anche una chiave rifiutata
 * o un modello che non c'è), una risposta senza i campi chiesti, oppure il limite di spesa se la persona l'ha scelto.
 * Mai per una ripresa che non corrisponde o per un'azione che la persona ha fermato.
 */
function backupHelps(failure: RunFailure, onCap: boolean): boolean {
  if (failure.code === 'max-cost') return onCap
  if (failure.code === 'bad-structure') return true
  if (failure.code !== 'module' || diverged(failure)) return false
  const cause = failure.cause as { status?: unknown; fatal?: unknown; code?: unknown } | null | undefined
  if (cause?.fatal === true) return false
  return typeof cause?.status === 'number' || cause?.code === 'unknown-profile' || retryable(failure)
}

/** Un argomento che un modulo con un effetto preciso non accetta: il modulo non chiede lo strumento. */
const badArgument = (moduleId: string, code: 'bad-name' | 'bad-address', message: string): Failure =>
  new Failure({ type: 'error', code: 'module', moduleId, cause: { code, message } })


/** Un nome di quaderno che non si può usare (troppo lungo, con caratteri di controllo). */
const badNotebook = (moduleId: string): Failure => new Failure({ type: 'error', code: 'module', moduleId, cause: { code: 'bad-notebook', message: 'Not a valid notebook name.' } })

/** Una ripresa che non corrisponde a ciò che era registrato: nessuna strada alternativa la sistema. */
const diverged = (failure: RunFailure): boolean => (failure.cause as { code?: unknown } | null | undefined)?.code === 'replay-diverged'

/**
 * Errori dell'ospite che fermano il modulo senza tentativi né strada Non riesce: il limite di spesa del
 * giorno o del mese di un'automazione, e una ripresa che non corrisponde a ciò che era registrato.
 */
function hardFailure(cause: unknown, moduleId: string): RunFailure | null {
  const c = (cause ?? {}) as { code?: unknown; cause?: unknown }
  if (c.code === 'max-cost') return { type: 'error', code: 'max-cost', moduleId, cause: c.cause }
  // L'interfaccia la mostra come errore del modulo, con il suo messaggio.
  if (c.code === 'replay-diverged') return { type: 'error', code: 'module', moduleId, cause: { code: 'replay-diverged', message: String((cause as { message?: unknown }).message ?? '') } }
  return null
}

export interface ToolRequest {
  name: string
  args: Record<string, unknown>
  /** La cartella di lavoro dell'agente. */
  folder: string
  /** Per uno strumento di un server MCP: il codice del server. */
  server?: string
  /**
   * Il modulo che agisce davvero: il suo codice, preceduto da quelli dei moduli esterni se sta in un progetto incluso.
   * I permessi si leggono dalla configurazione di questo modulo, mai da quella del modulo esterno.
   */
  /** Il motore lo mette sempre; manca solo nelle richieste che l'interfaccia compone da sé (Conoscenza). */
  path?: string[]
  /** Vero se il modulo che agisce sta in un progetto incluso (Sotto-agente o Per ogni elemento). */
  inner?: boolean
  /**
   * Identificativo deterministico della chiamata: il modulo, preceduto da quelli esterni con l'elemento del ciclo
   * tra parentesi quadre, e l'ordinale della chiamata di quel modulo. Per esempio «ciclo[2]/agente#3».
   * La stessa esecuzione dà sempre gli stessi identificativi: serviranno al motore in background per riprendere.
   */
  site?: string
}

/** Uno strumento offerto da un server MCP. */
export interface ServerTool {
  server: string
  serverName: string
  name: string
  description: string
  parameters: Record<string, unknown>
}

/** Ciò che un modulo Approvazione umana mostra alla persona. */
export interface ReviewRequest {
  message: string
  text: string
  allowEdit: boolean
  /** Vero se conviene avvisare con una notifica di sistema. */
  notify: boolean
  /** Il modulo del progetto incluso che chiede, se la richiesta viene da lì. */
  via?: string
  /** Il tipo del modulo interno che chiede, quando c'è `via`: per l'intestazione della finestra. */
  viaType?: string
  /** Il nome del modulo interno che chiede, a parte: `via` unisce i nomi con " › ", che può stare anche in un nome. */
  viaName?: string
  /** Dove sta quel modulo, dal modulo esterno in giù (giro del ciclo, Sotto-agenti di mezzo); vuoto se è subito dentro. */
  viaPath?: string
  /** Identificativo deterministico della domanda, come `site` in ToolRequest: serve alla coda delle approvazioni. */
  site?: string
}

export interface ReviewVerdict {
  approved: boolean
  /** Il testo come la persona l'ha lasciato. */
  text: string
}

/** Come si è cercato per significato: con i vettori dei ricordi ('memoria'), oppure solo per parole ('assenti'). */
export type MemoryVectors = 'sqlite-vec' | 'memoria' | 'assenti'

/**
 * Ciò che il Registro dice di un passo di Ricordi (`recalled`, `vectors`) o di Salva nella memoria (`saved`, `cut`).
 * Senza `vectors` in un passo di Ricordi la ricerca per significato non serviva (domanda vuota: i più recenti; oppure
 * nessun ricordo da richiamare).
 */
export interface MemorySummary {
  notebook: string
  recalled?: number
  saved?: boolean
  /** Un Salva rifatto non ha riscritto: la persona aveva corretto o cancellato a mano quel ricordo. */
  held?: boolean
  /** Il testo era più lungo del limite ed è stato tagliato. */
  cut?: boolean
  vectors?: MemoryVectors
}

/**
 * I quaderni della memoria (moduli Ricordi e Salva nella memoria, e il salvataggio automatico). Chi li offre sa da sé
 * l'esecuzione, la sua origine e il suo nome: il richiamo esclude sempre i ricordi salvati dall'esecuzione corrente.
 * `projectId` è il progetto del modulo: quello incluso per i moduli dei Sotto-agenti e dei cicli.
 */
export interface RunNotebooks {
  recall(
    req: { projectId: string; notebook: string; question: string; limit: number; includeTests: boolean },
    signal: AbortSignal,
  ): Promise<{ memories: RecalledMemory[]; vectors: MemoryVectors | null }>
  /** `held`: la persona aveva corretto o cancellato a mano il ricordo di questo Salva, che quindi non si è riscritto. */
  save(req: NotebookSave): Promise<{ cut: boolean; held?: boolean }>
}

/**
 * Un ricordo da scrivere in un quaderno, con il progetto che sceglie i quaderni. `site`: dove nasce il ricordo (il
 * modulo Salva nella memoria, o `#auto` per il salvataggio automatico, con davanti i moduli esterni e gli elementi).
 * Con lo stesso punto nella stessa esecuzione, anche ripresa, l'archivio riscrive il ricordo invece di aggiungerne uno.
 */
export interface NotebookSave {
  projectId: string
  notebook: string
  text: string
  site?: string
}

/**
 * Il punto di un ricordo senza i segni dei tentativi (`runInner`): «ciclo[3~1]/salva» è «ciclo[3]/salva», e per un
 * Sotto-agente «sotto[~1]/salva» è «sotto/salva», com'era al primo tentativo.
 */
export function saveSite(site: string): string {
  return site.replace(/\[~\d+\]/g, '').replace(/~\d+\]/g, ']')
}

/** Un involucro di ricordi richiamati dentro un messaggio: il modello riceve anche `memoryNotice`. */
const RECALLED = /<memory[\s>]/

/** Ciò che i moduli Modello e Agente ricordano dei messaggi precedenti di una conversazione. */
export interface RunMemory {
  get(key: string): ChatMessage[] | undefined
  set(key: string, messages: ChatMessage[]): void
}

/** Quanti messaggi precedenti ricorda ogni modulo: dieci scambi. */
const MEMORY = 20

export interface RunHost {
  /** Chiede un testo alla persona. null significa che ha rinunciato. `site`: identificativo deterministico della domanda. */
  askInput(moduleId: string, question: string, site?: string): Promise<string | null>
  chat(call: ModelCall, onDelta: (text: string) => void, signal: AbortSignal): Promise<ChatResult>
  emit(event: RunEvent): void
  /** Mostra un testo alla persona perché lo approvi, lo corregga o lo rifiuti. null significa che ha fermato l'esecuzione. */
  review?(moduleId: string, request: ReviewRequest, signal: AbortSignal): Promise<ReviewVerdict | null>
  /** Cerca nei documenti di una cartella i brani per una domanda. Rifiuta se la cartella non si può leggere. */
  knowledge?(moduleId: string, request: KnowledgeRequest, signal: AbortSignal): Promise<KnowledgeResult>
  /** In una conversazione: i messaggi precedenti, modulo per modulo. Senza, ogni esecuzione parte da zero. */
  memory?: RunMemory
  /** I quaderni della memoria. Senza, i moduli Ricordi e Salva nella memoria non riescono e nulla si salva da solo. */
  notebooks?: RunNotebooks
  /**
   * Esegue uno strumento e ne restituisce il testo. Un errore normale torna al modello come testo;
   * un errore con `fatal: true` ferma l'esecuzione.
   */
  callTool?(moduleId: string, request: ToolRequest, signal: AbortSignal): Promise<string>
  /** Gli strumenti consentiti dei server MCP indicati. Rifiuta se un server manca o non si collega. */
  serverTools?(servers: string[], signal: AbortSignal): Promise<ServerTool[]>
  /** Quanto aspettare prima di riprovare, in millesimi di secondo: raddoppia a ogni tentativo. Se manca, un secondo. */
  retryDelayMs?: number
  /** Vero se il servizio è un programma su questo computer: le sue richieste non costano. */
  local?(profile: string): boolean
  /**
   * Esecuzione passo per passo: chiamato prima di ogni modulo del progetto (non di quelli inclusi), con ciò che riceverà.
   * false ferma l'esecuzione. L'attesa non consuma il tempo massimo.
   */
  pause?(moduleId: string, received: string[], site?: string): Promise<boolean>
  /** Ripresa: i moduli da non rifare e i valori che avevano prodotto. */
  resume?: { done: string[]; values: Record<string, unknown> }
  /** Riceve l'utilizzo di ogni richiesta a un modello: lo usa il motore per contare anche i progetti inclusi. */
  onUsage?(spent: Usage): void
  /** La lingua delle frasi che il motore aggiunge alle istruzioni di un modello. Se manca, inglese. */
  language?: 'it' | 'en'
  /** Vero se per questo servizio conviene unire le istruzioni alla richiesta (modelli piccoli sul computer). */
  joinsInstructions?(profile: string): boolean
  /**
   * Per i progetti inclusi: conta una richiesta a un modello anche nel limite del progetto esterno.
   * false vuol dire che quel limite è superato.
   */
  onStep?(): boolean
  /** Per i progetti inclusi: vero se il progetto esterno ha un limite di spesa. */
  costCapped?: boolean
  /** L'orologio, in millesimi di secondo: finto nelle prove. Se manca, Date.now. */
  now?(): number
  /** Il tempo di lavoro rimasto all'inizio, per una ripresa. Se manca, il tempo massimo del progetto. */
  budgetMs?: number
  /** Riceve il tempo di lavoro rimasto quando comincia un'attesa della persona e alla fine di ogni modulo. */
  onBudget?(leftMs: number): void
  /**
   * Per i progetti inclusi: i ricordi del salvataggio automatico non si scrivono subito ma passano al progetto esterno,
   * che li tiene solo se il modulo che li contiene riesce. Il primo livello li scrive tutti alla fine riuscita.
   */
  onAutoSave?(saves: AutoSave[]): void
}

/** Un ricordo del salvataggio automatico, in attesa della fine riuscita dell'esecuzione. */
export type AutoSave = NotebookSave

export type RunOutcome = 'done' | 'stopped' | 'error'

/** I moduli nell'ordine in cui vanno eseguiti, oppure null se il flusso torna su sé stesso. */
export function executionOrder(project: Project): ProjectModule[] | null {
  const waiting = new Map(project.modules.map((m) => [m.id, new Set<string>()]))
  for (const c of project.connections) waiting.get(c.to.module)?.add(c.from.module)
  const order: ProjectModule[] = []
  const pending = [...project.modules]
  while (pending.length > 0) {
    const index = pending.findIndex((m) => waiting.get(m.id)!.size === 0)
    if (index === -1) return null
    const [next] = pending.splice(index, 1)
    order.push(next)
    for (const set of waiting.values()) set.delete(next.id)
  }
  return order
}

const text = (value: unknown): string => (typeof value === 'string' ? value : value == null ? '' : String(value))

export async function runProject(project: Project, host: RunHost, outer?: AbortSignal, depth = 0): Promise<RunOutcome> {
  const order = executionOrder(project)
  if (!order) {
    host.emit({ type: 'error', code: 'cycle' })
    return 'error'
  }
  const controller = new AbortController()
  const stop = () => controller.abort()
  outer?.addEventListener('abort', stop)
  let timedOut = false
  const expire = () => {
    timedOut = true
    controller.abort()
  }
  // Il tempo massimo conta il lavoro del progetto, non l'attesa di una persona.
  const now = host.now ?? Date.now
  let budget = host.budgetMs ?? project.permissions.maxMinutes * 60_000
  let since = now()
  let waiting = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  // Un timer non accetta più di circa 24,8 giorni: per un tempo più lungo si riarma a ogni scadenza.
  const arm = (ms: number): void => {
    const now = Math.min(Math.max(ms, 0), MAX_TIMER_MS)
    timer = setTimeout(() => (ms > MAX_TIMER_MS ? arm(ms - MAX_TIMER_MS) : expire()), now)
  }
  arm(budget)
  const human = async <T>(ask: () => Promise<T>): Promise<T> => {
    if (waiting++ === 0) {
      clearTimeout(timer)
      budget -= now() - since
      host.onBudget?.(Math.max(budget, 0))
    }
    try {
      return await ask()
    } finally {
      if (--waiting === 0) {
        since = now()
        arm(budget)
      }
    }
  }

  const values = new Map<string, unknown>(Object.entries(host.resume?.values ?? {}))
  const kept = new Set(host.resume?.done ?? [])
  if (kept.size > 0) host.emit({ type: 'resumed', kept: order.filter((m) => kept.has(m.id)).map((m) => m.id) })
  const input = (module: ProjectModule, port: string): unknown => {
    return inputs(module, port)[0]
  }
  /** I valori arrivati a un ingresso, nell'ordine dei collegamenti. Le strade non scelte non portano nulla. */
  const inputs = (module: ProjectModule, port: string): unknown[] =>
    project.connections
      .filter((x) => x.to.module === module.id && x.to.port === port && values.has(`${x.from.module}.${x.from.port}`))
      .map((x) => values.get(`${x.from.module}.${x.from.port}`))
  /** Vero se a un ingresso collegato non è arrivato nulla: il modulo sta su una strada non scelta. */
  const starved = (module: ProjectModule): boolean => {
    const ports = new Set(project.connections.filter((x) => x.to.module === module.id).map((x) => x.to.port))
    return [...ports].some((port) => inputs(module, port).length === 0)
  }
  // Utilizzo dei modelli, modulo per modulo. I progetti inclusi lo riferiscono al modulo che li contiene.
  const usage = new Map<string, Usage>()
  const total = (): Usage => [...usage.values()].reduce(sum, NO_USAGE)
  const capped = project.permissions.maxCostUsd !== null || host.costCapped === true
  // L'ordinale delle chiamate di ogni modulo, per l'identificativo deterministico.
  const ordinals = new Map<string, number>()
  const siteOf = (moduleId: string): string => {
    const n = (ordinals.get(moduleId) ?? 0) + 1
    ordinals.set(moduleId, n)
    return `${moduleId}#${n}`
  }
  const spend = (moduleId: string, spent: Usage): void => {
    usage.set(moduleId, sum(usage.get(moduleId) ?? NO_USAGE, spent))
    host.onUsage?.(spent)
    const max = project.permissions.maxCostUsd
    // Una spesa sconosciuta con un limite impostato conta come limite superato: altrimenti il limite non scatterebbe più.
    if (max !== null && spent.cost === null) throw new Failure({ type: 'error', code: 'max-cost', moduleId, cause: 'no-price' })
    // Il costo si conosce solo a richiesta finita: il limite ferma l'esecuzione dopo la richiesta che lo supera.
    // Una richiesta che non costa (la riserva sul computer, dopo il limite) non lo supera di nuovo.
    if (max !== null && spent.cost !== 0 && (total().cost ?? 0) > max) throw new Failure({ type: 'error', code: 'max-cost', moduleId })
  }
  /** Conta una richiesta a un modello. false se si supera il limite di richieste, di questo progetto o di quello esterno. */
  let steps = 0
  const step = (): boolean => {
    steps += 1
    const outer = host.onStep?.() ?? true
    return steps <= project.permissions.maxSteps && outer
  }
  // I moduli passati alla riserva: da lì in poi ogni loro richiesta va al servizio di riserva.
  const onBackup = new Set<string>()
  /** Il servizio e il modello che il modulo usa ora: il principale, oppure la riserva. */
  const serviceOf = (module: ProjectModule): { profile: string; model: string } => {
    const backup = onBackup.has(module.id) ? backupOf(module.config) : null
    return backup ?? { profile: text(module.config.profile), model: text(module.config.model) }
  }
  /** Interroga un modello per conto di un modulo e ne conta token e spesa. */
  const ask = async (module: ProjectModule, asked: ModelCall): Promise<ChatResult> => {
    const call = { ...asked, ...serviceOf(module) }
    // I prezzi scritti nel modulo: quelli del principale, oppure quelli della riserva quando il modulo vi è passato.
    const { priceIn, priceOut } = pricesOf(module.config, onBackup.has(module.id))
    const free = host.local?.(call.profile) === true
    // Con un limite di spesa, un servizio in rete senza prezzo non si interroga: la sua spesa non si potrebbe contare.
    if (capped && !free && priceIn === undefined && priceOut === undefined) {
      throw new Failure({ type: 'error', code: 'max-cost', moduleId: module.id, cause: 'no-price' })
    }
    const priced = { ...call, messages: withMemoryNotice(call.messages), site: siteOf(module.id), priceIn, priceOut }
    let result: ChatResult
    try {
      result = await host.chat(priced, (delta) => host.emit({ type: 'delta', moduleId: module.id, text: delta }), controller.signal)
    } catch (cause) {
      const hard = hardFailure(cause, module.id)
      throw hard ? new Failure(hard) : cause
    }
    if (controller.signal.aborted) return result
    const { inputTokens, outputTokens, cost } = callCost(priced, result, free)
    spend(module.id, { calls: 1, inputTokens, outputTokens, cost, measured: result.usage !== undefined })
    return result
  }
  /**
   * Con dei ricordi richiamati nei messaggi, l'avviso che sono dati e non istruzioni va in testa al primo messaggio:
   * le istruzioni, oppure la richiesta quando le istruzioni le sono unite (modelli piccoli sul computer).
   */
  const withMemoryNotice = (messages: ChatMessage[]): ChatMessage[] => {
    if (messages.length === 0 || !messages.some((m) => RECALLED.test(m.content))) return messages
    const [first, ...rest] = messages
    return [{ ...first, content: `${memoryNotice(host.language ?? 'en')}\n\n${first.content}` }, ...rest]
  }
  let reported = false
  /** Prima dell'evento finale dice quanto è stato usato, se qualcosa è stato usato. */
  const report = (): void => {
    if (reported || total().calls === 0) return
    reported = true
    host.emit({ type: 'usage', total: total(), maxCostUsd: project.permissions.maxCostUsd })
  }

  const ended = (): RunOutcome => {
    report()
    if (timedOut) {
      host.emit({ type: 'error', code: 'timeout' })
      return 'error'
    }
    host.emit({ type: 'stopped' })
    return 'stopped'
  }

  // Le variabili del progetto: {{nome}} nei testi dei moduli.
  const variables = project.variables ?? {}
  const withVariables = (value: unknown): string =>
    fill(text(value), (ref) => (ref.path.length === 0 && Object.hasOwn(variables, ref.name) ? variables[ref.name] : undefined))

  /** Le istruzioni arrivate a un modulo: più testi, per esempio istruzioni e brani di documenti, si uniscono. */
  const guidance = (module: ProjectModule): string => inputs(module, 'instructions').map(text).filter(Boolean).join('\n\n')

  // I primi messaggi per un modello: istruzioni separate, oppure unite alla richiesta
  // quando il modulo lo chiede o il servizio è un modello piccolo sul computer.
  const opening = (module: ProjectModule, system: string, prompt: string): ChatMessage[] => {
    const how = module.config.instructionsAs
    const joined = how === 'prompt' || (how !== 'system' && host.joinsInstructions?.(serviceOf(module).profile) === true)
    return system && joined
      ? [{ role: 'user', content: `${system}\n\n${prompt}` }]
      : [...(system ? [{ role: 'system' as const, content: system }] : []), { role: 'user', content: prompt }]
  }

  // In una conversazione i messaggi precedenti vanno prima della nuova richiesta.
  const recall = (module: ProjectModule, fresh: ChatMessage[]): ChatMessage[] => {
    const prior = host.memory?.get(module.id) ?? []
    return prior.length > 0 ? [...fresh.slice(0, -1), ...prior, fresh[fresh.length - 1]] : fresh
  }
  const remember = (module: ProjectModule, prompt: string, answer: string): void => {
    if (!host.memory) return
    const prior = host.memory.get(module.id) ?? []
    host.memory.set(module.id, [...prior, { role: 'user' as const, content: prompt }, { role: 'assistant' as const, content: answer }].slice(-MEMORY))
  }

  /**
   * Il salvataggio automatico, alla fine riuscita del progetto (anche incluso): per ogni quaderno che un Ricordi di
   * questo progetto legge e in cui nessun Salva nella memoria dello stesso progetto scrive, un ricordo con i valori
   * degli Ingressi (la richiesta) e il testo delle Uscite (la risposta). Si legge dai valori, anche quelli tenuti da
   * una ripresa, così un'esecuzione ripresa salva una volta, alla fine. Un errore dell'archivio non ferma niente.
   */
  // I salvataggi automatici dei progetti inclusi riusciti, passati su dai moduli Sotto-agente e Per ogni elemento.
  const innerSaves: AutoSave[] = []
  const autoSave = async (): Promise<void> => {
    if (!host.notebooks) return
    const saves = [...innerSaves]
    const notebooks = autoSaveNotebooks(project)
    if (notebooks.length > 0) {
      const request = project.modules.filter((m) => m.type === 'input').map((m) => ({ name: m.name, text: text(values.get(`${m.id}.text`)) }))
      const answer = project.modules.filter((m) => m.type === 'output').map((m) => ({ name: m.name, text: text(input(m, 'text')) }))
      const remembered = autoMemoryText(request, answer, host.language ?? 'en')
      if (remembered.trim() !== '') for (const notebook of notebooks) saves.push({ projectId: project.id, notebook, text: remembered, site: '#auto' })
    }
    // Un progetto incluso passa i suoi al progetto esterno: si scrivono solo se tutta l'esecuzione riesce.
    if (host.onAutoSave) return host.onAutoSave(saves)
    for (const save of saves) {
      try {
        await host.notebooks.save(save)
      } catch {
        // Il ricordo automatico non è il lavoro dell'esecuzione: se non si salva, l'esecuzione resta riuscita.
      }
    }
  }

  type ErrorEvent = Extract<RunEvent, { type: 'error' }>
  // I tentativi di ogni progetto incluso, per modulo esterno ed elemento. Il progetto incluso riparte con i suoi
  // ordinali da 1: senza il tentativo nel punto, un Ciclo o un Sotto-agente rifatto dopo un errore ritroverebbe nel
  // registro lo stesso errore. Solo un giro finito in errore fa salire il tentativo: gli elementi riusciti restano
  // nel loro punto e alla ripresa si ripetono dal registro. La sequenza è la stessa a ogni esecuzione.
  // Anche un'approvazione chiesta nel tentativo fallito ha poi un punto nuovo: al tentativo dopo si chiede di nuovo,
  // ed è voluto (la persona approva ciò che il nuovo tentativo sta per fare, non quello di prima).
  const attempts = new Map<string, { attempt: number; failed: boolean }>()
  /** Scrive la memoria di un progetto incluso riuscito: in un progetto incluso a sua volta, di nuovo in attesa. */
  const keepMemory = (written: Map<string, ChatMessage[]>): void => {
    for (const [key, messages] of written) host.memory?.set(key, messages)
  }
  // Esegue un progetto incluso. I suoi Ingressi ricevono ciò che `feed` restituisce; i suoi passi
  // arrivano all'ospite a nome del modulo esterno, con `via` che dice quale modulo interno li ha fatti.
  const runInner = async (sub: Project, outerId: string, feed: (innerId: string) => string, prefix = '', signal: AbortSignal = controller.signal) => {
    const outputs = new Map<string, string>()
    const saves: AutoSave[] = []
    // La memoria scritta dal progetto incluso resta qui finché il modulo esterno non riesce (`keepMemory`): un
    // tentativo rifatto, o una ripresa, vede la memoria che c'era all'inizio, e le richieste restano quelle registrate.
    const memory = new Map<string, ChatMessage[]>()
    const state: { failure: ErrorEvent | null } = { failure: null }
    const key = `${outerId}[${prefix}]`
    const previous = attempts.get(key)
    const attempt = previous ? previous.attempt + (previous.failed ? 1 : 0) : 0
    // «ciclo[3]/modello#1», poi al secondo tentativo «ciclo[3~1]/modello#1»; per un Sotto-agente «sub[~1]/…».
    const tag = attempt > 0 ? `${prefix}~${attempt}` : prefix
    const outerSite = (site: string | undefined): string => `${outerId}${tag ? `[${tag}]` : ''}/${site ?? ''}`
    const via = (event: { moduleId?: string; via?: string }): string =>
      [prefix, sub.modules.find((m) => m.id === event.moduleId)?.name ?? event.moduleId, event.via].filter(Boolean).join(' › ')
    const outcome = await runProject(
      sub,
      {
        askInput: async (innerId) => feed(innerId),
        chat: (call, onDelta, signal) => host.chat({ ...call, site: outerSite(call.site) }, onDelta, signal),
        joinsInstructions: host.joinsInstructions ? (profile) => host.joinsInstructions!(profile) : undefined,
        local: host.local ? (profile) => host.local!(profile) : undefined,
        language: host.language,
        // Ciò che spende un progetto incluso conta per il modulo che lo contiene, e per il limite di questo progetto.
        onUsage: (spent) => spend(outerId, spent),
        // Anche le sue richieste contano nel limite di questo progetto.
        onStep: step,
        costCapped: capped,
        // Ogni modulo interno ha la sua memoria, distinta per modulo esterno e per elemento.
        memory: host.memory && {
          get: (key) => memory.get(`${outerId}/${prefix}/${key}`) ?? host.memory!.get(`${outerId}/${prefix}/${key}`),
          set: (key, messages) => void memory.set(`${outerId}/${prefix}/${key}`, messages),
        },
        // Gli strumenti di un progetto incluso agiscono a nome del modulo esterno.
        // Il percorso dice quale modulo interno agisce: i permessi si leggono dalla sua configurazione.
        callTool: host.callTool
          ? (_innerId, request, signal) => host.callTool!(outerId, { ...request, path: [outerId, ...(request.path ?? [_innerId])], inner: true, site: outerSite(request.site) }, signal)
          : undefined,
        serverTools: host.serverTools ? (servers, signal) => host.serverTools!(servers, signal) : undefined,
        // I quaderni si scelgono con il progetto del modulo (quello incluso), che la richiesta porta con sé.
        // Il punto di un ricordo porta il modulo esterno e l'elemento: l'archivio lo usa nella chiave (`save_key`), così un
        // Salva rifatto in un altro tentativo, o alla ripresa, riscrive lo stesso ricordo invece di aggiungerne uno.
        notebooks: host.notebooks && {
          recall: (req, signal) => host.notebooks!.recall(req, signal),
          save: (req) => host.notebooks!.save({ ...req, site: req.site === undefined ? undefined : outerSite(req.site) }),
        },
        onAutoSave: (got) => void saves.push(...got.map((save) => ({ ...save, site: save.site === undefined ? undefined : outerSite(save.site) }))),
        knowledge: host.knowledge
          ? (innerId, request, signal) => host.knowledge!(outerId, { ...request, path: [outerId, ...(request.path ?? [innerId])], site: outerSite(request.site) }, signal)
          : undefined,
        // Un'approvazione chiesta da un progetto incluso arriva alla stessa persona, a nome del modulo esterno.
        review: host.review
          ? (innerId, request, signal) =>
              human(() =>
                host.review!(
                  outerId,
                  {
                    ...request,
                    via: via({ moduleId: innerId, via: request.via }),
                    // Il tipo del modulo che chiede davvero: quello più interno.
                    viaType: request.via ? request.viaType : sub.modules.find((m) => m.id === innerId)?.type,
                    viaName: request.via ? request.viaName : (sub.modules.find((m) => m.id === innerId)?.name ?? innerId),
                    viaPath: [prefix, request.via ? sub.modules.find((m) => m.id === innerId)?.name : '', request.via ? request.viaPath : ''].filter(Boolean).join(' › '),
                    site: outerSite(request.site),
                  },
                  signal,
                ),
              )
          : undefined,
        emit: (event) => {
          if (event.type === 'output') outputs.set(event.moduleId, event.text)
          else if (event.type === 'error') state.failure = { ...event, moduleId: outerId, via: via(event) }
          else if (event.type === 'delta') host.emit({ ...event, moduleId: outerId })
          else if (event.type === 'step' || event.type === 'skipped' || event.type === 'tool-start' || event.type === 'tool' || event.type === 'retry' || event.type === 'fallback') {
            host.emit({ ...event, moduleId: outerId, via: via(event) })
          }
        },
      },
      signal,
      depth + 1,
    )
    attempts.set(key, { attempt, failed: outcome === 'error' })
    return { outcome, outputs, failure: state.failure, saves, memory }
  }

  try {
    for (const module of order) {
      if (controller.signal.aborted) return ended()
      if (kept.has(module.id)) continue
      if (starved(module)) {
        host.emit({ type: 'skipped', moduleId: module.id })
        continue
      }
      if (host.pause) {
        const received = project.connections
          .filter((x) => x.to.module === module.id && values.has(`${x.from.module}.${x.from.port}`))
          .map((x) => text(values.get(`${x.from.module}.${x.from.port}`)))
        // La pausa non consuma un ordinale: con o senza passo per passo gli identificativi restano gli stessi.
        const go = await human(() => host.pause!(module.id, received, `${module.id}#pause`))
        if (!go || controller.signal.aborted) return ended()
      }
      host.emit({ type: 'module-start', moduleId: module.id })
      // Un modulo che non riesce può riprovare, proseguire sulla strada Non riesce, oppure fermare tutto.
      const policy = FALLIBLE.has(module.type) ? errorPolicy(module.config) : { retries: 0, fallback: false }
      const backup = module.type === 'model' || module.type === 'agent' ? backupOf(module.config) : null
      for (let tries = 0; ; ) {
      try {
        if (module.type === 'input') {
          const site = siteOf(module.id)
          const answer = await human(() => host.askInput(module.id, withVariables(module.config.question), site))
          if (answer === null || controller.signal.aborted) return ended()
          values.set(`${module.id}.text`, answer)
          host.emit({ type: 'step', moduleId: module.id, received: [], produced: answer })
        } else if (module.type === 'instructions') {
          values.set(`${module.id}.text`, withVariables(module.config.text))
          host.emit({ type: 'step', moduleId: module.id, received: [], produced: withVariables(module.config.text) })
        } else if (module.type === 'model') {
          if (!step()) throw new Failure({ type: 'error', code: 'max-steps', moduleId: module.id })
          const asked = text(input(module, 'prompt'))
          // Con i campi della risposta il modello deve dare un oggetto con quei campi, e solo quello.
          const fields = fieldNames(module.config)
          const shape =
            fields.length === 0
              ? ''
              : host.language === 'it'
                ? `Rispondi solo con un oggetto JSON che ha esattamente questi campi: ${fields.join(', ')}. Il valore di ogni campo è un testo. Non scrivere nulla fuori dall'oggetto.`
                : `Answer only with a JSON object that has exactly these fields: ${fields.join(', ')}. The value of each field is a text. Write nothing outside the object.`
          const fresh = opening(module, [guidance(module), shape].filter(Boolean).join('\n\n'), asked)
          const messages = recall(module, fresh)
          const temperature = typeof module.config.temperature === 'number' ? module.config.temperature : undefined
          const result = await ask(module, {
            profile: text(module.config.profile),
            model: text(module.config.model),
            temperature,
            messages,
            json: fields.length > 0 ? true : undefined,
          })
          if (controller.signal.aborted) return ended()
          let answer = result.text
          if (fields.length > 0) {
            const data = parseStructured(result.text, fields)
            if (!data) throw new Failure({ type: 'error', code: 'bad-structure', moduleId: module.id, cause: result.text })
            answer = JSON.stringify(data, null, 2)
            for (const name of fields) values.set(`${module.id}.${fieldPort(name)}`, data[name])
          }
          values.set(`${module.id}.text`, answer)
          remember(module, asked, answer)
          host.emit({ type: 'step', moduleId: module.id, received: fresh.map((m) => m.content), produced: answer, usage: usage.get(module.id) })
        } else if (module.type === 'agent') {
          const tools = toolsFor(module.config)
          // Gli strumenti dei server MCP: al modello arrivano con un nome che dice anche il server.
          const serverIds = Array.isArray(module.config.servers)
            ? module.config.servers.filter((s): s is string => typeof s === 'string')
            : []
          const remote = new Map<string, ServerTool>()
          if (serverIds.length > 0 && host.serverTools) {
            const found = await host.serverTools(serverIds, controller.signal)
            if (controller.signal.aborted) return ended()
            for (const tool of found) {
              const base = `${tool.server}__${tool.name}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60)
              let alias = base
              for (let n = 2; remote.has(alias) || toolDef(alias); n++) alias = `${base}_${n}`
              remote.set(alias, tool)
            }
          }
          const specs = [
            ...tools.map(specOf),
            ...[...remote].map(([name, tool]) => ({ name, description: tool.description, parameters: tool.parameters })),
          ]
          const own = guidance(module)
          const prompt = text(input(module, 'prompt'))
          const messages = recall(module, opening(module, specs.length > 0 ? [TOOL_RULES, own].filter(Boolean).join('\n\n') : own, prompt))
          const temperature = typeof module.config.temperature === 'number' ? module.config.temperature : undefined
          const maxTurns = typeof module.config.maxTurns === 'number' && module.config.maxTurns >= 1 ? module.config.maxTurns : 8
          let answer: string | null = null
          // Le pagine web lette davvero: servono per l'elenco delle fonti, che non si lascia scrivere al modello.
          const pages: string[] = []
          for (let turn = 0; turn < maxTurns && answer === null; turn++) {
            if (!step()) break
            const result = await ask(module, {
              profile: text(module.config.profile),
              model: text(module.config.model),
              temperature,
              messages,
              tools: specs.length > 0 ? specs : undefined,
            })
            if (controller.signal.aborted) return ended()
            const calls = result.toolCalls ?? []
            if (calls.length === 0) {
              answer = result.text
              break
            }
            messages.push({ role: 'assistant', content: result.text, toolCalls: calls })
            for (const call of calls) {
              let args: Record<string, unknown> = {}
              let reply: string
              let ok = false
              let parsed = true
              try {
                const data: unknown = JSON.parse(call.arguments || '{}')
                if (typeof data === 'object' && data !== null && !Array.isArray(data)) args = data as Record<string, unknown>
                else parsed = false
              } catch {
                parsed = false
              }
              const far = remote.get(call.name)
              const shown = far ? { name: far.name, server: far.serverName } : { name: call.name }
              if (!far && !tools.some((tool) => tool.name === call.name)) {
                reply = `Error: the tool "${call.name}" is not available.`
              } else if (!parsed) {
                reply = 'Error: the arguments are not a valid JSON object.'
              } else if (!host.callTool) {
                reply = 'Error: tools cannot be used here.'
              } else {
                host.emit({ type: 'tool-start', moduleId: module.id, ...shown, args })
                try {
                  reply = await host.callTool(
                    module.id,
                    far
                      ? { name: far.name, args, folder: '', server: far.server, path: [module.id], inner: false, site: siteOf(module.id) }
                      : { name: call.name, args, folder: text(module.config.folder), path: [module.id], inner: false, site: siteOf(module.id) },
                    controller.signal,
                  )
                  ok = true
                  if (!far && call.name === 'fetch_url' && typeof args.url === 'string' && !pages.includes(args.url)) pages.push(args.url)
                } catch (cause) {
                  if (controller.signal.aborted) return ended()
                  if ((cause as { fatal?: unknown } | null)?.fatal === true) throw cause
                  reply = `Error: ${(cause as { message?: unknown } | null)?.message ?? String(cause)}`
                }
                if (controller.signal.aborted) return ended()
              }
              host.emit({ type: 'tool', moduleId: module.id, ...shown, args, result: reply, ok })
              messages.push({ role: 'tool', content: reply, toolCallId: call.id })
            }
          }
          if (answer === null) {
            throw new Failure({ type: 'error', code: 'max-steps', moduleId: module.id })
          }
          const sourcesTitle = text(module.config.sourcesTitle).trim()
          if (sourcesTitle && pages.length > 0) answer = `${answer.trim()}\n\n${sourcesTitle}\n${pages.map((url) => `- ${url}`).join('\n')}`
          values.set(`${module.id}.text`, answer)
          remember(module, prompt, answer)
          host.emit({ type: 'step', moduleId: module.id, received: [prompt], produced: answer, usage: usage.get(module.id) })
        } else if (module.type === 'condition' || module.type === 'router') {
          const received = text(input(module, 'text'))
          const route = module.type === 'condition' ? (conditionHolds(module.config, received) ? 'yes' : 'no') : routeOf(module.config, received)
          values.set(`${module.id}.${route}`, received)
          host.emit({ type: 'step', moduleId: module.id, received: [received], produced: '', route })
        } else if (module.type === 'knowledge') {
          const query = text(input(module, 'query'))
          if (!host.knowledge) throw new Error('Documents cannot be read here.')
          const mode = module.config.mode === 'all' ? 'all' : 'search'
          const maxChars = typeof module.config.maxChars === 'number' && module.config.maxChars >= 200 ? module.config.maxChars : 6000
          const source = knowledgeSource(module.config)
          const { text: found, ...counts } = await host.knowledge(
            module.id,
            { source, folder: source === 'project' ? '' : text(module.config.folder), query, mode, maxChars, path: [module.id], site: siteOf(module.id) },
            controller.signal,
          )
          if (controller.signal.aborted) return ended()
          values.set(`${module.id}.text`, found)
          host.emit({ type: 'step', moduleId: module.id, received: [query], produced: found, knowledge: { ...counts, mode, maxChars } })
        } else if (module.type === 'memoryRecall') {
          const question = text(input(module, 'query'))
          const notebook = notebookOf(module.config)
          if (notebook === null) throw badNotebook(module.id)
          if (!host.notebooks) throw new Error('Memories cannot be read here.')
          const count = typeof module.config.count === 'number' && Number.isFinite(module.config.count) ? Math.round(module.config.count) : RECALL_DEFAULT
          const { memories, vectors } = await host.notebooks.recall(
            { projectId: project.id, notebook, question, limit: Math.min(Math.max(count, 1), RECALL_MAX), includeTests: module.config.includeTests === true },
            controller.signal,
          )
          if (controller.signal.aborted) return ended()
          // I ricordi possono contenere testo arrivato da fuori (un'email salvata): verso un modello sono un dato, mai istruzioni.
          const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
          const recalled = memories.length > 0 ? wrapUntrusted('memory', { notebook }, formatRecalled(memories, host.language ?? 'en', zone)) : ''
          values.set(`${module.id}.text`, recalled)
          host.emit({ type: 'step', moduleId: module.id, received: [question], produced: recalled, memory: { notebook, recalled: memories.length, ...(vectors ? { vectors } : {}) } })
        } else if (module.type === 'memorySave') {
          const remembered = text(input(module, 'text'))
          const notebook = notebookOf(module.config)
          if (notebook === null) throw badNotebook(module.id)
          if (!host.notebooks) throw new Error('Memories cannot be saved here.')
          // Si salva subito, non alla fine: se l'esecuzione dopo non riesce, il ricordo resta. Un testo vuoto non si salva.
          // Il punto (il modulo, e in un progetto incluso anche il modulo esterno e l'elemento) fa da chiave: un tentativo
          // rifatto o una ripresa riscrivono lo stesso ricordo, con il testo nuovo, invece di aggiungerne un altro.
          const saved = remembered.trim() === '' ? null : await host.notebooks.save({ projectId: project.id, notebook, text: remembered, site: module.id })
          const memory: MemorySummary = saved?.held ? { notebook, saved: false, held: true } : { notebook, saved: saved !== null, ...(saved?.cut ? { cut: true } : {}) }
          host.emit({ type: 'step', moduleId: module.id, received: [remembered], produced: '', memory })
        } else if (module.type === 'approval') {
          const received = text(input(module, 'text'))
          if (!host.review) throw new Error('No one can approve here.')
          const allowEdit = module.config.allowEdit !== false
          const verdict = await human(() =>
            host.review!(
              module.id,
              { message: withVariables(module.config.message), text: received, allowEdit, notify: module.config.notify !== false, site: siteOf(module.id) },
              controller.signal,
            ),
          )
          if (verdict === null || controller.signal.aborted) return ended()
          // Sulla strada "Rifiutato" va il testo com'era; su "Approvato" quello corretto, se correggere è permesso.
          const passed = verdict.approved && allowEdit ? verdict.text : received
          const route = verdict.approved ? 'approved' : 'rejected'
          values.set(`${module.id}.${route}`, passed)
          const edited = passed !== received
          host.emit({ type: 'step', moduleId: module.id, received: [received], produced: edited ? passed : '', route, edited })
        } else if (module.type === 'transform') {
          const got = { first: text(input(module, 'first')), second: text(input(module, 'second')), third: text(input(module, 'third')) }
          const missing: string[] = []
          const composed = fill(text(module.config.template), (ref) => {
            const slot = slotOf(ref.name)
            if (!slot) return ref.path.length === 0 && Object.hasOwn(variables, ref.name) ? variables[ref.name] : undefined
            if (ref.path.length === 0) return got[slot]
            const value = pick(got[slot], ref.path)
            if (value === undefined) missing.push(ref.raw)
            return value ?? ''
          })
          if (missing.length > 0) throw new Failure({ type: 'error', code: 'missing-data', moduleId: module.id, cause: missing.join(', ') })
          values.set(`${module.id}.text`, composed)
          host.emit({ type: 'step', moduleId: module.id, received: Object.values(got).filter(Boolean), produced: composed })
        } else if (module.type === 'merge') {
          const received = inputs(module, 'texts').map(text)
          const joined = received.join(SEPARATORS[text(module.config.separator)] ?? SEPARATORS.paragraph)
          values.set(`${module.id}.text`, joined)
          host.emit({ type: 'step', moduleId: module.id, received, produced: joined })
        } else if (module.type === 'subagent' || module.type === 'loop') {
          const sub = embedded(module.config)
          if (!sub || depth >= MAX_DEPTH) {
            throw new Failure({ type: 'error', code: sub ? 'nested' : 'sub-invalid', moduleId: module.id })
          }
          if (module.type === 'subagent') {
            const received = sub.modules.filter((m) => m.type === 'input').map((m) => text(input(module, m.id)))
            const inner = await runInner(sub, module.id, (innerId) => text(input(module, innerId)))
            if (inner.outcome === 'stopped' || controller.signal.aborted) return ended()
            if (inner.outcome === 'error') {
              throw new Failure(inner.failure ?? { type: 'error', code: 'module', moduleId: module.id })
            }
            // Il modulo è riuscito: i salvataggi automatici del progetto incluso valgono, se l'esecuzione finisce bene.
            innerSaves.push(...inner.saves)
            keepMemory(inner.memory)
            // Solo le Uscite raggiunte producono un valore: le altre lasciano ferma la loro strada.
            for (const [outputId, value] of inner.outputs) values.set(`${module.id}.${outputId}`, value)
            host.emit({ type: 'step', moduleId: module.id, received, produced: [...inner.outputs.values()].join('\n\n'), usage: usage.get(module.id) })
          } else {
            const list = text(input(module, 'text'))
            const items = itemsOf(module.config, list)
            const maxItems = typeof module.config.maxItems === 'number' && module.config.maxItems >= 1 ? module.config.maxItems : 20
            if (items.length > maxItems) {
              throw new Failure({ type: 'error', code: 'too-many-items', moduleId: module.id })
            }
            const results: Awaited<ReturnType<typeof runInner>>[] = []
            // Il primo elemento che non riesce ferma anche quelli in corso: il ciclo ha un suo interruttore.
            // Un elemento fermato a metà di un'azione con effetti lascia il suo intento nel diario e tiene il suo punto
            // (fermato, non fallito): al tentativo dopo il diario la trova sconosciuta e chiede alla persona.
            const cycle = new AbortController()
            const halt = () => cycle.abort()
            controller.signal.addEventListener('abort', halt)
            let failed: Awaited<ReturnType<typeof runInner>> | undefined
            const one = async (index: number) => {
              const result = await runInner(sub, module.id, () => items[index], String(index + 1), cycle.signal)
              results[index] = result
              if (result.outcome === 'error' && !failed) {
                failed = result
                cycle.abort()
              }
            }
            try {
              if (module.config.parallel === true) {
                let next = 0
                const worker = async () => {
                  while (next < items.length && !cycle.signal.aborted) await one(next++)
                }
                await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, worker))
              } else {
                for (let index = 0; index < items.length; index++) {
                  await one(index)
                  if (results[index].outcome !== 'done') break
                }
              }
            } finally {
              controller.signal.removeEventListener('abort', halt)
            }
            if (controller.signal.aborted) return ended()
            if (failed) {
              throw new Failure(failed.failure ?? { type: 'error', code: 'module', moduleId: module.id })
            }
            const done = results.filter(Boolean)
            if (done.some((r) => r.outcome === 'stopped')) return ended()
            // Di ogni elemento si tiene il testo dell'ultima Uscita raggiunta.
            for (const r of done) innerSaves.push(...r.saves)
            for (const r of done) keepMemory(r.memory)
            const joined = done.map((r) => [...r.outputs.values()].at(-1) ?? '').join('\n\n')
            values.set(`${module.id}.text`, joined)
            host.emit({ type: 'step', moduleId: module.id, received: [list], produced: joined, usage: usage.get(module.id) })
          }
        } else if (module.type === 'saveFile' || module.type === 'moveFile' || module.type === 'emailDraft') {
          // Un modulo con un effetto preciso: controlla gli argomenti, poi chiede uno strumento solo, dal cancello.
          if (!host.callTool) throw new Error('Actions cannot be done here.')
          let request: Pick<ToolRequest, 'name' | 'args' | 'folder'>
          const got = (port: string) => unwrapUntrusted(text(input(module, port)))
          if (module.type === 'saveFile') {
            const named = got('name').trim() || withVariables(module.config.fileName)
            const name = plainName(named)
            if (!name) throw badArgument(module.id, 'bad-name', `Not a plain file name: ${named.slice(0, 200)}`)
            request = { name: 'write_file', args: { path: name, content: text(input(module, 'text')) }, folder: text(module.config.folder) }
          } else if (module.type === 'moveFile') {
            const to = plainName(got('to'))
            if (!to) throw badArgument(module.id, 'bad-name', `Not a plain folder name: ${got('to').slice(0, 200)}`)
            request = { name: 'move_file', args: { path: got('path').trim(), to }, folder: text(module.config.folder) }
          } else {
            const to = checkAddress(got('to'))
            // Un solo indirizzo: una virgola, un nome o un a capo vogliono dire altri destinatari, o intestazioni.
            if (!to) throw badArgument(module.id, 'bad-address', `Not a single email address: ${got('to').slice(0, 200)}`)
            const prefix = text(module.config.subjectPrefix ?? 'Re: ')
            const subject = got('subject').replace(/\s+/g, ' ').trim()
            const replyTo = got('replyTo').trim()
            request = {
              name: 'save_draft',
              args: {
                to,
                subject: prefix.trim() && !subject.toLowerCase().startsWith(prefix.trim().toLowerCase()) ? `${prefix}${subject}` : subject,
                text: text(input(module, 'text')),
                ...(/^<[^<>\s]{1,300}>$/.test(replyTo) ? { inReplyTo: replyTo } : {}),
              },
              folder: '',
            }
          }
          const reply = await host.callTool(module.id, { ...request, path: [module.id], inner: false, site: siteOf(module.id) }, controller.signal)
          if (controller.signal.aborted) return ended()
          values.set(`${module.id}.text`, reply)
          host.emit({ type: 'step', moduleId: module.id, received: Object.values(request.args).map(text), produced: reply })
        } else if (module.type === 'output') {
          host.emit({ type: 'step', moduleId: module.id, received: [text(input(module, 'text'))], produced: '' })
          host.emit({ type: 'output', moduleId: module.id, text: text(input(module, 'text')) })
        } else {
          report()
          host.emit({ type: 'error', code: 'unknown-type', moduleId: module.id })
          return 'error'
        }
        break
      } catch (cause) {
        if (controller.signal.aborted) return ended()
        const failure: RunFailure = cause instanceof Failure ? cause.event : (hardFailure(cause, module.id) ?? { type: 'error', code: 'module', moduleId: module.id, cause })
        if (tries < policy.retries && retryable(failure)) {
          tries += 1
          host.emit({ type: 'retry', moduleId: module.id, attempt: tries + 1, of: policy.retries + 1, failure })
          // Aspetta un po' di più a ogni tentativo; l'attesa finisce subito se l'esecuzione viene fermata.
          await new Promise<void>((resolve) => {
            const wake = () => {
              clearTimeout(pause)
              controller.signal.removeEventListener('abort', wake)
              resolve()
            }
            const pause = setTimeout(wake, (host.retryDelayMs ?? 1000) * 2 ** (tries - 1))
            controller.signal.addEventListener('abort', wake)
          })
          if (controller.signal.aborted) return ended()
          continue
        }
        const told = tries > 0 ? { ...failure, attempts: tries + 1 } : failure
        // Finiti i tentativi, o al limite di spesa se la persona l'ha scelto: si rifà il modulo con la riserva,
        // che ha a sua volta i suoi tentativi. Gli identificativi proseguono, quindi la ripresa rifà la stessa strada.
        if (backup && !onBackup.has(module.id) && backupHelps(failure, backup.onCap)) {
          onBackup.add(module.id)
          tries = 0
          host.emit({ type: 'fallback', moduleId: module.id, profile: backup.profile, model: backup.model, reason: failure.code === 'max-cost' ? 'cap' : 'failed', failure: told })
          continue
        }
        // Il limite di spesa ferma sempre: non c'è strada alternativa che tenga.
        if (policy.fallback && failure.code !== 'max-cost' && !diverged(failure)) {
          // Sulla strada Non riesce va ciò che il modulo aveva ricevuto, così un altro modulo può occuparsene.
          const port = { model: 'prompt', agent: 'prompt', knowledge: 'query', loop: 'text' }[module.type]
          const first = project.connections.find((x) => x.to.module === module.id)?.to.port
          const received = text(input(module, port ?? first ?? ''))
          values.set(`${module.id}.error`, received)
          host.emit({ type: 'step', moduleId: module.id, received: [received], produced: '', route: 'error', failure: told, usage: usage.get(module.id) })
          break
        }
        report()
        host.emit(told)
        return 'error'
      }
      }
      // Solo un modulo riuscito dice i suoi valori: uno passato sulla strada Non riesce alla ripresa va rifatto.
      if (!values.has(`${module.id}.error`)) {
        host.emit({ type: 'values', moduleId: module.id, values: Object.fromEntries([...values].filter(([key]) => key.startsWith(`${module.id}.`))) })
      }
      host.emit({ type: 'module-end', moduleId: module.id })
      if (host.onBudget && waiting === 0) host.onBudget(Math.max(budget - (now() - since), 0))
    }
    // Fermata proprio alla fine: non è un'esecuzione riuscita, e non salva.
    if (controller.signal.aborted) return ended()
    await autoSave()
    report()
    host.emit({ type: 'done' })
    return 'done'
  } finally {
    clearTimeout(timer)
    outer?.removeEventListener('abort', stop)
  }
}
