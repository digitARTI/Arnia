// Contratto dei moduli di Arnia. Vedi docs/contratto-moduli.md.
import { loadProject, type Project, type PortType } from './project'
import { fieldNames, fieldPort } from './variables'
import { NOTEBOOK_DEFAULT, notebookOf, RECALL_DEFAULT, RECALL_MAX } from './memory'

export type Lang = 'it' | 'en'
export type Localized = Record<Lang, string>

export interface PortDef {
  id: string
  label: Localized
  type: PortType
  /** Ingresso che deve essere collegato perché il progetto sia valido. */
  required?: boolean
  /** Ingresso che accetta più collegamenti. */
  multiple?: boolean
}

/**
 * 'folder' è una cartella scelta con la finestra di sistema, mai scritta a mano.
 * 'project' è un altro progetto di Arnia, scelto da file e copiato dentro questo.
 */
export type FieldKind = 'text' | 'multiline' | 'number' | 'boolean' | 'select' | 'folder' | 'project' | 'servers'

export interface FieldDef {
  id: string
  label: Localized
  /** Letto dallo screen reader come descrizione del campo. */
  help: Localized
  kind: FieldKind
  required?: boolean
  /** Obbligatorio solo se almeno uno di questi campi è attivo (vero) o scelto (un testo non vuoto). */
  requiredWhen?: string[]
  /** Obbligatorio a meno che un altro campo abbia uno di questi valori. */
  requiredUnless?: { field: string; values: string[] }
  /** Mostrato solo in modalità avanzata. */
  advanced?: boolean
  /** La scheda delle Proprietà in cui sta, nei moduli a schede. Senza: la principale. */
  tab?: FieldTab
  /** Vero se, con questa configurazione, il campo ha effetto. Senza: sempre. Un campo che non ha effetto non si mostra. */
  shownWhen?: (config: Record<string, unknown>, ctx: FieldContext) => boolean
  options?: { value: string; label: Localized }[]
  /**
   * Per una scelta da elenco le cui voci arrivano dal sistema: servizi disponibili o modelli installati. Per un campo
   * di testo, i suggerimenti: i quaderni della Memoria del progetto (si può sempre scrivere un nome nuovo).
   */
  source?: 'profiles' | 'models' | 'notebooks'
  /** Per una scelta di modelli: il campo che dice il servizio. Se manca, `profile`. */
  profileField?: string
  /** Per una scelta facoltativa: la voce vuota, sempre in elenco, per togliere la scelta. */
  emptyLabel?: Localized
  default?: string | number | boolean
  /**
   * Il valore che il campo ha quando manca nella configurazione (un progetto salvato prima che il campo esistesse).
   * Le Proprietà lo mostrano così, senza scriverlo nel file. Diverso da `default`, che vale per i moduli nuovi.
   */
  missing?: string | number | boolean
}

export type Permission = 'network' | 'files.read' | 'files.write' | 'secrets'
export type Category = 'input' | 'ai' | 'control' | 'tool' | 'output'

export interface ModuleDefinition {
  type: string
  version: number
  category: Category
  label: Localized
  description: Localized
  inputs: PortDef[]
  outputs: PortDef[]
  fields: FieldDef[]
  /** Permessi che il modulo chiede all'agente che lo contiene. */
  permissions: Permission[]
  /** Vero se il modulo agisce fuori dall'app: invia, scrive, cancella, spende. */
  sideEffects: boolean
  /** Vero se i dati possono uscire dal computer. */
  dataMayLeaveDevice: boolean
  /** Per i moduli le cui porte dipendono dalla configurazione: sostituiscono inputs e outputs. */
  ports?(config: Record<string, unknown>): { inputs: PortDef[]; outputs: PortDef[] }
  /** Il nome della scheda principale: c'è solo nei moduli le cui Proprietà si dividono in schede. */
  mainTab?: Localized
  /** Riassunto di una riga della configurazione, per la vista struttura. */
  summarize(config: Record<string, unknown>, lang: Lang): string
}

export type Registry = ReadonlyMap<string, ModuleDefinition>

/** La definizione di un modulo così com'è configurato: con le porte ricavate dalla configurazione, se ne ha. */
export function definitionOf(
  registry: Registry,
  module: { type: string; config: Record<string, unknown> },
): ModuleDefinition | undefined {
  const def = registry.get(module.type)
  return def?.ports ? { ...def, ...def.ports(module.config) } : def
}

/** Il progetto incluso in un modulo Sotto-agente o Per ogni elemento, se c'è ed è leggibile. */
export function embedded(config: Record<string, unknown>): Project | null {
  const loaded = loadProject(config.project)
  return loaded.ok ? loaded.project : null
}

/** Vero se, con questa configurazione, il campo va compilato. */
export function fieldNeeded(field: FieldDef, config: Record<string, unknown>): boolean {
  if (field.required) return true
  if (field.requiredWhen?.some((other) => config[other] === true || (typeof config[other] === 'string' && config[other] !== ''))) return true
  const unless = field.requiredUnless
  return unless !== undefined && !unless.values.includes(String(config[unless.field] ?? ''))
}

/** Le schede delle Proprietà, nell'ordine in cui compaiono. */
export type FieldTab = 'main' | 'tools' | 'costs' | 'failure'

/** Che cosa serve sapere del computer per decidere se un campo ha effetto. */
export interface FieldContext {
  /** Vero se il servizio è su questo computer, falso se è in rete, `undefined` se non si sa: nel dubbio, a vista. */
  localProfile: (id: string) => boolean | undefined
  /**
   * Per le cartelle collegate ai Documenti: vero se la cartella è autorizzata per il progetto su questo computer,
   * `undefined` se non si sa (allora nessun problema). Lo sa il principale.
   */
  folderAuthorized?: (path: string) => boolean | undefined
  /** Vero dove nei percorsi le maiuscole non contano (Mac): per dire se una cartella sta dentro i limiti. */
  ignoreCase?: boolean
}

/** Il contesto di chi non conosce i servizi: ogni campo che dipende da loro resta a vista. */
export const UNKNOWN_CONTEXT: FieldContext = { localProfile: () => undefined }

/** I nomi delle schede. Quello della principale cambia con il modulo (`mainTab`). */
export const FIELD_TABS: { id: FieldTab; label: Localized }[] = [
  { id: 'main', label: { it: 'Impostazioni', en: 'Settings' } },
  { id: 'tools', label: { it: 'Cosa può usare', en: 'What it can use' } },
  { id: 'costs', label: { it: 'Costi e riserva', en: 'Costs and backup' } },
  { id: 'failure', label: { it: 'Se non riesce', en: 'If it fails' } },
]

/** Vero se, con questa configurazione, il campo ha effetto e quindi si mostra. */
export function fieldShown(field: FieldDef, config: Record<string, unknown>, ctx: FieldContext): boolean {
  return field.shownWhen ? field.shownWhen(config, ctx) : true
}

/** I campi da mostrare: quelli che hanno effetto, e gli avanzati solo se richiesti. */
export function visibleFields(
  def: ModuleDefinition,
  config: Record<string, unknown>,
  ctx: FieldContext,
  opts: { advanced: boolean },
): FieldDef[] {
  return def.fields.filter((f) => (opts.advanced || !f.advanced) && fieldShown(f, config, ctx))
}

