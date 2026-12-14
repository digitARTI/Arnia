// Servizi del processo principale, registrati una volta all'avvio: impostazioni, servizi AI, file,
// server MCP, cancello di sicurezza e il motore delle esecuzioni. Ogni gestore trova la sua finestra
// da event.sender, così una finestra si chiude e si riapre senza registrare di nuovo i canali.
import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, utilityProcess, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Lang } from '../shared/modules'
import { listModels, LlmError, streamChat, type ChatMessage, type ToolSpec } from '../shared/openai'
import { DEFAULT_SETTINGS, fromRenderer, mergeSettings, type Settings } from '../shared/settings'
import { Broker, type Sender } from './broker'
import { createConfirm } from './confirm'
import { CredentialStore } from './credentials'
import { devEnv } from './dev'
import { ENGINE_EXEC_ARGV, engineArgs } from './engine-args'
import { copyUploads, liveAtDeletion, recordProjectFile, recordProjectText, recordTrashed, seedProjectFile, seedProjectFromFile, systemTrashDirs } from './documents-files'
import { documentsTools, documentTextFor, searchRoots, sourcesOf } from './documents-access'
import { createDocumentsFollow, followAutomations } from './documents-follow'
import { DocumentsHost } from './documents-host'
import { sweepMemoryAndDocuments } from './memory-sweep'
import { createMemoryBridge } from './memory-bridge'
import { EngineHost, type EngineChild } from './engine-host'
import { registerFiles } from './files'
import { createProjectIdentity } from './project-identity'
import { registerProjects } from './projects'
import { detectScreenReader, runCommand } from './screen-reader'
import { ToolGate } from './gate'
import { Grants } from './grants'
import { createAutomationHandlers, type AutomationHandlers } from './handlers/automations'
import { createDocumentsHandlers } from './handlers/documents'
import { createMemoryHandlers } from './handlers/memory'
import { automationsChangedHere, createRunHandlers, engineGaveUp } from './handlers/runs'
import { createToolHandlers, type ToolHandlers } from './handlers/tools'
import { createTriggerHandlers } from './handlers/triggers'
import { knowledge } from './knowledge'
import { McpHub, McpStore } from './mcp'
import { buildMenu, type MenuHooks } from './menu'
import { notifyFromWindow } from './notify'
import { ProfileStore, type SaveProfileInput } from './profiles'
import { appLang, texts, type Texts } from './texts'
import { runTool } from './tools'
import { WebhookKeys } from './webhook-keys'
import { currentWindow, setWindowHooks, windowOf } from './windows'

export { appLang } from './texts'

const isString = (value: unknown): value is string => typeof value === 'string'

const systemCrypto = {
  available: () => safeStorage.isEncryptionAvailable(),
  encrypt: (text: string) => safeStorage.encryptString(text).toString('base64'),
  decrypt: (data: string) => safeStorage.decryptString(Buffer.from(data, 'base64')),
}

/** Un mittente IPC come lo vede il broker: si conosce solo dal codice, e può sparire. */
const senders = new Map<number, Sender>()
function senderOf(contents: WebContents): Sender {
  let sender = senders.get(contents.id)
  if (!sender) {
    sender = { id: contents.id, send: (channel, payload) => contents.send(channel, payload), isDestroyed: () => contents.isDestroyed() }
    senders.set(contents.id, sender)
  }
  return sender
}

/** Ciò che serve alla vita dell'app (index.ts, pacchetto Y). */
export interface Services {
  engine: EngineHost
  /** Il processo dei documenti (pigro): index.ts lo ferma all'uscita. */
  documents: DocumentsHost
  settings(): Settings
  lang(): Lang
  /** Le esecuzioni a mano in corso. Quelle delle automazioni le conta il motore. */
  running(): number
  /** Le impostazioni sono cambiate (anche la lingua). */
  onSettings(listener: () => void): void
  /** Le voci del menu che chiamano il principale (Aiuto → Togli automazioni…): le dà index.ts (Y). */
  setMenuHooks(hooks: MenuHooks): void
  /** Chi apre la seconda finestra, quella del pannello (panel:open): la crea index.ts. */
  setPanelOpener(open: (target: unknown) => void): void
  /** Spegne un'automazione come la persona dal pannello: nel registro del principale e nel motore. */
  disableAutomation(id: string): Promise<boolean>
  /** Solo fuori dal pacchetto: i gestori, per le prove end-to-end (index.ts li espone). */
  prove?: { automations: AutomationHandlers; tools: ToolHandlers; allowFolder(project: string, folder: string): void }
}

