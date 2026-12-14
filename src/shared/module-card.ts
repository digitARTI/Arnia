// La scheda del modulo: lo stesso schema per tutti i moduli, ovunque compaiano.
// Riceve → fa → consegna, più i segni per ciò che conta (chiede il permesso, usa internet, resta sul computer).
// I segni si calcolano dai dati dei moduli, mai da una tabella scritta a mano: sono promesse di sicurezza.
import { familyOf } from './families'
import { backupOf, builtinModules, embedded, type Localized } from './modules'
import { powersOf } from './powers'
import type { Project } from './project'

export interface Card {
  receives: Localized
  does: Localized
  delivers: Localized
  /** La riga breve della Libreria: che cosa fa, in poche parole. */
  short: Localized
  /** Un'avvertenza che chi sceglie il modulo deve sapere: sta nella riga Fa, sotto. */
  detail?: Localized
}

const CARDS: Record<string, Card> = {
  input: {
    receives: { it: 'niente: il progetto parte da qui', en: 'nothing: the project starts here' },
    does: { it: 'chiede un testo a chi avvia l’agente', en: 'asks the person who starts the agent for a text' },
    delivers: { it: 'il testo scritto', en: 'the text they wrote' },
    short: { it: 'chiede un testo a chi avvia l’agente', en: 'asks the person who starts the agent for a text' },
  },
  instructions: {
    receives: { it: 'niente', en: 'nothing' },
    does: { it: 'tiene il testo che dice al modello come comportarsi', en: 'holds the text that tells the model how to behave' },
    delivers: { it: 'le istruzioni', en: 'the instructions' },
    short: { it: 'dice al modello come comportarsi', en: 'tells the model how to behave' },
  },
  model: {
    receives: { it: 'una richiesta e le istruzioni', en: 'a request and the instructions' },
    does: { it: 'chiede la risposta a un modello AI', en: 'asks an AI model for the answer' },
    delivers: { it: 'la risposta', en: 'the answer' },
    short: { it: 'risponde con un modello AI', en: 'answers with an AI model' },
  },
  agent: {
    receives: { it: 'una richiesta e le istruzioni', en: 'a request and the instructions' },
    does: {
      it: 'risponde usando da solo gli strumenti che gli dai: file di una cartella, pagine web, server',
      en: 'answers using on its own the tools you give it: files in a folder, web pages, servers',
    },
    delivers: { it: 'la risposta', en: 'the answer' },
    short: { it: 'risponde usando da solo file e pagine web', en: 'answers using files and web pages on its own' },
  },
  knowledge: {
    receives: { it: 'una domanda', en: 'a question' },
    does: { it: 'cerca nei documenti di una cartella i brani che la riguardano', en: 'looks in the documents of a folder for the passages about it' },
    delivers: { it: 'i brani trovati, di solito come istruzioni per un modello', en: 'the passages found, usually as instructions for a model' },
    short: { it: 'cerca nei tuoi documenti', en: 'searches your documents' },
  },
  memoryRecall: {
    receives: { it: 'una domanda, anche nessuna', en: 'a question, or none' },
    does: { it: 'richiama dal quaderno i ricordi delle esecuzioni passate che la riguardano', en: 'recalls from the notebook the memories of past runs about it' },
    delivers: { it: 'i ricordi, di solito come istruzioni per un modello', en: 'the memories, usually as instructions for a model' },
    short: { it: 'ricorda le esecuzioni passate', en: 'remembers past runs' },
  },
  memorySave: {
    receives: { it: 'il testo da ricordare', en: 'the text to remember' },
    does: { it: 'lo salva come ricordo nel quaderno, subito', en: 'saves it as a memory in the notebook, right away' },
    delivers: { it: 'niente: le esecuzioni dopo lo richiamano con Ricordi', en: 'nothing: later runs recall it with Memories' },
    short: { it: 'salva un ricordo per le esecuzioni dopo', en: 'saves a memory for later runs' },
  },
  condition: {
    receives: { it: 'un testo', en: 'a text' },
    does: { it: 'controlla se è vero ciò che chiedi', en: 'checks whether what you ask is true' },
    delivers: { it: 'il testo, sulla strada Sì oppure No', en: 'the text, on the Yes or the No path' },
    short: { it: 'manda il testo su una di due strade', en: 'sends the text down one of two paths' },
  },
  router: {
    receives: { it: 'un testo', en: 'a text' },
    does: { it: 'sceglie la strada secondo le parole che contiene', en: 'picks the path by the words it contains' },
    delivers: { it: 'il testo, sulla strada 1, 2 oppure Altrimenti', en: 'the text, on path 1, 2 or Otherwise' },
    short: { it: 'manda il testo su una di tre strade', en: 'sends the text down one of three paths' },
  },
  merge: {
    receives: { it: 'testi da più moduli', en: 'texts from several modules' },
    does: { it: 'li unisce in uno solo, e riunisce le strade', en: 'joins them into one, and brings paths back together' },
    delivers: { it: 'il testo unito', en: 'the joined text' },
    short: { it: 'unisce più testi o più strade', en: 'joins several texts or paths' },
  },
  approval: {
    receives: { it: 'un testo', en: 'a text' },
    does: { it: 'lo mostra a una persona, che lo approva, lo corregge o lo rifiuta', en: 'shows it to a person, who approves, corrects or rejects it' },
    delivers: { it: 'il testo, sulla strada Approvato oppure Rifiutato', en: 'the text, on the Approved or the Rejected path' },
    short: { it: 'si ferma e chiede a una persona', en: 'stops and asks a person' },
  },
  saveFile: {
    receives: { it: 'un testo e il nome del file', en: 'a text and the file name' },
    does: { it: 'lo scrive in un file della cartella scelta', en: 'writes it to a file in the chosen folder' },
    delivers: { it: 'dove l’ha salvato', en: 'where it saved it' },
    short: { it: 'scrive il testo in un file', en: 'writes the text to a file' },
    detail: { it: 'Se il file c’è già, lo sostituisce.', en: 'If the file already exists, it replaces it.' },
  },
  moveFile: {
    receives: { it: 'il file da spostare e la sottocartella', en: 'the file to move and the subfolder' },
    does: { it: 'lo sposta nella sottocartella, senza mai sostituire un file', en: 'moves it into the subfolder, never replacing a file' },
    delivers: { it: 'il nuovo percorso', en: 'the new path' },
    short: { it: 'sposta un file in una sottocartella', en: 'moves a file into a subfolder' },
  },
  emailDraft: {
    receives: { it: 'destinatario, oggetto e testo', en: 'recipient, subject and text' },
    does: { it: 'salva una bozza di risposta, senza inviarla', en: 'saves a draft reply, without sending it' },
    delivers: { it: 'l’esito', en: 'the outcome' },
    short: { it: 'prepara una bozza di email', en: 'prepares an email draft' },
    detail: { it: 'Funziona nelle automazioni su nuova email.', en: 'Works in automations triggered by a new email.' },
  },
  output: {
    receives: { it: 'un testo', en: 'a text' },
    does: { it: 'lo mostra a chi ha avviato l’agente', en: 'shows it to the person who started the agent' },
    delivers: { it: 'niente: qui finisce', en: 'nothing: it ends here' },
    short: { it: 'mostra il risultato', en: 'shows the result' },
  },
  transform: {
    receives: { it: 'fino a tre testi', en: 'up to three texts' },
    does: { it: 'compone un testo nuovo, senza usare un modello', en: 'composes a new text, without a model' },
    delivers: { it: 'il testo composto', en: 'the composed text' },
    short: { it: 'compone un testo da altri testi', en: 'composes a text from other texts' },
  },
  subagent: {
    receives: { it: 'ciò che chiede il progetto incluso', en: 'what the included project asks for' },
    does: { it: 'esegue un altro progetto come se fosse un solo modulo', en: 'runs another project as if it were one module' },
    delivers: { it: 'ciò che consegna il progetto incluso', en: 'what the included project passes on' },
    short: { it: 'usa un altro progetto come un modulo', en: 'uses another project as a module' },
  },
  loop: {
    receives: { it: 'un elenco', en: 'a list' },
    does: { it: 'esegue un progetto per ogni elemento dell’elenco', en: 'runs a project for each item of the list' },
    delivers: { it: 'i risultati, nello stesso ordine', en: 'the results, in the same order' },
    short: { it: 'ripete un progetto per ogni elemento', en: 'repeats a project for each item' },
  },
}

