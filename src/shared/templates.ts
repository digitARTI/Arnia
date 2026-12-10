// I template: agenti pronti da cui partire. Sono progetti come gli altri, costruiti
// nella lingua dell'interfaccia. Il modello resta da scegliere: dipende dal computer.
import type { Lang, Localized } from './modules'
import type { Project } from './project'

interface TemplateSource {
  id: string
  name: Localized
  description: Localized
  question: Localized
  instructions: Localized
}

const SOURCES: TemplateSource[] = [
  {
    id: 'assistente',
    name: { it: 'Assistente', en: 'Assistant' },
    description: {
      it: 'Risponde a una domanda seguendo le istruzioni che gli dai.',
      en: 'Answers a question following the instructions you give it.',
    },
    question: { it: 'Che cosa vuoi chiedere?', en: 'What do you want to ask?' },
    instructions: {
      it: 'Sei un assistente cortese. Rispondi in modo chiaro e breve.',
      en: 'You are a polite assistant. Answer clearly and briefly.',
    },
  },
  {
    id: 'riassunto',
    name: { it: 'Riassunto di un testo', en: 'Text summary' },
    description: {
      it: 'Riassume in pochi punti il testo che incolli.',
      en: 'Summarizes the text you paste in a few points.',
    },
    question: { it: 'Incolla il testo da riassumere.', en: 'Paste the text to summarize.' },
    instructions: {
      it: 'Riassumi il testo in non più di cinque punti, senza aggiungere informazioni.',
      en: 'Summarize the text in no more than five points, without adding information.',
    },
  },
  {
    id: 'traduzione',
    name: { it: 'Traduzione', en: 'Translation' },
    description: {
      it: 'Traduce in inglese il testo che incolli. Per un’altra lingua, cambia le istruzioni.',
      en: 'Translates the text you paste into Italian. For another language, change the instructions.',
    },
    question: { it: 'Incolla il testo da tradurre.', en: 'Paste the text to translate.' },
    instructions: {
      it: 'Traduci il testo in inglese. Scrivi solo la traduzione, senza commenti.',
      en: 'Translate the text into Italian. Write only the translation, with no comments.',
    },
  },
]

const NAMES = {
  input: { it: 'Domanda', en: 'Question' },
  instructions: { it: 'Istruzioni', en: 'Instructions' },
  model: { it: 'Modello', en: 'Model' },
  output: { it: 'Risposta', en: 'Answer' },
} satisfies Record<string, Localized>

export interface Template {
  id: string
  name: string
  description: string
  /** I moduli Modello e Agente del progetto, a cui va assegnato un modello. */
  modelModules: string[]
  project: Project
}

const permissions = { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 }
const link = (from: string, to: string) => {
  const [a, b] = [from.split('.'), to.split('.')]
  return { from: { module: a[0], port: a[1] }, to: { module: b[0], port: b[1] } }
}

