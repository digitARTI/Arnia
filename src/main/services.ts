// Servizi del processo principale: file di progetto, menu, avviso alla chiusura, chiamate al modello.
import { app, dialog, ipcMain, Menu, Notification, safeStorage, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { readFile, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { accelerator, COMMANDS, menuOwnsKeys, type CommandId } from '../shared/commands'
import type { Lang } from '../shared/modules'
import { listModels, LlmError, streamChat, type ChatMessage, type ToolSpec } from '../shared/openai'
import { toolDef } from '../shared/tools'
import { DEFAULT_SETTINGS, mergeSettings, type Settings } from '../shared/settings'
import { ProfileStore, type SaveProfileInput } from './profiles'
import { runTool, ToolError } from './tools'
import { knowledge } from './knowledge'
import { McpHub, McpStore, type McpPolicy, type SaveMcpInput } from './mcp'

const MAX_FILE_BYTES = 5 * 1024 * 1024
const MAX_RECENT = 8

const texts = {
  it: {
    file: 'File',
    edit: 'Modifica',
    agent: 'Agente',
    view: 'Vista',
    help: 'Aiuto',
    quit: 'Esci',
    cut: 'Taglia',
    copy: 'Copia',
    paste: 'Incolla',
    selectAll: 'Seleziona tutto',
    zoomIn: 'Ingrandisci',
    zoomOut: 'Riduci',
    zoomReset: 'Dimensione normale',
    devTools: 'Strumenti di sviluppo',
    filter: 'Progetti di Arnia',
    unsaved: 'Salvare le modifiche a {name}?',
    unsavedDetail: 'Se non salvi, le modifiche andranno perse.',
    save: 'Salva',
    discard: 'Non salvare',
    cancel: 'Annulla',
  },
  en: {
    file: 'File',
    edit: 'Edit',
    agent: 'Agent',
    view: 'View',
    help: 'Help',
    quit: 'Quit',
    cut: 'Cut',
    copy: 'Copy',
    paste: 'Paste',
    selectAll: 'Select all',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    zoomReset: 'Actual size',
    devTools: 'Developer tools',
    filter: 'Arnia projects',
    unsaved: 'Save the changes to {name}?',
    unsavedDetail: 'If you don’t save, your changes will be lost.',
    save: 'Save',
    discard: 'Don’t save',
    cancel: 'Cancel',
  },
} as const

export function appLang(): Lang {
  return app.getLocale().toLowerCase().startsWith('it') ? 'it' : 'en'
}

function buildMenu(win: BrowserWindow, lang: Lang, shortcuts: Record<string, string>): Menu {
  const t = texts[lang]
  const mac = process.platform === 'darwin'
  // Su Windows e Linux i tasti li gestisce l'interfaccia e il menu li mostra soltanto.
  // Su Mac il menu risponde da sé ai tasti con Cmd validi ovunque (menuOwnsKeys) e
  // l'interfaccia li lascia a lui; gli altri sono solo mostrati, come altrove.
  const item = (id: CommandId): MenuItemConstructorOptions => ({
    label: COMMANDS[id].label[lang],
    accelerator: accelerator(id, shortcuts, mac),
    registerAccelerator: !mac ? false : menuOwnsKeys(id, shortcuts),
    click: () => win.webContents.send('menu:command', id),
  })
  const separator: MenuItemConstructorOptions = { type: 'separator' }
  const template: MenuItemConstructorOptions[] = [
    ...(mac ? [{ role: 'appMenu' } as MenuItemConstructorOptions] : []),
    {
      label: t.file,
      submenu: [item('new'), item('template'), item('describe'), item('open'), item('recent'), separator, item('save'), item('saveAs'), separator, item('settings'), separator, { role: 'quit', label: t.quit }],
    },
    {
      label: t.edit,
      submenu: [
        item('undo'),
        item('redo'),
        separator,
        { role: 'cut', label: t.cut },
        { role: 'copy', label: t.copy },
        { role: 'paste', label: t.paste },
        { role: 'selectAll', label: t.selectAll },
      ],
    },
    {
      label: t.agent,
      submenu: [
        item('add'),
        item('connect'),
        item('disconnect'),
        item('goto'),
        item('rename'),
        item('duplicate'),
        item('moveUp'),
        item('moveDown'),
        item('delete'),
        separator,
        item('run'),
        item('runStep'),
        item('resume'),
        item('runFrom'),
        item('stop'),
        item('chat'),
        separator,
        item('testModel'),
        item('services'),
        item('servers'),
        separator,
        item('powers'),
        item('tests'),
        item('runTests'),
        item('limits'),
        item('variables'),
      ],
    },
    {
      label: t.view,
      submenu: [
        item('palette'),
        item('diagram'),
        item('experience'),
        item('nextZone'),
        item('prevZone'),
        separator,
        { role: 'zoomIn', label: t.zoomIn },
        { role: 'zoomOut', label: t.zoomOut },
        { role: 'resetZoom', label: t.zoomReset },
        ...(app.isPackaged ? [] : [separator, { role: 'toggleDevTools', label: t.devTools } as MenuItemConstructorOptions]),
      ],
    },
    { label: t.help, submenu: [item('help'), item('shortcuts')] },
  ]
  return Menu.buildFromTemplate(template)
}

const isString = (value: unknown): value is string => typeof value === 'string'

export function registerServices(win: BrowserWindow): void {
  const settingsFile = join(app.getPath('userData'), 'settings.json')
  let settings: Settings = DEFAULT_SETTINGS
  try {
    settings = mergeSettings(DEFAULT_SETTINGS, JSON.parse(readFileSync(settingsFile, 'utf8')))
  } catch {
    // Primo avvio o file illeggibile: valgono le impostazioni predefinite.
  }
  const langOf = (): Lang => (settings.lang === 'system' ? appLang() : settings.lang)
  let lang = langOf()
  let t: (typeof texts)[Lang] = texts[lang]
  Menu.setApplicationMenu(buildMenu(win, lang, settings.shortcuts))

  // L'interfaccia può scrivere solo nei file che la persona ha scelto in una finestra di sistema.
  const approved = new Set<string>()
  const filters = () => [{ name: t.filter, extensions: ['json'] }]

  // Gli ultimi progetti aperti o salvati, dal più recente.
  const recentFile = join(app.getPath('userData'), 'recent.json')
  let recent: string[] = []
  try {
    const data: unknown = JSON.parse(readFileSync(recentFile, 'utf8'))
    if (Array.isArray(data)) recent = data.filter(isString).slice(0, MAX_RECENT)
  } catch {
    // Nessun elenco ancora.
  }
  const setRecent = (list: string[]) => {
    recent = list.slice(0, MAX_RECENT)
    try {
      writeFileSync(recentFile, JSON.stringify(recent, null, 2), 'utf8')
    } catch (error) {
      console.error('Elenco dei recenti non salvato:', error)
    }
  }
  const remember = (path: string) => setRecent([path, ...recent.filter((p) => p !== path)])
  const readProject = async (path: string) => {
    if ((await stat(path)).size > MAX_FILE_BYTES) return { path, text: null }
    approved.add(path)
    remember(path)
    return { path, text: await readFile(path, 'utf8') }
  }

  // Solo in sviluppo: un percorso fisso al posto delle finestre di sistema, per le prove automatiche.
  const fixedFile = !app.isPackaged ? process.env.ARNIA_FILE : undefined

  ipcMain.handle('project:open', async () => {
    if (fixedFile) return readProject(fixedFile)
    const result = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: filters() })
    const path = result.filePaths[0]
    if (result.canceled || !path) return null
    return readProject(path)
  })

  // Salvataggio automatico: una bozza del progetto con modifiche non salvate.
  // Se l'app si chiude bene la bozza viene tolta; se resta, al prossimo avvio si recupera.
  const draftFile = join(app.getPath('userData'), 'bozza.json')
  // Un progetto da includere in un altro: si legge e basta, senza metterlo tra i recenti
  // né autorizzarne la scrittura. In sviluppo ARNIA_SOTTO sostituisce la finestra di sistema.
  const fixedSub = !app.isPackaged ? process.env.ARNIA_SOTTO : undefined
  ipcMain.handle('project:read', async () => {
    let path = fixedSub
    if (!path) {
      const result = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: filters() })
      if (result.canceled || !result.filePaths[0]) return null
      path = result.filePaths[0]
    }
    if ((await stat(path)).size > MAX_FILE_BYTES) return { path, text: null }
    return { path, text: await readFile(path, 'utf8') }
  })

  ipcMain.handle('draft:get', () => {
    try {
      const data = JSON.parse(readFileSync(draftFile, 'utf8')) as { path?: unknown; text?: unknown }
      if (!isString(data.text)) return null
      const path = isString(data.path) ? data.path : null
      if (path) approved.add(path)
      return { path, text: data.text }
    } catch {
      return null
    }
  })
  ipcMain.on('draft:set', (_event, draft: { path?: unknown; text?: unknown } | null) => {
    try {
      if (!draft || !isString(draft.text) || draft.text.length > MAX_FILE_BYTES) return rmSync(draftFile, { force: true })
      const path = isString(draft.path) && approved.has(draft.path) ? draft.path : null
      const temporary = `${draftFile}.tmp`
      writeFileSync(temporary, JSON.stringify({ path, text: draft.text }), 'utf8')
      renameSync(temporary, draftFile)
    } catch (error) {
      console.error('Bozza non salvata:', error)
    }
  })
  win.on('closed', () => rmSync(draftFile, { force: true }))

  ipcMain.handle('project:recent', () => recent)
  // Si riapre solo un file che è nell'elenco: l'interfaccia non può chiedere un percorso qualsiasi.
  ipcMain.handle('project:open-recent', async (_event, path: unknown) => {
    if (!isString(path) || !recent.includes(path)) return null
    try {
      return await readProject(path)
    } catch {
      setRecent(recent.filter((p) => p !== path))
      return { path, text: null, missing: true }
    }
  })

  ipcMain.handle('project:save', async (_event, args: { path: unknown; text: unknown; name: unknown }) => {
    if (!isString(args.text) || args.text.length > MAX_FILE_BYTES) return null
    let path = isString(args.path) && approved.has(args.path) ? args.path : null
    if (!path && fixedFile) {
      path = fixedFile
      approved.add(path)
    }
    if (!path) {
      const suggested = isString(args.name) ? args.name.replace(/[^a-z0-9-]/gi, '-') : 'progetto'
      const result = await dialog.showSaveDialog(win, { defaultPath: `${suggested}.arnia.json`, filters: filters() })
      if (result.canceled || !result.filePath) return null
      path = result.filePath
      approved.add(path)
    }
    // Scrittura in due tempi: un arresto a metà non lascia un file troncato.
    const temporary = `${path}.tmp`
    await writeFile(temporary, args.text, 'utf8')
    await rename(temporary, path)
    remember(path)
    return path
  })

  const askUnsaved = (name: string): number =>
    dialog.showMessageBoxSync(win, {
      type: 'warning',
      message: t.unsaved.replace('{name}', name),
      detail: t.unsavedDetail,
      buttons: [t.save, t.discard, t.cancel],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    })

  ipcMain.handle('project:confirm-discard', (_event, name: unknown) => {
    return (['save', 'discard', 'cancel'] as const)[askUnsaved(isString(name) ? name : '')]
  })

  let dirty: { name: string } | null = null
  let closing = false
  ipcMain.on('window:dirty', (_event, name: unknown) => {
    dirty = isString(name) ? { name } : null
  })
  ipcMain.on('window:close', () => {
    closing = true
    win.close()
  })
  win.on('close', (event) => {
    if (!dirty || closing) return
    event.preventDefault()
    const choice = askUnsaved(dirty.name)
    if (choice === 0) win.webContents.send('menu:command', 'saveAndClose')
    else if (choice === 1) {
      closing = true
      win.close()
    }
  })

  const store = new ProfileStore(
    join(app.getPath('userData'), 'services.json'),
    {
      available: () => safeStorage.isEncryptionAvailable(),
      encrypt: (text) => safeStorage.encryptString(text).toString('base64'),
      decrypt: (data) => safeStorage.decryptString(Buffer.from(data, 'base64')),
    },
    lang,
  )
  ipcMain.handle('profiles:list', () => store.list())
  ipcMain.handle('profiles:save', (_event, input: SaveProfileInput) => {
    const clean: SaveProfileInput = {}
    for (const field of ['id', 'name', 'baseUrl', 'key'] as const) {
      if (isString(input?.[field])) clean[field] = input[field]
    }
    return store.save(clean)
  })
  ipcMain.handle('profiles:remove', (_event, id: unknown) => {
    if (isString(id)) store.remove(id)
  })

  ipcMain.handle('settings:get', () => settings)
  ipcMain.handle('settings:set', (_event, patch: unknown) => {
    settings = mergeSettings(settings, patch)
    try {
      writeFileSync(settingsFile, JSON.stringify(settings, null, 2), 'utf8')
    } catch (error) {
      console.error('Impostazioni non salvate:', error)
    }
    lang = langOf()
    t = texts[lang]
    store.setLang(lang)
    Menu.setApplicationMenu(buildMenu(win, lang, settings.shortcuts))
    return settings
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

  // Le cartelle di lavoro degli agenti. Un progetto può nominare qualunque cartella, ma gli
  // strumenti lavorano solo in quelle che la persona ha scelto su questo computer con la finestra di sistema.
  const foldersFile = join(app.getPath('userData'), 'folders.json')
  const folders = new Set<string>()
  try {
    const data: unknown = JSON.parse(readFileSync(foldersFile, 'utf8'))
    if (Array.isArray(data)) for (const folder of data.filter(isString)) folders.add(folder)
  } catch {
    // Nessuna cartella autorizzata ancora.
  }
  const approveFolder = (folder: string): string => {
    folders.add(folder)
    try {
      writeFileSync(foldersFile, JSON.stringify([...folders], null, 2), 'utf8')
    } catch (error) {
      console.error('Elenco delle cartelle non salvato:', error)
    }
    return folder
  }
  // Solo in sviluppo: una cartella fissa al posto della finestra di sistema, per le prove automatiche.
  const fixedFolder = !app.isPackaged ? process.env.ARNIA_CARTELLA : undefined
  ipcMain.handle('folder:choose', async () => {
    if (fixedFolder) return approveFolder(fixedFolder)
    const result = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] })
    return result.canceled || !result.filePaths[0] ? null : approveFolder(result.filePaths[0])
  })

  // Il progetto aspetta la persona: se la finestra non è in primo piano, lo dice una notifica di sistema.
  let lastNotice: Notification | null = null
  ipcMain.on('window:notify', (_event, req: { title: unknown; body: unknown }) => {
    if (win.isDestroyed() || win.isFocused()) return
    win.flashFrame(true)
    win.once('focus', () => win.flashFrame(false))
    if (!Notification.isSupported()) return
    lastNotice?.close()
    const notice = new Notification({ title: String(req?.title ?? '').slice(0, 120), body: String(req?.body ?? '').slice(0, 300) })
    notice.on('click', () => {
      if (win.isDestroyed()) return
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    })
    notice.show()
    lastNotice = notice
    if (!app.isPackaged && process.env.ARNIA_PROVA) console.log('[prova] notifica:', String(req?.title ?? ''))
  })

  // I server MCP: li aggiunge la persona, e solo i loro strumenti noti e non esclusi si possono usare.
  const mcpStore = new McpStore(join(app.getPath('userData'), 'mcp.json'), {
    available: () => safeStorage.isEncryptionAvailable(),
    encrypt: (text) => safeStorage.encryptString(text).toString('base64'),
    decrypt: (data) => safeStorage.decryptString(Buffer.from(data, 'base64')),
  })
  const hub = new McpHub(mcpStore)
  app.on('will-quit', () => hub.closeAll())
  ipcMain.handle('mcp:list', () => mcpStore.list())
  ipcMain.handle('mcp:save', (_event, input: SaveMcpInput) => {
    const clean: SaveMcpInput = {}
    for (const field of ['name', 'kind', 'target', 'token'] as const) {
      if (isString(input?.[field])) clean[field] = input[field]
    }
    return mcpStore.save(clean)
  })
  ipcMain.handle('mcp:remove', (_event, id: unknown) => {
    if (!isString(id)) return
    hub.close(id)
    mcpStore.remove(id)
  })
  ipcMain.handle('mcp:discover', async (_event, req: { id: unknown; fresh: unknown }) => {
    if (!isString(req?.id) || !mcpStore.get(req.id)) return { ok: false as const, code: 'unknown-server', message: String(req?.id) }
    if (req.fresh === true) hub.close(req.id)
    try {
      return { ok: true as const, server: await hub.discover(req.id) }
    } catch (error) {
      return { ok: false as const, code: 'failed', message: error instanceof Error ? error.message : String(error) }
    }
  })
  ipcMain.handle('mcp:policy', (_event, req: { id: unknown; tool: unknown; policy: unknown }) => {
    if (!isString(req?.id) || !isString(req.tool) || !['ask', 'always', 'off'].includes(req.policy as string)) return null
    return mcpStore.setPolicy(req.id, req.tool, req.policy as McpPolicy)
  })

  ipcMain.handle('tool:run', async (_event, req: { requestId: unknown; name: unknown; args: unknown; folder: unknown; server?: unknown }) => {
    if (isString(req.server)) {
      if (!isString(req.name) || !isString(req.requestId) || !mcpStore.knows(req.server, req.name) || mcpStore.policy(req.server, req.name) === 'off') {
        return { ok: false as const, code: 'unknown-tool', message: 'This tool is not available.' }
      }
      const controller = new AbortController()
      running.set(req.requestId, controller)
      try {
        const args = typeof req.args === 'object' && req.args !== null ? (req.args as Record<string, unknown>) : {}
        return { ok: true as const, text: await hub.callTool(req.server, req.name, args, controller.signal) }
      } catch (error) {
        if (controller.signal.aborted) return { ok: false as const, code: 'aborted', message: '' }
        return { ok: false as const, code: 'failed', message: error instanceof Error ? error.message : String(error) }
      } finally {
        running.delete(req.requestId)
      }
    }
    // Il modulo Conoscenza legge i documenti di una cartella: vale la stessa regola delle cartelle di lavoro.
    if (req.name === 'knowledge') {
      if (!isString(req.requestId)) return { ok: false as const, code: 'unknown-tool', message: 'knowledge' }
      if (!(isString(req.folder) && folders.has(req.folder))) return { ok: false as const, code: 'folder-not-approved', message: '' }
      const controller = new AbortController()
      running.set(req.requestId, controller)
      try {
        const args = typeof req.args === 'object' && req.args !== null ? (req.args as Record<string, unknown>) : {}
        return { ok: true as const, text: JSON.stringify(await knowledge(req.folder, args, controller.signal)) }
      } catch (error) {
        if (controller.signal.aborted) return { ok: false as const, code: 'aborted', message: '' }
        return {
          ok: false as const,
          code: error instanceof ToolError ? error.code : 'failed',
          message: error instanceof Error ? error.message : String(error),
        }
      } finally {
        running.delete(req.requestId)
      }
    }
    const def = isString(req.name) ? toolDef(req.name) : undefined
    if (!def || !isString(req.requestId)) return { ok: false as const, code: 'unknown-tool', message: String(req.name) }
    const usesFolder = def.enabledBy !== 'web'
    if (usesFolder && !(isString(req.folder) && folders.has(req.folder))) {
      return { ok: false as const, code: 'folder-not-approved', message: '' }
    }
    const args = typeof req.args === 'object' && req.args !== null ? (req.args as Record<string, unknown>) : {}
    const controller = new AbortController()
    running.set(req.requestId, controller)
    try {
      const text = await runTool(def.name, args, { folder: usesFolder ? (req.folder as string) : undefined, signal: controller.signal })
      return { ok: true as const, text }
    } catch (error) {
      if (controller.signal.aborted) return { ok: false as const, code: 'aborted', message: '' }
      return {
        ok: false as const,
        code: error instanceof ToolError ? error.code : 'failed',
        message: error instanceof Error ? error.message : String(error),
      }
    } finally {
      running.delete(req.requestId)
    }
  })
}
