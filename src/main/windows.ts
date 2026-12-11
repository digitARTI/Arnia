// Le finestre dell'editor. I gestori ipcMain si registrano una volta all'avvio (services.ts) e trovano
// la finestra da event.sender: per questo una finestra si può chiudere e riaprire senza registrare di nuovo i canali.
import { BrowserWindow, type WebContents } from 'electron'
import { join } from 'node:path'
import { startDevScenario } from './prove'

/** Ciò che succede attorno a ogni finestra: lo forniscono i servizi registrati una volta. */
export interface WindowHooks {
  /** Prima di chiudere: se ci sono modifiche non salvate chiede, e può fermare la chiusura. */
  onClose(win: BrowserWindow, event: Electron.Event): void
  /** La finestra è chiusa: le sue esecuzioni si fermano. `contents` è già distrutto, se ne usa solo il codice. */
  onClosed(contents: { id: number }): void
}

let hooks: WindowHooks | null = null
let lastFocused: BrowserWindow | null = null

export function setWindowHooks(next: WindowHooks): void {
  hooks = next
}

/** La finestra a cui mandare un comando o sopra cui aprire una finestra di sistema: quella in primo piano, o l'ultima usata. */
export function currentWindow(): BrowserWindow | null {
  const focused = BrowserWindow.getFocusedWindow()
  if (focused && !focused.isDestroyed()) return focused
  if (lastFocused && !lastFocused.isDestroyed()) return lastFocused
  return BrowserWindow.getAllWindows().find((w) => !w.isDestroyed()) ?? null
}

/** La finestra di un mittente IPC, se c'è ancora. */
export function windowOf(sender: WebContents): BrowserWindow | null {
  const win = BrowserWindow.fromWebContents(sender)
  return win && !win.isDestroyed() ? win : null
}

export function createWindow(load: (win: BrowserWindow) => void, options: { title?: string; scenario?: boolean } = {}): BrowserWindow {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    title: options.title ?? 'Arnia',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })
  const contents = { id: win.webContents.id }
  lastFocused = win
  win.on('focus', () => (lastFocused = win))
  win.on('close', (event) => hooks?.onClose(win, event))
  win.on('closed', () => {
    if (lastFocused === win) lastFocused = null
    hooks?.onClosed(contents)
  })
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
  if (options.scenario !== false) startDevScenario(win)
  load(win)
  return win
}