/** Le schede che hanno almeno uno di questi campi; nessuna per un modulo che non si divide in schede. */
export function tabsOf(def: ModuleDefinition, fields: FieldDef[]): FieldTab[] {
  if (!def.mainTab) return []
  const used = new Set(fields.map((f) => f.tab ?? 'main'))
  return FIELD_TABS.map((t) => t.id).filter((id) => used.has(id))
}

export function compatible(from: PortType, to: PortType): boolean {
  return from === to || from === 'any' || to === 'any'
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const short = (s: string, n = 60): string => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s)

const input: ModuleDefinition = {
  type: 'input',
  version: 1,
  category: 'input',
  label: { it: 'Domanda', en: 'Question' },
  description: {
    it: "Chiede un testo alla persona che avvia l'agente.",
    en: 'Asks the person who starts the agent for a text.',
  },
  inputs: [],
  outputs: [{ id: 'text', label: { it: 'Testo', en: 'Text' }, type: 'text' }],
  fields: [
    {
      id: 'question',
      label: { it: 'Domanda da mostrare', en: 'Question to show' },
      help: {
        it: "La frase che l'agente legge quando chiede il testo.",
        en: 'The sentence the agent reads when it asks for the text.',
      },
      kind: 'text',
      required: true,
    },
  ],
  permissions: [],
  sideEffects: false,
  dataMayLeaveDevice: false,
  summarize: (c) => short(str(c.question)),
}

const instructions: ModuleDefinition = {
  type: 'instructions',
  version: 1,
  category: 'ai',
  label: { it: 'Istruzioni', en: 'Instructions' },
  description: {
    it: 'Il testo che dice al modello come comportarsi.',
    en: 'The text that tells the model how to behave.',
  },
  inputs: [],
  outputs: [{ id: 'text', label: { it: 'Istruzioni', en: 'Instructions' }, type: 'text' }],
  fields: [
    {
      id: 'text',
      label: { it: 'Istruzioni', en: 'Instructions' },
      help: {
        it: 'Scrivi come deve rispondere il modello: ruolo, tono, limiti.',
        en: 'Write how the model must answer: role, tone, limits.',
      },
      kind: 'multiline',
      required: true,
    },
  ],
  permissions: [],
  sideEffects: false,
  dataMayLeaveDevice: false,
  summarize: (c) => short(str(c.text)),
}

const model: ModuleDefinition = {
  type: 'model',
  version: 1,
  category: 'ai',
  label: { it: 'Modello', en: 'Model' },
  description: {
    it: 'Invia la richiesta a un modello AI e ne restituisce la risposta.',
    en: 'Sends the request to an AI model and returns its answer.',
  },
  inputs: [
    { id: 'prompt', label: { it: 'Richiesta', en: 'Request' }, type: 'text', required: true },
    { id: 'instructions', label: { it: 'Istruzioni', en: 'Instructions' }, type: 'text', multiple: true },
  ],
  outputs: [{ id: 'text', label: { it: 'Risposta', en: 'Answer' }, type: 'text' }],
  fields: [
    {
      id: 'profile',
      label: { it: 'Servizio', en: 'Service' },
      help: {
        it: 'Il programma di AI sul computer, oppure il servizio a chiave, da usare.',
        en: 'The AI program on this computer, or the service with a key, to use.',
      },
      kind: 'select',
      source: 'profiles',
      required: true,
    },
    {
      id: 'model',
      label: { it: 'Modello', en: 'Model' },
      help: {
        it: 'Uno dei modelli installati nel servizio scelto.',
        en: 'One of the models installed in the chosen service.',
      },
      kind: 'select',
      source: 'models',
      required: true,
    },
    {
      id: 'temperature',
      label: { it: 'Variabilità delle risposte', en: 'Answer variability' },
      help: {
        it: 'Da 0, risposte più costanti, a 1, risposte più varie.',
        en: 'From 0, steadier answers, to 1, more varied answers.',
      },
      kind: 'number',
      advanced: true,
      default: 0.7,
    },
    {
      id: 'instructionsAs',
      label: { it: 'Come inviare le istruzioni', en: 'How to send the instructions' },
      help: {
        it: 'I modelli piccoli sul computer seguono meglio le istruzioni se sono unite alla richiesta. Automatico sceglie in base al servizio.',
        en: 'Small models on this computer follow instructions better when they are joined to the request. Automatic picks based on the service.',
      },
      kind: 'select',
      advanced: true,
      default: 'auto',
      options: [
        { value: 'auto', label: { it: 'Automatico', en: 'Automatic' } },
        { value: 'system', label: { it: 'Separate dalla richiesta', en: 'Separate from the request' } },
        { value: 'prompt', label: { it: 'Unite alla richiesta', en: 'Joined to the request' } },
      ],
    },
    {
      id: 'priceIn',
      tab: 'costs',
      shownWhen: (c, ctx) => ctx.localProfile(str(c.profile)) !== true,
      label: { it: 'Prezzo del testo inviato, in dollari per milione di token', en: 'Price of the text sent, in dollars per million tokens' },
      help: {
        it: 'Lo trovi nel listino del servizio a chiave e serve a calcolare la spesa. Se lo lasci vuoto, la spesa di questo modulo non viene calcolata. Per un modello sul computer non serve, perché non costa nulla.',
        en: 'You find it in the service’s price list, and it is used to work out the cost. If you leave it empty, this module’s cost is not calculated. A model on this computer does not need it, because it costs nothing.',
      },
      kind: 'number',
      advanced: true,
    },
    {
      id: 'priceOut',
      tab: 'costs',
      shownWhen: (c, ctx) => ctx.localProfile(str(c.profile)) !== true,
      label: { it: 'Prezzo del testo ricevuto, in dollari per milione di token', en: 'Price of the text received, in dollars per million tokens' },
      help: {
        it: 'Di solito è più alto del prezzo del testo inviato. Lo trovi nello stesso listino.',
        en: 'It is usually higher than the price of the text sent. You find it in the same price list.',
      },
      kind: 'number',
      advanced: true,
    },
    {
      id: 'backupProfile',
      tab: 'costs',
      label: { it: 'Servizio di riserva', en: 'Backup service' },
      help: {
        it: 'Se il servizio principale non risponde, anche dopo i tentativi, Arnia passa a questo. Va bene un programma sul computer, che non costa nulla.',
        en: 'If the main service does not answer, even after the retries, Arnia switches to this one. A program on this computer works well, and it costs nothing.',
      },
      kind: 'select',
      source: 'profiles',
      emptyLabel: { it: 'Nessuna riserva', en: 'No backup' },
      advanced: true,
    },
    {
      id: 'backupModel',
      tab: 'costs',
      shownWhen: (c) => str(c.backupProfile) !== '',
      label: { it: 'Modello di riserva', en: 'Backup model' },
      help: {
        it: 'Uno dei modelli installati nel servizio di riserva.',
        en: 'One of the models installed in the backup service.',
      },
      kind: 'select',
      source: 'models',
      profileField: 'backupProfile',
      requiredWhen: ['backupProfile'],
      advanced: true,
    },
    {
      id: 'backupPriceIn',
      tab: 'costs',
      shownWhen: (c, ctx) => str(c.backupProfile) !== '' && ctx.localProfile(str(c.backupProfile)) !== true,
      label: { it: 'Prezzo della riserva per il testo inviato, in dollari per milione di token', en: 'Backup price of the text sent, in dollars per million tokens' },
      help: {
        it: 'Lo trovi nel listino del servizio di riserva e serve a calcolare la spesa quando si passa alla riserva. Se lo lasci vuoto, una riserva in rete non parte quando c’è un limite di spesa. Per una riserva sul computer non serve, perché non costa nulla.',
        en: 'You find it in the backup service’s price list, and it is used to work out the cost after switching to the backup. If you leave it empty, a backup online does not start when there is a spending limit. A backup on this computer does not need it, because it costs nothing.',
      },
      kind: 'number',
      advanced: true,
    },
    {
      id: 'backupPriceOut',
      tab: 'costs',
      shownWhen: (c, ctx) => str(c.backupProfile) !== '' && ctx.localProfile(str(c.backupProfile)) !== true,
      label: { it: 'Prezzo della riserva per il testo ricevuto, in dollari per milione di token', en: 'Backup price of the text received, in dollars per million tokens' },
      help: {
        it: 'Di solito è più alto del prezzo del testo inviato. Lo trovi nello stesso listino della riserva.',
        en: 'It is usually higher than the price of the text sent. You find it in the same price list as the backup.',
      },
      kind: 'number',
      advanced: true,
    },
    {
      id: 'backupOnCap',
      tab: 'costs',
      shownWhen: (c) => str(c.backupProfile) !== '',
      label: { it: 'Usa la riserva anche quando il limite di spesa è raggiunto', en: 'Use the backup also when the spending limit is reached' },
      help: {
        it: 'Invece di fermarsi al limite, continua con la riserva. Ha senso con una riserva sul computer: una riserva in rete senza prezzo non parte mai, se c’è un limite.',
        en: 'Instead of stopping at the limit, it goes on with the backup. It makes sense with a backup on this computer: a backup online with no price never starts when there is a limit.',
      },
      kind: 'boolean',
      advanced: true,
    },
    {
      id: 'fields',
      tab: 'failure',
      label: { it: 'Campi della risposta', en: 'Fields of the answer' },
      help: {
        it: 'Se lo lasci vuoto, il modello risponde con un testo libero. Se scrivi dei nomi separati da virgola, per esempio "categoria, urgenza, riassunto", il modello deve rispondere con quei campi, e ogni campo diventa un’uscita del modulo da collegare ad altri moduli. I nomi non hanno spazi.',
        en: 'If you leave it empty, the model answers with free text. If you write names separated by commas, for example "category, urgency, summary", the model must answer with those fields, and each field becomes an output of the module that you can connect to other modules. Names have no spaces.',
      },
      kind: 'text',
      advanced: true,
    },
  ],
  // Con i campi della risposta, ogni campo è un'uscita in più; l'uscita Risposta porta tutti i campi insieme.
  ports: (config) => ({
    inputs: model.inputs,
    outputs: [...model.outputs, ...fieldNames(config).map((name): PortDef => ({ id: fieldPort(name), label: { it: name, en: name }, type: 'text' }))],
  }),
  permissions: ['network', 'secrets'],
  sideEffects: false,
  dataMayLeaveDevice: true,
  mainTab: { it: 'Modello', en: 'Model' },
  summarize: (c) => [str(c.model), str(c.profile)].filter(Boolean).join(', '),
}

