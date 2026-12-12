// I gestori della cartella dei progetti (projects:*). La logica sta in project-store.ts.
import { app, dialog, ipcMain, shell } from 'electron'
import { mkdir, rename } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { Project } from '../shared/project'
import { loadProject } from '../shared/project'
import type { Settings } from '../shared/settings'
import { devEnv } from './dev'
import type { Origins } from './origins'
import { createProjectStore } from './project-store'
import type { Texts } from './texts'
import { windowOf } from './windows'

const isString = (value: unknown): value is string => typeof value === 'string'

export function registerProjects(ctx: {
  t: () => Texts
  origins: Origins
  approve: (path: string) => void
  recent: () => string[]
  setRecent: (list: string[]) => void
  settings: () => Settings
  setSettings: (patch: Partial<Settings>) => void
}) {
  const defaultDir = () => join(app.getPath('documents'), 'Arnia')
  // Solo in sviluppo: una cartella fissa per le prove, e una cartella al posto del cestino.
  const fixedDir = devEnv('ARNIA_PROGETTI')
  const fakeTrash = devEnv('ARNIA_CESTINO')
  const dir = () => fixedDir ?? ctx.settings().projectsDir ?? defaultDir()
  const store = createProjectStore({
    dir,
    isDefaultDir: () => !!fixedDir || ctx.settings().projectsDir === null,
    trash: async (path) => {
      if (!fakeTrash) return shell.trashItem(path)
      await mkdir(fakeTrash, { recursive: true })
      await rename(path, join(fakeTrash, basename(path)))
    },
    origins: ctx.origins,
    approve: ctx.approve,
  })

  ipcMain.handle('projects:list', async () => {
    let migrated: number | undefined
    if (!ctx.settings().migrated) {
      const result = await store.migrate(ctx.recent()).catch(() => ({ copied: 0, map: {} as Record<string, string> }))
      ctx.setRecent(ctx.recent().map((path) => result.map[path] ?? path))
      ctx.setSettings({ migrated: true })
      if (result.copied > 0) migrated = result.copied
    }
    const list = await store.list()
    return migrated ? { ...list, migrated } : list
  })
  ipcMain.handle('projects:create', async (_event, input: unknown) => {
    const loaded = loadProject(input)
    if (!loaded.ok) return null
    const created = await store.create(loaded.project as Project)
    ctx.setSettings({ lastProject: created.file })
    return created
  })
  ipcMain.handle('projects:open', async (_event, file: unknown) => {
    if (!isString(file)) return null
    const opened = await store.open(file)
    if (opened) ctx.setSettings({ lastProject: opened.file })
    return opened
  })
  ipcMain.handle('projects:rename', (_event, args: { file?: unknown; name?: unknown }) =>
    isString(args?.file) && isString(args?.name) ? store.rename(args.file, args.name) : null,
  )
  ipcMain.handle('projects:duplicate', (_event, file: unknown) => (isString(file) ? store.duplicate(file) : null))
  ipcMain.handle('projects:trash', (_event, file: unknown) => (isString(file) ? store.trash(file) : { ok: false }))
  ipcMain.handle('projects:import', async (event) => {
    const fixed = devEnv('ARNIA_FILE')
    let source = fixed
    if (!source) {
      const win = windowOf(event.sender)
      const options = { properties: ['openFile' as const], filters: [{ name: ctx.t().filter, extensions: ['json'] }] }
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      if (result.canceled || !result.filePaths[0]) return null
      source = result.filePaths[0]
    }
    return store.importCopy(source)
  })
  ipcMain.handle('projects:dir', () => dir())
  ipcMain.handle('projects:choose-dir', async (event) => {
    const win = windowOf(event.sender)
    const options = { properties: ['openDirectory' as const, 'createDirectory' as const] }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths[0]) return null
    ctx.setSettings({ projectsDir: result.filePaths[0] })
    return result.filePaths[0]
  })
}
