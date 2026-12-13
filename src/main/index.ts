import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, powerMonitor, powerSaveBlocker, session, Tray, utilityProcess } from 'electron'
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { contentSecurityPolicy } from './csp'
import { devEnv, devServerUrl } from './dev'
import { checkDocuments } from './documents-check'
import { DocumentsHost } from './documents-host'
import type { EngineChild } from './engine-host'
import { activateProva } from './prova-settimana'
import { setEngineNotices } from './handlers/runs'
import { automationIdsOf, cleanup, createLifecycle, LIFE_TEXTS, readAutomations, registerSystemChannels, runningAutomations, type AutomationsState } from './lifecycle'
import { createLogin, startedInBackground } from './login'
import { createNotifier, systemNotice, type NoticeTarget } from './notify'
import { intlZone, systemZone, watchZone, windowsZoneReader } from './timezone'
import { createPanelWindow, panelTargetOfNotice } from './panel'
import { registerServices } from './services'
import { createSystemTray } from './tray'
import { createWindow, currentWindow } from './windows'

// Il server di sviluppo dell'interfaccia vale solo fuori dall'app installata: un'app installata
// carica sempre i suoi file, qualunque cosa ci sia nell'ambiente.
const devUrl = devServerUrl()

// Solo in sviluppo: una cartella dei dati separata, per provare senza toccare quella vera.
// Prima dell'istanza singola: il blocco vale per cartella dei dati.
const dataDir = devEnv('ARNIA_DATI')
if (dataDir) app.setPath('userData', dataDir)

// Su Windows le notifiche compaiono solo con lo stesso appId del pacchetto (electron-builder.yml).
if (process.platform === 'win32') app.setAppUserModelId('app.arnia.desktop')

// Un solo Arnia per volta: una seconda apertura porta in primo piano quella che c'è e termina.
if (!app.requestSingleInstanceLock()) app.quit()
else start()

