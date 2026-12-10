// Le notifiche di sistema: l'unico posto che crea Notification. Il progetto aspetta la persona e la finestra
// non è in primo piano: la finestra lampeggia e compare una notifica.
import { Notification, type BrowserWindow } from 'electron'
import { devEnv } from './dev'

let lastNotice: Notification | null = null

export function notifyIfAway(win: BrowserWindow | null, title: string, body: string): void {
  if (!win || win.isDestroyed() || win.isFocused()) return
  win.flashFrame(true)
  win.once('focus', () => win.flashFrame(false))
  if (devEnv('ARNIA_PROVA')) console.log('[prova] notifica:', title)
  if (!Notification.isSupported()) return
  lastNotice?.close()
  const notice = new Notification({ title: title.slice(0, 120), body: body.slice(0, 300) })
  notice.on('click', () => {
    if (win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })
  notice.show()
  lastNotice = notice
}

/** Usata dai gestori registrati una volta: la finestra arriva dal mittente. */
export function notifyFromWindow(win: BrowserWindow | null, req: { title?: unknown; body?: unknown } | null): void {
  notifyIfAway(win, String(req?.title ?? ''), String(req?.body ?? ''))
}

