// Le impostazioni dell'app, ricordate tra un avvio e l'altro.
import { isProjectFile } from './project-files'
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
  /**
   * Alla chiusura della finestra Arnia continua a lavorare, se c'è almeno un'automazione attiva (decisione 11.6:
   * acceso). Lo legge il processo principale.
   */
  keepRunningWhenClosed: boolean
  /** Esecuzioni automatiche insieme al massimo, da 1 a 5. Lo legge il motore. */
  maxAutomationRuns: number
  /** Per quanti giorni si conserva la cronologia delle esecuzioni. Lo legge il motore. */
  historyDays: HistoryDays
  /** Le notifiche proposte per un'automazione nuova: ognuna si può poi cambiare nell'automazione. */
  notify: NotifyChoices
  /** La porta del webhook locale, solo su 127.0.0.1 (decisione 11.6: 47321). Lo legge il motore. */
  webhookPort: number
  /** La configurazione guidata è stata completata o saltata. */
  onboarded: boolean
  /** La cartella dei progetti; null vuol dire quella predefinita (Documenti/Arnia). */
  projectsDir: string | null
  /** Il nome del file dell'ultimo progetto aperto nella cartella. */
  lastProject: string | null
  /** I progetti recenti fuori dalla cartella sono già stati copiati dentro. */
  migrated: boolean
}

/** La porta predefinita del webhook locale (decisione 11.6). */
export const DEFAULT_WEBHOOK_PORT = 47321

export const HISTORY_DAYS = [7, 30, 90, 365, 'always'] as const
export type HistoryDays = (typeof HISTORY_DAYS)[number]

export interface NotifyChoices {
  /** Quando un'esecuzione riesce. */
  success: boolean
  /** Quando un'esecuzione non riesce. */
  error: boolean
  /** Quando un'esecuzione chiede un'approvazione. */
  approval: boolean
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
  keepRunningWhenClosed: true,
  maxAutomationRuns: 2,
  historyDays: 30,
  notify: { success: false, error: true, approval: true },
  webhookPort: DEFAULT_WEBHOOK_PORT,
  onboarded: false,
  projectsDir: null,
  lastProject: null,
  migrated: false,
}

const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): value is T =>
  typeof value === 'string' && (allowed as readonly string[]).includes(value)

/** Applica a `base` solo i valori validi di `input`: un file rovinato non blocca l'avvio. */
/**
 * Ciò che l'interfaccia può cambiare: tutto tranne la cartella dei progetti e lo stato della migrazione.
 * La cartella la sceglie il processo principale con la finestra di sistema: un'interfaccia compromessa
 * non deve poterla puntare su una cartella qualunque e poi leggerne e scriverne i progetti.
 */
export function fromRenderer(input: unknown): Record<string, unknown> {
  if (typeof input !== 'object' || input === null) return {}
  const { projectsDir: _dir, migrated: _migrated, ...rest } = input as Record<string, unknown>
  return rest
}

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
  if (typeof raw.keepRunningWhenClosed === 'boolean') next.keepRunningWhenClosed = raw.keepRunningWhenClosed
  if (Number.isInteger(raw.maxAutomationRuns) && (raw.maxAutomationRuns as number) >= 1 && (raw.maxAutomationRuns as number) <= 5) {
    next.maxAutomationRuns = raw.maxAutomationRuns as number
  }
  if ((HISTORY_DAYS as readonly unknown[]).includes(raw.historyDays)) next.historyDays = raw.historyDays as HistoryDays
  // Sotto 1024 le porte sono del sistema: non si scelgono.
  if (Number.isInteger(raw.webhookPort) && (raw.webhookPort as number) >= 1024 && (raw.webhookPort as number) <= 65535) next.webhookPort = raw.webhookPort as number
  if (typeof raw.onboarded === 'boolean') next.onboarded = raw.onboarded
  if (typeof raw.migrated === 'boolean') next.migrated = raw.migrated
  if (raw.projectsDir === null || (typeof raw.projectsDir === 'string' && raw.projectsDir.length <= 1024 && /^(\/|[a-zA-Z]:[\\/]|\\\\)/.test(raw.projectsDir))) {
    next.projectsDir = raw.projectsDir
  }
  if (raw.lastProject === null || isProjectFile(raw.lastProject)) next.lastProject = raw.lastProject
  if (typeof raw.notify === 'object' && raw.notify !== null) {
    const notify = raw.notify as Record<string, unknown>
    next.notify = { ...base.notify }
    for (const key of ['success', 'error', 'approval'] as const) if (typeof notify[key] === 'boolean') next.notify[key] = notify[key]
  }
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
