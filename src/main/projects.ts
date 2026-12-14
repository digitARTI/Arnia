// I gestori della cartella dei progetti (projects:*). La logica sta in project-store.ts.
import { app, dialog, ipcMain, shell } from 'electron'
import { mkdir, rename } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { Project } from '../shared/project'
import { loadProject } from '../shared/project'
import { lastAfter } from '../shared/project-files'
import type { Settings } from '../shared/settings'
import { devEnv } from './dev'
import type { Origins } from './origins'
import type { ProjectIdentity } from './project-identity'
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
  /** Duplicare un progetto copia i suoi file caricati nei Documenti. */
  copyDocuments?: (fromId: string, toId: string) => Promise<void>
  /** Un file di progetto aperto, scritto o duplicato: i Documenti ricordano dove sta. */
  recorded?: (path: string, text: string) => void
  /** Un progetto spostato nel cestino: i Documenti lo cercano lì (`trashDirs`, null: il cestino del sistema). */
  trashed?: (projectId: string, path: string, trashDirs: string[] | null) => Promise<void>
  /** Il codice dei progetti aperti (project-identity.ts). */
  identity?: ProjectIdentity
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
    ...(ctx.copyDocuments ? { copyDocuments: ctx.copyDocuments } : {}),
    ...(ctx.recorded ? { recorded: ctx.recorded } : {}),
    ...(ctx.identity ? { identity: ctx.identity } : {}),
    ...(ctx.trashed ? { trashed: (id: string, path: string) => ctx.trashed!(id, path, fakeTrash ? [fakeTrash] : null) } : {}),
  })

  // Una migrazione alla volta: due richieste insieme (la pagina montata due volte) non copiano due volte.
  let migrating: Promise<number | undefined> | null = null
  const migrateOnce = async (): Promise<number | undefined> => {
    if (ctx.settings().migrated) return undefined
    const result = await store.migrate(ctx.recent()).catch(() => null)
    // Se la cartella non si è potuta preparare, o un file non si è copiato, si riprova al prossimo elenco.
    if (!result) return undefined
    ctx.setRecent(ctx.recent().map((path) => result.map[path] ?? path))
    if (result.failed === 0) ctx.setSettings({ migrated: true })
    return result.copied > 0 ? result.copied : undefined
  }

  ipcMain.handle('projects:list', async () => {
    migrating ??= migrateOnce().finally(() => (migrating = null))
    const migrated = await migrating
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
  // L'ultimo progetto segue le rinomine e il cestino: all'avvio si riapre quello giusto, oppure la pagina Progetti.
  const followLast = (change: Parameters<typeof lastAfter>[1]) => {
    const last = ctx.settings().lastProject
    const next = lastAfter(last, change)
    if (next !== last) ctx.setSettings({ lastProject: next })
  }
  ipcMain.handle('projects:rename', async (_event, args: { file?: unknown; name?: unknown }) => {
    if (!isString(args?.file) || !isString(args?.name)) return null
    const renamed = await store.rename(args.file, args.name)
    if (renamed) followLast({ renamed: args.file, to: renamed.file })
    return renamed
  })
  ipcMain.handle('projects:duplicate', (_event, file: unknown) => (isString(file) ? store.duplicate(file) : null))
  ipcMain.handle('projects:trash', async (_event, file: unknown) => {
    if (!isString(file)) return { ok: false }
    const trashed = await store.trash(file)
    if (trashed.ok) followLast({ trashed: file })
    return trashed
  })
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
    // L'ultimo progetto era nella cartella di prima: all'avvio non si riapre un omonimo della cartella nuova.
    ctx.setSettings({ projectsDir: result.filePaths[0], lastProject: null })
    return result.filePaths[0]
  })
  // La cartella dei progetti serve anche ai Documenti (services.ts).
  return store
}
