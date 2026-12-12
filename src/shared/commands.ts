// Tabella unica dei comandi: nome, scorciatoia e ambito. La usano l'interfaccia,
// la tavolozza dei comandi e i menu nativi, così restano sempre allineati.
import type { Lang, Localized } from './modules'

export interface CommandInfo {
  label: Localized
  /** "Mod" è Ctrl su Windows e Cmd su Mac. La prima è quella mostrata. */
  keys: string[]
  /**
   * Le combinazioni su Mac, se diverse: lì Cmd+F5 accende VoiceOver e i tasti
   * funzione chiedono Fn, quindi la prima proposta usa Cmd.
   */
  macKeys?: string[]
  /** 'structure': vale solo con il focus nella vista struttura. */
  scope: 'global' | 'structure'
  /** Vale anche mentre si scrive in un campo. */
  inFields?: boolean
}

export const COMMANDS = {
  projects: { label: { it: 'Progetti', en: 'Projects' }, keys: ['Mod+Shift+K'], scope: 'global', inFields: true },
  new: { label: { it: 'Nuovo progetto', en: 'New project' }, keys: ['Mod+N'], scope: 'global', inFields: true },
  template: {
    label: { it: 'Nuovo da template', en: 'New from template' },
    keys: ['Mod+Shift+N'],
    scope: 'global',
    inFields: true,
  },
  describe: { label: { it: 'Nuovo da descrizione', en: 'New from description' }, keys: [], scope: 'global', inFields: true },
  open: { label: { it: 'Apri progetto', en: 'Open project' }, keys: ['Mod+O'], scope: 'global', inFields: true },
  recent: { label: { it: 'Apri recente', en: 'Open recent' }, keys: ['Mod+Shift+O'], scope: 'global', inFields: true },
  save: { label: { it: 'Salva', en: 'Save' }, keys: ['Mod+S'], scope: 'global', inFields: true },
  saveAs: { label: { it: 'Salva una copia…', en: 'Save a copy…' }, keys: ['Mod+Shift+S'], scope: 'global', inFields: true },
  add: { label: { it: 'Aggiungi modulo', en: 'Add module' }, keys: ['Mod+Shift+A'], scope: 'global' },
  connect: { label: { it: 'Collega a', en: 'Connect to' }, keys: ['Mod+L'], scope: 'global' },
  disconnect: { label: { it: 'Scollega', en: 'Disconnect' }, keys: ['Mod+Shift+L'], scope: 'global' },
  goto: { label: { it: 'Vai al modulo collegato', en: 'Go to connected module' }, keys: ['Mod+G'], scope: 'global' },
  rename: { label: { it: 'Rinomina modulo', en: 'Rename module' }, keys: ['F2'], scope: 'structure' },
  duplicate: { label: { it: 'Duplica modulo', en: 'Duplicate module' }, keys: ['Mod+D'], scope: 'structure' },
  moveUp: { label: { it: 'Sposta prima', en: 'Move before' }, keys: ['Alt+ArrowUp'], scope: 'structure' },
  moveDown: { label: { it: 'Sposta dopo', en: 'Move after' }, keys: ['Alt+ArrowDown'], scope: 'structure' },
  delete: { label: { it: 'Elimina modulo', en: 'Delete module' }, keys: ['Delete'], macKeys: ['Mod+Backspace', 'Delete'], scope: 'structure' },
  undo: { label: { it: 'Annulla', en: 'Undo' }, keys: ['Mod+Z'], scope: 'global' },
  redo: { label: { it: 'Ripeti', en: 'Redo' }, keys: ['Mod+Y', 'Mod+Shift+Z'], scope: 'global' },
  run: { label: { it: 'Esegui agente', en: 'Run agent' }, keys: ['F5', 'Mod+R'], macKeys: ['Mod+R', 'F5'], scope: 'global', inFields: true },
  // F10 su Windows apre anche la barra dei menu: c'è sempre l'alternativa con Ctrl.
  runStep: {
    label: { it: 'Esegui passo per passo', en: 'Run step by step' },
    keys: ['F10', 'Mod+Shift+R'],
    macKeys: ['Mod+Shift+R', 'F10'],
    scope: 'global',
    inFields: true,
  },
  resume: {
    label: { it: 'Riprendi l’esecuzione', en: 'Resume the run' },
    keys: ['Mod+F5', 'Mod+Alt+R'],
    macKeys: ['Mod+Alt+R'],
    scope: 'global',
    inFields: true,
  },
  runFrom: { label: { it: 'Esegui da questo modulo', en: 'Run from this module' }, keys: [], scope: 'global' },
  stop: { label: { it: 'Ferma esecuzione', en: 'Stop run' }, keys: ['Shift+F5', 'Mod+.'], macKeys: ['Mod+.', 'Shift+F5'], scope: 'global', inFields: true },
  chat: { label: { it: 'Conversazione', en: 'Conversation' }, keys: ['Mod+Shift+C'], scope: 'global', inFields: true },
  services: { label: { it: 'Servizi AI', en: 'AI services' }, keys: [], scope: 'global', inFields: true },
  diagram: {
    label: { it: 'Mostra o nascondi il diagramma', en: 'Show or hide the diagram' },
    keys: ['Mod+Shift+D'],
    scope: 'global',
    inFields: true,
  },
  experience: {
    label: { it: 'Cambia esperienza: visiva o essenziale', en: 'Switch experience: visual or essential' },
    keys: ['Mod+Shift+E'],
    scope: 'global',
    inFields: true,
  },
  settings: { label: { it: 'Impostazioni', en: 'Settings' }, keys: ['Mod+,'], scope: 'global', inFields: true },
  testModel: { label: { it: 'Prova il modello', en: 'Test the model' }, keys: [], scope: 'global', inFields: true },
  servers: { label: { it: 'Server MCP', en: 'MCP servers' }, keys: [], scope: 'global', inFields: true },
  tests: { label: { it: 'Casi di prova', en: 'Test cases' }, keys: [], scope: 'global', inFields: true },
  runTests: { label: { it: 'Esegui i casi di prova', en: 'Run the test cases' }, keys: ['Mod+Shift+T'], scope: 'global', inFields: true },
  variables: { label: { it: 'Variabili del progetto', en: 'Project variables' }, keys: [], scope: 'global', inFields: true },
  limits: { label: { it: 'Limiti del progetto', en: 'Project limits' }, keys: [], scope: 'global', inFields: true },
  powers: { label: { it: 'Che cosa può fare il progetto', en: 'What the project can do' }, keys: [], scope: 'global', inFields: true },
  shortcuts: { label: { it: 'Scorciatoie', en: 'Shortcuts' }, keys: [], scope: 'global', inFields: true },
  help: { label: { it: 'Guida rapida', en: 'Quick guide' }, keys: ['F1'], scope: 'global', inFields: true },
  welcome: { label: { it: 'Configurazione guidata', en: 'Guided setup' }, keys: [], scope: 'global', inFields: true },
  nextZone: { label: { it: 'Zona successiva', en: 'Next zone' }, keys: ['F6'], scope: 'global', inFields: true },
  prevZone: { label: { it: 'Zona precedente', en: 'Previous zone' }, keys: ['Shift+F6'], scope: 'global', inFields: true },
  palette: { label: { it: 'Tutti i comandi', en: 'All commands' }, keys: ['Mod+Shift+P'], scope: 'global', inFields: true },
  // Le automazioni (docs/tappa-3.md, 7.2). Il pannello è una finestra a parte; questi comandi valgono in tutte e due.
  automations: { label: { it: 'Pannello automazioni', en: 'Automations panel' }, keys: ['Mod+Shift+U'], scope: 'global', inFields: true },
  history: { label: { it: 'Cronologia delle esecuzioni', en: 'Run history' }, keys: ['Mod+Shift+H'], scope: 'global', inFields: true },
  approvals: { label: { it: 'Approvazioni in attesa', en: 'Pending approvals' }, keys: ['Mod+Shift+J'], scope: 'global', inFields: true },
  newAutomation: {
    label: { it: 'Nuova automazione da questo progetto', en: 'New automation from this project' },
    keys: [],
    scope: 'global',
    inFields: true,
  },
  pauseAutomations: {
    label: { it: 'Metti in pausa o riprendi le automazioni', en: 'Pause or resume automations' },
    keys: [],
    scope: 'global',
    inFields: true,
  },
  // Arresto d'emergenza: ferma anche le esecuzioni a mano (decisione 11.7). Nessuna conferma.
  stopAll: { label: { it: 'Ferma tutto', en: 'Stop everything' }, keys: ['Mod+Shift+.'], scope: 'global', inFields: true },
} as const satisfies Record<string, CommandInfo>