const modelFields = (model: ModuleDefinition): FieldDef[] => model.fields.filter((f) => ['profile', 'model'].includes(f.id))
const advancedModelFields = (model: ModuleDefinition): FieldDef[] =>
  model.fields.filter((f) => ['temperature', 'instructionsAs', 'priceIn', 'priceOut', 'backupProfile', 'backupModel', 'backupPriceIn', 'backupPriceOut', 'backupOnCap'].includes(f.id))

const TOOL_WORDS: Record<string, Localized> = {
  readFiles: { it: 'legge file', en: 'reads files' },
  writeFiles: { it: 'scrive file', en: 'writes files' },
  web: { it: 'legge pagine web', en: 'reads web pages' },
}

const agent: ModuleDefinition = {
  type: 'agent',
  version: 1,
  category: 'ai',
  label: { it: 'Agente', en: 'Agent' },
  description: {
    it: 'Un modello che decide da solo quali strumenti usare per rispondere: leggere e scrivere file in una cartella, leggere pagine web.',
    en: 'A model that decides by itself which tools to use to answer: reading and writing files in a folder, reading web pages.',
  },
  inputs: [
    { id: 'prompt', label: { it: 'Richiesta', en: 'Request' }, type: 'text', required: true },
    { id: 'instructions', label: { it: 'Istruzioni', en: 'Instructions' }, type: 'text', multiple: true },
  ],
  outputs: [{ id: 'text', label: { it: 'Risposta', en: 'Answer' }, type: 'text' }],
  fields: [
    ...modelFields(model),
    {
      id: 'readFiles',
      tab: 'tools',
      label: { it: 'Può leggere i file della cartella di lavoro', en: 'Can read the files of the working folder' },
      help: {
        it: 'Elenca, legge e cerca nei file di testo della cartella scelta qui sotto, e solo di quella.',
        en: 'Lists, reads and searches the text files of the folder chosen below, and only that one.',
      },
      kind: 'boolean',
      default: false,
    },
    {
      id: 'writeFiles',
      tab: 'tools',
      label: { it: 'Può scrivere file nella cartella di lavoro', en: 'Can write files in the working folder' },
      help: {
        it: 'Crea o sostituisce file di testo nella cartella scelta. Prima di ogni scrittura ti chiede il permesso.',
        en: 'Creates or replaces text files in the chosen folder. It asks your permission before each write.',
      },
      kind: 'boolean',
      default: false,
    },
    {
      id: 'folder',
      tab: 'tools',
      shownWhen: (c) => c.readFiles === true || c.writeFiles === true,
      label: { it: 'Cartella di lavoro', en: 'Working folder' },
      help: {
        it: "L'unica cartella che l'agente può toccare. La scegli tu, con la finestra di sistema.",
        en: 'The only folder the agent can touch. You choose it with the system window.',
      },
      kind: 'folder',
      requiredWhen: ['readFiles', 'writeFiles'],
    },
    {
      id: 'web',
      tab: 'tools',
      label: { it: 'Può leggere pagine web', en: 'Can read web pages' },
      help: {
        it: 'Legge il testo di pagine web pubbliche. Gli indirizzi che apre escono dal computer. Non può raggiungere questo computer né la rete locale.',
        en: 'Reads the text of public web pages. The addresses it opens leave this computer. It cannot reach this computer or the local network.',
      },
      kind: 'boolean',
      default: false,
    },
    {
      id: 'sourcesTitle',
      tab: 'tools',
      shownWhen: (c) => c.web === true,
      label: { it: 'Titolo dell’elenco delle pagine lette', en: 'Title of the list of pages read' },
      help: {
        it: 'Se scrivi un titolo, per esempio "Fonti:", Arnia aggiunge in fondo alla risposta gli indirizzi delle pagine web lette davvero. L’elenco lo scrive Arnia, non il modello. Se lo lasci vuoto, non c’è nessun elenco.',
        en: 'If you write a title, for example "Sources:", Arnia adds the addresses of the web pages it really read at the end of the answer. Arnia writes this list, not the model. If you leave it empty, there is no list.',
      },
      kind: 'text',
      advanced: true,
    },
    {
      id: 'servers',
      tab: 'tools',
      label: { it: 'Server MCP', en: 'MCP servers' },
      help: {
        it: "L'agente può usare gli strumenti dei server scelti. I server si aggiungono con il comando Server MCP, nel menu Agente. Lì decidi anche quali strumenti chiedono il permesso.",
        en: 'The agent can use the tools of the chosen servers. Add servers with the MCP servers command, in the Agent menu. There you also decide which tools ask for permission.',
      },
      kind: 'servers',
    },
    {
      id: 'confirmWrites',
      tab: 'tools',
      shownWhen: (c) => c.writeFiles === true,
      label: { it: 'Scrittura dei file', en: 'Writing files' },
      help: {
        it: 'Se chiederti il permesso prima di ogni scrittura.',
        en: 'Whether to ask you before each write.',
      },
      kind: 'select',
      advanced: true,
      default: 'ask',
      options: [
        { value: 'ask', label: { it: 'Chiedi ogni volta', en: 'Ask every time' } },
        { value: 'always', label: { it: 'Scrivi senza chiedere', en: 'Write without asking' } },
      ],
    },
    {
      id: 'maxTurns',
      tab: 'failure',
      label: { it: 'Numero massimo di giri', en: 'Maximum number of turns' },
      help: {
        it: "Quante volte l'agente può interrogare il modello prima di fermarsi.",
        en: 'How many times the agent can query the model before stopping.',
      },
      kind: 'number',
      advanced: true,
      default: 8,
    },
    ...advancedModelFields(model),
  ],
  permissions: ['network', 'secrets', 'files.read', 'files.write'],
  sideEffects: true,
  dataMayLeaveDevice: true,
  mainTab: { it: 'Modello', en: 'Model' },
  summarize: (c, lang) =>
    [
      str(c.model),
      ...Object.keys(TOOL_WORDS)
        .filter((key) => c[key] === true)
        .map((key) => TOOL_WORDS[key][lang]),
    ]
      .filter(Boolean)
      .join(', '),
}

