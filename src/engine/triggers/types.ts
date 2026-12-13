// La forma comune degli inneschi (docs/tappa-3.md, sezione 5). Ogni innesco è un file in questa cartella:
// schedule.ts (pacchetto O), file.ts (C), webhook.ts (W), email.ts (E). Qui solo i tipi, preparati dalla
// fondazione perché i pacchetti paralleli non tocchino lo stesso file.

export type TriggerKind = 'schedule' | 'file' | 'webhook' | 'email'

/** Un'automazione come la vede un innesco: la riga di `automations` già letta. */
export interface AutomationDef {
  id: string
  name: string
  projectId: string
  snapshotHash: string
  triggerKind: TriggerKind
  /** La configurazione dell'innesco, nel formato del suo tipo. */
  trigger: unknown
  missed: 'catch-up' | 'skip'
  concurrency: 'queue' | 'skip' | 'parallel'
  maxParallel: number
  enabled: boolean
  /**
   * Quando la persona l'ha attivata o salvata l'ultima volta (ms). L'innesco comincia a osservare un po' dopo: ciò che
   * arriva nel frattempo è già "dopo il sì", e non va confuso con quello che c'era prima.
   */
  since?: number
}

/** L'orologio: finto nelle prove. */
export interface Clock {
  now(): number
  setTimeout(callback: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

/** I dati che un innesco passa all'esecuzione: campi con un nome (5, "Dati dell'innesco verso il progetto"). */
export interface TriggerPayload {
  fields: Record<string, string>
  /** Vero se i dati vengono da fuori (email, webhook, file): l'esecuzione parte con web.readLocal (2.6, punto 5). */
  untrusted: boolean
  /**
   * Solo per l'orario: l'istante previsto e l'impronta SHA-256 della regola com'era alla partenza (la stessa di
   * `automations.trigger_json`). Restano in `runs.trigger_json` per chi legge la cronologia (la prova di una settimana).
   */
  due?: number
  rule?: string
}

export interface TriggerContext {
  automation: AutomationDef
  clock: Clock
  /** Lo stato dell'innesco in `trigger_state`. */
  state: { get(): unknown; set(value: unknown): void }
  /**
   * Vero se la chiave è già stata vista (`trigger_seen`). Non la registra: la registra `fire`, nella stessa transazione
   * dell'esecuzione. Così un arresto tra il controllo e la partenza non fa perdere niente.
   */
  seen(key: string): boolean
  /**
   * Un elenco di base per chiave (`trigger_entries`), per gli inneschi che ne hanno uno grande (la cartella): ogni
   * cambiamento scrive le sue righe, non tutto l'elenco. `write` con `replace` lo ricomincia da capo.
   * Se manca (prove), l'innesco tiene l'elenco solo in memoria.
   */
  entries?: { all(): Map<string, string>; write(changes: Iterable<[string, string | null]>, replace?: boolean): void }
  /**
   * Il testo di un PDF, Word o immagine, chiesto al principale (document.text), che lo fa estrarre al processo dei
   * documenti. Il testo è già tagliato a 1 MB di caratteri: `more` dice quanti ne restano fuori. null se non si
   * legge. Se manca (prove), quei file si leggono come gli altri.
   */
  documentText?(path: string): Promise<{ text: string; more: number } | null>
  /** Fa partire un'esecuzione, passando dal distributore. `dedupKey` evita i doppioni e diventa una chiave vista. */
  fire(payload: TriggerPayload, dedupKey: string | null): void
  /** L'automazione va in errore, con notifica. */
  fail(code: string, detail: string): void
}

export interface Trigger {
  start(ctx: TriggerContext): Promise<void>
  stop(): Promise<void>
}

/** Crea l'innesco di un tipo. Ogni pacchetto la esporta dal suo file (triggers/schedule.ts, file.ts, webhook.ts, email.ts). */
export type TriggerFactory = () => Trigger
