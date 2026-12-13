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

/**
 * Per un template di automazione (3.15): l'innesco con cui parte "Nuova automazione" e quale campo va a ogni
 * Ingresso. La persona sceglie ancora la cartella o l'account e conferma con la finestra di sistema.
 */
export interface AutomationPreset {
  kind: 'schedule' | 'file' | 'email'
  /** La configurazione iniziale dei campi dell'innesco; null lascia quella di partenza del tipo. */
  config: Record<string, unknown> | null
  inputs: Record<string, string>
}

export interface Template {
  id: string
  name: string
  description: string
  /** Solo per i template di automazione. */
  automation?: AutomationPreset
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
  automation?: AutomationPreset
  build: (lang: Lang) => Pick<Project, 'modules' | 'connections'>
}[] = [
  {
    id: 'documenti',
    name: { it: 'Risponde dai tuoi documenti', en: 'Answers from your documents' },
    description: {
      it: 'Cerca la risposta nei documenti del progetto: i file che carichi e le cartelle che colleghi nella sezione Documenti, anche PDF, Word e scansioni. Legge solo quelli, non scrive nulla e tutto resta su questo computer.',
      en: 'Looks for the answer in the project documents: the files you upload and the folders you link in the Documents section, including PDF, Word and scans. It reads only those, writes nothing, and everything stays on this computer.',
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
        { id: 'documenti', type: 'knowledge', name: { it: 'Documenti', en: 'Documents' }[lang], config: { source: 'project', folder: '', mode: 'search', maxChars: 6000 } },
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
  // I template di automazione (3.15). Ognuno fa una cosa sola, con il suo modulo; il modello non usa strumenti.
  // Prima di ogni effetto chiede il permesso: "Chiedi prima di ogni azione" resta acceso come in ogni automazione.
  {
    id: 'riepilogo-giornaliero',
    name: { it: 'Riepilogo giornaliero', en: 'Daily summary' },
    description: {
      it: 'Automazione a orario: nei giorni feriali alle 8:30 legge i file di testo di una cartella, scrive un riepilogo e te lo fa approvare. Poi lo salva in quella cartella, chiedendo il permesso. Non usa la rete oltre al modello.',
      en: 'Scheduled automation: on weekdays at 8:30 it reads the text files of a folder, writes a summary and has you approve it. Then it saves it in that folder, asking permission. It uses no network apart from the model.',
    },
    modelModules: ['modello'],
    automation: { kind: 'schedule', config: { repeat: 'weekdays', times: ['08:30'] }, inputs: { giorno: 'giorno' } },
    build: (lang) => ({
      modules: [
        { id: 'giorno', type: 'input', name: { it: 'Giorno', en: 'Day' }[lang], config: { question: { it: 'Di che giorno?', en: 'Which day?' }[lang] } },
        {
          id: 'richiesta',
          type: 'transform',
          name: { it: 'Richiesta', en: 'Request' }[lang],
          config: { template: { it: 'Scrivi il riepilogo del {{primo}}.', en: 'Write the summary for {{first}}.' }[lang] },
        },
        {
          id: 'istruzioni',
          type: 'instructions',
          name: NAMES.instructions[lang],
          config: {
            text: {
              it: 'Fai un riepilogo breve dei documenti qui sotto, in non più di dieci punti. Usa solo ciò che è scritto nei documenti. Scrivi solo il riepilogo.',
              en: 'Write a short summary of the documents below, in no more than ten points. Use only what is written in the documents. Write only the summary.',
            }[lang],
          },
        },
        { id: 'documenti', type: 'knowledge', name: { it: 'Documenti', en: 'Documents' }[lang], config: { source: 'folder', folder: '', mode: 'all', maxChars: 12000 } },
        { id: 'modello', type: 'model', name: { it: 'Scrive il riepilogo', en: 'Writes the summary' }[lang], config: { profile: 'ollama', model: '', temperature: 0.2 } },
        {
          id: 'controllo',
          type: 'approval',
          name: { it: 'Controllo', en: 'Check' }[lang],
          config: { message: { it: 'Va bene questo riepilogo?', en: 'Is this summary all right?' }[lang], allowEdit: true, notify: true },
        },
        { id: 'nome', type: 'transform', name: { it: 'Nome del file', en: 'File name' }[lang], config: { template: { it: 'riepilogo-{{primo}}.md', en: 'summary-{{first}}.md' }[lang] } },
        { id: 'salva', type: 'saveFile', name: { it: 'Salva il riepilogo', en: 'Saves the summary' }[lang], config: { folder: '', fileName: { it: 'riepilogo.md', en: 'summary.md' }[lang] } },
        { id: 'scartato', type: 'output', name: { it: 'Riepilogo scartato', en: 'Discarded summary' }[lang], config: { format: 'plain' } },
      ],
      connections: [
        link('giorno.text', 'richiesta.first'),
        link('richiesta.text', 'documenti.query'),
        link('richiesta.text', 'modello.prompt'),
        link('istruzioni.text', 'modello.instructions'),
        link('documenti.text', 'modello.instructions'),
        link('modello.text', 'controllo.text'),
        link('controllo.approved', 'salva.text'),
        link('giorno.text', 'nome.first'),
        link('nome.text', 'salva.name'),
        link('controllo.rejected', 'scartato.text'),
      ],
    }),
  },
  {
    id: 'smistamento-cartella',
    name: { it: 'Smistamento di una cartella', en: 'Sorting a folder' },
    description: {
      it: 'Automazione su cartella: quando arriva un file nuovo, un modello legge il testo e lo sposta in Fatture, Documenti o Da guardare, dentro la stessa cartella. Chiede il permesso prima di ogni spostamento e non sostituisce mai un file.',
      en: 'Folder automation: when a new file arrives, a model reads its text and moves it to Invoices, Documents or To check, inside the same folder. It asks permission before each move and never replaces a file.',
    },
    modelModules: ['modello'],
    automation: {
      kind: 'file',
      config: { folder: '', recursive: false, when: 'new', types: 'all', extensions: [], existing: 'ignore' },
      inputs: { file: 'percorso', contenuto: 'testo' },
    },
    build: (lang) => {
      const folderName = (id: string, it: string, en: string) => ({ id, type: 'transform', name: { it, en }[lang], config: { template: { it, en }[lang] } })
      return {
        modules: [
          { id: 'file', type: 'input', name: { it: 'File', en: 'File' }[lang], config: { question: { it: 'Quale file?', en: 'Which file?' }[lang] } },
          { id: 'contenuto', type: 'input', name: { it: 'Contenuto', en: 'Content' }[lang], config: { question: { it: 'Che cosa c’è scritto?', en: 'What does it say?' }[lang] } },
          {
            id: 'istruzioni',
            type: 'instructions',
            name: NAMES.instructions[lang],
            config: {
              text: {
                it: 'Leggi il testo di un file e rispondi con una sola parola: fattura, documento oppure altro. Non scrivere altro.',
                en: 'Read the text of a file and answer with one word only: invoice, document or other. Write nothing else.',
              }[lang],
            },
          },
          { id: 'modello', type: 'model', name: { it: 'Riconosce il file', en: 'Recognises the file' }[lang], config: { profile: 'ollama', model: '', temperature: 0 } },
          {
            id: 'smista',
            type: 'router',
            name: { it: 'Smista', en: 'Route' }[lang],
            config: { first: { it: 'fattur', en: 'invoice' }[lang], second: { it: 'document', en: 'document' }[lang] },
          },
          folderName('fatture', 'Fatture', 'Invoices'),
          folderName('documenti', 'Documenti', 'Documents'),
          folderName('altro', 'Da guardare', 'To check'),
          { id: 'dove', type: 'merge', name: { it: 'Dove', en: 'Where' }[lang], config: { separator: 'space' } },
          { id: 'sposta', type: 'moveFile', name: { it: 'Sposta il file', en: 'Moves the file' }[lang], config: { folder: '' } },
        ],
        connections: [
          link('contenuto.text', 'modello.prompt'),
          link('istruzioni.text', 'modello.instructions'),
          link('modello.text', 'smista.text'),
          link('smista.first', 'fatture.first'),
          link('smista.second', 'documenti.first'),
          link('smista.other', 'altro.first'),
          link('fatture.text', 'dove.texts'),
          link('documenti.text', 'dove.texts'),
          link('altro.text', 'dove.texts'),
          link('file.text', 'sposta.path'),
          link('dove.text', 'sposta.to'),
        ],
      }
    },
  },
  {
    id: 'risposta-email',
    name: { it: 'Risposta a email in bozza', en: 'Email reply as a draft' },
    description: {
      it: 'Automazione su nuova email: un modello scrive una risposta, tu la approvi o la correggi, e Arnia la salva tra le bozze della stessa casella, chiedendo il permesso. Non manda mai niente: la mandi tu.',
      en: 'New email automation: a model writes a reply, you approve or correct it, and Arnia saves it among the drafts of the same mailbox, asking permission. It never sends anything: you send it.',
    },
    modelModules: ['modello'],
    automation: { kind: 'email', config: null, inputs: { messaggio: 'testo', indirizzo: 'rispondi_a', oggetto: 'oggetto', id: 'id' } },
    build: (lang) => ({
      modules: [
        { id: 'messaggio', type: 'input', name: { it: 'Messaggio', en: 'Message' }[lang], config: { question: { it: 'Che cosa dice l’email?', en: 'What does the email say?' }[lang] } },
        { id: 'indirizzo', type: 'input', name: { it: 'Indirizzo', en: 'Address' }[lang], config: { question: { it: 'A chi rispondere?', en: 'Who to reply to?' }[lang] } },
        { id: 'oggetto', type: 'input', name: { it: 'Oggetto', en: 'Subject' }[lang], config: { question: { it: 'Con che oggetto?', en: 'With what subject?' }[lang] } },
        { id: 'id', type: 'input', name: { it: 'Codice del messaggio', en: 'Message ID' }[lang], config: { question: { it: 'Il codice del messaggio, se c’è.', en: 'The message ID, if there is one.' }[lang] } },
        {
          id: 'istruzioni',
          type: 'instructions',
          name: NAMES.instructions[lang],
          config: {
            text: {
              it: 'Scrivi una risposta breve e cortese all’email qui sotto. Non promettere nulla che l’email non chieda. Scrivi solo il testo della risposta, senza oggetto e senza commenti.',
              en: 'Write a short, polite reply to the email below. Do not promise anything the email does not ask for. Write only the text of the reply, with no subject and no comments.',
            }[lang],
          },
        },
        { id: 'modello', type: 'model', name: { it: 'Scrive la risposta', en: 'Writes the reply' }[lang], config: { profile: 'ollama', model: '', temperature: 0.4 } },
        {
          id: 'controllo',
          type: 'approval',
          name: { it: 'Controllo', en: 'Check' }[lang],
          config: { message: { it: 'Va bene questa risposta?', en: 'Is this reply all right?' }[lang], allowEdit: true, notify: true },
        },
        { id: 'bozza', type: 'emailDraft', name: { it: 'Salva la bozza', en: 'Saves the draft' }[lang], config: { subjectPrefix: 'Re: ' } },
        { id: 'scartata', type: 'output', name: { it: 'Risposta scartata', en: 'Discarded reply' }[lang], config: { format: 'plain' } },
      ],
      connections: [
        link('messaggio.text', 'modello.prompt'),
        link('istruzioni.text', 'modello.instructions'),
        link('modello.text', 'controllo.text'),
        link('controllo.approved', 'bozza.text'),
        link('indirizzo.text', 'bozza.to'),
        link('oggetto.text', 'bozza.subject'),
        link('id.text', 'bozza.replyTo'),
        link('controllo.rejected', 'scartata.text'),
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
    ...(r.automation ? { automation: r.automation } : {}),
    project: { format: 'arnia.project', version: 2, id: r.id, template: r.id, name: r.name[lang], description: r.description[lang], ...r.build(lang), permissions },
  }))

function simple(lang: Lang): Template[] {
  return SOURCES.map((s) => ({
    id: s.id,
    name: s.name[lang],
    description: s.description[lang],
    modelModules: ['modello'],
    project: {
      format: 'arnia.project',
      version: 2,
      id: s.id,
      template: s.id,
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
