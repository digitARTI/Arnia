// Ogni tipo di modulo ha il suo colore, come il polline che le api portano nelle celle.
// Il colore aiuta chi guarda a riconoscere un tipo a colpo d'occhio, ma non è mai l'unico
// segnale: il nome del tipo è sempre scritto accanto.

/** Famiglie di moduli. Il colore vero sta nel foglio di stile, come variabile `--pollen-<famiglia>`. */
export type Pollen = 'words' | 'guide' | 'mind' | 'knowledge' | 'paths' | 'guard' | 'nest'

const FAMILY: Record<string, Pollen> = {
  input: 'words',
  output: 'words',
  instructions: 'guide',
  model: 'mind',
  agent: 'mind',
  knowledge: 'knowledge',
  condition: 'paths',
  router: 'paths',
  merge: 'paths',
  transform: 'paths',
  loop: 'paths',
  approval: 'guard',
  subagent: 'nest',
}

export const pollenOf = (type: string): Pollen => FAMILY[type] ?? 'paths'
