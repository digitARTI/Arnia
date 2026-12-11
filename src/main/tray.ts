// L'icona nell'area di notifica di Windows e nella barra dei menu del Mac (docs/tappa-3.md, 6.1).
// Il menu è un Menu nativo assegnato con setContextMenu: è il solo tipo di menu che VoiceOver, NVDA, JAWS,
// l'Assistente vocale e Grillo leggono in modo affidabile. Nessuna scorciatoia globale: si raggiunge con
// VO+M due volte sul Mac e con Windows+B su Windows.
// Non importa Electron: Tray, Menu e il tema arrivano da fuori, così si prova in Node.
import type { Lang } from '../shared/modules'

/** Ciò che l'icona dice e il menu offre. */
export interface TrayState {
  /** Automazioni attive (accese). */
  active: number
  /** Tutte le automazioni in pausa (Ferma tutto o la voce del menu). */
  paused: boolean
  /** Domande in coda: approvazioni, ingressi, conferme. */
  pending: number
  /** Il motore si è fermato troppe volte e non si riavvia. */
  engineDown: boolean
}

export interface TrayActions {
  open(): void
  panel(): void
  pending(): void
  pause(paused: boolean): void
  stopAll(): void
  quit(): void
}

export const TRAY_TEXTS = {
  it: {
    open: 'Apri Arnia',
    panel: 'Pannello automazioni',
    pending: 'Approvazioni in attesa ({n})',
    pause: 'Metti in pausa le automazioni',
    resume: 'Riprendi le automazioni',
    stopAll: 'Ferma tutto',
    quit: 'Esci',
    tip: 'Arnia',
    activeNone: 'nessuna automazione attiva',
    activeOne: '1 automazione attiva',
    activeMany: '{n} automazioni attive',
    paused: 'automazioni in pausa',
    pendingOne: '1 approvazione in attesa',
    pendingMany: '{n} approvazioni in attesa',
    engineDown: 'motore fermo, riavvia Arnia',
  },
  en: {
    open: 'Open Arnia',
    panel: 'Automations panel',
    pending: 'Pending approvals ({n})',
    pause: 'Pause automations',
    resume: 'Resume automations',
    stopAll: 'Stop everything',
    quit: 'Quit',
    tip: 'Arnia',
    activeNone: 'no active automations',
    activeOne: '1 active automation',
    activeMany: '{n} active automations',
    paused: 'automations paused',
    pendingOne: '1 approval waiting',
    pendingMany: '{n} approvals waiting',
    engineDown: 'engine stopped, restart Arnia',
  },
} as const

const fillN = (text: string, n: number) => text.replace('{n}', String(n))

/** Il suggerimento dell'icona: lo stato in parole, "Arnia: 2 automazioni attive, 1 approvazione in attesa". */
export function trayTooltip(state: TrayState, lang: Lang): string {
  const t = TRAY_TEXTS[lang]
  const parts: string[] = []
  if (state.engineDown) parts.push(t.engineDown)
  parts.push(state.active === 0 ? t.activeNone : state.active === 1 ? t.activeOne : fillN(t.activeMany, state.active))
  if (state.paused) parts.push(t.paused)
  if (state.pending > 0) parts.push(state.pending === 1 ? t.pendingOne : fillN(t.pendingMany, state.pending))
  return `${t.tip}: ${parts.join(', ')}`
}

/** Una voce del menu: la forma che Menu.buildFromTemplate accetta. */
export interface TrayItem {
  id?: string
  label?: string
  type?: 'separator'
  enabled?: boolean
  click?: () => void
}