// I template che usano file, web o approvazioni: la descrizione dice sempre che cosa possono fare.
const RICH: {
  id: string
  name: Localized
  description: Localized
  modelModules: string[]
  build: (lang: Lang) => Pick<Project, 'modules' | 'connections'>
}[] = [
  {
    id: 'documenti',
    name: { it: 'Risponde dai tuoi documenti', en: 'Answers from your documents' },
    description: {
      it: 'Cerca la risposta nei file di testo di una cartella che scegli tu. Legge solo quella cartella e non scrive nulla.',
      en: 'Looks for the answer in the text files of a folder you choose. It reads only that folder and writes nothing.',
    },
    modelModules: ['modello'],
    build: (lang) => ({
      modules: [
        { id: 'domanda', type: 'input', name: NAMES.input[lang], config: { question: { it: 'Che cosa vuoi sapere?', en: 'What do you want to know?' }[lang] } },
        {
          id: 'regole',
          type: 'instructions',
          name: { it: 'Regole', en: 'Rules' }[lang],
          config: {
            text: {
              it: 'Rispondi in modo breve usando solo ciò che è scritto nei documenti qui sotto. Se i documenti non contengono la risposta, rispondi soltanto: Nei documenti non c’è scritto.',
              en: 'Answer briefly using only what is written in the documents below. If the documents do not contain the answer, answer only: It is not written in the documents.',
            }[lang],
          },
        },
        { id: 'documenti', type: 'knowledge', name: { it: 'Documenti', en: 'Documents' }[lang], config: { folder: '', mode: 'search', maxChars: 6000 } },
        { id: 'modello', type: 'model', name: NAMES.model[lang], config: { profile: 'ollama', model: '', temperature: 0.2 } },
        { id: 'risposta', type: 'output', name: NAMES.output[lang], config: { format: 'plain' } },
      ],
      connections: [
        link('domanda.text', 'documenti.query'),
        link('domanda.text', 'modello.prompt'),
        link('regole.text', 'modello.instructions'),
        link('documenti.text', 'modello.instructions'),
        link('modello.text', 'risposta.text'),
      ],
    }),
  },
  {
    id: 'pagine-web',
    name: { it: 'Risponde da pagine web, con le fonti', en: 'Answers from web pages, with sources' },
    description: {
      it: 'Legge le pagine web che indichi e risponde elencando le fonti. Gli indirizzi che apre escono dal computer. Non ha un motore di ricerca: gli indirizzi li dai tu.',
      en: 'Reads the web pages you point it to and answers with a list of sources. The addresses it opens leave this computer. It has no search engine, so you give it the addresses.',
    },
    modelModules: ['agente'],
    build: (lang) => ({
      modules: [
        {
          id: 'domanda',
          type: 'input',
          name: NAMES.input[lang],
          config: {
            question: {
              it: 'Che cosa vuoi sapere? Scrivi anche gli indirizzi delle pagine da leggere.',
              en: 'What do you want to know? Write the addresses of the pages to read too.',
            }[lang],
          },
        },
        {
          id: 'istruzioni',
          type: 'instructions',
          name: NAMES.instructions[lang],
          config: {
            text: {
              it: 'Leggi le pagine web indicate nella richiesta e rispondi alla domanda in poche frasi, usando solo ciò che hai letto. Non elencare le fonti: vengono aggiunte da sole. Se non sei riuscito a leggere nessuna pagina, dillo e non inventare.',
              en: 'Read the web pages named in the request and answer the question in a few sentences, using only what you have read. Do not list the sources: they are added automatically. If you could not read any page, say so and do not make things up.',
            }[lang],
          },
        },
        {
          id: 'agente',
          type: 'agent',
          name: { it: 'Agente', en: 'Agent' }[lang],
          config: {
            profile: 'ollama',
            model: '',
            readFiles: false,
            writeFiles: false,
            web: true,
            folder: '',
            confirmWrites: 'ask',
            maxTurns: 8,
            temperature: 0.2,
            sourcesTitle: { it: 'Fonti:', en: 'Sources:' }[lang],
          },
        },
        { id: 'risposta', type: 'output', name: NAMES.output[lang], config: { format: 'plain' } },
      ],
      connections: [link('domanda.text', 'agente.prompt'), link('istruzioni.text', 'agente.instructions'), link('agente.text', 'risposta.text')],
    }),
  },
  {
    id: 'cartella',
    name: { it: 'Assistente che lavora in una cartella', en: 'Assistant that works in a folder' },
    description: {
      it: 'Legge e scrive file di testo in una cartella che scegli tu, e solo lì. Prima di ogni scrittura ti chiede il permesso.',
      en: 'Reads and writes text files in a folder you choose, and only there. It asks your permission before each write.',
    },
    modelModules: ['agente'],
    build: (lang) => ({
      modules: [
        { id: 'domanda', type: 'input', name: NAMES.input[lang], config: { question: { it: 'Che cosa devo fare?', en: 'What should I do?' }[lang] } },
        {
          id: 'istruzioni',
          type: 'instructions',
          name: NAMES.instructions[lang],
          config: {
            text: {
              it: 'Sei un assistente che lavora sui file di una cartella. Prima di rispondere guarda quali file ci sono e leggi quelli che servono. Scrivi un file solo se la richiesta lo chiede. Alla fine di’ in breve che cosa hai fatto.',
              en: 'You are an assistant working on the files of a folder. Before answering, look at which files are there and read the ones you need. Write a file only if the request asks for it. At the end say briefly what you did.',
            }[lang],
          },
        },
        {
          id: 'agente',
          type: 'agent',
          name: { it: 'Agente', en: 'Agent' }[lang],
          config: { profile: 'ollama', model: '', readFiles: true, writeFiles: true, web: false, folder: '', confirmWrites: 'ask', maxTurns: 8, temperature: 0.2 },
        },
        { id: 'risposta', type: 'output', name: NAMES.output[lang], config: { format: 'plain' } },
      ],
      connections: [link('domanda.text', 'agente.prompt'), link('istruzioni.text', 'agente.instructions'), link('agente.text', 'risposta.text')],
    }),
  },
  {
    id: 'bozza',
    name: { it: 'Bozza da approvare', en: 'Draft to approve' },
    description: {
      it: 'Scrive una bozza e si ferma per fartela approvare o correggere prima di consegnarla. Non tocca file e non usa la rete oltre al modello.',
      en: 'Writes a draft and stops so you can approve or correct it before it is delivered. It touches no files and uses no network apart from the model.',
    },
    modelModules: ['modello'],
    build: (lang) => ({
      modules: [
        { id: 'domanda', type: 'input', name: NAMES.input[lang], config: { question: { it: 'Che cosa devo scrivere?', en: 'What should I write?' }[lang] } },
        {
          id: 'istruzioni',
          type: 'instructions',
          name: NAMES.instructions[lang],
          config: {
            text: {
              it: 'Scrivi un testo breve e cortese che risponda alla richiesta. Scrivi solo il testo, senza commenti.',
              en: 'Write a short, polite text that answers the request. Write only the text, with no comments.',
            }[lang],
          },
        },
        { id: 'modello', type: 'model', name: { it: 'Scrive la bozza', en: 'Writes the draft' }[lang], config: { profile: 'ollama', model: '', temperature: 0.5 } },
        {
          id: 'controllo',
          type: 'approval',
          name: { it: 'Controllo', en: 'Check' }[lang],
          config: { message: { it: 'Va bene questo testo?', en: 'Is this text all right?' }[lang], allowEdit: true, notify: true },
        },
        { id: 'approvato', type: 'output', name: { it: 'Testo approvato', en: 'Approved text' }[lang], config: { format: 'plain' } },
        { id: 'scartato', type: 'output', name: { it: 'Testo scartato', en: 'Discarded text' }[lang], config: { format: 'plain' } },
      ],
      connections: [
        link('domanda.text', 'modello.prompt'),
        link('istruzioni.text', 'modello.instructions'),
        link('modello.text', 'controllo.text'),
        link('controllo.approved', 'approvato.text'),
        link('controllo.rejected', 'scartato.text'),
      ],
    }),
  },
]