const UNKNOWN: Card = {
  receives: { it: 'testi', en: 'texts' },
  does: { it: 'un lavoro che questa versione di Arnia non conosce', en: 'a job this version of Arnia does not know' },
  delivers: { it: 'testi', en: 'texts' },
  short: { it: 'modulo sconosciuto', en: 'unknown module' },
}

export function cardOf(type: string): Card {
  return CARDS[type] ?? UNKNOWN
}

/** asks: chiede il permesso · review: si ferma per farti approvare · network: usa internet o il computer · local: resta sul computer. */
export type Sign = 'asks' | 'review' | 'network' | 'local'

const ORDER: Sign[] = ['asks', 'review', 'network', 'local']
const sorted = (signs: Set<Sign>): Sign[] => ORDER.filter((s) => signs.has(s))

/** "Resta sul computer" si promette solo dove rassicura: Conoscenza, la memoria e i moduli che agiscono. */
const promisesLocal = (type: string) => type === 'knowledge' || type === 'memoryRecall' || type === 'memorySave' || familyOf(type) === 'acts'

/** I segni di un tipo di modulo nel caso peggiore: per la Libreria, dove si dicono al condizionale. */
export function signsOfType(type: string): Sign[] {
  const def = builtinModules.get(type)
  if (!def) return []
  const signs = new Set<Sign>()
  if (def.sideEffects || def.permissions.includes('files.write')) signs.add('asks')
  if (type === 'approval') signs.add('review')
  if (def.dataMayLeaveDevice) signs.add('network')
  else if (promisesLocal(type)) signs.add('local')
  return sorted(signs)
}