const knowledge: ModuleDefinition = {
  type: 'knowledge',
  version: 1,
  category: 'tool',
  label: { it: 'Conoscenza', en: 'Knowledge' },
  description: {
    it: 'Cerca nei documenti del progetto, o in quelli di una cartella, i brani che riguardano la domanda, e li passa a un Modello o a un Agente, di solito come istruzioni. Con i documenti del progetto legge anche PDF, Word e scansioni. Tutto resta su questo computer.',
    en: 'Finds the passages about the question in the documents of the project, or of a folder, and passes them to a Model or an Agent, usually as instructions. With the project documents it also reads PDF, Word and scans. Everything stays on this computer.',
  },
  inputs: [{ id: 'query', label: { it: 'Domanda', en: 'Question' }, type: 'text', required: true }],
  outputs: [{ id: 'text', label: { it: 'Brani', en: 'Passages' }, type: 'text' }],
  fields: [
    {
      id: 'source',
      label: { it: 'Dove cercare', en: 'Where to look' },
      help: {
        it: 'I documenti del progetto sono quelli della sezione Documenti: file caricati e cartelle collegate, anche PDF, Word e scansioni. Una cartella si legge a ogni esecuzione, solo i file di testo.',
        en: 'The project documents are those of the Documents section: uploaded files and linked folders, including PDF, Word and scans. A folder is read at every run, text files only.',
      },
      kind: 'select',
      // Un modulo nuovo cerca nei documenti del progetto; uno salvato senza questo campo, in una cartella (come prima).
      default: 'project',
      missing: 'folder',
      options: [
        { value: 'project', label: { it: 'I documenti del progetto', en: 'The project documents' } },
        { value: 'folder', label: { it: 'Una cartella', en: 'A folder' } },
      ],
    },
    {
      id: 'folder',
      label: { it: 'Cartella dei documenti', en: 'Folder of the documents' },
      help: {
        it: 'La cartella da cui leggere, comprese le sue sottocartelle. La scegli con la finestra di sistema. Conta solo il testo: file di testo, Markdown, CSV, pagine HTML. I file più grandi di 1 MB vengono saltati.',
        en: 'The folder to read from, including its subfolders. You choose it with the system window. Only text counts: text files, Markdown, CSV, HTML pages. Files larger than 1 MB are skipped.',
      },
      kind: 'folder',
      requiredUnless: { field: 'source', values: ['project'] },
      shownWhen: (c) => c.source !== 'project',
    },
    {
      id: 'mode',
      label: { it: 'Che cosa passare', en: 'What to pass on' },
      help: {
        it: 'Con pochi documenti brevi conviene passarli tutti. Con molti, solo i brani che riguardano la domanda.',
        en: 'With a few short documents, pass them all. With many, pass only the passages about the question.',
      },
      kind: 'select',
      default: 'search',
      options: [
        { value: 'search', label: { it: 'Solo i brani che riguardano la domanda', en: 'Only the passages about the question' } },
        { value: 'all', label: { it: 'Tutti i documenti, finché ci stanno', en: 'All the documents, as long as they fit' } },
      ],
    },
    {
      id: 'maxChars',
      label: { it: 'Quanto testo passare al massimo, in caratteri', en: 'How much text to pass at most, in characters' },
      help: {
        it: 'I modelli piccoli sul computer reggono poco testo: 6000 caratteri sono circa due pagine. Se il testo utile è di più, il Registro lo dice.',
        en: 'Small models on this computer can handle only a little text: 6000 characters is about two pages. If there is more useful text, the Log says so.',
      },
      kind: 'number',
      advanced: true,
      default: 6000,
    },
  ],
  permissions: ['files.read'],
  sideEffects: false,
  dataMayLeaveDevice: false,
  mainTab: { it: 'Impostazioni', en: 'Settings' },
  summarize: (c, lang) => (c.source === 'project' ? { it: 'documenti del progetto', en: 'project documents' }[lang] : short(str(c.folder))),
}

// La memoria: due moduli che condividono il quaderno per nome. Uno solo con ingresso e uscita farebbe un giro chiuso
// (i ricordi vanno al modello, la risposta torna a salvarsi), che il motore rifiuta.
const notebookField: FieldDef = {
  id: 'notebook',
  label: { it: 'Quaderno', en: 'Notebook' },
  help: {
    it: 'Il nome del quaderno dei ricordi. Ricordi e Salva nella memoria con lo stesso nome usano gli stessi ricordi. Maiuscole e spazi ai lati non contano.',
    en: 'The name of the notebook of memories. Memories and Save to memory with the same name use the same memories. Capitals and spaces at the ends do not count.',
  },
  kind: 'text',
  source: 'notebooks',
  default: NOTEBOOK_DEFAULT,
}

const notebookSummary = (c: Record<string, unknown>): string => short(notebookOf(c) ?? str(c.notebook))

