// Variabili nei testi e risposte a campi.
// In un testo, {{nome}} è sostituito dal valore della variabile del progetto con quel nome.
// Nel modulo Trasforma, {{primo}}, {{secondo}} e {{terzo}} sono i testi ricevuti,
// e {{primo.campo}} è un campo di un testo ricevuto che contiene dati (la risposta a campi di un Modello).

/** Gli ingressi del modulo Trasforma e i nomi con cui si richiamano nel testo, in italiano e in inglese. */
export const SLOTS = {
  first: ['primo', 'first'],
  second: ['secondo', 'second'],
  third: ['terzo', 'third'],
} as const
export type Slot = keyof typeof SLOTS

export const slotOf = (name: string): Slot | null => {
  const lower = name.toLowerCase()
  return (Object.keys(SLOTS) as Slot[]).find((slot) => (SLOTS[slot] as readonly string[]).includes(lower)) ?? null
}

const NAME = /^[\p{L}_][\p{L}\p{N}_]*$/u
/** Un nome di variabile o di campo: lettere, cifre e trattino basso, senza spazi, non una cifra all'inizio. */
export const validName = (name: string): boolean => NAME.test(name)

export interface Reference {
  /** Il richiamo com'è scritto, senza graffe: «primo.categoria». */
  raw: string
  name: string
  path: string[]
}

// Senza quantificatori pigri né spazi ai bordi nell'espressione: resta lineare anche con «{{» seguito da migliaia di spazi.
const REF = /\{\{([^{}]*)\}\}/g

const parse = (inner: string): Reference | null => {
  if (!inner.trim()) return null
  const [name, ...path] = inner.split('.').map((part) => part.trim())
  return { raw: [name, ...path].join('.'), name, path }
}

/** I richiami {{…}} presenti in un testo, senza doppioni. */
export function references(text: string): Reference[] {
  const found = new Map<string, Reference>()
  for (const match of text.matchAll(REF)) {
    const ref = parse(match[1])
    if (ref && !found.has(ref.raw)) found.set(ref.raw, ref)
  }
  return [...found.values()]
}

/** Sostituisce i richiami con ciò che `lookup` restituisce. Dove restituisce undefined il richiamo resta com'è. */
export function fill(text: string, lookup: (ref: Reference) => string | undefined): string {
  return text.replace(REF, (whole, inner: string) => {
    const ref = parse(inner)
    return (ref && lookup(ref)) ?? whole
  })
}

const entries = (config: Record<string, unknown>): string[] =>
  (typeof config.fields === 'string' ? config.fields : '')
    .split(/[,;\n]/)
    .map((part) => part.trim())
    .filter(Boolean)

/** I campi che un Modello deve dare nella risposta, come scritti nelle sue proprietà. Vuoto: risposta libera. */
export const fieldNames = (config: Record<string, unknown>): string[] => [...new Set(entries(config).filter(validName))]
/** I nomi di campo scritti male: con spazi o segni. */
export const badFieldNames = (config: Record<string, unknown>): string[] => entries(config).filter((name) => !validName(name))

/** L'identificativo della porta di uscita di un campo. */
export const fieldPort = (name: string): string => `f-${name}`

const asText = (value: unknown): string => (typeof value === 'string' ? value : value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value))

/** L'oggetto scritto in un testo, anche se il modello lo ha messo tra altre parole o in un blocco di codice. */
function objectIn(text: string): Record<string, unknown> | null {
  const [start, end] = [text.indexOf('{'), text.lastIndexOf('}')]
  if (start === -1 || end <= start) return null
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1))
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Legge una risposta a campi. null se non è un oggetto o manca un campo. I campi in più vengono scartati. */
export function parseStructured(reply: string, fields: string[]): Record<string, string> | null {
  const found = objectIn(reply)
  if (!found) return null
  const picked: Record<string, string> = {}
  for (const name of fields) {
    if (!Object.hasOwn(found, name) || found[name] == null) return null
    picked[name] = asText(found[name])
  }
  return picked
}

/** Un campo di un testo che contiene dati. undefined se il testo non contiene dati o il campo manca. */
export function pick(text: string, path: string[]): string | undefined {
  let value: unknown = objectIn(text)
  for (const part of path) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, part)) return undefined
    value = (value as Record<string, unknown>)[part]
  }
  return value == null ? undefined : asText(value)
}

export type ParsedVariables = { ok: true; variables: Record<string, string> } | { ok: false; line: number }

/** Legge le variabili scritte una per riga come «nome = valore». Le righe vuote non contano. */
export function parseVariables(text: string): ParsedVariables {
  const variables: Record<string, string> = Object.create(null) as Record<string, string>
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue
    const at = lines[i].indexOf('=')
    const name = at === -1 ? '' : lines[i].slice(0, at).trim()
    if (!validName(name) || slotOf(name) || Object.hasOwn(variables, name)) return { ok: false, line: i + 1 }
    variables[name] = lines[i].slice(at + 1).trim()
  }
  return { ok: true, variables: { ...variables } }
}

export const formatVariables = (variables: Record<string, string>): string =>
  Object.entries(variables)
    .map(([name, value]) => `${name} = ${value}`)
    .join('\n')
