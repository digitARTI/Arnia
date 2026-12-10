// Servizi del processo principale: file di progetto, menu, avviso alla chiusura, chiamate al modello.
import { app, dialog, ipcMain, Menu, Notification, safeStorage, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { readFile, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { accelerator, COMMANDS, menuOwnsKeys, type CommandId } from '../shared/commands'
import type { Lang } from '../shared/modules'
import { listModels, LlmError, streamChat, type ChatMessage, type ToolSpec } from '../shared/openai'
import { DEFAULT_SETTINGS, mergeSettings, type Settings } from '../shared/settings'
import { devEnv } from './dev'
import { ToolGate, type Confirmation } from './gate'
import { Grants } from './grants'
import { createToolHandlers } from './handlers/tools'
import { ProfileStore, type SaveProfileInput } from './profiles'
import { Origins } from './origins'
import { runTool } from './tools'
import { knowledge } from './knowledge'
import { McpHub, McpStore } from './mcp'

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
    allow: 'Consenti',
    refuse: 'Rifiuta',
    write: '{module} vuole scrivere il file {path}.',
    writeDetail: 'Inizio del contenuto:\n\n{content}',
    serverTool: '{module} vuole usare lo strumento {tool} del server {server}.',
    serverToolDetail: 'Arnia non può sapere che cosa farà lo strumento. Consenti solo se ti fidi del server.\n\nDati inviati:\n{args}',
    site: '{module} vuole aprire il sito {site}.',
    siteDetail: 'In questa esecuzione sono stati letti file o documenti di questo computer: l’indirizzo potrebbe contenerne una parte e mandarla al sito.\n\nIndirizzo completo:\n{url}',
    serverCommand: 'Aggiungere il server {name}?',
    serverCommandDetail: 'Arnia eseguirà su questo computer il comando qui sotto, con i tuoi permessi. Aggiungilo solo se sai che cosa fa.\n\n{command}',
    serverAlways: 'Consentire sempre lo strumento {tool} del server {server} nel progetto {project}?',
    serverAlwaysDetail: 'Nel progetto {project} lo strumento partirà senza chiedere. Negli altri progetti continuerà a chiedere.\n\nServer: {target}',
    consent: 'Eseguire il progetto {project}?',
    consentDetail: 'Questo progetto non è stato creato né salvato con Arnia su questo computer. Ecco che cosa può fare:\n\n{lines}',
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
    allow: 'Allow',
    refuse: 'Refuse',
    write: '{module} wants to write the file {path}.',
    writeDetail: 'Beginning of the content:\n\n{content}',
    serverTool: '{module} wants to use the tool {tool} of the server {server}.',
    serverToolDetail: 'Arnia cannot know what the tool will do. Allow only if you trust the server.\n\nData sent:\n{args}',
    site: '{module} wants to open the site {site}.',
    siteDetail: 'This run has read files or documents of this computer: the address could contain part of them and send it to the site.\n\nFull address:\n{url}',
    serverCommand: 'Add the server {name}?',
    serverCommandDetail: 'Arnia will run the command below on this computer, with your permissions. Add it only if you know what it does.\n\n{command}',
    serverAlways: 'Always allow the tool {tool} of the server {server} in the project {project}?',
    serverAlwaysDetail: 'In the project {project} the tool will run without asking. In other projects it will keep asking.\n\nServer: {target}',
    consent: 'Run the project {project}?',
    consentDetail: 'This project was not created or saved with Arnia on this computer. This is what it can do:\n\n{lines}',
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
const fill = (text: string, values: Record<string, unknown>): string =>
  text.replace(/\{(\w+)\}/g, (_, key: string) => (typeof values[key] === 'string' ? (values[key] as string) : ''))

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
  // Da dove viene ogni file di progetto: salvato da Arnia su questo computer, o ricevuto.
  const origins = new Origins(join(app.getPath('userData'), 'origini.json'))
  const readProject = async (path: string) => {
    if ((await stat(path)).size > MAX_FILE_BYTES) return { path, text: null }
    approved.add(path)
    remember(path)
    return { path, text: await readFile(path, 'utf8'), origin: origins.of(path) }
  }

  // Solo in sviluppo: un percorso fisso al posto delle finestre di sistema, per le prove automatiche.
  const fixedFile = devEnv('ARNIA_FILE')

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
  const fixedSub = devEnv('ARNIA_SOTTO')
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
    origins.saved(path, args.text)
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
    if (devEnv('ARNIA_PROVA')) console.log('[prova] notifica:', String(req?.title ?? ''))
  })

  // I server MCP: li aggiunge la persona, e solo i loro strumenti noti e non esclusi si possono usare.
  const mcpStore = new McpStore(join(app.getPath('userData'), 'mcp.json'), {
    available: () => safeStorage.isEncryptionAvailable(),
    encrypt: (text) => safeStorage.encryptString(text).toString('base64'),
    decrypt: (data) => safeStorage.decryptString(Buffer.from(data, 'base64')),
  })
  const hub = new McpHub(mcpStore)
  app.on('will-quit', () => hub.closeAll())
  // Le autorizzazioni della persona, legate al progetto: cartelle e "Consenti sempre" dei server.
  // Il vecchio folders.json, che valeva per tutti i progetti, non si legge più: ogni progetto sceglie le sue cartelle.
  const grants = new Grants(join(app.getPath('userData'), 'autorizzazioni.json'))

  // Le domande del processo principale: una finestra di sistema, che uno script dell'interfaccia non può simulare.
  // Solo in sviluppo, ARNIA_CONFERME=si oppure =no risponde da sé, per le prove automatiche.
  const fixedAnswer = devEnv('ARNIA_CONFERME')
  const confirm = async (q: Confirmation): Promise<boolean> => {
    if (fixedAnswer === 'si' || fixedAnswer === 'no') {
      console.log(`[prova] conferma ${q.kind}: ${fixedAnswer}`)
      return fixedAnswer === 'si'
    }
    if (win.isDestroyed()) return false
    const clip = (text: string, max = 1500) => (text.length > max ? `${text.slice(0, max)}…` : text)
    const [message, detail] =
      q.kind === 'write'
        ? [fill(t.write, q), fill(t.writeDetail, { content: clip(q.content) })]
        : q.kind === 'server-tool'
          ? [fill(t.serverTool, q), fill(t.serverToolDetail, { args: clip(JSON.stringify(q.args, null, 2)) })]
          : q.kind === 'site'
            ? [fill(t.site, q), fill(t.siteDetail, { url: clip(q.url) })]
            : q.kind === 'server-command'
              ? [fill(t.serverCommand, q), fill(t.serverCommandDetail, { command: clip(q.command) })]
              : q.kind === 'server-always'
                ? [fill(t.serverAlways, q), fill(t.serverAlwaysDetail, q)]
                : [fill(t.consent, q), fill(t.consentDetail, { lines: q.lines.map((line) => `- ${line}`).join('\n') })]
    if (!win.isFocused()) win.flashFrame(true)
    const { response } = await dialog.showMessageBox(win, {
      type: q.kind === 'server-command' || q.kind === 'consent' ? 'warning' : 'question',
      message,
      detail,
      buttons: [t.allow, t.refuse],
      // Invio e Esc scelgono "Rifiuta": consentire richiede una scelta esplicita.
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    })
    win.flashFrame(false)
    return response === 0
  }

  // Solo in sviluppo: una cartella fissa al posto della finestra di sistema, per le prove automatiche.
  const fixedFolder = devEnv('ARNIA_CARTELLA')
  const handlers = createToolHandlers({
    gate: new ToolGate({ grants, mcp: mcpStore, confirm }),
    grants,
    mcp: mcpStore,
    hub,
    runTool,
    knowledge,
    confirm,
    chooseFolder: async () => {
      if (fixedFolder) return fixedFolder
      const result = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] })
      return result.canceled || !result.filePaths[0] ? null : result.filePaths[0]
    },
    origins: { of: (path) => (approved.has(path) ? origins.of(path) : null), trust: (path) => origins.trust(path) },
    running,
    lang: () => lang,
  })
  ipcMain.handle('run:begin', (_event, req: unknown) => handlers['run:begin'](req))
  ipcMain.on('run:end', (_event, runId: unknown) => handlers['run:end'](runId))
  ipcMain.handle('tool:run', (_event, req: unknown) => handlers['tool:run'](req))
  ipcMain.handle('folder:choose', (_event, project: unknown) => handlers['folder:choose'](project))
  ipcMain.handle('mcp:list', (_event, project: unknown) => handlers['mcp:list'](project))
  ipcMain.handle('mcp:save', (_event, input: unknown) => handlers['mcp:save'](input))
  ipcMain.handle('mcp:remove', (_event, id: unknown) => {
    if (!isString(id)) return
    hub.close(id)
    mcpStore.remove(id)
  })
  ipcMain.handle('mcp:discover', (_event, req: unknown) => handlers['mcp:discover'](req))
  ipcMain.handle('mcp:policy', (_event, req: unknown) => handlers['mcp:policy'](req))
}
