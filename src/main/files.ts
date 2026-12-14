// I file di progetto: aprire, leggere un progetto da includere, salvare, recenti, bozza, modifiche non salvate.
// I gestori si registrano una volta; la finestra di ogni richiesta è quella del mittente.
import { app, dialog, ipcMain, type BrowserWindow, type OpenDialogOptions, type SaveDialogOptions } from 'electron'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { readFile, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { askUnsaved } from './confirm'
import { devEnv } from './dev'
import { Origins } from './origins'
import type { ProjectIdentity } from './project-identity'
import type { Texts } from './texts'
import { windowOf } from './windows'

const MAX_FILE_BYTES = 5 * 1024 * 1024
const MAX_RECENT = 8

const isString = (value: unknown): value is string => typeof value === 'string'

const openDialog = (win: BrowserWindow | null, options: OpenDialogOptions) => (win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options))
const saveDialog = (win: BrowserWindow | null, options: SaveDialogOptions) => (win ? dialog.showSaveDialog(win, options) : dialog.showSaveDialog(options))

/**
 * `recorded`: un file di progetto appena aperto o salvato, con il suo testo (i Documenti ricordano dove sta).
 * `identity`: un file aperto o letto con il codice di un altro progetto vivo ne riceve uno nuovo (project-identity.ts).
 */
export function registerFiles(t: () => Texts, recorded?: (path: string, text: string) => void, identity?: Pick<ProjectIdentity, 'claim' | 'saved'>) {
  // L'interfaccia può scrivere solo nei file che la persona ha scelto in una finestra di sistema.
  const approved = new Set<string>()
  const filters = () => [{ name: t().filter, extensions: ['json'] }]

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
  const claim = (path: string, text: string) => (identity ? identity.claim(path, text) : Promise.resolve({ text }))
  const readProject = async (path: string) => {
    if ((await stat(path)).size > MAX_FILE_BYTES) return { path, text: null }
    approved.add(path)
    remember(path)
    const claimed = await claim(path, await readFile(path, 'utf8'))
    recorded?.(path, claimed.text)
    return { ...claimed, path, origin: origins.of(path) }
  }

  // Solo in sviluppo: un percorso fisso al posto delle finestre di sistema, per le prove automatiche.
  const fixedFile = devEnv('ARNIA_FILE')

  ipcMain.handle('project:open', async (event) => {
    if (fixedFile) return readProject(fixedFile)
    const result = await openDialog(windowOf(event.sender), { properties: ['openFile'], filters: filters() })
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
  ipcMain.handle('project:read', async (event) => {
    let path = fixedSub
    if (!path) {
      const result = await openDialog(windowOf(event.sender), { properties: ['openFile'], filters: filters() })
      if (result.canceled || !result.filePaths[0]) return null
      path = result.filePaths[0]
    }
    if ((await stat(path)).size > MAX_FILE_BYTES) return { path, text: null }
    // Un progetto da includere con il codice di un altro progetto vivo ne riceve uno nuovo, come quando si apre.
    return { ...(await claim(path, await readFile(path, 'utf8'))), path }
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

  ipcMain.handle('project:save', async (event, args: { path: unknown; text: unknown; name: unknown }) => {
    if (!isString(args.text) || args.text.length > MAX_FILE_BYTES) return null
    let path = isString(args.path) && approved.has(args.path) ? args.path : null
    if (!path && fixedFile) {
      path = fixedFile
      approved.add(path)
    }
    if (!path) {
      const suggested = isString(args.name) ? args.name.replace(/[^a-z0-9-]/gi, '-') : 'progetto'
      const result = await saveDialog(windowOf(event.sender), { defaultPath: `${suggested}.arnia.json`, filters: filters() })
      if (result.canceled || !result.filePath) return null
      path = result.filePath
      approved.add(path)
    }
    // Scrittura in due tempi: un arresto a metà non lascia un file troncato.
    const temporary = `${path}.tmp`
    await writeFile(temporary, args.text, 'utf8')
    await rename(temporary, path)
    origins.saved(path, args.text)
    identity?.saved(path, args.text)
    recorded?.(path, args.text)
    remember(path)
    return path
  })

  ipcMain.handle('project:confirm-discard', (event, name: unknown) => {
    return (['save', 'discard', 'cancel'] as const)[askUnsaved(windowOf(event.sender), t(), isString(name) ? name : '')]
  })

  // Le modifiche non salvate, finestra per finestra.
  const dirty = new Map<number, string>()
  const closing = new Set<number>()
  ipcMain.on('window:dirty', (event, name: unknown) => {
    if (isString(name)) dirty.set(event.sender.id, name)
    else dirty.delete(event.sender.id)
  })
  ipcMain.on('window:close', (event) => {
    const win = windowOf(event.sender)
    if (!win) return
    closing.add(event.sender.id)
    win.close()
  })

  return {
    /** Ciò che serve alla cartella dei progetti (projects.ts). */
    shared: { approve: (path: string) => void approved.add(path), origins, recent: () => recent, setRecent },
    origins: { of: (path: string) => (approved.has(path) ? origins.of(path) : null), trust: (path: string) => origins.trust(path) },
    /** Prima di chiudere una finestra con modifiche non salvate: salvare, non salvare, annullare. */
    onClose: (win: BrowserWindow, event: Electron.Event) => {
      const id = win.webContents.id
      const name = dirty.get(id)
      if (name === undefined || closing.has(id)) return
      event.preventDefault()
      const choice = askUnsaved(win, t(), name)
      if (choice === 0) win.webContents.send('menu:command', 'saveAndClose')
      else if (choice === 1) {
        closing.add(id)
        win.close()
      }
    },
    onClosed: (contents: { id: number }) => {
      dirty.delete(contents.id)
      closing.delete(contents.id)
      rmSync(draftFile, { force: true })
    },
  }
}
