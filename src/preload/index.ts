import { contextBridge, ipcRenderer } from 'electron'

// Unico punto di contatto tra interfaccia e sistema. L'interfaccia non vede Node né Electron:
// può solo chiamare queste funzioni. La forma è descritta in src/renderer/src/services.ts.
const deltaHandlers = new Map<string, (delta: string) => void>()
ipcRenderer.on('llm:delta', (_event, message: { requestId: string; delta: string }) => {
  deltaHandlers.get(message.requestId)?.(message.delta)
})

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
  getDraft: () => ipcRenderer.invoke('draft:get'),
  setDraft: (draft: unknown) => ipcRenderer.send('draft:set', draft),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch: unknown) => ipcRenderer.invoke('settings:set', patch),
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
  chooseFolder: () => ipcRenderer.invoke('folder:choose'),
  readProjectFile: () => ipcRenderer.invoke('project:read'),
  runTool: (request: unknown) => ipcRenderer.invoke('tool:run', request),
  listServers: () => ipcRenderer.invoke('mcp:list'),
  saveServer: (input: unknown) => ipcRenderer.invoke('mcp:save', input),
  removeServer: (id: string) => ipcRenderer.invoke('mcp:remove', id),
  discoverServer: (id: string, fresh: boolean) => ipcRenderer.invoke('mcp:discover', { id, fresh }),
  setToolPolicy: (id: string, tool: string, policy: string) => ipcRenderer.invoke('mcp:policy', { id, tool, policy }),
  notify: (title: string, body: string) => ipcRenderer.send('window:notify', { title, body }),
})
