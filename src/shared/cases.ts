// Casi di prova di un progetto: ciò che si scrive agli Ingressi e ciò che la risposta deve contenere.
// Un modello non risponde mai due volte con le stesse parole: per questo si controllano parole, non il testo intero.

export interface TestCase {
  name: string
  /** Per ogni modulo Ingresso, il testo da dargli. */
  inputs: Record<string, string>
  /** Parole o frasi che la risposta deve contenere, separate da virgola. Vuoto: basta che una risposta ci sia. */
  contains: string
  /** Parole o frasi che la risposta non deve contenere, separate da virgola. */
  excludes: string
}

export interface Verdict {
  passed: boolean
  /** Ciò che doveva esserci e manca. */
  missing: string[]
  /** Ciò che non doveva esserci e c'è. */
  unwanted: string[]
  /** Vero se non c'è stata nessuna risposta. */
  empty: boolean
}

export const phrases = (text: string): string[] =>
  text
    .split(/[,;\n]/)
    .map((part) => part.trim())
    .filter(Boolean)

// Maiuscole e accenti non contano: «Città» vale «citta».
const plain = (text: string): string => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')

/** Confronta la risposta di un'esecuzione con ciò che il caso si aspetta. */
export function judge(test: Pick<TestCase, 'contains' | 'excludes'>, output: string): Verdict {
  const got = plain(output)
  const missing = phrases(test.contains).filter((phrase) => !got.includes(plain(phrase)))
  const unwanted = phrases(test.excludes).filter((phrase) => got.includes(plain(phrase)))
  const empty = output.trim() === ''
  return { passed: !empty && missing.length === 0 && unwanted.length === 0, missing, unwanted, empty }
}
