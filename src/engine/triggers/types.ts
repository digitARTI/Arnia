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
}

export interface TriggerContext {
  automation: AutomationDef
  clock: Clock
  /** Lo stato dell'innesco in `trigger_state`. */
  state: { get(): unknown; set(value: unknown): void }
  /** Vero se la chiave è già stata vista (`trigger_seen`); la registra in modo atomico. */
  seen(key: string): boolean
  /** Fa partire un'esecuzione, passando dal distributore. `dedupKey` evita i doppioni. */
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