export type CommandId = keyof typeof COMMANDS

export interface KeyLike {
  key: string
  /** Il tasto fisico: serve con tastiere non latine e con Option su Mac, che cambia il carattere. */
  code?: string
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
}

function sameKey(wanted: string, event: KeyLike): boolean {
  if (event.key.toLowerCase() === wanted.toLowerCase()) return true
  if (!event.code) return false
  if (/^[a-z]$/i.test(wanted)) return event.code === `Key${wanted.toUpperCase()}`
  if (/^[0-9]$/.test(wanted)) return event.code === `Digit${wanted}`
  return wanted === '.' && event.code === 'Period'
}

function matchesKeys(keys: string, event: KeyLike, mac: boolean): boolean {
  const parts = keys.split('+')
  // Mod è Cmd su Mac e Ctrl altrove: Ctrl su Mac resta libero per VoiceOver.
  const mod = mac ? event.metaKey : event.ctrlKey
  const other = mac ? event.ctrlKey : event.metaKey
  return (
    sameKey(parts[parts.length - 1], event) &&
    mod === parts.includes('Mod') &&
    !other &&
    event.shiftKey === parts.includes('Shift') &&
    event.altKey === parts.includes('Alt')
  )
}

export type Overrides = Record<string, string>

/** Le combinazioni di un comando: quella scelta dalla persona, altrimenti le predefinite. */
export function keysOf(id: CommandId, overrides?: Overrides, mac = false): string[] {
  const own = overrides?.[id]
  const info: CommandInfo = COMMANDS[id]
  return own ? [own] : mac ? (info.macKeys ?? info.keys) : info.keys
}

