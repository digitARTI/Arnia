// Avvio all'accesso al computer (docs/tappa-3.md, 6.3). Spento di default (decisione 11.6).
// - Windows: una voce in HKCU\Software\Microsoft\Windows\CurrentVersion\Run di nome "Arnia" che lancia Arnia con
//   --background. La toglie anche la disinstallazione (build/installer.nsh).
// - Mac: da macOS 13 Electron usa SMAppService. Per l'app principale ('mainAppService') non passa argomenti e
//   `wasOpenedAtLogin` non è affidabile: Arnia non saprebbe di dover partire senza finestra. Si registra invece
//   un LaunchAgent incluso nel pacchetto (build/mac/app.arnia.desktop.login.plist, copiato da electron-builder
//   in Contents/Library/LaunchAgents), che lancia Arnia con --background.
// Non importa Electron: `app` arriva da fuori, così si prova in Node.

/** L'argomento con cui Arnia parte senza finestra, con la sola icona. */
export const BACKGROUND_ARG = '--background'
/** Il nome del LaunchAgent nel pacchetto Mac (Contents/Library/LaunchAgents). */
export const MAC_AGENT = 'app.arnia.desktop.login.plist'
/** Il nome del valore nel registro di Windows. */
const WIN_NAME = 'Arnia'

type LoginItem = {
  openAtLogin: boolean
  wasOpenedAtLogin?: boolean
  status?: string
  executableWillLaunchAtLogin?: boolean
}

/** La parte di `app` che serve: Electron.App la soddisfa. */
export interface LoginApp {
  setLoginItemSettings(settings: Record<string, unknown>): void
  getLoginItemSettings(options?: Record<string, unknown>): LoginItem
}

/**
 * Lo stato per le Impostazioni: `requires-approval` (Mac) vuol dire che la persona deve consentire Arnia in
 * Impostazioni di Sistema > Generali > Elementi login; `disabled-by-system` (Windows) che è stato spento da
 * Gestione attività o da Impostazioni > App > Avvio.
 */
export type LoginStatus = 'enabled' | 'off' | 'requires-approval' | 'disabled-by-system' | 'unavailable' | 'unsupported'

export interface LoginDeps {
  app: LoginApp
  platform: NodeJS.Platform
  execPath: string
}

export function createLogin({ app, platform, execPath }: LoginDeps) {
  const winOptions = { path: execPath, args: [BACKGROUND_ARG] }
  const macOptions = { type: 'agentService', serviceName: MAC_AGENT }

  return {
    /** Accende o spegne l'avvio all'accesso. */
    set(on: boolean): { ok: true } | { ok: false; code: 'unsupported' | 'failed' } {
      try {
        if (platform === 'win32') app.setLoginItemSettings({ openAtLogin: on, name: WIN_NAME, ...winOptions, enabled: true })
        else if (platform === 'darwin') app.setLoginItemSettings({ openAtLogin: on, ...macOptions })
        else return { ok: false, code: 'unsupported' }
        return { ok: true }
      } catch (error) {
        console.error('[arnia] avvio all’accesso non cambiato:', error)
        return { ok: false, code: 'failed' }
      }
    },

    /** Com'è davvero nel sistema: è la fonte di verità, non le impostazioni di Arnia. */
    get(): { on: boolean; status: LoginStatus } {
      if (platform !== 'win32' && platform !== 'darwin') return { on: false, status: 'unsupported' }
      try {
        if (platform === 'win32') {
          const item = app.getLoginItemSettings(winOptions)
          if (!item.openAtLogin) return { on: false, status: 'off' }
          return item.executableWillLaunchAtLogin ? { on: true, status: 'enabled' } : { on: false, status: 'disabled-by-system' }
        }
        const item = app.getLoginItemSettings(macOptions)
        if (item.status === 'enabled') return { on: true, status: 'enabled' }
        if (item.status === 'requires-approval') return { on: false, status: 'requires-approval' }
        // 'not-found' è anche lo stato di un LaunchAgent mai registrato (provato sul pacchetto vero, macOS 26):
        // vale "spento". Se manca davvero dal pacchetto, lo dice set() con un errore.
        return { on: false, status: 'off' }
      } catch {
        return { on: false, status: 'unavailable' }
      }
    },
  }
}

export type Login = ReturnType<typeof createLogin>

/**
 * Arnia è partita senza finestra? Con --background (Windows, e il LaunchAgent del Mac), oppure sul Mac quando
 * il sistema dice che l'ha aperta all'accesso (una vecchia voce di login, prima di questo pacchetto).
 */
export function startedInBackground(argv: readonly string[], platform: NodeJS.Platform, item?: Pick<LoginItem, 'wasOpenedAtLogin'>): boolean {
  if (argv.includes(BACKGROUND_ARG)) return true
  return platform === 'darwin' && item?.wasOpenedAtLogin === true
}
