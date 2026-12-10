// Le impostazioni dell'app, ricordate tra un avvio e l'altro.
export interface Settings {
  /** 'system' segue la lingua del sistema operativo. */
  lang: 'system' | 'it' | 'en'
  /** In modalità semplice le Proprietà mostrano solo i campi essenziali. */
  mode: 'simple' | 'advanced'
  /** Se la zona Diagramma è mostrata. */
  diagram: boolean
  /** Quanto dicono gli annunci e le voci della Struttura. */
  verbosity: 'brief' | 'normal' | 'detailed'
  /** 'system' segue il tema del sistema operativo. */
  theme: 'system' | 'light' | 'dark'
  textSize: 'normal' | 'large' | 'larger'
  /**
   * Il template d'interfaccia. 'visual': profondità, movimento e il telaino animato, per chi guarda.
   * 'essential': niente movimento né effetti, pensata per gli screen reader. Si cambia senza riavviare.
   */
  ui: 'visual' | 'essential'
  /** Se la risposta del modello si annuncia frase per frase mentre arriva, invece che tutta alla fine. */
  speakStream: boolean
  /** Scorciatoie cambiate dalla persona: identificativo del comando e combinazione, per esempio "Mod+Shift+K". */
  shortcuts: Record<string, string>
}

export const DEFAULT_SETTINGS: Settings = {
  lang: 'system',
  mode: 'simple',
  diagram: true,
  verbosity: 'normal',
  theme: 'system',
  textSize: 'normal',
  ui: 'visual',
  speakStream: false,
  shortcuts: {},
}

const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): value is T =>
  typeof value === 'string' && (allowed as readonly string[]).includes(value)

/** Applica a `base` solo i valori validi di `input`: un file rovinato non blocca l'avvio. */
export function mergeSettings(base: Settings, input: unknown): Settings {
  const next = { ...base }
  if (typeof input !== 'object' || input === null) return next
  const raw = input as Record<string, unknown>
  if (oneOf(raw.lang, ['system', 'it', 'en'] as const)) next.lang = raw.lang
  if (oneOf(raw.mode, ['simple', 'advanced'] as const)) next.mode = raw.mode
  if (typeof raw.diagram === 'boolean') next.diagram = raw.diagram
  if (oneOf(raw.verbosity, ['brief', 'normal', 'detailed'] as const)) next.verbosity = raw.verbosity
  if (oneOf(raw.theme, ['system', 'light', 'dark'] as const)) next.theme = raw.theme
  if (oneOf(raw.textSize, ['normal', 'large', 'larger'] as const)) next.textSize = raw.textSize
  if (oneOf(raw.ui, ['visual', 'essential'] as const)) next.ui = raw.ui
  if (typeof raw.speakStream === 'boolean') next.speakStream = raw.speakStream
  if (typeof raw.shortcuts === 'object' && raw.shortcuts !== null) {
    // L'elenco ricevuto sostituisce quello di prima: così una scorciatoia si può anche ripristinare.
    next.shortcuts = {}
    for (const [id, keys] of Object.entries(raw.shortcuts)) {
      if (/^[a-zA-Z]{1,30}$/.test(id) && typeof keys === 'string' && keys.length > 0 && keys.length <= 40) {
        next.shortcuts[id] = keys
      }
    }
  }
  return next
}