export function templates(lang: Lang): Template[] {
  return [...simple(lang), ...rich(lang)]
}

const rich = (lang: Lang): Template[] =>
  RICH.map((r) => ({
    id: r.id,
    name: r.name[lang],
    description: r.description[lang],
    modelModules: r.modelModules,
    project: { format: 'arnia.project', version: 1, id: r.id, name: r.name[lang], description: r.description[lang], ...r.build(lang), permissions },
  }))

function simple(lang: Lang): Template[] {
  return SOURCES.map((s) => ({
    id: s.id,
    name: s.name[lang],
    description: s.description[lang],
    modelModules: ['modello'],
    project: {
      format: 'arnia.project',
      version: 1,
      id: s.id,
      name: s.name[lang],
      description: s.description[lang],
      modules: [
        { id: 'domanda', type: 'input', name: NAMES.input[lang], config: { question: s.question[lang] } },
        { id: 'istruzioni', type: 'instructions', name: NAMES.instructions[lang], config: { text: s.instructions[lang] } },
        { id: 'modello', type: 'model', name: NAMES.model[lang], config: { profile: 'ollama', model: '', temperature: 0.7 } },
        { id: 'risposta', type: 'output', name: NAMES.output[lang], config: { format: 'plain' } },
      ],
      connections: [
        { from: { module: 'domanda', port: 'text' }, to: { module: 'modello', port: 'prompt' } },
        { from: { module: 'istruzioni', port: 'text' }, to: { module: 'modello', port: 'instructions' } },
        { from: { module: 'modello', port: 'text' }, to: { module: 'risposta', port: 'text' } },
      ],
      permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
    },
  }))
}
