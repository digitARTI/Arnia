// La vita dell'app (docs/tappa-3.md, 6.2 e 6.3): finestra chiusa con automazioni attive, uscita con
// esecuzioni in corso, seconda istanza, partenza all'accesso senza finestra, spegnimento del computer.
// Non importa Electron: app, finestre, motore e finestre di sistema arrivano da fuori, così si prova in Node.

/** Lo stato delle automazioni come lo dice il motore (automations.list). */
export interface AutomationsState {
  /** Automazioni accese, anche se in pausa: con loro Arnia resta viva a finestra chiusa. */
  active: number
  paused: boolean
}

/**
 * La risposta del motore a automations.list, letta con prudenza: il pacchetto R la riempie.
 * Un'automazione è attiva se non è spenta (`enabled: false`). `paused` arriva con R; senza, vale il valore noto.
 */
export function readAutomations(reply: unknown, known: AutomationsState): AutomationsState {
  const body = (typeof reply === 'object' && reply !== null ? reply : {}) as { items?: unknown; paused?: unknown }
  const items = Array.isArray(body.items) ? body.items : []
  const active = items.filter((item) => typeof item === 'object' && item !== null && (item as { enabled?: unknown }).enabled !== false).length
  return { active, paused: typeof body.paused === 'boolean' ? body.paused : known.paused }
}

/** Le esecuzioni delle automazioni in corso, dalla risposta a automations.list: servono alla domanda all'uscita. */
export function runningAutomations(reply: unknown): number {
  const items = (typeof reply === 'object' && reply !== null ? (reply as { items?: unknown }).items : null) ?? []
  if (!Array.isArray(items)) return 0
  return items.reduce<number>((sum, item) => {
    const n = (item as { running?: unknown } | null)?.running
    return sum + (typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : 0)
  }, 0)
}

export interface LifecycleDeps {
  app: { quit(): void }
  /** "Alla chiusura della finestra continua a lavorare": accesa di default (decisione 11.6). */
  keepRunning(): boolean
  automations(): AutomationsState
  /** Le esecuzioni in corso, a mano e delle automazioni. */
  running(): number
  /** "Ci sono {n} esecuzioni in corso. Fermarle ed uscire?": vero per "Ferma ed esci". */
  confirmQuit(running: number): Promise<boolean>
  /** Chiude le finestre, che chiedono delle modifiche non salvate. Falso se la persona ne ha tenuta aperta una. */
  closeWindows(): Promise<boolean>
  /** Il motore salva lo stato e chiude l'archivio (2.9). */
  stopEngine(reason: string): Promise<void>
  /** Porta in primo piano la finestra, o ne apre una. */
  showWindow(): void
  /** La prima volta che Arnia resta a lavorare a finestra chiusa: dove trovarla. */
  closedNotice(): void
  /** Ricorda una cosa già detta alla persona (sistema.json nella cartella dei dati). */
  memory: { has(key: string): boolean; add(key: string): void }
}

type Phase = 'running' | 'confirming' | 'stopping' | 'done'

export function createLifecycle(deps: LifecycleDeps) {
  let phase: Phase = 'running'
  /** Il computer si spegne: niente domande, si chiude subito. */
  let systemExit = false

  const finish = async (reason: string) => {
    phase = 'stopping'
    await deps.stopEngine(reason).catch(() => undefined)
    phase = 'done'
    deps.app.quit()
  }

  return {
    get quitting(): boolean {
      return phase !== 'running'
    },

    /** app 'window-all-closed': resta viva con automazioni attive e l'impostazione accesa, altrimenti esce. */
    windowAllClosed(): void {
      if (phase !== 'running') return
      if (deps.keepRunning() && deps.automations().active > 0) {
        if (!deps.memory.has('closed-notice')) {
          deps.memory.add('closed-notice')
          deps.closedNotice()
        }
        return
      }
      deps.app.quit()
    },

    /**
     * app 'before-quit' (menu dell'app, menu dell'icona, Cmd+Q, app.quit()). Si ferma la prima uscita e si fa
     * con ordine: domanda sulle esecuzioni in corso, finestre (modifiche non salvate), motore, poi si esce davvero.
     */
    beforeQuit(event: { preventDefault(): void }): void {
      if (phase === 'done') return
      event.preventDefault()
      if (phase !== 'running') return
      phase = 'confirming'
      void (async () => {
        const n = deps.running()
        const confirmed = n === 0 || (await deps.confirmQuit(n))
        // Lo spegnimento del computer arrivato nel frattempo ha già fatto tutto.
        if (systemExit) return
        if (!confirmed || !(await deps.closeWindows())) {
          if (!systemExit) phase = 'running'
          return
        }
        if (!systemExit) await finish('quit')
      })()
    },

    /** powerMonitor 'shutdown' (Mac) o 'session-end' di una finestra (Windows): si chiude senza domande. */
    systemShutdown(): void {
      if (systemExit) return
      systemExit = true
      if (phase === 'running' || phase === 'confirming') void finish('shutdown')
    },

    /** Un secondo avvio di Arnia: quello termina (index.ts), questo mostra la finestra. */
    secondInstance(): void {
      if (phase === 'running') deps.showWindow()
    },

    /**
     * Partita all'accesso senza finestra: il motore ha controllato l'archivio e ha detto le automazioni.
     * Senza automazioni attive non c'è niente da fare, e Arnia termina da sola.
     */
    backgroundChecked(): void {
      if (phase === 'running' && deps.automations().active === 0) deps.app.quit()
    },
  }
}

