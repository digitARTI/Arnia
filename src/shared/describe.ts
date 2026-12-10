// Creazione da descrizione. Un modello legge la descrizione e ne ricava poche scelte semplici;
// la struttura del progetto la costruisce Arnia da quelle scelte, sempre con gli stessi pezzi.
// Così anche un modello piccolo dà un progetto valido, e il modello non può aggiungere permessi non detti.
import { builtinModules, type Lang } from './modules'
import type { Project, ProjectModule } from './project'

export interface Plan {
  name: string
  question: string
  instructions: string
  readFiles: boolean
  writeFiles: boolean
  web: boolean
  /** Risponde cercando nei documenti di una cartella. */
  documents: boolean
  /** Una persona approva il risultato prima della consegna. */
  approval: boolean
  /** Parole che, se presenti nella richiesta, fanno seguire le istruzioni principali; senza, quelle di `otherwise`. */
  conditionWords: string
  otherwise: string
}

/** Le istruzioni per il modello che legge la descrizione. */
export function planPrompt(lang: Lang): string {
  return lang === 'it'
    ? [
        'Devi progettare un agente AI a partire dalla descrizione di una persona. Rispondi solo con un oggetto JSON con questi campi, tutti testi:',
        'name: un nome breve per l’agente.',
        'question: la domanda che l’agente fa alla persona all’inizio.',
        'instructions: le istruzioni complete per il modello che farà il lavoro, rivolte a lui con il tu.',
        'reads_files: "si" se l’agente deve leggere file in una cartella, altrimenti "no".',
        'writes_files: "si" se deve scrivere o creare file, altrimenti "no".',
        'reads_web: "si" se deve leggere pagine web, altrimenti "no".',
        'uses_documents: "si" se deve rispondere cercando nei documenti di una cartella, altrimenti "no".',
        'asks_approval: "si" se una persona deve approvare il risultato prima della consegna, altrimenti "no".',
        'condition_words: se l’agente deve comportarsi in modo diverso quando la richiesta contiene certe parole, scrivi quelle parole separate da virgola; altrimenti lascia vuoto.',
        'otherwise_instructions: solo se condition_words non è vuoto, le istruzioni per quando la richiesta non contiene quelle parole; altrimenti lascia vuoto.',
        'Rispondi "si" solo a ciò che la descrizione chiede davvero. Scrivi i testi in italiano.',
      ].join('\n')
    : [
        'You must design an AI agent from a person’s description. Answer only with a JSON object with these fields, all texts:',
        'name: a short name for the agent.',
        'question: the question the agent asks the person at the start.',
        'instructions: the complete instructions for the model that will do the work, addressed to it as "you".',
        'reads_files: "yes" if the agent must read files in a folder, otherwise "no".',
        'writes_files: "yes" if it must write or create files, otherwise "no".',
        'reads_web: "yes" if it must read web pages, otherwise "no".',
        'uses_documents: "yes" if it must answer by searching the documents of a folder, otherwise "no".',
        'asks_approval: "yes" if a person must approve the result before delivery, otherwise "no".',
        'condition_words: if the agent must behave differently when the request contains certain words, write those words separated by commas; otherwise leave it empty.',
        'otherwise_instructions: only if condition_words is not empty, the instructions for when the request does not contain those words; otherwise leave it empty.',
        'Answer "yes" only to what the description really asks for. Write the texts in English.',
      ].join('\n')
}

const asText = (value: unknown): string => (typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '')
const yes = (value: unknown): boolean => value === true || /^(s[iì]|yes|true|vero)(?!\p{L})/iu.test(asText(value))

/** Le scelte scritte dal modello. null se la risposta non è un oggetto o non ha istruzioni. */
export function readPlan(reply: string): Plan | null {
  const [start, end] = [reply.indexOf('{'), reply.lastIndexOf('}')]
  if (start === -1 || end <= start) return null
  let raw: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(reply.slice(start, end + 1))
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    raw = parsed as Record<string, unknown>
  } catch {
    return null
  }
  const instructions = asText(raw.instructions)
  if (!instructions) return null
  const conditionWords = asText(raw.condition_words)
  const otherwise = asText(raw.otherwise_instructions)
  return {
    name: asText(raw.name),
    question: asText(raw.question),
    instructions,
    readFiles: yes(raw.reads_files),
    writeFiles: yes(raw.writes_files),
    web: yes(raw.reads_web),
    documents: yes(raw.uses_documents),
    approval: yes(raw.asks_approval),
    // Una condizione ha senso solo con tutte e due le strade.
    conditionWords: conditionWords && otherwise ? conditionWords : '',
    otherwise: conditionWords && otherwise ? otherwise : '',
  }
}

