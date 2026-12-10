import { app, BrowserWindow, session } from 'electron'
import { join } from 'node:path'
import { contentSecurityPolicy } from './csp'
import { devEnv, devServerUrl } from './dev'
import { startDevScenario } from './prove'
import { registerServices } from './services'

// Il server di sviluppo dell'interfaccia vale solo fuori dall'app installata: un'app installata
// carica sempre i suoi file, qualunque cosa ci sia nell'ambiente.
const devUrl = devServerUrl()

// Solo in sviluppo: una cartella dei dati separata, per provare senza toccare quella vera.
const dataDir = devEnv('ARNIA_DATI')
if (dataDir) app.setPath('userData', dataDir)

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    title: 'Arnia',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })
  registerServices(win)
  // L'interfaccia non apre finestre e non naviga altrove.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  // Gli errori di caricamento finiscono nel registro del processo principale.
  win.webContents.on('did-fail-load', (_event, code, description, url) => {
    console.error(`[arnia] caricamento fallito ${code} ${description} ${url}`)
  })
  win.webContents.on('render-process-gone', (_event, details) => {
    console.error(`[arnia] interfaccia terminata: ${details.reason}`)
  })
  win.webContents.on('console-message', (event) => {
    if (event.level === 'error' || event.level === 'warning') console.error(`[arnia] interfaccia: ${event.message}`)
  })
  // Solo in sviluppo: le prove automatiche guidate da ARNIA_PROVA (src/main/prove.ts).
  startDevScenario(win)
  if (devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

void app.whenReady().then(() => {
  // Chromium attiva l'albero di accessibilità solo quando riconosce uno screen reader.
  // Arnia lo attiva sempre, così funziona anche con screen reader che Chromium non conosce.
  app.setAccessibilitySupportEnabled(true)

  // CSP sempre: stretta nell'app installata, con il solo server di sviluppo in sviluppo.
  const policy = contentSecurityPolicy(devUrl)
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [policy] } })
  })
  // L'interfaccia non riceve mai permessi del browser: fotocamera, microfono, posizione, notifiche web, appunti.
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(() => false)

  createWindow()
})

// Arnia ha una sola finestra: chiuderla chiude l'app, anche su Mac.
app.on('window-all-closed', () => app.quit())