function start(): void {
  const openWindow = () =>
    createWindow((win) => {
      if (devUrl) void win.loadURL(devUrl)
      else void win.loadFile(join(__dirname, '../renderer/index.html'))
    })

  /** Porta in primo piano la finestra di Arnia, o ne apre una. */
  const showWindow = () => {
    const win = currentWindow() ?? openWindow()
    if (win.isMinimized()) win.restore()
    win.show()
    if (process.platform === 'darwin') app.focus({ steal: true })
    win.focus()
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

    // I gestori dei canali e il motore: una volta sola, prima della finestra.
    const services = registerServices()
    const { engine } = services
    const userData = app.getPath('userData')
    const platform = process.platform
    const login = createLogin({ app, platform, execPath: process.execPath })
    const background = startedInBackground(process.argv, platform, platform === 'darwin' ? app.getLoginItemSettings() : undefined)

    // --- I Documenti ---------------------------------------------------------------------------------------
    // Il processo dei documenti parte al primo uso (DocumentsHost è pigro): chi non usa i Documenti non lo paga.
    // Si ferma con il motore, all'uscita. I canali per l'interfaccia arrivano dopo (Task 10).
    const documents = new DocumentsHost({
      spawn: () =>
        utilityProcess.fork(join(__dirname, 'documents.js'), [], { serviceName: 'Arnia documenti', stdio: 'inherit' }) as unknown as EngineChild,
      hello: () => ({
        userData,
        resources: app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'build'),
        lang: services.lang(),
      }),
      onStatus: () => undefined,
    })

    // --- Il pannello delle automazioni -----------------------------------------------------------------------
    // La seconda finestra (decisione 11.1): stessa pagina e stesso preload, con `?view=panel&tab=…`.
    const panel = createPanelWindow({
      create: (query) => {
        const win = createWindow(
          (w) => {
            if (devUrl) {
              const url = new URL(devUrl)
              for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)
              void w.loadURL(url.toString())
            } else void w.loadFile(join(__dirname, '../renderer/index.html'), { query })
          },
          { title: services.lang() === 'it' ? 'Arnia: Automazioni' : 'Arnia: Automations', scenario: false },
        )
        return {
          isDestroyed: () => win.isDestroyed(),
          show: () => {
            if (win.isMinimized()) win.restore()
            win.show()
            if (process.platform === 'darwin') app.focus({ steal: true })
            win.focus()
          },
          send: (channel, target) => win.webContents.send(channel, target),
        }
      },
    })
    services.setPanelOpener((target) => panel.open(target))
    /** A tutte le finestre: il pannello rilegge, la finestra del progetto annuncia (docs/tappa-3-U.md). */
    const broadcast = (channel: string, payload?: unknown) => {
      for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send(channel, payload)
    }

    // --- Notifiche e icona ---------------------------------------------------------------------------------
    // Il clic su una notifica o su una voce dell'icona: il pannello, o la finestra di Arnia.
    const openTarget = (target: NoticeTarget) => {
      const where = panelTargetOfNotice(target)
      if (where) panel.open(where)
      else showWindow()
    }
    const notifier = createNotifier({
      show: systemNotice,
      open: openTarget,
      lang: services.lang,
      now: Date.now,
      platform,
      ...(app.isPackaged ? {} : { log: (line: string) => console.log(line) }),
    })

    // Lo stato delle automazioni lo sa il motore. Solo in sviluppo ARNIA_AUTOMAZIONI_ATTIVE lo finge, per le prove.
    const fakeActive = Number(devEnv('ARNIA_AUTOMAZIONI_ATTIVE') ?? NaN)
    let automations: AutomationsState = { active: Number.isFinite(fakeActive) ? fakeActive : 0, paused: false }
    // Le esecuzioni delle automazioni in corso, per la domanda all'uscita: le dice il motore con automations.list.
    let automationRuns = 0
    const refresh = async () => {
      try {
        const reply = await engine.request('automations.list', {}, 10_000)
        automations = readAutomations(reply, automations)
        automationRuns = runningAutomations(reply)
        if (Number.isFinite(fakeActive)) automations = { ...automations, active: Math.max(automations.active, fakeActive) }
      } catch {
        // Motore fermo o lento: si tiene lo stato noto.
      }
      tray.update(automations)
    }

    const pause = (paused: boolean) => {
      engine.send('automations.pause', { paused })
      automations = { ...automations, paused }
      tray.update(automations)
    }

    const tray = createSystemTray({
      create: (image) => new Tray(image),
      buildMenu: (template) => Menu.buildFromTemplate(template),
      imagePath: (file) => join(app.isPackaged ? join(process.resourcesPath, 'tray') : join(app.getAppPath(), 'build', 'tray'), file),
      theme: nativeTheme,
      platform,
      lang: services.lang,
      actions: {
        open: showWindow,
        panel: () => openTarget({ view: 'panel' }),
        pending: () => openTarget({ view: 'pending' }),
        pause,
        // Arresto d'emergenza (4.6, decisione 11.7): ferma ogni esecuzione, anche a mano, e mette in pausa.
        stopAll: () => {
          pause(true)
          void engine
            .request('runs.stopAll', {}, 10_000)
            .then((reply) => notifier.stoppedAll((reply as { stopped: number }).stopped))
            .catch(() => notifier.stoppedAll(0))
        },
        quit: () => app.quit(),
      },
    })
    services.onSettings(() => tray.refresh())

    let awake: number | null = null
    setEngineNotices({
      notify: (notice) => notifier.engine(notice),
      pendingChanged: (count) => {
        tray.update({ pending: count })
        broadcast('pending:count', count)
      },
      automationsChanged: () => {
        void refresh()
        broadcast('automations:changed')
      },
      gaveUp: () => {
        tray.update({ engineDown: true })
        notifier.gaveUp()
      },
      // App Nap sul Mac (2.9): mentre il motore lavora, o aspetta un orario vicino, il processo non si addormenta.
      busy: (on) => {
        if (on && awake === null) awake = powerSaveBlocker.start('prevent-app-suspension')
        else if (!on && awake !== null) {
          powerSaveBlocker.stop(awake)
          awake = null
        }
      },
    })

    // --- Vita dell'app -------------------------------------------------------------------------------------
    const memoryFile = join(userData, 'sistema.json')
    const remembered = (): string[] => {
      try {
        const data = JSON.parse(readFileSync(memoryFile, 'utf8')) as { told?: unknown }
        return Array.isArray(data.told) ? data.told.filter((k): k is string => typeof k === 'string') : []
      } catch {
        return []
      }
    }
    const ask = async (message: string, detail: string, yes: string, no: string) => {
      const fixedAnswer = devEnv('ARNIA_CONFERME')
      if (fixedAnswer === 'si' || fixedAnswer === 'no') {
        console.log(`[prova] conferma: ${message} ${fixedAnswer}`)
        return fixedAnswer === 'si'
      }
      const win = currentWindow()
      // Invio ed Esc scelgono la risposta prudente: uscire o cancellare richiede una scelta esplicita.
      const options = { type: 'question' as const, message, detail, buttons: [yes, no], defaultId: 1, cancelId: 1, noLink: true }
      const { response } = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)
      return response === 0
    }
    const t = () => LIFE_TEXTS[services.lang()]

    const lifecycle = createLifecycle({
      app,
      keepRunning: () => (services.settings() as { keepRunningWhenClosed?: unknown }).keepRunningWhenClosed !== false,
      automations: () => automations,
      // Le esecuzioni a mano (broker) e quelle delle automazioni (motore).
      running: () => services.running() + automationRuns,
      confirmQuit: (n) => ask(n === 1 ? t().quitOne : t().quit.replace('{n}', String(n)), t().quitDetail, t().quitYes, t().cancel),
      closeWindows: async () => {
        for (const win of BrowserWindow.getAllWindows()) win.close()
        // Una finestra con modifiche non salvate chiede (in modo sincrono): se la persona annulla, resta aperta.
        for (let i = 0; i < 40 && BrowserWindow.getAllWindows().some((w) => !w.isDestroyed()); i++) {
          await new Promise((resolve) => setTimeout(resolve, 50))
        }
        return BrowserWindow.getAllWindows().every((w) => w.isDestroyed())
      },
      stopEngine: async (reason) => {
        await Promise.all([engine.stop(reason), documents.stop()])
      },
      showWindow,
      closedNotice: () => notifier.closedToTray(),
      memory: {
        has: (key) => remembered().includes(key),
        add: (key) => {
          try {
            writeFileSync(memoryFile, JSON.stringify({ told: [...new Set([...remembered(), key])] }, null, 2), 'utf8')
          } catch (error) {
            console.error('[arnia] sistema.json non salvato:', error)
          }
        },
      },
    })

    app.on('window-all-closed', () => lifecycle.windowAllClosed())
    app.on('before-quit', (event) => lifecycle.beforeQuit(event))
    app.on('second-instance', () => lifecycle.secondInstance())
    // Su Mac l'app può restare senza finestre: l'icona del Dock ne riapre una. Partita all'accesso, macOS manda
    // 'activate' anche all'avvio: quello non apre la finestra.
    const quietUntil = background ? Date.now() + 3_000 : 0
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0 && !lifecycle.quitting && Date.now() >= quietUntil) openWindow()
    })
    // Spegnimento del computer: su Mac e Linux da powerMonitor, su Windows dalla finestra (session-end).
    powerMonitor.on('shutdown', () => lifecycle.systemShutdown())
    app.on('browser-window-created', (_event, win) => win.on('session-end', () => lifecycle.systemShutdown()))
    // Il fuso orario del sistema, riletto ogni minuto e al risveglio: Node tiene quello letto all'avvio (O, voce 4).
    // Su Windows togliere TZ porta a UTC: lì si rilegge con tzutil (windowsZoneReader).
    const zones = watchZone({
      ...(process.platform === 'win32' ? { read: windowsZoneReader(), initial: intlZone() } : { read: () => systemZone() }),
      changed: (zone) => engine.send('system', { event: 'timezone', zone }),
    })
    powerMonitor.on('suspend', () => engine.send('system', { event: 'suspend' }))
    powerMonitor.on('resume', () => {
      engine.send('system', { event: 'resume' })
      zones.check()
    })
    // Sbloccare lo schermo: gli orari controllano subito (O), senza una riga di risveglio nell'archivio.
    powerMonitor.on('unlock-screen', () => {
      engine.send('system', { event: 'unlock' })
      zones.check()
    })

    // Avvio all'accesso e "Togli automazioni e avvio all'accesso": i canali per le Impostazioni.
    const cleanupAll = () =>
      cleanup({
        confirm: (kind) =>
          kind === 'cleanup'
            ? ask(t().cleanup, t().cleanupDetail, t().cleanupYes, t().cancel)
            : ask(t().archive, t().archiveDetail, t().archiveYes, t().archiveNo),
        setLogin: (on) => login.set(on),
        automationIds: async () => automationIdsOf(await engine.request('automations.list', {}, 10_000)),
        // Come dal pannello: anche il registro del principale la ricorda spenta (niente più password al motore).
        disable: (id) => services.disableAutomation(id),
        deleteArchive: async () => {
          await engine.stop('cleanup')
          for (const name of readdirSync(userData)) {
            if (/^archivio.*\.db(-wal|-shm|-journal)?$/.test(name)) rmSync(join(userData, name), { force: true })
          }
          app.quit()
        },
      })
    registerSystemChannels(ipcMain, { login, cleanup: cleanupAll })
    // Menu Aiuto → "Togli automazioni e avvio all'accesso…": le stesse due conferme delle Impostazioni.
    services.setMenuHooks({ cleanup: () => void cleanupAll() })

    // Solo in sviluppo: le due automazioni della prova di una settimana senza il pannello (tools/prova-settimana).
    const provaSettimana = async () => {
      const base = devEnv('ARNIA_PROVA_SETTIMANA')
      const prove = services.prove
      if (!base || !prove) return
      await activateProva(base, {
        readFile: (path) => readFileSync(path, 'utf8'),
        existing: async () => automationIdsOf(await engine.request('automations.list', {}, 10_000)),
        activate: (request) => prove.automations['automation:activate'](request),
        allowFolder: prove.allowFolder,
        now: Date.now,
        timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
        log: (line) => console.log(line),
      })
      await refresh()
    }

    // Solo in sviluppo: la verifica dei Documenti (docs/documenti-verifica.md). Stampa la risposta e chiude l'app.
    if (devEnv('ARNIA_VERIFICA_DOCUMENTI')) {
      void checkDocuments().then((reply) => {
        console.log(`[arnia] verifica documenti: ${JSON.stringify(reply)}`)
        app.exit((reply as { ok?: boolean }).ok ? 0 : 1)
      })
    }

    // Partita all'accesso: niente finestra, solo l'icona. Il motore controlla l'archivio e dice le automazioni.
    if (!background) openWindow()
    void engine
      .ready()
      .then(refresh)
      .then(() => provaSettimana())
      .finally(() => {
        if (background) lifecycle.backgroundChecked()
      })

    // Solo in sviluppo: le prove e2e guidano l'icona e lo stato da qui (e2e/sistema.spec.ts).
    if (!app.isPackaged) {
      ;(globalThis as { arniaSistema?: unknown }).arniaSistema = {
        tray,
        notifier,
        lifecycle,
        background,
        setAutomations: (next: Partial<AutomationsState>) => {
          automations = { ...automations, ...next }
          tray.update(automations)
        },
      }
      // Le automazioni senza il pannello di U: attivare (con ARNIA_CONFERME), autorizzare la cartella (ARNIA_CARTELLA),
      // coda, cronologia. Solo in sviluppo (e2e/automazioni.spec.ts).
      ;(globalThis as { arniaAutomazioni?: unknown }).arniaAutomazioni = {
        ...services.prove,
        engine,
        refresh,
        state: () => ({ ...automations, running: automationRuns }),
      }
    }
  })
}