let registered: Services | null = null

/** Registra i gestori e avvia il motore. Una volta sola: le chiamate successive non fanno nulla. */
export function registerServices(): Services {
  if (registered) return registered
  const userData = app.getPath('userData')
  const settingsFile = join(userData, 'settings.json')
  let settings: Settings = DEFAULT_SETTINGS
  try {
    const saved: unknown = JSON.parse(readFileSync(settingsFile, 'utf8'))
    settings = mergeSettings(DEFAULT_SETTINGS, saved)
    // Chi usa già Arnia (impostazioni salvate da una versione senza la configurazione guidata) non la rivede.
    if (typeof saved === 'object' && saved !== null && !('onboarded' in saved)) settings = { ...settings, onboarded: true }
  } catch {
    // Primo avvio o file illeggibile: valgono le impostazioni predefinite.
  }
  const langOf = (): Lang => (settings.lang === 'system' ? appLang() : settings.lang)
  let lang = langOf()
  let t: Texts = texts[lang]
  let menuHooks: MenuHooks = {}
  const setMenu = () =>
    Menu.setApplicationMenu(
      buildMenu(
        lang,
        settings.shortcuts,
        (id, win) => {
          const target = win ?? currentWindow()
          if (target && !target.isDestroyed()) target.webContents.send('menu:command', id)
        },
        menuHooks,
      ),
    )
  setMenu()

  // Dove sta il file di ogni progetto aperto o salvato, accanto al suo archivio dei Documenti (se ne ha uno): così un
  // archivio non sembra orfano solo perché il progetto sta in un'altra cartella (documents-files.ts).
  const recordProject = (path: string, text: string) => void recordProjectText(userData, path, text)
  // Un file con il codice di un altro progetto vivo riceve un codice nuovo: i dati di quel progetto restano suoi.
  const identity = createProjectIdentity(userData)
  const files = registerFiles(() => t, recordProject, identity)

  const store = new ProfileStore(join(userData, 'services.json'), systemCrypto, lang)
  ipcMain.handle('profiles:list', () => store.list())
  ipcMain.handle('profiles:save', (_event, input: SaveProfileInput) => {
    const clean: SaveProfileInput = {}
    for (const field of ['id', 'name', 'baseUrl', 'key'] as const) {
      if (isString(input?.[field])) clean[field] = input[field]
    }
    const result = store.save(clean)
    sendConfig()
    return result
  })
  ipcMain.handle('profiles:remove', (_event, id: unknown) => {
    if (isString(id)) store.remove(id)
    sendConfig()
  })

  const settingsListeners: (() => void)[] = []
  ipcMain.handle('settings:get', () => settings)
  const applySettings = (patch: unknown, sender: Electron.WebContents | null) => {
    settings = mergeSettings(settings, patch)
    try {
      writeFileSync(settingsFile, JSON.stringify(settings, null, 2), 'utf8')
    } catch (error) {
      console.error('Impostazioni non salvate:', error)
    }
    lang = langOf()
    t = texts[lang]
    store.setLang(lang)
    setMenu()
    sendConfig()
    for (const listener of settingsListeners) listener()
    // Le altre finestre aperte (l'editor, il pannello Automazioni) le ricevono già salvate; chi le ha cambiate no.
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed() && win.webContents !== sender) win.webContents.send('settings:changed', settings)
    }
    return settings
  }
  ipcMain.handle('settings:set', (event, patch: unknown) => applySettings(fromRenderer(patch), event.sender))
  // Solo in sviluppo ARNIA_AVVIO=editor fa partire dall'editor, come prima delle pagine Benvenuto e Progetti.
  ipcMain.handle('system:forced-start', () => (devEnv('ARNIA_AVVIO') === 'editor' ? 'editor' : null))
  // Solo in sviluppo ARNIA_LETTORE risponde al posto del sistema, per le prove.
  ipcMain.handle('system:screen-reader', () => {
    const fixed = devEnv('ARNIA_LETTORE')
    if (fixed) return fixed === 'si'
    return detectScreenReader(process.platform, runCommand)
  })
  const projectStore = registerProjects({
    t: () => t,
    ...files.shared,
    settings: () => settings,
    setSettings: (patch) => void applySettings(patch, null),
    copyDocuments: (fromId, toId) => copyUploads(userData, fromId, toId),
    recorded: recordProject,
    identity,
    // Nel cestino il progetto tiene i suoi caricati: si cerca il file nel cestino e lo si registra (documents-files.ts).
    trashed: (projectId, path, trashDirs) => recordTrashed(userData, projectId, path, trashDirs ?? systemTrashDirs(path)),
  })

  const profileOf = (id: unknown) => (isString(id) ? store.resolve(id) : null)
  const failure = (error: unknown) => ({
    ok: false as const,
    code: error instanceof LlmError ? error.code : 'unknown',
    message: error instanceof Error ? error.message : String(error),
    status: error instanceof LlmError ? error.status : undefined,
  })

  ipcMain.handle('llm:models', async (_event, profileId: unknown) => {
    const profile = profileOf(profileId)
    if (!profile) return { ok: false as const, code: 'unknown-profile', message: String(profileId) }
    try {
      return { ok: true as const, models: await listModels(profile.baseUrl, profile.apiKey, AbortSignal.timeout(8000)) }
    } catch (error) {
      return failure(error)
    }
  })

  // Le chiamate al modello fuori dalle esecuzioni (prova del servizio, "Descrivi il progetto", assistente):
  // restano nel principale. Quelle delle esecuzioni le fa il motore.
  const running = new Map<string, AbortController>()
  ipcMain.handle(
    'llm:chat',
    async (
      event,
      req: { requestId: unknown; profile: unknown; model: unknown; temperature: unknown; messages: unknown; tools?: unknown; json?: unknown },
    ) => {
      const profile = profileOf(req.profile)
      if (!profile) return { ok: false as const, code: 'unknown-profile', message: String(req.profile) }
      if (!isString(req.requestId) || !isString(req.model) || !Array.isArray(req.messages)) {
        return { ok: false as const, code: 'bad-request', message: '' }
      }
      const requestId = req.requestId
      const controller = new AbortController()
      running.set(requestId, controller)
      try {
        const result = await streamChat(
          {
            baseUrl: profile.baseUrl,
            apiKey: profile.apiKey,
            model: req.model,
            messages: req.messages as ChatMessage[],
            temperature: typeof req.temperature === 'number' ? req.temperature : undefined,
            tools: Array.isArray(req.tools) ? (req.tools as ToolSpec[]) : undefined,
            json: req.json === true,
          },
          (delta) => {
            if (!event.sender.isDestroyed()) event.sender.send('llm:delta', { requestId, delta })
          },
          controller.signal,
        )
        return { ok: true as const, ...result }
      } catch (error) {
        if (controller.signal.aborted) return { ok: false as const, code: 'aborted', message: '' }
        return failure(error)
      } finally {
        running.delete(requestId)
      }
    },
  )
  ipcMain.on('llm:abort', (_event, requestId: unknown) => {
    if (isString(requestId)) running.get(requestId)?.abort()
  })

  // Il progetto aspetta la persona: se la finestra non è in primo piano, lo dice una notifica di sistema.
  ipcMain.on('window:notify', (event, req: { title: unknown; body: unknown }) => notifyFromWindow(windowOf(event.sender), req))

  // I server MCP: li aggiunge la persona, e solo i loro strumenti noti e non esclusi si possono usare.
  const mcpStore = new McpStore(join(userData, 'mcp.json'), systemCrypto)
  const hub = new McpHub(mcpStore)
  app.on('will-quit', () => hub.closeAll())
  // Le autorizzazioni della persona, legate al progetto: cartelle e "Consenti sempre" dei server.
  const grants = new Grants(join(userData, 'autorizzazioni.json'))

  // Le domande del processo principale: una finestra di sistema, che uno script dell'interfaccia non può simulare.
  const confirm = createConfirm(() => t, currentWindow)
  // Senza una finestra aperta le conferme vanno in coda invece di comparire da sole (pacchetto S).
  const gate = new ToolGate({ grants, mcp: mcpStore, confirm, windowOpen: () => currentWindow() !== null })

  // Solo in sviluppo: una cartella fissa al posto della finestra di sistema, per le prove automatiche.
  const fixedFolder = devEnv('ARNIA_CARTELLA')
  const tools = createToolHandlers({
    gate,
    grants,
    mcp: mcpStore,
    hub,
    runTool,
    knowledge,
    // I Documenti del progetto in esecuzione: `documents` (il processo) è dichiarato più sotto, si usa solo dopo.
    documents: {
      // Prima di cercare il progetto si apre (o si riallinea) con le fonti della copia: le cartelle si ricontrollano
      // anche se nessuno l'ha mostrato nell'editor. Un errore qui lo dirà la ricerca stessa.
      // Il progetto si segue per conto dell'esecuzione finché non finisce (runEnded, più sotto).
      search: async (project, req, signal, runId) => {
        await follow.ensure(project.id, `run:${runId}`, sourcesOf(project, grants)).catch(() => undefined)
        return documents.search(project.id, req, signal)
      },
      roots: (project) => searchRoots(project, grants, userData),
      tools: (project) => documentsTools({ userData, grants, host: documents }, project),
    },
    confirm,
    // Letta subito dopo la scelta: macOS chiede il permesso adesso, con la persona davanti, e non alla prima
    // partenza dell'automazione (C, TCC).
    probeFolder: (folder) => void readdirSync(folder),
    chooseFolder: async () => {
      if (fixedFolder) return fixedFolder
      const win = currentWindow()
      const options = { properties: ['openDirectory' as const, 'createDirectory' as const] }
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      return result.canceled || !result.filePaths[0] ? null : result.filePaths[0]
    },
    origins: files.origins,
    running,
    lang: () => lang,
  })
  ipcMain.handle('folder:choose', (_event, project: unknown) => tools['folder:choose'](project))
  ipcMain.handle('mcp:list', (_event, project: unknown) => tools['mcp:list'](project))
  ipcMain.handle('mcp:save', (_event, input: unknown) => {
    const result = tools['mcp:save'](input)
    sendConfig()
    return result
  })
  ipcMain.handle('mcp:remove', (_event, id: unknown) => {
    if (!isString(id)) return
    hub.close(id)
    mcpStore.remove(id)
    sendConfig()
  })
  ipcMain.handle('mcp:discover', (_event, req: unknown) => tools['mcp:discover'](req))
  ipcMain.handle('mcp:policy', (_event, req: unknown) => tools['mcp:policy'](req))

  // --- I Documenti ---------------------------------------------------------------------------------------------
  // Il processo dei documenti parte al primo uso (DocumentsHost è pigro): chi non usa i Documenti non lo paga.
  // Si ferma con il motore, all'uscita (index.ts).
  const documents = new DocumentsHost({
    spawn: () =>
      utilityProcess.fork(join(__dirname, 'documents.js'), [], { serviceName: 'Arnia documenti', stdio: 'inherit' }) as unknown as EngineChild,
    hello: () => ({
      userData,
      resources: app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'build'),
      lang,
    }),
    onStatus: (projectId, status) => documentsHandlers.onStatus(projectId, status),
  })
  // I progetti seguiti (lettura e sorveglianza): quelli mostrati nell'editor e quelli delle automazioni accese.
  const follow = createDocumentsFollow({ host: documents })
  const documentsHandlers = createDocumentsHandlers<BrowserWindow | null>({
    userData,
    t: () => t,
    projects: projectStore,
    grants,
    host: {
      open: (projectId, sources) => follow.open(projectId, 'editor', sources),
      status: (projectId) => documents.status(projectId),
      skipped: (projectId) => documents.skipped(projectId),
      pause: (projectId) => documents.pause(projectId),
      resume: (projectId) => documents.resume(projectId),
      rebuild: (projectId) => documents.rebuild(projectId),
    },
    // Sopra la finestra che ha chiesto; senza, quella in primo piano.
    chooseFolder: async (owner, defaultPath) => {
      if (fixedFolder) return fixedFolder
      const win = owner ?? currentWindow()
      const options = { properties: ['openDirectory' as const, 'createDirectory' as const], ...(defaultPath ? { defaultPath } : {}) }
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      return result.canceled || !result.filePaths[0] ? null : result.filePaths[0]
    },
    chooseFiles: async (owner) => {
      const win = owner ?? currentWindow()
      const options = { properties: ['openFile' as const, 'multiSelections' as const] }
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      return result.canceled ? [] : result.filePaths
    },
    probeFolder: (folder) => void readdirSync(folder),
    sendStatus: (projectFile, status) => {
      for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send('documents:status', { projectFile, status })
    },
  })
  ipcMain.handle('documents:status', (_event, file: unknown) => documentsHandlers['documents:status'](file))
  ipcMain.handle('documents:skipped', (_event, file: unknown) => documentsHandlers['documents:skipped'](file))
  ipcMain.handle('documents:addFolder', (event, file: unknown) => documentsHandlers['documents:addFolder'](file, windowOf(event.sender)))
  ipcMain.handle('documents:authorize', (event, file: unknown, path: unknown) => documentsHandlers['documents:authorize'](file, path, windowOf(event.sender)))
  ipcMain.handle('documents:removeFolder', (_event, file: unknown, path: unknown) => documentsHandlers['documents:removeFolder'](file, path))
  ipcMain.handle('documents:upload', (event, file: unknown) => documentsHandlers['documents:upload'](file, windowOf(event.sender)))
  ipcMain.handle('documents:removeUpload', (_event, file: unknown, name: unknown) => documentsHandlers['documents:removeUpload'](file, name))
  ipcMain.handle('documents:pause', (_event, file: unknown) => documentsHandlers['documents:pause'](file))
  ipcMain.handle('documents:resume', (_event, file: unknown) => documentsHandlers['documents:resume'](file))
  ipcMain.handle('documents:rebuild', (_event, file: unknown) => documentsHandlers['documents:rebuild'](file))
  // La memoria dei progetti: i ricordi stanno nell'archivio del motore (il motore, creato più sotto, si lega dopo).
  const memoryHandlers = createMemoryHandlers({
    userData,
    t: () => t,
    projects: projectStore,
    engine: { request: (type, body, timeout) => engineCalls.request(type, body, timeout) },
    anchor: (projectId, path) => recordProjectFile(userData, projectId, path, true),
    documents: { running: () => documents.running, memoryDrop: (id) => documents.memoryDrop(id) },
  })
  ipcMain.handle('memory:notebooks', (_event, file: unknown) => memoryHandlers['memory:notebooks'](file))
  ipcMain.handle('memory:list', (_event, file: unknown, notebook: unknown, before: unknown) => memoryHandlers['memory:list'](file, notebook, before))
  ipcMain.handle('memory:get', (_event, file: unknown, id: unknown) => memoryHandlers['memory:get'](file, id))
  ipcMain.handle('memory:add', (_event, file: unknown, notebook: unknown, text: unknown) => memoryHandlers['memory:add'](file, notebook, text))
  ipcMain.handle('memory:update', (_event, file: unknown, id: unknown, text: unknown) => memoryHandlers['memory:update'](file, id, text))
  ipcMain.handle('memory:delete', (_event, file: unknown, id: unknown) => memoryHandlers['memory:delete'](file, id))
  ipcMain.handle('memory:search', (_event, file: unknown, notebook: unknown, question: unknown, limit: unknown) =>
    memoryHandlers['memory:search'](file, notebook, question, limit),
  )
  ipcMain.handle('memory:createNotebook', (_event, file: unknown, notebook: unknown) => memoryHandlers['memory:createNotebook'](file, notebook))
  ipcMain.handle('memory:deleteTests', (_event, file: unknown, notebook: unknown) => memoryHandlers['memory:deleteTests'](file, notebook))
  ipcMain.handle('memory:renameNotebook', (_event, file: unknown, from: unknown, to: unknown) => memoryHandlers['memory:renameNotebook'](file, from, to))
  ipcMain.handle('memory:deleteNotebook', (_event, file: unknown, notebook: unknown) => memoryHandlers['memory:deleteNotebook'](file, notebook))
  // Gli archivi dei progetti eliminati, una volta all'avvio. Solo se ogni file della cartella si legge: di un file
  // rovinato non si sa il codice, e il suo archivio non si deve cancellare. I progetti aperti in questa sessione
  // valgono vivi anche se il loro file non sta (più) nella cartella; e quelli il cui file registrato c'è ancora.
  const sweepDocuments = async () => {
    try {
      // Il registro dei codici conosce anche i progetti non più aperti da prima che ci fosse: quelli della cartella,
      // poi i recenti che stanno fuori.
      for (const { path, id } of await projectStore.ids()) await seedProjectFile(userData, id, path)
      for (const path of files.shared.recent()) await seedProjectFromFile(userData, path)
      const { ids, complete } = await projectStore.liveIds()
      if (!complete) return
      for (const id of [...documentsHandlers.openIds(), ...follow.ids()]) ids.add(id)
      const isLive = async (id: string) =>
        documentsHandlers.openIds().includes(id) || follow.ids().includes(id) || (await liveAtDeletion(() => projectStore.liveIds(), id))
      await sweepMemoryAndDocuments({
        userData,
        now: Date.now(),
        liveIds: ids,
        memory: memoryHandlers,
        engineReady: () => engine.ready(),
        beforeDelete: async (id) => {
          documentsHandlers.forget(id)
          await documents.close(id)
        },
        // Subito prima di cancellare: aperto nel frattempo, o tornato nella cartella dei progetti.
        // Una cartella dei progetti che ora non si legge tutta vale come «vivo»: nel dubbio non si cancella.
        isLive,
        // Le copie approvate delle automazioni, accese o spente, e i progetti che includono: i loro ricordi servono.
        moreLive: () => automations.memoryLiveIds(),
      })
    } catch {
      // Cartella dei progetti assente o illeggibile: non si sa quali progetti ci sono, quindi nulla si tocca.
    }
  }

  // Il motore: un processo a parte che esegue i progetti (docs/tappa-3.md, sezione 2).
  const config = () => ({
    lang,
    settings: settings as unknown as Record<string, unknown>,
    profiles: store.list().map((p) => ({ id: p.id, baseUrl: p.baseUrl, local: p.local })),
    mcpServers: mcpStore.list().map((s) => ({ id: s.id, name: s.name })),
  })
  const broker = new Broker()
  // Le funzioni del motore servono ai gestori prima che il motore esista: si legano dopo.
  const engineRef: { current: EngineHost | null } = { current: null }
  const engineCalls = {
    request: (type: string, body: Record<string, unknown>, timeout?: number) =>
      engineRef.current ? engineRef.current.request(type, body, timeout) : Promise.reject({ code: 'engine-stopped' }),
    send: (type: string, body?: Record<string, unknown>) => engineRef.current?.send(type, body),
  }
  // Le chiavi dei webhook e gli account email: cifrate con safeStorage, solo qui (W, E). Al motore va l'impronta
  // della chiave e, per un account usato da un'automazione consentita, la password.
  const webhookKeys = new WebhookKeys(join(userData, 'webhook-chiavi.json'), systemCrypto)
  const credentials = new CredentialStore(join(userData, 'credenziali.json'), systemCrypto)
  const triggers = createTriggerHandlers({ grants, keys: webhookKeys, credentials, engine: engineCalls, runAutomation: (runId) => gate.automationOf(runId) })
  // Le automazioni (pacchetto S): registro consentito, gate.begin e gate.authorize, coda delle conferme, verdetti.
  const automations = createAutomationHandlers({
    gate,
    grants,
    confirm,
    lang: () => lang,
    engine: engineCalls,
    // Il numero dell'icona somma le conferme in coda e le domande del motore (runs.queueChanged).
    queueChanged: () => runs.queueChanged(),
    automationsChanged: automationsChangedHere,
    triggers: { ensureWebhookKey: (id) => webhookKeys.ensure(id) !== null, accountAddress: triggers.accountAddress, forget: triggers.forget },
  })
  const runs = createRunHandlers({
    tools,
    gate,
    broker,
    running,
    engine: {
      get alive() {
        return engineRef.current?.alive ?? false
      },
      request: (type, body, timeout) => engineRef.current ? engineRef.current.request(type, body, timeout) : Promise.reject({ code: 'engine-stopped' }),
      send: (type, body) => engineRef.current?.send(type, body),
      reply: (re, body) => engineRef.current?.reply(re, body),
    },
    secrets: {
      profile: (id) => {
        const profile = store.resolve(id)
        return profile ? (profile.apiKey ?? '') : null
      },
      trigger: triggers.secret,
    },
    serverName: (id) => mcpStore.get(id)?.name ?? id,
    // L'elenco dei server nelle finestre si aggiorna con ciò che il motore ha letto (fonte F).
    serverSeen: (projectId, server) => {
      for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send('mcp:server', { projectId, server })
    },
    automations,
    automationsChanged: () => void followDocuments(),
    runEnded: (runId) => void follow.dropKey(`run:${runId}`).catch(() => undefined),
    // Il testo di un documento arrivato in una cartella osservata: solo per un'automazione su cartella consentita e accesa.
    // Solo PDF e Word; si ferma se l'automazione si spegne a metà (documents-access.ts).
    documentText: (path) =>
      documentTextFor({ triggers: () => grants.activeTriggers(), extract: (file, pages, signal) => documents.extract(file, pages, signal) }, path),
    // I vettori dei ricordi: il motore li chiede e li aggiorna passando da qui (memory.nearest, memory.changed).
    memory: createMemoryBridge({ documents, engine: engineCalls }),
  })
  const engine = new EngineHost({
    spawn: () =>
      utilityProcess.fork(join(__dirname, 'engine.js'), engineArgs(devEnv('ARNIA_OROLOGIO') === 'manuale'), {
        serviceName: 'Arnia motore',
        stdio: 'inherit',
        execArgv: [...ENGINE_EXEC_ARGV],
      }) as unknown as EngineChild,
    hello: () => ({ userData, ...config() }),
    onMessage: (message) => void runs.engineMessage(message),
    onExit: (code) => {
      console.error(`[arnia] il motore si è fermato (codice ${code})`)
      runs.engineStopped()
    },
    onGiveUp: () => {
      console.error('[arnia] il motore si è fermato troppe volte: non si riavvia più')
      engineGaveUp()
    },
  })
  engineRef.current = engine
  function sendConfig() {
    if (engine.alive) engine.send('config.update', config())
  }

  ipcMain.handle('run:start', (event: IpcMainInvokeEvent, request: unknown) => runs['run:start'](senderOf(event.sender), request))
  ipcMain.on('run:answer', (event: IpcMainEvent, answer: unknown) => runs['run:answer'](senderOf(event.sender), answer))
  ipcMain.on('run:stop', (event: IpcMainEvent, runId: unknown) => runs['run:stop'](senderOf(event.sender), runId))
  // Automazioni (pacchetto S). Il preload li espone con il pacchetto U. Nessuno porta a confirm.answer:
  // confirms:ask apre la finestra di sistema e la risposta la dà la persona lì.
  ipcMain.handle('automation:activate', (_event, req: unknown) => automations['automation:activate'](req))
  ipcMain.handle('automation:effects', (_event, req: unknown) => automations['automation:effects'](req))
  ipcMain.handle('automation:forget', (_event, id: unknown) => automations['automation:forget'](id))
  ipcMain.handle('confirms:list', () => automations['confirms:list']())
  ipcMain.handle('confirms:ask', (_event, id: unknown) => automations['confirms:ask'](id))
  ipcMain.handle('pending:answer', (_event, req: unknown) => automations['pending:answer'](req))
  // Il pannello delle automazioni (pacchetto U): elenco, pausa, accesa o spenta, "Esegui ora", Ferma tutto,
  // cronologia e domande in coda. Nessuno di questi canali dà un permesso: li decide il principale (sopra).
  ipcMain.handle('automations:list', () => automations['automations:list']())
  ipcMain.handle('automations:pause', (_event, paused: unknown) => automations['automations:pause'](paused))
  ipcMain.handle('automation:enabled', (_event, req: unknown) => automations['automation:enabled'](req))
  ipcMain.handle('automation:run-now', (_event, id: unknown) => automations['automation:run-now'](id))
  ipcMain.handle('runs:stop-all', () => automations['runs:stop-all']())
  ipcMain.handle('history:query', (_event, req: unknown) => automations['history:query'](req))
  ipcMain.handle('history:run', (_event, runId: unknown) => automations['history:run'](runId))
  // Le righe di sistema della Cronologia (sospensione, risveglio, fuso): il preload le espone con l'interfaccia.
  ipcMain.handle('history:system', (_event, req: unknown) => automations['history:system'](req))
  ipcMain.handle('pending:list', () => automations['pending:list']())
  // Il pannello delle automazioni: una seconda finestra, aperta da index.ts (la crea lì, come la prima).
  let openPanel: ((target: unknown) => void) | null = null
  ipcMain.on('panel:open', (_event, target: unknown) => openPanel?.(target))
  ipcMain.handle('automation:options', (_event, req: unknown) => automations['automation:options'](req))
  ipcMain.handle('history:rerun', (_event, runId: unknown) => automations['history:rerun'](runId))
  // Gli inneschi (C, W, E): la chiave del webhook si legge solo per un'automazione webhook consentita; le password
  // degli account email non tornano mai all'interfaccia.
  ipcMain.handle('webhook:secret', (_event, id: unknown) => triggers['webhook:secret'](id))
  ipcMain.handle('webhook:renew', (_event, id: unknown) => triggers['webhook:renew'](id))
  ipcMain.handle('mail:accounts', () => triggers['mail:accounts']())
  ipcMain.handle('mail:save', (_event, input: unknown) => triggers['mail:save'](input))
  ipcMain.handle('mail:test', (_event, id: unknown) => triggers['mail:test'](id))
  ipcMain.handle('mail:remove', (_event, id: unknown) => triggers['mail:remove'](id))

  setWindowHooks({
    onClose: files.onClose,
    onClosed: (contents) => {
      files.onClosed(contents)
      const sender = senders.get(contents.id)
      if (sender) runs.senderGone(sender)
      senders.delete(contents.id)
    },
  })

  // I Documenti dei progetti delle automazioni accese si seguono da subito, senza aspettare l'editor (all'avvio, anche
  // senza finestre) e a ogni cambio delle automazioni. Prima la risposta del motore a hello: solo lui ha le copie.
  const followDocuments = () =>
    followAutomations(
      {
        active: () => grants.activeTriggers().map(([id]) => id),
        snapshot: (id) => automations.snapshot(id),
        sources: (project) => sourcesOf(project, grants),
      },
      follow,
    ).catch(() => undefined)

  engine.start()
  void engine
    .ready()
    .then(() => followDocuments())
    .catch(() => undefined)
  void sweepDocuments()
  registered = {
    engine,
    documents,
    disableAutomation: async (id) => ((await automations['automation:enabled']({ id, on: false })) as { ok?: unknown }).ok === true,
    settings: () => settings,
    lang: () => lang,
    running: () => broker.all().length,
    onSettings: (listener) => void settingsListeners.push(listener),
    setPanelOpener: (open) => {
      openPanel = open
    },
    setMenuHooks: (hooks) => {
      menuHooks = hooks
      setMenu()
    },
    ...(app.isPackaged ? {} : { prove: { automations, tools, allowFolder: (project: string, folder: string) => grants.addFolder(project, folder) } }),
  }
  return registered
}
