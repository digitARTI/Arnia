import { contextBridge, ipcRenderer } from 'electron'

// Unico punto di contatto tra interfaccia e sistema. L'interfaccia non vede Node né Electron:
// può solo chiamare queste funzioni. La forma è descritta in src/renderer/src/services.ts.
const deltaHandlers = new Map<string, (delta: string) => void>()
ipcRenderer.on('llm:delta', (_event, message: { requestId: string; delta: string }) => {
  deltaHandlers.get(message.requestId)?.(message.delta)
})

/** Un ascoltatore di un canale del processo principale; la funzione restituita lo toglie. */
const listen = (channel: string, handler: (message: unknown) => void) => {
  const listener = (_event: unknown, message: unknown) => handler(message)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

contextBridge.exposeInMainWorld('arnia', {
  platform: process.platform,
  openProject: () => ipcRenderer.invoke('project:open'),
  recentProjects: () => ipcRenderer.invoke('project:recent'),
  openRecent: (path: string) => ipcRenderer.invoke('project:open-recent', path),
  saveProject: (path: string | null, text: string, name: string) =>
    ipcRenderer.invoke('project:save', { path, text, name }),
  confirmDiscard: (name: string) => ipcRenderer.invoke('project:confirm-discard', name),
  setDirty: (name: string | null) => ipcRenderer.send('window:dirty', name),
  closeWindow: () => ipcRenderer.send('window:close'),
  onMenuCommand: (handler: (id: string) => void) => {
    const listener = (_event: unknown, id: string) => handler(id)
    ipcRenderer.on('menu:command', listener)
    return () => {
      ipcRenderer.removeListener('menu:command', listener)
    }
  },
  projects: {
    list: () => ipcRenderer.invoke('projects:list'),
    create: (project: unknown) => ipcRenderer.invoke('projects:create', project),
    open: (file: string) => ipcRenderer.invoke('projects:open', file),
    rename: (file: string, name: string) => ipcRenderer.invoke('projects:rename', { file, name }),
    duplicate: (file: string) => ipcRenderer.invoke('projects:duplicate', file),
    trash: (file: string) => ipcRenderer.invoke('projects:trash', file),
    importFrom: () => ipcRenderer.invoke('projects:import'),
    dir: () => ipcRenderer.invoke('projects:dir'),
    chooseDir: () => ipcRenderer.invoke('projects:choose-dir'),
  },
  screenReader: () => ipcRenderer.invoke('system:screen-reader'),
  forcedStart: () => ipcRenderer.invoke('system:forced-start'),
  getDraft: () => ipcRenderer.invoke('draft:get'),
  setDraft: (draft: unknown) => ipcRenderer.send('draft:set', draft),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch: unknown) => ipcRenderer.invoke('settings:set', patch),
  // Un'impostazione cambiata in un'altra finestra (l'editor o il pannello): arriva qui già salvata.
  onSettingsChanged: (handler: (message: unknown) => void) => listen('settings:changed', handler),
  listProfiles: () => ipcRenderer.invoke('profiles:list'),
  saveProfile: (input: unknown) => ipcRenderer.invoke('profiles:save', input),
  removeProfile: (id: string) => ipcRenderer.invoke('profiles:remove', id),
  listModels: (profile: string) => ipcRenderer.invoke('llm:models', profile),
  chat: async (request: { requestId: string }, onDelta: (delta: string) => void) => {
    deltaHandlers.set(request.requestId, onDelta)
    try {
      return await ipcRenderer.invoke('llm:chat', request)
    } finally {
      deltaHandlers.delete(request.requestId)
    }
  },
  abortChat: (requestId: string) => ipcRenderer.send('llm:abort', requestId),
  // La cartella vale solo per il progetto indicato (il suo codice).
  chooseFolder: (project?: string) => ipcRenderer.invoke('folder:choose', project),
  readProjectFile: () => ipcRenderer.invoke('project:read'),
  // Le esecuzioni: le fa il motore, l'interfaccia ne vede gli eventi. `path` è il file da cui il progetto
  // è stato aperto, se c'è: un progetto ricevuto chiede conferma con una finestra di sistema.
  startRun: (request: unknown) => ipcRenderer.invoke('run:start', request),
  onRunEvent: (handler: (message: unknown) => void) => listen('run:event', handler),
  onRunAsk: (handler: (message: unknown) => void) => listen('run:ask', handler),
  onRunEnded: (handler: (message: unknown) => void) => listen('run:ended', handler),
  // Una risposta di contenuto (testo, verdetto, passo per passo). I permessi li chiede il processo principale.
  answerRun: (runId: string, askId: string, answer: unknown) => ipcRenderer.send('run:answer', { runId, askId, answer }),
  stopRun: (runId: string) => ipcRenderer.send('run:stop', runId),
  listServers: (project?: string) => ipcRenderer.invoke('mcp:list', project),
  saveServer: (input: unknown) => ipcRenderer.invoke('mcp:save', input),
  removeServer: (id: string) => ipcRenderer.invoke('mcp:remove', id),
  // Un server letto dal motore durante un'esecuzione: `{ projectId, server }`.
  onServerSeen: (handler: (message: unknown) => void) => listen('mcp:server', handler),
  discoverServer: (id: string, fresh: boolean, project?: string) => ipcRenderer.invoke('mcp:discover', { id, fresh, project }),
  // "always" vale solo per il progetto indicato, e il processo principale chiede conferma con una finestra di sistema.
  setToolPolicy: (id: string, tool: string, policy: string, project?: string) => ipcRenderer.invoke('mcp:policy', { id, tool, policy, project }),
  notify: (title: string, body: string) => ipcRenderer.send('window:notify', { title, body }),

  // Le automazioni (pacchetto U). Attivarle, spegnere le domande sugli effetti, rispondere a una conferma o dare
  // "Approvato" passano da una finestra di sistema del principale: qui si chiede soltanto.
  activateAutomation: (request: unknown) => ipcRenderer.invoke('automation:activate', request),
  setAutomationEffects: (request: unknown) => ipcRenderer.invoke('automation:effects', request),
  forgetAutomation: (id: string) => ipcRenderer.invoke('automation:forget', id),
  listConfirms: () => ipcRenderer.invoke('confirms:list'),
  // Apre la finestra di sistema della conferma: l'interfaccia riceve solo com'è andata.
  askConfirm: (id: string) => ipcRenderer.invoke('confirms:ask', id),
  answerPending: (request: unknown) => ipcRenderer.invoke('pending:answer', request),
  getLoginItem: () => ipcRenderer.invoke('system:login'),
  setLoginItem: (on: boolean) => ipcRenderer.invoke('system:login-set', on),
  cleanupAutomations: () => ipcRenderer.invoke('system:cleanup'),
  // Il pannello delle automazioni (docs/tappa-3-U.md, "Per i collegamenti").
  listAutomations: () => ipcRenderer.invoke('automations:list'),
  saveAutomationOptions: (options: unknown) => ipcRenderer.invoke('automation:options', options),
  setAutomationEnabled: (id: string, enabled: boolean) => ipcRenderer.invoke('automation:enabled', { id, on: enabled }),
  runAutomationNow: (id: string) => ipcRenderer.invoke('automation:run-now', id),
  pauseAutomations: (paused: boolean) => ipcRenderer.invoke('automations:pause', paused),
  stopAll: () => ipcRenderer.invoke('runs:stop-all'),
  queryHistory: (request: unknown) => ipcRenderer.invoke('history:query', request),
  getRun: (runId: string) => ipcRenderer.invoke('history:run', runId),
  rerun: (runId: string) => ipcRenderer.invoke('history:rerun', runId),
  // Le righe di sistema (sospensione, risveglio, fuso, avvio, chiusura): `{ from?, to?, limit? }`.
  systemEvents: (filter: unknown) => ipcRenderer.invoke('history:system', filter),
  listPending: () => ipcRenderer.invoke('pending:list'),
  openPanel: (target: unknown) => ipcRenderer.send('panel:open', target),
  onPanelTarget: (handler: (message: unknown) => void) => listen('panel:target', handler),
  onAutomationsChanged: (handler: (message: unknown) => void) => listen('automations:changed', handler),
  onPendingCount: (handler: (message: unknown) => void) => listen('pending:count', handler),
  // Gli inneschi (C, W, E). La chiave del webhook si legge solo per un'automazione webhook già consentita; la password
  // di un account email va al principale, che la cifra, e non torna mai indietro.
  webhookSecret: (id: string) => ipcRenderer.invoke('webhook:secret', id),
  renewWebhookSecret: (id: string) => ipcRenderer.invoke('webhook:renew', id),
  listMailAccounts: () => ipcRenderer.invoke('mail:accounts'),
  saveMailAccount: (input: unknown) => ipcRenderer.invoke('mail:save', input),
  testMailAccount: (id: string) => ipcRenderer.invoke('mail:test', id),
  removeMailAccount: (id: string) => ipcRenderer.invoke('mail:remove', id),
  // I Documenti di un progetto, indicato con il nome del suo file nella cartella dei progetti. Cartelle e file si
  // scelgono con la finestra di sistema del principale: qui non passa nessun percorso da leggere.
  documents: {
    status: (projectFile: string) => ipcRenderer.invoke('documents:status', projectFile),
    skipped: (projectFile: string) => ipcRenderer.invoke('documents:skipped', projectFile),
    addFolder: (projectFile: string) => ipcRenderer.invoke('documents:addFolder', projectFile),
    authorize: (projectFile: string, path: string) => ipcRenderer.invoke('documents:authorize', projectFile, path),
    removeFolder: (projectFile: string, path: string) => ipcRenderer.invoke('documents:removeFolder', projectFile, path),
    upload: (projectFile: string) => ipcRenderer.invoke('documents:upload', projectFile),
    removeUpload: (projectFile: string, name: string) => ipcRenderer.invoke('documents:removeUpload', projectFile, name),
    pause: (projectFile: string) => ipcRenderer.invoke('documents:pause', projectFile),
    resume: (projectFile: string) => ipcRenderer.invoke('documents:resume', projectFile),
    rebuild: (projectFile: string) => ipcRenderer.invoke('documents:rebuild', projectFile),
    // `{ projectFile, status }`, dal processo dei documenti.
    onStatus: (handler: (message: unknown) => void) => listen('documents:status', handler),
  },
  // La memoria di un progetto (quaderni e ricordi), indicato con il nome del suo file nella cartella dei progetti.
  memory: {
    notebooks: (projectFile: string) => ipcRenderer.invoke('memory:notebooks', projectFile),
    list: (projectFile: string, notebook: string, before?: { at: number; id: string } | null) => ipcRenderer.invoke('memory:list', projectFile, notebook, before ?? null),
    get: (projectFile: string, memoryId: string) => ipcRenderer.invoke('memory:get', projectFile, memoryId),
    add: (projectFile: string, notebook: string, text: string) => ipcRenderer.invoke('memory:add', projectFile, notebook, text),
    update: (projectFile: string, memoryId: string, text: string) => ipcRenderer.invoke('memory:update', projectFile, memoryId, text),
    delete: (projectFile: string, memoryId: string) => ipcRenderer.invoke('memory:delete', projectFile, memoryId),
    search: (projectFile: string, notebook: string, question: string, limit?: number) => ipcRenderer.invoke('memory:search', projectFile, notebook, question, limit),
    createNotebook: (projectFile: string, notebook: string) => ipcRenderer.invoke('memory:createNotebook', projectFile, notebook),
    deleteTests: (projectFile: string, notebook: string) => ipcRenderer.invoke('memory:deleteTests', projectFile, notebook),
    renameNotebook: (projectFile: string, from: string, to: string) => ipcRenderer.invoke('memory:renameNotebook', projectFile, from, to),
    deleteNotebook: (projectFile: string, notebook: string) => ipcRenderer.invoke('memory:deleteNotebook', projectFile, notebook),
  },
})