export function matchesCommand(id: CommandId, event: KeyLike, overrides?: Overrides, mac = false): boolean {
  return keysOf(id, overrides, mac).some((keys) => matchesKeys(keys, event, mac))
}

/**
 * Su Mac i menu nativi rispondono ai tasti con Cmd prima della pagina: per i comandi
 * globali validi anche nei campi la scorciatoia la gestisce il menu, non l'interfaccia.
 */
export function menuOwnsKeys(id: CommandId, overrides?: Overrides): boolean {
  const info: CommandInfo = COMMANDS[id]
  const first = keysOf(id, overrides, true)[0] ?? ''
  return info.scope === 'global' && !!info.inFields && first.split('+').includes('Mod')
}

/**
 * Se su Mac il tasto premuto lo riceve già il menu nativo. Il menu conosce solo la prima
 * combinazione di ogni comando: le altre (per esempio F5 accanto a Cmd+R) restano all'interfaccia.
 */
export function menuHandles(id: CommandId, event: KeyLike, overrides?: Overrides): boolean {
  return menuOwnsKeys(id, overrides) && matchesKeys(keysOf(id, overrides, true)[0], event, true)
}

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Insert', 'NumLock', 'OS'])

/**
 * La combinazione premuta, nel formato della tabella, oppure null se non è accettabile:
 * serve Ctrl o Alt, oppure un tasto funzione. I tasti usati dagli screen reader come
 * modificatori (Ins, Blocco maiuscole) non si possono assegnare.
 */
export function keysFromEvent(event: KeyLike): string | null {
  if (MODIFIER_KEYS.has(event.key) || event.key === '+' || event.key === 'Dead') return null
  const functionKey = /^F([1-9]|1[0-2])$/.test(event.key)
  if (!functionKey && !event.ctrlKey && !event.metaKey && !event.altKey) return null
  const key = event.key.length === 1 ? event.key.toUpperCase() : event.key
  return [event.ctrlKey || event.metaKey ? 'Mod' : '', event.shiftKey ? 'Shift' : '', event.altKey ? 'Alt' : '', key]
    .filter(Boolean)
    .join('+')
}

/** Il comando che usa già la combinazione, se c'è. */
export function conflictOf(id: CommandId, keys: string, overrides?: Overrides, mac = false): CommandId | null {
  const same = (a: string) => a.toLowerCase() === keys.toLowerCase()
  const ids = Object.keys(COMMANDS) as CommandId[]
  return ids.find((other) => other !== id && keysOf(other, overrides, mac).some(same)) ?? null
}

/** Una combinazione scritta per le persone, per esempio "Ctrl+Maiusc+S". */
export function keysText(keys: string, lang: Lang, mac: boolean): string {
  const names: Record<string, string> = {
    Mod: mac ? 'Cmd' : 'Ctrl',
    Shift: lang === 'it' ? 'Maiusc' : 'Shift',
    Delete: lang === 'it' ? 'Canc' : 'Delete',
    Alt: mac ? 'Option' : 'Alt',
    ArrowUp: lang === 'it' ? 'Freccia su' : 'Up arrow',
    ArrowDown: lang === 'it' ? 'Freccia giù' : 'Down arrow',
    ArrowLeft: lang === 'it' ? 'Freccia sinistra' : 'Left arrow',
    ArrowRight: lang === 'it' ? 'Freccia destra' : 'Right arrow',
    ',': lang === 'it' ? 'Virgola' : 'Comma',
    '.': lang === 'it' ? 'Punto' : 'Period',
    Backspace: mac ? (lang === 'it' ? 'Cancella' : 'Delete') : 'Backspace',
    ' ': lang === 'it' ? 'Spazio' : 'Space',
  }
  return keys
    .split('+')
    .map((part) => names[part] ?? part)
    .join('+')
}

export function shortcutText(id: CommandId, lang: Lang, mac: boolean, overrides?: Overrides): string {
  const keys = keysOf(id, overrides, mac)[0]
  return keys ? keysText(keys, lang, mac) : ''
}

/** La scorciatoia nel formato dei menu di Electron. */
export function accelerator(id: CommandId, overrides?: Overrides, mac = false): string | undefined {
  return keysOf(id, overrides, mac)[0]
    ?.replace('Mod', 'CmdOrCtrl')
    .replace(/Arrow(Up|Down|Left|Right)/, '$1')
    .replace(/\+ $/, '+Space')
}
