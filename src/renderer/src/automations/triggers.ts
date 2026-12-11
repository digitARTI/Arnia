// Il registro dei tipi di innesco nell'interfaccia: per ogni tipo, i suoi campi e il nome dei suoi testi.
// Il pacchetto U lo usa per costruire la finestra di un'automazione; ogni pacchetto di innesco riempie solo i suoi file.
import { EmailFields } from './EmailFields'
import { FileFields } from './FileFields'
import { ScheduleFields } from './ScheduleFields'
import type { TriggerFields, TriggerKind } from './types'
import { WebhookFields } from './WebhookFields'

export interface TriggerType {
  kind: TriggerKind
  Fields: TriggerFields
  /** Il prefisso delle chiavi dei suoi testi in i18n.ts (testi/<file>.ts). */
  texts: string
  /**
   * I campi che l'innesco passa al progetto, da collegare agli Ingressi nel modulo dell'automazione.
   * Ogni pacchetto di innesco scrive qui i suoi quando li conosce (oggi solo l'orario, pacchetto O).
   */
  fields: readonly string[]
}

export const TRIGGER_TYPES: readonly TriggerType[] = [
  { kind: 'schedule', Fields: ScheduleFields, texts: 'auto.schedule', fields: ['quando', 'giorno', 'recuperata'] },
  { kind: 'file', Fields: FileFields, texts: 'auto.file', fields: ['percorso', 'nome', 'cartella', 'evento', 'recuperata', 'testo'] },
  { kind: 'webhook', Fields: WebhookFields, texts: 'auto.webhook', fields: ['corpo', 'tipo'] },
  { kind: 'email', Fields: EmailFields, texts: 'auto.email', fields: ['mittente', 'rispondi_a', 'oggetto', 'testo', 'allegati', 'id', 'data'] },
]
