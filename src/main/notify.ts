// Le notifiche di sistema (docs/tappa-3.md, 6.4): l'unico posto che crea Notification.
// - notifyIfAway: il progetto aperto aspetta la persona e la finestra non è in primo piano.
// - createNotifier: le notifiche delle automazioni (dal motore), del motore fermo, di Ferma tutto e della prima
//   chiusura a finestra chiusa. Il testo non contiene mai contenuti dell'esecuzione, perché una notifica si legge
//   anche a schermo bloccato: solo il nome dell'automazione e che cosa è successo. Più notifiche dello stesso tipo
//   entro un minuto diventano una sola ("3 approvazioni in attesa").
// In sviluppo ogni notifica scrive "[prova] notifica:" nel registro; con ARNIA_NOTIFICHE=registro non compare
// davvero (le prove e2e la leggono dal registro).
import { Notification, type BrowserWindow } from 'electron'
import type { Lang } from '../shared/modules'
import { devEnv } from './dev'

let lastNotice: Notification | null = null

export function notifyIfAway(win: BrowserWindow | null, title: string, body: string): void {
  if (!win || win.isDestroyed() || win.isFocused()) return
  win.flashFrame(true)
  win.once('focus', () => win.flashFrame(false))
  if (devEnv('ARNIA_PROVA')) console.log('[prova] notifica:', title)
  if (!Notification.isSupported() || devEnv('ARNIA_NOTIFICHE') === 'registro') return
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

// --- Notifiche delle automazioni e del sistema ---------------------------------------------------------------

/** Un messaggio `notify` del motore, già convalidato (src/shared/protocol.ts). */
export interface EngineNotice {
  kind: 'success' | 'error' | 'approval' | 'engine'
  automationId?: string
  runId?: string
  /** Il nome dell'automazione. Il corpo del motore non si mostra mai. */
  title: string
  body: string
}

/** Dove porta il clic su una notifica. */
export type NoticeTarget =
  | { view: 'window' }
  | { view: 'pending' }
  | { view: 'history'; automationId?: string; runId?: string }
  | { view: 'panel' }

export interface ShownNotice {
  close(): void
}

export interface NotifierDeps {
  /** Mostra una notifica; null se il sistema non le mostra. */
  show(notice: { title: string; body: string; onClick: () => void }): ShownNotice | null
  open(target: NoticeTarget): void
  lang(): Lang
  now(): number
  platform: NodeJS.Platform
  /** Solo in sviluppo: ogni notifica nel registro, per le prove. */
  log?: (line: string) => void
}

export const NOTICE_TEXTS = {
  it: {
    someone: 'Un’automazione',
    error: '{name}: non riuscita',
    errorBody: 'Apri la cronologia per il motivo.',
    errors: '{n} automazioni non riuscite',
    approval: '{name}: approvazione in attesa',
    approvalBody: 'Apri la coda delle approvazioni per rispondere.',
    approvals: '{n} approvazioni in attesa',
    success: '{name}: riuscita',
    successBody: 'Apri la cronologia per i dettagli.',
    successes: '{n} esecuzioni riuscite',
    many: 'Apri il pannello delle automazioni.',
    engine: 'Il motore di Arnia si è fermato più volte',
    engineBody: 'Le automazioni non partono finché non riavvii Arnia. Il motivo è nel pannello delle automazioni.',
    closed: 'Arnia continua a lavorare',
    closedMac: 'Le automazioni restano attive. Trovi Arnia nella barra dei menu, in alto a destra: con VoiceOver, VO+M due volte.',
    closedWin: 'Le automazioni restano attive. Trovi Arnia nell’area di notifica: Windows+B, poi le frecce.',
    stopped: 'Fermate {n} esecuzioni',
    stoppedOne: 'Fermata 1 esecuzione',
    stoppedBody: 'Automazioni in pausa: le riattivi dal pannello o dal menu dell’icona.',
  },
  en: {
    someone: 'An automation',
    error: '{name}: failed',
    errorBody: 'Open the history for the reason.',
    errors: '{n} automations failed',
    approval: '{name}: approval waiting',
    approvalBody: 'Open the approval queue to answer.',
    approvals: '{n} approvals waiting',
    success: '{name}: succeeded',
    successBody: 'Open the history for the details.',
    successes: '{n} runs succeeded',
    many: 'Open the automations panel.',
    engine: 'The Arnia engine stopped several times',
    engineBody: 'Automations will not start until you restart Arnia. The reason is in the automations panel.',
    closed: 'Arnia keeps working',
    closedMac: 'Automations stay active. Arnia is in the menu bar, top right: with VoiceOver, VO+M twice.',
    closedWin: 'Automations stay active. Arnia is in the notification area: Windows+B, then the arrow keys.',
    stopped: '{n} runs stopped',
    stoppedOne: '1 run stopped',
    stoppedBody: 'Automations paused: resume them from the panel or the icon menu.',
  },
} as const

/** Più notifiche dello stesso tipo entro questo tempo dall'ultima diventano una. */
export const MERGE_WINDOW = 60_000

/** Il nome di un'automazione come si può mostrare: una riga, niente caratteri di controllo, corto. */
function nameOf(raw: string, fallback: string): string {
  const clean = raw.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim()
  if (!clean) return fallback
  return clean.length > 60 ? `${clean.slice(0, 59)}…` : clean
}

const fillN = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ''))

