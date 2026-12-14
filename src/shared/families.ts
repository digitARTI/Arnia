// Le famiglie dei moduli: il primo pezzo del linguaggio comune (docs/superpowers/specs/2026-12-12-linguaggio-comune-design.md).
// Sono sei, nell'ordine in cui scorre un progetto. Ogni famiglia ha un colore e un'icona; il nome si dice
// a parole dove serve, perché niente si capisca solo dal colore.
import type { Localized } from './modules'

export type Family = 'starts' | 'thinks' | 'paths' | 'acts' | 'answers' | 'compose'

export const FAMILIES: readonly { id: Family; label: Localized }[] = [
  { id: 'starts', label: { it: 'Parte', en: 'Starts' } },
  { id: 'thinks', label: { it: 'Pensa', en: 'Thinks' } },
  { id: 'paths', label: { it: 'Decide la strada', en: 'Picks the path' } },
  { id: 'acts', label: { it: 'Agisce', en: 'Acts' } },
  { id: 'answers', label: { it: 'Risponde', en: 'Answers' } },
  { id: 'compose', label: { it: 'Componi e riusa', en: 'Compose & reuse' } },
]

const BY_TYPE: Record<string, Family> = {
  input: 'starts',
  instructions: 'thinks',
  model: 'thinks',
  agent: 'thinks',
  knowledge: 'thinks',
  memoryRecall: 'thinks',
  memorySave: 'thinks',
  condition: 'paths',
  router: 'paths',
  merge: 'paths',
  approval: 'paths',
  saveFile: 'acts',
  moveFile: 'acts',
  emailDraft: 'acts',
  output: 'answers',
  transform: 'compose',
  subagent: 'compose',
  loop: 'compose',
}

/** La famiglia di un tipo di modulo. Un tipo che Arnia non conosce sta in Componi e riusa. */
export function familyOf(type: string): Family {
  return BY_TYPE[type] ?? 'compose'
}

/** Il nome della famiglia di un tipo di modulo, nella lingua scelta. */
export function familyLabel(type: string, lang: keyof Localized): string {
  const id = familyOf(type)
  return FAMILIES.find((f) => f.id === id)!.label[lang]
}

/** Le famiglie di un elenco di tipi, nell'ordine in cui scorre un progetto e senza doppioni. */
export function familiesOf(types: readonly string[]): Family[] {
  const found = new Set(types.map(familyOf))
  return FAMILIES.map((f) => f.id).filter((id) => found.has(id))
}

/** Il nome di una famiglia nella lingua data. */
export function familyName(id: Family, lang: keyof Localized): string {
  return FAMILIES.find((f) => f.id === id)!.label[lang]
}
