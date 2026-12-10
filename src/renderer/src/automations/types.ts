// La forma comune dei campi di un innesco nella finestra di un'automazione (pacchetto U).
// Preparata dalla fondazione perché i pacchetti O, C, W ed E scrivano ognuno solo i suoi campi.
import type { ReactNode } from 'react'
import type { Lang } from '../../../shared/modules'
import type { Translate } from '../i18n'

export type TriggerKind = 'schedule' | 'file' | 'webhook' | 'email'

export interface TriggerFieldsProps {
  /** La configurazione dell'innesco, nel formato del suo tipo; null per un'automazione nuova. */
  value: unknown
  onChange(next: unknown): void
  t: Translate
  lang: Lang
}

export type TriggerFields = (props: TriggerFieldsProps) => ReactNode