type Group = { count: number; last: number; shown: ShownNotice | null }

export function createNotifier(deps: NotifierDeps) {
  const groups = new Map<'success' | 'error' | 'approval', Group>()
  // I riferimenti restano finché la notifica può servire: su Windows una Notification raccolta dal garbage
  // collector non risponde più al clic.
  const show = (title: string, body: string, target: NoticeTarget): ShownNotice | null => {
    deps.log?.(`[prova] notifica: ${title} — ${body}`)
    return deps.show({ title, body, onClick: () => deps.open(target) })
  }

  return {
    /** Un messaggio `notify` del motore. Le caselle per automazione le applica il motore prima di mandarlo. */
    engine(notice: EngineNotice): void {
      const t = NOTICE_TEXTS[deps.lang()]
      if (notice.kind === 'engine') return void show(t.engine, t.engineBody, { view: 'panel' })
      const kind = notice.kind
      const now = deps.now()
      const group = groups.get(kind)
      if (group && now - group.last < MERGE_WINDOW) {
        group.count += 1
        group.last = now
        group.shown?.close()
        const title = fillN(kind === 'error' ? t.errors : kind === 'approval' ? t.approvals : t.successes, { n: group.count })
        group.shown = show(title, kind === 'approval' ? t.approvalBody : t.many, kind === 'approval' ? { view: 'pending' } : { view: 'history' })
        return
      }
      const name = nameOf(notice.title, t.someone)
      const [title, body] =
        kind === 'error' ? [t.error, t.errorBody] : kind === 'approval' ? [t.approval, t.approvalBody] : [t.success, t.successBody]
      const target: NoticeTarget =
        kind === 'approval' ? { view: 'pending' } : { view: 'history', automationId: notice.automationId, runId: notice.runId }
      groups.set(kind, { count: 1, last: now, shown: show(fillN(title, { name }), body, target) })
    },

    /** Il motore si è fermato troppe volte e il principale non lo riavvia più. */
    gaveUp(): void {
      const t = NOTICE_TEXTS[deps.lang()]
      show(t.engine, t.engineBody, { view: 'panel' })
    },

    /** La prima volta che la finestra si chiude e Arnia resta a lavorare: dove trovarla. */
    closedToTray(): void {
      const t = NOTICE_TEXTS[deps.lang()]
      show(t.closed, deps.platform === 'darwin' ? t.closedMac : t.closedWin, { view: 'window' })
    },

    /** Dopo Ferma tutto dal menu dell'icona, quando non c'è una finestra che lo annunci. */
    stoppedAll(n: number): void {
      const t = NOTICE_TEXTS[deps.lang()]
      show(n === 1 ? t.stoppedOne : fillN(t.stopped, { n }), t.stoppedBody, { view: 'panel' })
    },
  }
}

export type Notifier = ReturnType<typeof createNotifier>

const kept = new Set<Notification>()

/** La notifica vera di Electron, per createNotifier. */
export function systemNotice(notice: { title: string; body: string; onClick: () => void }): ShownNotice | null {
  if (devEnv('ARNIA_NOTIFICHE') === 'registro' || !Notification.isSupported()) return null
  const shown = new Notification({ title: notice.title.slice(0, 120), body: notice.body.slice(0, 300) })
  kept.add(shown)
  const forget = () => kept.delete(shown)
  shown.on('click', () => {
    forget()
    notice.onClick()
  })
  shown.on('close', forget)
  shown.show()
  // Dopo un'ora una notifica non serve più: si lascia al sistema.
  setTimeout(forget, 3_600_000).unref?.()
  return {
    close: () => {
      forget()
      shown.close()
    },
  }
}
