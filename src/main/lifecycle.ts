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