const WORDS = {
  project: { it: 'Nuovo agente', en: 'New agent' },
  question: { it: 'Che cosa vuoi chiedere?', en: 'What do you want to ask?' },
  input: { it: 'Domanda', en: 'Question' },
  instructions: { it: 'Istruzioni', en: 'Instructions' },
  documents: { it: 'Documenti', en: 'Documents' },
  model: { it: 'Modello', en: 'Model' },
  agent: { it: 'Agente', en: 'Agent' },
  condition: { it: 'Contiene le parole', en: 'Contains the words' },
  otherwiseText: { it: 'Istruzioni altrimenti', en: 'Otherwise instructions' },
  otherwise: { it: 'Altrimenti', en: 'Otherwise' },
  merge: { it: 'Riunisci', en: 'Rejoin' },
  check: { it: 'Controllo', en: 'Check' },
  checkMessage: { it: 'Va bene questo risultato?', en: 'Is this result all right?' },
  discarded: { it: 'Scartato', en: 'Discarded' },
  output: { it: 'Risposta', en: 'Answer' },
  sources: { it: 'Fonti:', en: 'Sources:' },
} as const

const slug = (name: string): string =>
  name
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'agente'

/** Costruisce il progetto dalle scelte. `model`: il servizio e il modello da assegnare ai moduli che ne usano uno. */
export function buildProject(plan: Plan, lang: Lang, model: { profile: string; model: string }): Project {
  const w = (key: keyof typeof WORDS): string => WORDS[key][lang]
  const make = (id: string, type: string, name: string, config: Record<string, unknown> = {}): ProjectModule => {
    const defaults: Record<string, unknown> = {}
    for (const f of builtinModules.get(type)?.fields ?? []) if (f.default !== undefined) defaults[f.id] = f.default
    return { id, type, name, config: { ...defaults, ...config } }
  }
  const link = (from: string, to: string) => {
    const [a, b] = [from.split('.'), to.split('.')]
    return { from: { module: a[0], port: a[1] }, to: { module: b[0], port: b[1] } }
  }
  const tools = plan.readFiles || plan.writeFiles || plan.web
  const core = tools ? 'agente' : 'modello'
  const modules: ProjectModule[] = [
    make('domanda', 'input', w('input'), { question: plan.question || w('question') }),
    make('istruzioni', 'instructions', w('instructions'), { text: plan.instructions }),
  ]
  const connections = [link('istruzioni.text', `${core}.instructions`)]
  if (plan.documents) {
    modules.push(make('documenti', 'knowledge', w('documents'), { folder: '' }))
    connections.push(link('domanda.text', 'documenti.query'), link('documenti.text', `${core}.instructions`))
  }
  modules.push(
    tools
      ? make('agente', 'agent', w('agent'), {
          ...model,
          // Scrivere richiede di vedere che cosa c'è: chi scrive legge anche.
          readFiles: plan.readFiles || plan.writeFiles,
          writeFiles: plan.writeFiles,
          web: plan.web,
          folder: '',
          ...(plan.web ? { sourcesTitle: w('sources') } : {}),
        })
      : make('modello', 'model', w('model'), model),
  )
  let tail = `${core}.text`
  if (plan.conditionWords) {
    modules.push(
      make('condizione', 'condition', w('condition'), { test: 'contains', value: plan.conditionWords }),
      make('istruzioni-altrimenti', 'instructions', w('otherwiseText'), { text: plan.otherwise }),
      make('altrimenti', 'model', w('otherwise'), model),
      make('riunisci', 'merge', w('merge')),
    )
    connections.push(
      link('domanda.text', 'condizione.text'),
      link('condizione.yes', `${core}.prompt`),
      link('condizione.no', 'altrimenti.prompt'),
      link('istruzioni-altrimenti.text', 'altrimenti.instructions'),
      link(`${core}.text`, 'riunisci.texts'),
      link('altrimenti.text', 'riunisci.texts'),
    )
    tail = 'riunisci.text'
  } else connections.push(link('domanda.text', `${core}.prompt`))
  if (plan.approval) {
    modules.push(make('controllo', 'approval', w('check'), { message: w('checkMessage') }), make('scartato', 'output', w('discarded')))
    connections.push(link(tail, 'controllo.text'), link('controllo.approved', 'risposta.text'), link('controllo.rejected', 'scartato.text'))
  } else connections.push(link(tail, 'risposta.text'))
  modules.push(make('risposta', 'output', w('output')))
  const name = plan.name || w('project')
  return {
    format: 'arnia.project',
    version: 1,
    id: slug(name),
    name,
    description: '',
    modules,
    connections,
    permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
  }
}