const memoryRecall: ModuleDefinition = {
  type: 'memoryRecall',
  version: 1,
  category: 'tool',
  label: { it: 'Ricordi', en: 'Memories' },
  description: {
    it: 'Richiama dal quaderno i ricordi delle esecuzioni passate che riguardano la domanda, e li passa a un Modello o a un Agente, di solito come istruzioni. Senza domanda, i più recenti. Tutto resta su questo computer.',
    en: 'Recalls from the notebook the memories of past runs about the question, and passes them to a Model or an Agent, usually as instructions. Without a question, the most recent ones. Everything stays on this computer.',
  },
  inputs: [{ id: 'query', label: { it: 'Domanda', en: 'Question' }, type: 'text' }],
  outputs: [{ id: 'text', label: { it: 'Ricordi', en: 'Memories' }, type: 'text' }],
  fields: [
    notebookField,
    {
      id: 'count',
      label: { it: 'Quanti ricordi', en: 'How many memories' },
      help: { it: `Da 1 a ${RECALL_MAX}: i più pertinenti alla domanda.`, en: `From 1 to ${RECALL_MAX}: the ones most relevant to the question.` },
      kind: 'number',
      default: RECALL_DEFAULT,
    },
    {
      id: 'includeTests',
      label: { it: 'Includi i ricordi di prova', en: 'Include test memories' },
      help: {
        it: "Vale fuori dalle prove, per esempio in un'automazione: richiama anche i ricordi salvati eseguendo dall'editor o dai Casi di prova. Nelle prove si vedono sempre.",
        en: 'Applies outside tests, for example in an automation: it also recalls the memories saved by runs from the editor or from Test cases. In tests they are always seen.',
      },
      kind: 'boolean',
      default: false,
    },
  ],
  permissions: [],
  sideEffects: false,
  dataMayLeaveDevice: false,
  summarize: (c) => notebookSummary(c),
}

const memorySave: ModuleDefinition = {
  type: 'memorySave',
  version: 1,
  category: 'tool',
  label: { it: 'Salva nella memoria', en: 'Save to memory' },
  description: {
    it: 'Salva il testo che riceve come ricordo nel quaderno, subito: le esecuzioni dopo lo potranno richiamare con il modulo Ricordi. Tutto resta su questo computer.',
    en: 'Saves the text it receives as a memory in the notebook, right away: later runs can recall it with the Memories module. Everything stays on this computer.',
  },
  inputs: [{ id: 'text', label: { it: 'Da ricordare', en: 'To remember' }, type: 'text', required: true }],
  outputs: [],
  fields: [notebookField],
  permissions: [],
  sideEffects: false,
  dataMayLeaveDevice: false,
  summarize: (c) => notebookSummary(c),
}

const output: ModuleDefinition = {
  type: 'output',
  version: 1,
  category: 'output',
  label: { it: 'Risposta', en: 'Answer' },
  description: {
    it: "Mostra il risultato alla persona che ha avviato l'agente.",
    en: 'Shows the result to the person who started the agent.',
  },
  inputs: [{ id: 'text', label: { it: 'Testo', en: 'Text' }, type: 'text', required: true }],
  outputs: [],
  fields: [
    {
      id: 'format',
      label: { it: 'Formato', en: 'Format' },
      help: { it: 'Come presentare il testo.', en: 'How to present the text.' },
      kind: 'select',
      advanced: true,
      default: 'plain',
      options: [
        { value: 'plain', label: { it: 'Testo semplice', en: 'Plain text' } },
        { value: 'markdown', label: { it: 'Testo formattato', en: 'Formatted text' } },
      ],
    },
  ],
  permissions: [],
  sideEffects: false,
  dataMayLeaveDevice: false,
  summarize: () => '',
}

const textIn: PortDef = { id: 'text', label: { it: 'Testo', en: 'Text' }, type: 'text', required: true }
// I moduli con un effetto preciso (voce 3.15, template di automazione). Non scelgono nulla da soli: ricevono
// gli argomenti dai collegamenti, li controllano e chiedono un solo strumento, che passa dal cancello del processo
// principale e chiede sempre il permesso. Così un template fa solo ciò che dice.

const saveFile: ModuleDefinition = {
  type: 'saveFile',
  version: 1,
  category: 'output',
  label: { it: 'Salva in un file', en: 'Save to a file' },
  description: {
    it: 'Salva il testo che riceve in un file di testo della cartella scelta. Prima ti chiede il permesso. Se il file c’è già, lo sostituisce.',
    en: 'Saves the text it receives in a text file of the chosen folder. It asks your permission first. If the file is already there, it replaces it.',
  },
  inputs: [
    { id: 'text', label: { it: 'Testo', en: 'Text' }, type: 'text', required: true },
    { id: 'name', label: { it: 'Nome del file', en: 'File name' }, type: 'text' },
  ],
  outputs: [{ id: 'text', label: { it: 'File salvato', en: 'Saved file' }, type: 'text' }],
  fields: [
    {
      id: 'folder',
      label: { it: 'Cartella', en: 'Folder' },
      help: {
        it: 'Dove salvare il file. La scegli con la finestra di sistema.',
        en: 'Where to save the file. You choose it with the system window.',
      },
      kind: 'folder',
      required: true,
    },
    {
      id: 'fileName',
      label: { it: 'Nome del file', en: 'File name' },
      help: {
        it: 'Per esempio note.md. Vale se all’ingresso Nome del file non arriva nulla. Solo un nome, senza cartelle.',
        en: 'For example notes.md. Used when nothing arrives at the File name input. Just a name, with no folders.',
      },
      kind: 'text',
      default: 'risultato.md',
    },
  ],
  permissions: ['files.write'],
  sideEffects: true,
  dataMayLeaveDevice: false,
  summarize: (c) => short(str(c.fileName)),
}

const moveFile: ModuleDefinition = {
  type: 'moveFile',
  version: 1,
  category: 'output',
  label: { it: 'Sposta file', en: 'Move file' },
  description: {
    it: 'Sposta un file della cartella scelta in una sua sottocartella, e la crea se manca. Prima ti chiede il permesso. Non sostituisce mai un file che c’è già.',
    en: 'Moves a file of the chosen folder into one of its subfolders, and creates it if it is missing. It asks your permission first. It never replaces a file that is already there.',
  },
  inputs: [
    { id: 'path', label: { it: 'File da spostare', en: 'File to move' }, type: 'text', required: true },
    { id: 'to', label: { it: 'Sottocartella', en: 'Subfolder' }, type: 'text', required: true },
  ],
  outputs: [{ id: 'text', label: { it: 'Nuovo percorso', en: 'New path' }, type: 'text' }],
  fields: [
    {
      id: 'folder',
      label: { it: 'Cartella', en: 'Folder' },
      help: {
        it: 'La cartella dei file da spostare: il file deve stare qui dentro, e la sottocartella pure. La scegli con la finestra di sistema.',
        en: 'The folder of the files to move: the file must be inside it, and so must the subfolder. You choose it with the system window.',
      },
      kind: 'folder',
      required: true,
    },
  ],
  permissions: ['files.read', 'files.write'],
  sideEffects: true,
  dataMayLeaveDevice: false,
  summarize: () => '',
}