export type Lifecycle = ReturnType<typeof createLifecycle>

// --- Testi delle finestre di sistema di questo file ------------------------------------------------------------

export const LIFE_TEXTS = {
  it: {
    quit: 'Ci sono {n} esecuzioni in corso. Fermarle ed uscire?',
    quitOne: 'C’è 1 esecuzione in corso. Fermarla ed uscire?',
    quitDetail: 'Le esecuzioni a mano risulteranno interrotte e potrai riprenderle. Le automazioni restano attive per il prossimo avvio.',
    quitYes: 'Ferma ed esci',
    cancel: 'Annulla',
    cleanup: 'Togliere le automazioni e l’avvio all’accesso?',
    cleanupDetail:
      'Arnia non partirà più all’accesso al computer e tutte le automazioni si spegneranno. Fallo prima di spostare Arnia nel Cestino. I tuoi progetti restano dove sono.',
    cleanupYes: 'Togli',
    archive: 'Cancellare anche l’archivio delle esecuzioni e i ricordi degli agenti?',
    archiveDetail:
      'La cronologia di tutte le esecuzioni andrà persa, e con lei tutti i ricordi degli agenti (la Memoria di ogni progetto): stanno nello stesso archivio. Arnia si chiuderà. Le impostazioni e i progetti restano.',
    archiveYes: 'Cancella l’archivio',
    archiveNo: 'Lascia l’archivio',
  },
  en: {
    quit: 'There are {n} runs in progress. Stop them and quit?',
    quitOne: 'There is 1 run in progress. Stop it and quit?',
    quitDetail: 'Manual runs will be marked as interrupted and you can resume them. Automations stay active for the next start.',
    quitYes: 'Stop and quit',
    cancel: 'Cancel',
    cleanup: 'Remove automations and start at login?',
    cleanupDetail:
      'Arnia will no longer start when you log in and every automation will be turned off. Do this before moving Arnia to the Trash. Your projects stay where they are.',
    cleanupYes: 'Remove',
    archive: 'Also delete the run history and the agents’ memories?',
    archiveDetail:
      'The history of every run will be lost, and with it all the agents’ memories (the Memory of every project): they are in the same archive. Arnia will close. Settings and projects stay.',
    archiveYes: 'Delete the history',
    archiveNo: 'Keep the history',
  },
} as const

// --- "Togli automazioni e avvio all'accesso" (6.5) -------------------------------------------------------------

export interface CleanupDeps {
  /** Finestra di sistema: vero solo per la scelta esplicita; Invio ed Esc scelgono la risposta prudente. */
  confirm(kind: 'cleanup' | 'archive'): Promise<boolean>
  setLogin(on: false): { ok: boolean }
  /** Gli identificativi delle automazioni (automations.list). */
  automationIds(): Promise<string[]>
  /** automation.setEnabled con enabled: false. */
  disable(id: string): Promise<boolean>
  /** Ferma il motore, cancella archivio.db e le sue copie, poi Arnia esce. */
  deleteArchive(): Promise<void>
}

export type CleanupResult = { ok: false; code: 'cancelled' } | { ok: true; login: boolean; disabled: number; failed: number; archive: boolean }

/** Il comando del menu Aiuto e delle Impostazioni, sul Mac e su Windows. */
export async function cleanup(deps: CleanupDeps): Promise<CleanupResult> {
  if (!(await deps.confirm('cleanup'))) return { ok: false, code: 'cancelled' }
  const login = deps.setLogin(false).ok
  let disabled = 0
  let failed = 0
  for (const id of await deps.automationIds().catch(() => [] as string[])) {
    if (await deps.disable(id).catch(() => false)) disabled++
    else failed++
  }
  const archive = await deps.confirm('archive')
  if (archive) await deps.deleteArchive()
  return { ok: true, login, disabled, failed, archive }
}

/** Gli identificativi nella risposta a automations.list. */
export function automationIdsOf(reply: unknown): string[] {
  const items = (reply as { items?: unknown } | null)?.items
  if (!Array.isArray(items)) return []
  return items.flatMap((item) => {
    const id = (item as { id?: unknown } | null)?.id
    return typeof id === 'string' && id.length > 0 && id.length <= 200 ? [id] : []
  })
}

// --- Canali per le Impostazioni (pacchetto U li porta nel preload) --------------------------------------------

/** La parte di ipcMain che serve. */
export interface Ipc {
  handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): void
}

/**
 * system:login (stato dell'avvio all'accesso), system:login-set (acceso o spento), system:cleanup
 * ("Togli automazioni e avvio all'accesso"). Registrati una volta, da index.ts.
 */
export function registerSystemChannels(
  ipc: Ipc,
  deps: { login: { get(): unknown; set(on: boolean): unknown }; cleanup(): Promise<CleanupResult> },
): void {
  ipc.handle('system:login', () => deps.login.get())
  ipc.handle('system:login-set', (_event, on) => (typeof on === 'boolean' ? deps.login.set(on) : { ok: false, code: 'invalid' }))
  ipc.handle('system:cleanup', () => deps.cleanup())
}
