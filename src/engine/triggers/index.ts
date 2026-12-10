// Il registro dei tipi di innesco nel motore. Ogni tipo sta nel suo file; qui solo l'elenco, così i
// pacchetti O, C, W ed E non toccano lo stesso file.
import { factory as email } from './email'
import { factory as file } from './file'
import { factory as schedule } from './schedule'
import type { TriggerFactory, TriggerKind } from './types'
import { factory as webhook } from './webhook'

const ALL: Record<TriggerKind, TriggerFactory | null> = { schedule, file, webhook, email }

/** Gli inneschi pronti, per tipo: un tipo senza fabbrica non c'è. */
export const TRIGGER_FACTORIES: Partial<Record<TriggerKind, TriggerFactory>> = Object.fromEntries(
  Object.entries(ALL).filter(([, make]) => make !== null),
) as Partial<Record<TriggerKind, TriggerFactory>>