const emailDraft: ModuleDefinition = {
  type: 'emailDraft',
  version: 1,
  category: 'output',
  label: { it: 'Salva bozza email', en: 'Save email draft' },
  description: {
    it: 'Salva una bozza di risposta nella cartella Bozze della casella che ha ricevuto l’email. Non la invia: la mandi tu. Prima ti chiede il permesso. Funziona nelle automazioni su nuova email.',
    en: 'Saves a draft reply in the Drafts folder of the mailbox that received the email. It does not send it: you do. It asks your permission first. It works in automations on a new email.',
  },
  inputs: [
    { id: 'to', label: { it: 'Destinatario', en: 'Recipient' }, type: 'text', required: true },
    { id: 'subject', label: { it: 'Oggetto', en: 'Subject' }, type: 'text' },
    { id: 'text', label: { it: 'Testo', en: 'Text' }, type: 'text', required: true },
    { id: 'replyTo', label: { it: 'In risposta al messaggio', en: 'In reply to the message' }, type: 'text' },
  ],
  outputs: [{ id: 'text', label: { it: 'Esito', en: 'Result' }, type: 'text' }],
  fields: [
    {
      id: 'subjectPrefix',
      label: { it: 'Prima dell’oggetto', en: 'Before the subject' },
      help: {
        it: 'Si aggiunge all’oggetto, se non c’è già. Di solito Re: per una risposta.',
        en: 'It is added to the subject, if it is not there already. Usually Re: for a reply.',
      },
      kind: 'text',
      advanced: true,
      default: 'Re: ',
    },
  ],
  permissions: ['network', 'secrets'],
  sideEffects: true,
  dataMayLeaveDevice: true,
  summarize: () => '',
}

const noEffects: Pick<ModuleDefinition, 'permissions' | 'sideEffects' | 'dataMayLeaveDevice'> = {
  permissions: [],
  sideEffects: false,
  dataMayLeaveDevice: false,
}

/** Le parole di un campo "parola, altra parola": minuscole, senza spazi attorno. */
export function words(value: unknown): string[] {
  return str(value)
    .split(',')
    .map((word) => word.trim().toLowerCase())
    .filter(Boolean)
}

const TESTS: { value: string; label: Localized }[] = [
  { value: 'contains', label: { it: 'contiene', en: 'contains' } },
  { value: 'notContains', label: { it: 'non contiene', en: 'does not contain' } },
  { value: 'equals', label: { it: 'è uguale a', en: 'is equal to' } },
  { value: 'startsWith', label: { it: 'comincia con', en: 'starts with' } },
  { value: 'empty', label: { it: 'è vuoto', en: 'is empty' } },
  { value: 'notEmpty', label: { it: 'non è vuoto', en: 'is not empty' } },
]

/** Il risultato della prova di un modulo Condizione. Maiuscole e spazi attorno non contano. */
export function conditionHolds(config: Record<string, unknown>, text: string): boolean {
  const subject = text.trim().toLowerCase()
  const list = words(config.value)
  switch (config.test) {
    case 'notContains':
      return !list.some((word) => subject.includes(word))
    case 'equals':
      return list.some((word) => subject === word)
    case 'startsWith':
      return list.some((word) => subject.startsWith(word))
    case 'empty':
      return subject === ''
    case 'notEmpty':
      return subject !== ''
    default:
      return list.some((word) => subject.includes(word))
  }
}

const condition: ModuleDefinition = {
  type: 'condition',
  version: 1,
  category: 'control',
  label: { it: 'Condizione', en: 'Condition' },
  description: {
    it: 'Guarda il testo che riceve e lo manda su una di due strade: Sì oppure No. I moduli sulla strada non scelta non vengono eseguiti.',
    en: 'Looks at the text it receives and sends it down one of two paths: Yes or No. The modules on the path not chosen are not run.',
  },
  inputs: [textIn],
  outputs: [
    { id: 'yes', label: { it: 'Sì', en: 'Yes' }, type: 'text' },
    { id: 'no', label: { it: 'No', en: 'No' }, type: 'text' },
  ],
  fields: [
    {
      id: 'test',
      label: { it: 'Il testo', en: 'The text' },
      help: { it: 'Che cosa controllare nel testo ricevuto.', en: 'What to check in the text received.' },
      kind: 'select',
      required: true,
      default: 'contains',
      options: TESTS,
    },
    {
      id: 'value',
      shownWhen: (c) => !['empty', 'notEmpty'].includes(str(c.test)),
      label: { it: 'Parole', en: 'Words' },
      help: {
        it: 'Una parola o una frase. Più alternative si separano con una virgola: ne basta una. Le maiuscole non contano.',
        en: 'A word or a phrase. Separate alternatives with a comma: one is enough. Case is ignored.',
      },
      kind: 'text',
      requiredUnless: { field: 'test', values: ['empty', 'notEmpty'] },
    },
  ],
  ...noEffects,
  summarize: (c, lang) => {
    const test = TESTS.find((x) => x.value === c.test)?.label[lang] ?? ''
    return [test, c.test === 'empty' || c.test === 'notEmpty' ? '' : short(str(c.value), 40)].filter(Boolean).join(' ')
  },
}

/** L'uscita scelta da un modulo Smista per questo testo. */
export function routeOf(config: Record<string, unknown>, text: string): 'first' | 'second' | 'other' {
  const subject = text.toLowerCase()
  if (words(config.first).some((word) => subject.includes(word))) return 'first'
  if (words(config.second).some((word) => subject.includes(word))) return 'second'
  return 'other'
}

const router: ModuleDefinition = {
  type: 'router',
  version: 1,
  category: 'control',
  label: { it: 'Smista', en: 'Route' },
  description: {
    it: 'Manda il testo su una di tre strade secondo le parole che contiene. Utile dopo un modello a cui hai chiesto di rispondere con una categoria.',
    en: 'Sends the text down one of three paths according to the words it contains. Useful after a model you asked to answer with a category.',
  },
  inputs: [textIn],
  outputs: [
    { id: 'first', label: { it: '1', en: '1' }, type: 'text' },
    { id: 'second', label: { it: '2', en: '2' }, type: 'text' },
    { id: 'other', label: { it: 'Altrimenti', en: 'Otherwise' }, type: 'text' },
  ],
  fields: [
    {
      id: 'first',
      label: { it: 'Parole della strada 1', en: 'Words of path 1' },
      help: {
        it: 'Se il testo contiene una di queste parole va sulla strada 1. Più parole si separano con una virgola.',
        en: 'If the text contains one of these words it takes path 1. Separate several words with a comma.',
      },
      kind: 'text',
      required: true,
    },
    {
      id: 'second',
      label: { it: 'Parole della strada 2', en: 'Words of path 2' },
      help: {
        it: 'Contano solo se il testo non va sulla strada 1. Lascia vuoto se ti bastano due strade, la 1 e Altrimenti.',
        en: 'Checked only if the text does not take path 1. Leave it empty if two paths are enough, path 1 and Otherwise.',
      },
      kind: 'text',
    },
  ],
  ...noEffects,
  summarize: (c) => [short(str(c.first), 30), short(str(c.second), 30)].filter(Boolean).join(' / '),
}

export const SEPARATORS: Record<string, string> = { paragraph: '\n\n', line: '\n', space: ' ' }