/** I segni di un modulo così com'è configurato: per le Proprietà. */
export function signsOf(
  module: { type: string; config: Record<string, unknown> },
  ctx: { localProfile: (id: string) => boolean | undefined },
  depth = 0,
): Sign[] {
  const { type, config } = module
  if (type === 'subagent' || type === 'loop') {
    // I segni del progetto incluso, sommati. Senza progetto non fa ancora niente.
    const inner: Project | null = embedded(config)
    if (!inner || depth > 8) return []
    const signs = new Set<Sign>(inner.modules.flatMap((m) => signsOf(m, ctx, depth + 1)))
    if (signs.has('network')) signs.delete('local')
    return sorted(signs)
  }
  if (type === 'model' || type === 'agent') {
    const profile = typeof config.profile === 'string' ? config.profile : ''
    const servers = Array.isArray(config.servers) && config.servers.length > 0
    // La riserva entra in gioco quando il servizio principale non risponde: conta anche lei.
    const backup = backupOf(config)
    const remote =
      profile === '' ||
      !ctx.localProfile(profile) ||
      (backup !== null && !ctx.localProfile(backup.profile)) ||
      (type === 'agent' && (config.web === true || servers))
    const signs = new Set<Sign>([remote ? 'network' : 'local'])
    // "Scrivi senza chiedere" non chiede: il segno non lo promette.
    if (type === 'agent' && config.writeFiles === true && config.confirmWrites !== 'always') signs.add('asks')
    return sorted(signs)
  }
  // Salva in un file, Sposta file e Salva bozza email: con "senza chiedere" (confirmWrites 'always',
  // anche solo in un file ricevuto) il segno non promette di chiedere: è la stessa regola del motore.
  if (config.confirmWrites === 'always') return signsOfType(type).filter((s) => s !== 'asks')
  return signsOfType(type)
}

/**
 * I segni di un progetto intero, compresi i progetti inclusi: per "Che cosa può fare".
 * Rete e computer dall'unione dei segni dei moduli; "chiede il permesso" solo se ogni azione chiede prima;
 * nel dubbio, il segno più prudente.
 */
export function projectSigns(
  project: Project,
  ctx: { localProfile: (id: string) => boolean | undefined; freeServer: (server: string, inner: boolean) => boolean },
): Sign[] {
  const signs = new Set<Sign>(project.modules.flatMap((m) => signsOf(m, ctx)))
  signs.delete('asks')
  if (signs.has('network')) signs.delete('local')
  const powers = powersOf(project)
  const acts = powers.flatMap((p) => {
    if (p.kind === 'write' || p.kind === 'move' || p.kind === 'draft') return [p.asks]
    if (p.kind === 'server') return ctx.freeServer(p.server, p.inner) ? [false] : []
    return []
  })
  if (acts.length > 0 && acts.every(Boolean)) signs.add('asks')
  if (powers.some((p) => p.kind === 'review')) signs.add('review')
  return sorted(signs)
}
