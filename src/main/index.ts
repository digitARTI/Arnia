import { app, BrowserWindow, session } from 'electron'
import { join } from 'node:path'
import { contentSecurityPolicy } from './csp'
import { devEnv, devServerUrl } from './dev'
import { registerServices } from './services'
import { createWindow } from './windows'

// Il server di sviluppo dell'interfaccia vale solo fuori dall'app installata: un'app installata
// carica sempre i suoi file, qualunque cosa ci sia nell'ambiente.
const devUrl = devServerUrl()

// Solo in sviluppo: una cartella dei dati separata, per provare senza toccare quella vera.
const dataDir = devEnv('ARNIA_DATI')
if (dataDir) app.setPath('userData', dataDir)

const openWindow = () =>
  createWindow((win) => {
    if (devUrl) void win.loadURL(devUrl)
    else void win.loadFile(join(__dirname, '../renderer/index.html'))
  })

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

  // I gestori dei canali e il motore: una volta sola, prima della finestra.
  const { engine } = registerServices()
  openWindow()

  // Su Mac l'app può restare senza finestre (per esempio durante le prove): l'icona del Dock ne riapre una.
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) openWindow()
  })

  // Alla chiusura il motore finisce ciò che sta scrivendo e chiude l'archivio.
  let quitting = false
  app.on('before-quit', (event) => {
    if (quitting) return
    event.preventDefault()
    quitting = true
    void engine.stop('quit').finally(() => app.quit())
  })
})

// Chiudere l'ultima finestra chiude l'app, anche su Mac.
app.on('window-all-closed', () => app.quit())