const merge: ModuleDefinition = {
  type: 'merge',
  version: 1,
  category: 'control',
  label: { it: 'Unisci', en: 'Merge' },
  description: {
    it: 'Riceve testi da più moduli e li unisce in uno solo. Riunisce anche le strade di una Condizione: passa ciò che arriva dalla strada scelta.',
    en: 'Receives texts from several modules and joins them into one. It also rejoins the paths of a Condition: it passes on what arrives from the chosen path.',
  },
  inputs: [{ id: 'texts', label: { it: 'Testi', en: 'Texts' }, type: 'text', required: true, multiple: true }],
  outputs: [{ id: 'text', label: { it: 'Testo unito', en: 'Joined text' }, type: 'text' }],
  fields: [
    {
      id: 'separator',
      label: { it: 'Tra un testo e l’altro', en: 'Between one text and the next' },
      help: { it: 'Che cosa mettere tra i testi uniti.', en: 'What to put between the joined texts.' },
      kind: 'select',
      default: 'paragraph',
      options: [
        { value: 'paragraph', label: { it: 'Una riga vuota', en: 'An empty line' } },
        { value: 'line', label: { it: 'A capo', en: 'A new line' } },
        { value: 'space', label: { it: 'Uno spazio', en: 'A space' } },
      ],
    },
  ],
  ...noEffects,
  summarize: () => '',
}

const transform: ModuleDefinition = {
  type: 'transform',
  version: 1,
  category: 'control',
  label: { it: 'Trasforma', en: 'Transform' },
  description: {
    it: 'Compone un testo nuovo dai testi che riceve, senza usare un modello. Nel testo, {{primo}}, {{secondo}} e {{terzo}} sono i testi ricevuti.',
    en: 'Composes a new text from the texts it receives, without using a model. In the text, {{first}}, {{second}} and {{third}} are the texts received.',
  },
  inputs: [
    { id: 'first', label: { it: 'Primo testo', en: 'First text' }, type: 'text', required: true },
    { id: 'second', label: { it: 'Secondo testo', en: 'Second text' }, type: 'text' },
    { id: 'third', label: { it: 'Terzo testo', en: 'Third text' }, type: 'text' },
  ],
  outputs: [{ id: 'text', label: { it: 'Testo composto', en: 'Composed text' }, type: 'text' }],
  fields: [
    {
      id: 'template',
      label: { it: 'Testo da comporre', en: 'Text to compose' },
      help: {
        it: 'Scrivi il testo e metti {{primo}}, {{secondo}} o {{terzo}} dove vanno i testi ricevuti. Per un solo campo della risposta a campi di un Modello scrivi {{primo.nomedelcampo}}. Valgono anche le variabili del progetto, come {{nome}}.',
        en: 'Write the text and put {{first}}, {{second}} or {{third}} where the texts received go. For a single field of a Model’s answer with fields write {{first.fieldname}}. Project variables, such as {{name}}, work too.',
      },
      kind: 'multiline',
      required: true,
    },
  ],
  ...noEffects,
  summarize: (c) => short(str(c.template)),
}

const approval: ModuleDefinition = {
  type: 'approval',
  version: 1,
  category: 'control',
  label: { it: 'Approvazione umana', en: 'Human approval' },
  description: {
    it: 'Ferma il progetto e mostra il testo a una persona, che può approvarlo, correggerlo o rifiutarlo. Il testo prosegue sulla strada "Approvato" oppure "Rifiutato".',
    en: 'Pauses the project and shows the text to a person, who can approve it, correct it or reject it. The text goes on down the "Approved" or the "Rejected" path.',
  },
  inputs: [textIn],
  outputs: [
    { id: 'approved', label: { it: 'Approvato', en: 'Approved' }, type: 'text' },
    { id: 'rejected', label: { it: 'Rifiutato', en: 'Rejected' }, type: 'text' },
  ],
  fields: [
    {
      id: 'message',
      label: { it: 'Che cosa chiedere', en: 'What to ask' },
      help: {
        it: 'La frase mostrata sopra il testo da controllare. Se la lasci vuota, Arnia chiede soltanto di controllare il testo.',
        en: 'The sentence shown above the text to check. If you leave it empty, Arnia just asks to check the text.',
      },
      kind: 'text',
    },
    {
      id: 'allowEdit',
      label: { it: 'Si può correggere il testo prima di approvarlo', en: 'The text can be corrected before approving it' },
      help: {
        it: 'Se è attivo, sulla strada "Approvato" prosegue il testo con le correzioni.',
        en: 'If on, the corrected text goes on down the "Approved" path.',
      },
      kind: 'boolean',
      default: true,
    },
    {
      id: 'notify',
      label: { it: 'Avvisa con una notifica di sistema', en: 'Alert with a system notification' },
      help: {
        it: 'Se la finestra di Arnia non è in primo piano, una notifica ti avvisa che il progetto ti aspetta.',
        en: 'If the Arnia window is not in front, a notification says the project is waiting for you.',
      },
      kind: 'boolean',
      advanced: true,
      default: true,
    },
  ],
  ...noEffects,
  summarize: (c) => short(str(c.message)),
}

const projectField: FieldDef = {
  id: 'project',
  label: { it: 'Progetto incluso', en: 'Included project' },
  help: {
    it: 'Un altro progetto di Arnia, scelto da file. Ne viene inclusa una copia: se poi cambi il file, sceglilo di nuovo.',
    en: 'Another Arnia project, chosen from a file. A copy is included: if you later change the file, choose it again.',
  },
  kind: 'project',
  required: true,
}
const subEffects: Pick<ModuleDefinition, 'permissions' | 'sideEffects' | 'dataMayLeaveDevice'> = {
  permissions: ['network', 'secrets', 'files.read', 'files.write'],
  sideEffects: true,
  dataMayLeaveDevice: true,
}
const subName = (c: Record<string, unknown>): string => embedded(c)?.name ?? ''

const subagent: ModuleDefinition = {
  type: 'subagent',
  version: 1,
  category: 'control',
  label: { it: 'Sotto-agente', en: 'Sub-agent' },
  description: {
    it: 'Usa un altro progetto come se fosse un solo modulo. Riceve ciò che chiedono i suoi moduli Domanda e consegna ciò che arriva ai suoi moduli Risposta.',
    en: 'Uses another project as if it were a single module. It receives what its Question modules ask for and passes on what reaches its Answer modules.',
  },
  inputs: [],
  outputs: [],
  ports: (config) => {
    const sub = embedded(config)
    const port = (m: { id: string; name: string }): PortDef => ({ id: m.id, label: { it: m.name, en: m.name }, type: 'text' })
    return {
      inputs: (sub?.modules ?? []).filter((m) => m.type === 'input').map((m) => ({ ...port(m), required: true })),
      outputs: (sub?.modules ?? []).filter((m) => m.type === 'output').map(port),
    }
  },
  fields: [projectField],
  ...subEffects,
  summarize: subName,
}

export const SPLITS: Record<string, RegExp> = { line: /\r?\n/, paragraph: /\r?\n\s*\r?\n/, comma: /,/, semicolon: /;/ }

/** Gli elementi di un elenco scritto come testo, senza spazi attorno e senza elementi vuoti. */
export function itemsOf(config: Record<string, unknown>, text: string): string[] {
  return text
    .split(SPLITS[str(config.split)] ?? SPLITS.line)
    .map((item) => item.trim())
    .filter(Boolean)
}