/** Le voci del menu dell'icona, nell'ordine della sezione 6.1. */
export function trayTemplate(state: TrayState, lang: Lang, actions: TrayActions): TrayItem[] {
  const t = TRAY_TEXTS[lang]
  return [
    { id: 'open', label: t.open, click: actions.open },
    { id: 'panel', label: t.panel, click: actions.panel },
    // Con 0 resta nel menu, disattivata: chi usa lo screen reader sente che non c'è nulla da fare.
    { id: 'pending', label: fillN(t.pending, state.pending), enabled: state.pending > 0, click: actions.pending },
    {
      id: 'pause',
      label: state.paused ? t.resume : t.pause,
      enabled: state.paused || state.active > 0,
      click: () => actions.pause(!state.paused),
    },
    { id: 'stopAll', label: t.stopAll, click: actions.stopAll },
    { type: 'separator' },
    { id: 'quit', label: t.quit, click: actions.quit },
  ]
}

/** Il tema che conta per scegliere l'immagine (nativeTheme di Electron). */
export interface TrayTheme {
  shouldUseHighContrastColors: boolean
  shouldUseInvertedColorScheme: boolean
  /** Windows: la barra delle applicazioni è scura. */
  shouldUseDarkColorsForSystemIntegratedUI: boolean
}

/**
 * Il file dell'immagine in build/tray (resources/tray nel pacchetto).
 * - Mac: un'immagine modello ("Template" nel nome), nera con trasparenza: macOS la colora per la barra dei menu,
 *   chiara o scura, e per "Aumenta contrasto". Electron prende da solo la versione @2x.
 * - Windows: l'icona non si adatta da sola. Bianca sulla barra scura e nel contrasto elevato con fondo scuro,
 *   nera sulla barra chiara e nel contrasto elevato con fondo chiaro. Nessun colore: solo bianco o nero pieno.
 */
export function trayIconFile(platform: NodeJS.Platform, theme: TrayTheme): string {
  if (platform === 'darwin') return 'trayTemplate.png'
  const light = theme.shouldUseHighContrastColors ? theme.shouldUseInvertedColorScheme : theme.shouldUseDarkColorsForSystemIntegratedUI
  if (platform === 'win32') return light ? 'tray-bianca.ico' : 'tray-nera.ico'
  return 'tray-bianca.png'
}

/** La parte di Electron.Tray che serve. */
export interface TrayLike {
  setContextMenu(menu: unknown): void
  setToolTip(text: string): void
  setImage(image: string): void
  on(event: 'click', handler: () => void): void
  destroy(): void
}

export interface TrayDeps {
  /** new Tray(percorso dell'immagine) */
  create(image: string): TrayLike
  /** Menu.buildFromTemplate */
  buildMenu(template: TrayItem[]): unknown
  /** Il percorso completo di un file di trayIconFile. */
  imagePath(file: string): string
  theme: TrayTheme & { on(event: 'updated', handler: () => void): void }
  platform: NodeJS.Platform
  lang(): Lang
  actions: TrayActions
}

export function createSystemTray(deps: TrayDeps) {
  let state: TrayState = { active: 0, paused: false, pending: 0, engineDown: false }
  const image = () => deps.imagePath(trayIconFile(deps.platform, deps.theme))
  const tray = deps.create(image())
  let template: TrayItem[] = []

  const render = () => {
    template = trayTemplate(state, deps.lang(), deps.actions)
    tray.setContextMenu(deps.buildMenu(template))
    tray.setToolTip(trayTooltip(state, deps.lang()))
  }

  // Windows: il clic (o Invio sull'icona) apre Arnia; il tasto destro, Maiusc+F10 o il tasto Applicazioni aprono
  // il menu. Sul Mac il clic apre il menu, come per ogni icona della barra dei menu.
  if (deps.platform !== 'darwin') tray.on('click', deps.actions.open)
  // Contrasto elevato o barra delle applicazioni chiara o scura cambiati: un'altra immagine.
  deps.theme.on('updated', () => tray.setImage(image()))
  render()

  return {
    update(next: Partial<TrayState>): void {
      state = { ...state, ...next }
      render()
    },
    /** La lingua è cambiata. */
    refresh: render,
    state: (): TrayState => state,
    /** Le voci di adesso: per le prove e2e (aggancio di sviluppo in index.ts). */
    items: (): TrayItem[] => template,
    destroy: () => tray.destroy(),
  }
}

export type SystemTray = ReturnType<typeof createSystemTray>