const loop: ModuleDefinition = {
  type: 'loop',
  version: 1,
  category: 'control',
  label: { it: 'Per ogni elemento', en: 'For each item' },
  description: {
    it: 'Riceve un elenco ed esegue il progetto incluso una volta per ogni elemento, uno dopo l’altro oppure insieme. Restituisce i risultati nello stesso ordine.',
    en: 'Receives a list and runs the included project once for each item, one after the other or together. It returns the results in the same order.',
  },
  inputs: [{ id: 'text', label: { it: 'Elenco', en: 'List' }, type: 'text', required: true }],
  outputs: [{ id: 'text', label: { it: 'Risultati', en: 'Results' }, type: 'text' }],
  fields: [
    {
      ...projectField,
      help: {
        it: 'Il progetto da eseguire per ogni elemento: deve avere un solo modulo Domanda, che riceve l’elemento, e almeno un modulo Risposta. Ne viene inclusa una copia.',
        en: 'The project to run for each item: it must have a single Question module, which receives the item, and at least one Answer module. A copy is included.',
      },
    },
    {
      id: 'split',
      label: { it: 'Gli elementi sono separati da', en: 'The items are separated by' },
      help: { it: 'Come riconoscere gli elementi nel testo ricevuto.', en: 'How to recognize the items in the received text.' },
      kind: 'select',
      default: 'line',
      options: [
        { value: 'line', label: { it: 'A capo', en: 'A new line' } },
        { value: 'paragraph', label: { it: 'Una riga vuota', en: 'An empty line' } },
        { value: 'comma', label: { it: 'Una virgola', en: 'A comma' } },
        { value: 'semicolon', label: { it: 'Un punto e virgola', en: 'A semicolon' } },
      ],
    },
    {
      id: 'parallel',
      label: { it: 'Esegui insieme, non uno dopo l’altro', en: 'Run together, not one after the other' },
      help: {
        it: 'Fino a tre elementi alla volta. Conviene con i servizi a chiave. Con un modello sul computer di solito non accelera.',
        en: 'Up to three items at a time. Worth it with services that use a key. With a model on this computer it usually does not speed things up.',
      },
      kind: 'boolean',
      default: false,
    },
    {
      id: 'maxItems',
      label: { it: 'Numero massimo di elementi', en: 'Maximum number of items' },
      help: {
        it: 'Se l’elenco ne ha di più, l’esecuzione si ferma prima di cominciare.',
        en: 'If the list has more, the run stops before starting.',
      },
      kind: 'number',
      advanced: true,
      default: 20,
    },
  ],
  ...subEffects,
  mainTab: { it: 'Impostazioni', en: 'Settings' },
  summarize: subName,
}

/** L'uscita in più dei moduli che proseguono anche quando non riescono. */
export const ERROR_PORT: PortDef = { id: 'error', label: { it: 'Non riesce', en: 'Fails' }, type: 'text' }

const errorFields: FieldDef[] = [
  {
    id: 'retries',
    tab: 'failure',
    label: { it: 'Quante volte riprovare se non riesce', en: 'How many times to retry if it fails' },
    help: {
      it: 'Da 0 a 5. Riprova solo dopo errori che possono passare da soli, come un servizio che non risponde o è troppo occupato. Tra un tentativo e l’altro aspetta qualche secondo.',
      en: 'From 0 to 5. It retries only after errors that may pass by themselves, such as a service that does not answer or is too busy. It waits a few seconds between attempts.',
    },
    kind: 'number',
    advanced: true,
    default: 0,
  },
  {
    id: 'onError',
    tab: 'failure',
    label: { it: 'Se alla fine non riesce', en: 'If in the end it fails' },
    help: {
      it: 'Con la strada Non riesce il modulo consegna anche su una strada in più ciò che aveva ricevuto: collegala a un altro modulo, per esempio un secondo Modello.',
      en: 'With the Fails path the module also passes what it had received down one more path: connect it to another module, for example a second Model.',
    },
    kind: 'select',
    advanced: true,
    default: 'stop',
    options: [
      { value: 'stop', label: { it: 'Ferma l’esecuzione e spiega', en: 'Stop the run and explain' } },
      { value: 'fallback', label: { it: 'Prosegui sulla strada Non riesce', en: 'Go on down the Fails path' } },
    ],
  },
]

/** I tipi di modulo che possono non riuscire per cause esterne: per loro si sceglie che cosa fare. */
export const FALLIBLE: ReadonlySet<string> = new Set(['model', 'agent', 'knowledge', 'subagent', 'loop'])

/** La riserva di un Modello o di un Agente: servizio e modello, se tutti e due sono scelti. */
export function backupOf(config: Record<string, unknown>): { profile: string; model: string; onCap: boolean } | null {
  const profile = typeof config.backupProfile === 'string' ? config.backupProfile : ''
  const model = typeof config.backupModel === 'string' ? config.backupModel : ''
  return profile && model ? { profile, model, onCap: config.backupOnCap === true } : null
}

/** Un prezzo scritto nel modulo, in dollari per milione di token: un numero finito e non negativo, altrimenti nessuno. */
export function priceOf(config: Record<string, unknown>, key: string): number | undefined {
  const value = config[key]
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

/**
 * I prezzi del servizio che un Modello o un Agente usa: quelli del principale, oppure quelli della riserva
 * (`backupPriceIn`, `backupPriceOut`). Senza nessuno dei due la spesa di quel servizio non si conosce.
 */
export function pricesOf(config: Record<string, unknown>, backup = false): { priceIn?: number; priceOut?: number } {
  const [inKey, outKey] = backup ? ['backupPriceIn', 'backupPriceOut'] : ['priceIn', 'priceOut']
  return { priceIn: priceOf(config, inKey), priceOut: priceOf(config, outKey) }
}

/** Vero se almeno uno dei due prezzi è scritto: la spesa si può contare. */
export const priced = (prices: { priceIn?: number; priceOut?: number }): boolean => prices.priceIn !== undefined || prices.priceOut !== undefined

/** Che cosa fare se il modulo non riesce, come scritto nella sua configurazione. */
export function errorPolicy(config: Record<string, unknown>): { retries: number; fallback: boolean } {
  const retries = typeof config.retries === 'number' && Number.isFinite(config.retries) ? Math.round(config.retries) : 0
  return { retries: Math.max(0, Math.min(5, retries)), fallback: config.onError === 'fallback' }
}

const fallible = (def: ModuleDefinition): ModuleDefinition => ({
  ...def,
  fields: [...def.fields, ...errorFields],
  ports: (config) => {
    const base = def.ports?.(config) ?? { inputs: def.inputs, outputs: def.outputs }
    return errorPolicy(config).fallback ? { inputs: base.inputs, outputs: [...base.outputs, ERROR_PORT] } : base
  },
})

export const builtinModules: Registry = new Map(
  [input, instructions, model, agent, knowledge, memoryRecall, memorySave, condition, router, merge, transform, approval, subagent, loop, output, saveFile, moveFile, emailDraft].map((d) => [
    d.type,
    FALLIBLE.has(d.type) ? fallible(d) : d,
  ]),
)
