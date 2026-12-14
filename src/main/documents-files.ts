// I file dei Documenti nel principale: la cartella di ogni progetto (`<userData>/documenti/<projectId>`, la stessa che
// usa il processo dei documenti, src/documents/service.ts), i file caricati in `caricati/` e gli archivi dei progetti
// che non ci sono più.
//
// Il cestino è quello del sistema e Arnia non sa quando si svuota. Accanto a ogni archivio c'è `progetto`, con i
// percorsi in cui il principale ha visto il file del progetto (aperto, salvato, duplicato: uno per riga, il più
// recente per primo, al massimo 20). È il registro dei codici di tutti i progetti, anche di quelli senza Documenti né
// memoria (la loro cartella contiene solo `progetto`): dice a quale file appartiene un codice (project-identity.ts). Un archivio è orfano solo se il suo progetto non è vivo (nella cartella dei
// progetti o aperto ora) e nessuno di quei file è più il progetto: tutti mancano o sono diventati un altro progetto
// (un progetto che lo include come Sotto-agente o ciclo vale come il progetto: i ricordi dell'incluso servono a lui).
// Allora si tiene 30 giorni da quando Arnia se ne accorge (data in `orfano`), poi si cancella. Senza `progetto`, o se
// manca la cartella di uno dei file registrati (un disco staccato, una cartella spostata), non si sa: 90 giorni. Se il progetto torna (ripristinato dal cestino) la data si toglie.
// I caricati possono essere l'unica copia di un file: nel dubbio si tiene.
//
// Un progetto spostato nel cestino da Arnia (markTrashed) tiene caricati e archivio finché il cestino non si svuota:
// si cerca il file nel cestino e lo si registra come gli altri percorsi, quindi finché c'è il progetto vale vivo, e
// ripristinato ritrova tutto. Accanto all'archivio resta il segno `cestino`. Se il file nel cestino non si trova (un
// cestino che non si legge, come quello del Mac senza permesso), non si sa quando si svuota: i caricati restano
// sempre, e dopo 90 giorni si toglie solo l'archivio, che si ricostruisce rileggendo.
//
// I caricati si copiano sempre, mai si spostano. Un file più grande dei limiti si copia comunque: lo segna il processo
// dei documenti tra i non letti («troppo grande»), con il nome, e la persona lo vede lì.
import { constants } from 'node:fs'
import { copyFile, cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, posix, win32 } from 'node:path'
import { includedProjectIds, memoryProjectIds } from '../shared/memory'
import { loadProject, type Project } from '../shared/project'

/** Il codice di un progetto, come in src/shared/project.ts: solo così diventa il nome di una cartella. */
const PROJECT_ID = /^[a-z0-9][a-z0-9-]{0,63}$/
const ORPHAN_FILE = 'orfano'
const RECORD_FILE = 'progetto'
const TRASH_FILE = 'cestino'
/** I file dell'archivio, che si ricostruisce rileggendo le fonti: si possono togliere senza perdere nulla. */
const ARCHIVE_FILES = ['archivio.sqlite', 'archivio.sqlite-wal', 'archivio.sqlite-shm']
/** Quanti file del cestino si guardano al massimo per ritrovare un progetto. */
const MAX_TRASH_CANDIDATES = 200
/** Quanti percorsi del file del progetto si ricordano. */
const MAX_RECORDED = 20
/** Un file più grande non è un progetto (project-store.ts, MAX_FILE_BYTES): non si legge. */
const MAX_PROJECT_BYTES = 5 * 1024 * 1024
const DAY_MS = 24 * 60 * 60_000
/** Quanto si tiene l'archivio di un progetto il cui file non c'è più. */
export const ORPHAN_DAYS = 30
/** Quanto si tiene l'archivio di un progetto di cui non si sa dove stava il file. */
export const UNKNOWN_ORPHAN_DAYS = 90

/** `<userData>/documenti/<projectId>`. Un codice che non è quello di un progetto non diventa un percorso. */
export function projectDir(userData: string, projectId: string): string {
  if (!PROJECT_ID.test(projectId)) throw new Error('Codice di progetto non valido.')
  return join(userData, 'documenti', projectId)
}

/** La cartella dei Documenti di un progetto c'è (anche vuota: basta a dire che il progetto è stato visto). */
export async function hasProjectDir(userData: string, projectId: string): Promise<boolean> {
  if (!PROJECT_ID.test(projectId)) return true
  return stat(projectDir(userData, projectId)).then((info) => info.isDirectory(), (error: NodeJS.ErrnoException) => error?.code !== 'ENOENT')
}

/** Dà al progetto la sua cartella dei Documenti, se non l'ha: l'àncora che lo fa aspettare i 30 o 90 giorni. */
export async function ensureProjectDir(userData: string, projectId: string): Promise<void> {
  if (PROJECT_ID.test(projectId)) await mkdir(projectDir(userData, projectId), { recursive: true })
}

/**
 * Un progetto spostato nel cestino: anche chi non usa i Documenti riceve la sua cartella (con il file registrato), poi
 * si cerca il file nel cestino (markTrashed). Così la cartella, e con lei la memoria, restano finché i Documenti la tengono.
 */
export async function recordTrashed(userData: string, projectId: string, original: string, trashDirs: readonly string[]): Promise<void> {
  await recordProjectFile(userData, projectId, original, true).catch(() => undefined)
  await markTrashed(userData, projectId, original, trashDirs)
}

/**
 * Un progetto che ha lasciato qualcosa fuori dal suo file (la memoria) non c'è più: non è nella cartella dei progetti,
 * non è aperto, e non ha una cartella dei Documenti. Chi passa dal cestino ne ha una (registrata da Arnia quando lo
 * sposta), che i Documenti tengono con le loro regole (sweepOrphans): finché c'è, il progetto non è «andato».
 * `isLive` ricontrolla subito prima, come per i Documenti (liveAtDeletion).
 */
export async function projectGone(userData: string, projectId: string, isLive: (projectId: string) => Promise<boolean>): Promise<boolean> {
  if (!PROJECT_ID.test(projectId)) return false
  if (await hasProjectDir(userData, projectId)) return false
  return !(await isLive(projectId))
}

/** La cartella dei file caricati: la radice della fonte `uploads` del processo dei documenti. */
export function uploadsDir(userData: string, projectId: string): string {
  return join(projectDir(userData, projectId), 'caricati')
}

/**
 * I nomi riservati di Windows, con qualsiasi estensione (CON, CON.txt, com1.tar.gz), anche con spazi o punti prima
 * dell'estensione («CON .txt»): Windows li toglie e il nome resta un dispositivo.
 */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])[ .]*(\..*)?$/i

/**
 * Un nome di file caricato: niente separatori, niente `:` (le unità e i flussi di Windows), niente NUL, non vuoto,
 * non `.` né `..`, non un nome riservato di Windows, e senza punti o spazi in fondo (Windows li toglie da solo, e il
 * file avrebbe un altro nome). `..` dentro un nome non fa danni: i separatori sono già esclusi.
 */
export function validUploadName(name: string): boolean {
  return name !== '' && name !== '.' && name !== '..' && !/[/\\:\0]/.test(name) && !/[. ]$/.test(name) && !RESERVED.test(name)
}

/** Un nome libero tra quelli presi (senza badare alle maiuscole): `nome.pdf`, poi `nome (2).pdf`, `nome (3).pdf`… */
export function uniqueUploadName(name: string, taken: ReadonlySet<string>): string {
  const lower = new Set([...taken].map((n) => n.toLowerCase()))
  if (!lower.has(name.toLowerCase())) return name
  const ext = extname(name)
  const stem = name.slice(0, name.length - ext.length)
  for (let n = 2; ; n++) {
    const candidate = `${stem} (${n})${ext}`
    if (!lower.has(candidate.toLowerCase())) return candidate
  }
}

/** I nomi dei file caricati di un progetto (vuoto se non ce ne sono). */
export async function listUploads(userData: string, projectId: string): Promise<string[]> {
  try {
    const entries = await readdir(uploadsDir(userData, projectId), { withFileTypes: true })
    return entries.filter((e) => e.isFile()).map((e) => e.name).sort((a, b) => a.localeCompare(b))
  } catch {
    return []
  }
}

export type UploadRefusal = { name: string; reason: 'name' | 'not-a-file' | 'unreadable' | 'copy-failed' | 'name-taken' }

/** Copia i file scelti nei caricati del progetto, con nomi senza doppioni. Ciò che non si copia si dice, con il nome. */
export async function addUploads(userData: string, projectId: string, sources: readonly string[]): Promise<{ added: string[]; refused: UploadRefusal[] }> {
  const dir = uploadsDir(userData, projectId)
  await mkdir(dir, { recursive: true })
  const taken = new Set(await readdir(dir))
  const added: string[] = []
  const refused: UploadRefusal[] = []
  for (const source of sources) {
    const original = basename(source)
    if (!validUploadName(original)) {
      refused.push({ name: original, reason: 'name' })
      continue
    }
    try {
      if (!(await stat(source)).isFile()) {
        refused.push({ name: original, reason: 'not-a-file' })
        continue
      }
    } catch {
      refused.push({ name: original, reason: 'unreadable' })
      continue
    }
    // COPYFILE_EXCL: un file con lo stesso nome comparso nel frattempo non si sovrascrive, si prova il nome dopo.
    let result: string | UploadRefusal['reason'] = 'name-taken'
    for (let attempt = 0; attempt < 5 && result === 'name-taken'; attempt++) {
      const name = uniqueUploadName(original, taken)
      taken.add(name)
      try {
        await copyFile(source, join(dir, name), constants.COPYFILE_EXCL)
        result = name
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code === 'EEXIST') continue
        // Una copia interrotta (disco pieno, file sparito) non lascia mezzo file. Con EEXIST il file è di un altro.
        await rm(join(dir, name), { force: true }).catch(() => undefined)
        result = 'copy-failed'
      }
    }
    if (result === 'name-taken' || result === 'copy-failed') refused.push({ name: original, reason: result })
    else added.push(result)
  }
  return { added, refused }
}

/** Toglie un file caricato. Falso se il nome non è valido o il file non c'è. */
export async function removeUpload(userData: string, projectId: string, name: string): Promise<boolean> {
  if (!validUploadName(name)) return false
  const path = join(uploadsDir(userData, projectId), name)
  try {
    if (!(await stat(path)).isFile()) return false
    await rm(path)
    return true
  } catch {
    return false
  }
}

/** Duplicare un progetto: i suoi caricati vanno alla copia (l'archivio no, la copia si rilegge da sé). */
export async function copyUploads(userData: string, fromId: string, toId: string): Promise<void> {
  const from = uploadsDir(userData, fromId)
  try {
    if (!(await stat(from)).isDirectory()) return
  } catch {
    return
  }
  await cp(from, uploadsDir(userData, toId), { recursive: true, errorOnExist: false, force: false })
}

/**
 * Registra dove sta il file del progetto, accanto al suo archivio. Solo se la cartella dell'archivio c'è già, o con
 * `create`. Un percorso non assoluto non si registra.
 */
export async function recordProjectFile(userData: string, projectId: string, path: string, create = false): Promise<void> {
  if (!PROJECT_ID.test(projectId) || !isAbsolute(path)) return
  const dir = projectDir(userData, projectId)
  if (create) await mkdir(dir, { recursive: true })
  else if (!(await stat(dir).then((info) => info.isDirectory(), () => false))) return
  const record = join(dir, RECORD_FILE)
  const before = await recordedPaths(dir)
  if (before[0] === path) return
  const paths = [path, ...before.filter((p) => p !== path)].slice(0, MAX_RECORDED)
  await writeAtomic(record, `${paths.join('\n')}\n`)
}

/**
 * Scrive un file tutto o niente: prima un file temporaneo accanto, poi lo si rinomina. Un `progetto` scritto a metà
 * darebbe un percorso troncato la cui cartella c'è, cioè un progetto «andato» e i caricati sull'orologio dei 30 giorni.
 */
async function writeAtomic(path: string, text: string): Promise<void> {
  const temp = `${path}.${process.pid}.${Date.now().toString(36)}.tmp`
  try {
    await writeFile(temp, text, 'utf8')
    await rename(temp, path)
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined)
    throw error
  }
}

/**
 * La semina del registro all'avvio, con i file della cartella dei progetti: registra il file solo se il codice non ne
 * ha ancora uno. Così anche i progetti non più aperti da prima del registro hanno il loro file. Mai un errore.
 */
export async function seedProjectFile(userData: string, projectId: string, path: string): Promise<void> {
  if ((await recordedProjectPaths(userData, projectId)).length > 0) return
  await recordProjectFile(userData, projectId, path, true).catch(() => undefined)
}

/**
 * Il testo di un file di progetto, entro `timeoutMs`: `gone` se il file non c'è (ma la sua cartella sì) o non è un
 * progetto; `unknown` se non si sa (un disco staccato, un errore, un disco di rete che non risponde in tempo).
 */
export async function readProjectWithin(path: string, timeoutMs: number): Promise<{ text: string } | 'gone' | 'unknown'> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<'unknown'>((done) => (timer = setTimeout(() => done('unknown'), timeoutMs)))
  const read = (async (): Promise<{ text: string } | 'gone' | 'unknown'> => {
    if (!isAbsolute(path)) return 'gone'
    const info = await stat(path).catch((error: NodeJS.ErrnoException) => (error?.code === 'ENOENT' ? null : undefined))
    if (info === undefined) return 'unknown'
    if (info === null) return (await stat(dirname(path)).then((p) => p.isDirectory(), () => false)) ? 'gone' : 'unknown'
    if (!info.isFile() || info.size > MAX_PROJECT_BYTES) return 'gone'
    return readFile(path, 'utf8').then((text) => ({ text }), () => 'unknown' as const)
  })()
  try {
    return await Promise.race([read, late])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Come seedProjectFile, con il codice letto dal file (i recenti fuori dalla cartella dei progetti), entro `timeoutMs`.
 * Falso se il file non ha risposto o non si sa: allora non si registra nulla. Mai un errore.
 */
export async function seedProjectFromFile(userData: string, path: string, timeoutMs = 2000): Promise<boolean> {
  const read = await readProjectWithin(path, timeoutMs)
  if (read === 'unknown') return false
  const id = read === 'gone' ? null : idOfText(read.text)
  if (isProjectId(id)) await seedProjectFile(userData, id, path)
  return true
}

/** Un codice di progetto valido (lo stesso controllo di src/shared/project.ts). */
export const isProjectId = (id: unknown): id is string => typeof id === 'string' && PROJECT_ID.test(id)

/** I file registrati per un codice, il più recente per primo; vuoto se il codice non è noto. */
export async function recordedProjectPaths(userData: string, projectId: string): Promise<string[]> {
  return isProjectId(projectId) ? recordedPaths(projectDir(userData, projectId)) : []
}

/** I percorsi registrati accanto all'archivio, il più recente per primo (solo quelli assoluti). */
async function recordedPaths(dir: string): Promise<string[]> {
  const text = await readFile(join(dir, RECORD_FILE), 'utf8').catch(() => '')
  return text.split(/\r?\n/).filter((line) => line !== '' && isAbsolute(line))
}

/** Il codice del progetto scritto in un testo, se si legge. */
function idOfText(text: string): string | null {
  try {
    const id = (JSON.parse(text) as { id?: unknown } | null)?.id
    return typeof id === 'string' ? id : null
  } catch {
    return null
  }
}

/** Il progetto scritto in un testo, se si legge tutto (per i progetti inclusi e i moduli della memoria). */
function projectOfText(text: string): Project | null {
  try {
    const loaded = loadProject(JSON.parse(text))
    return loaded.ok ? loaded.project : null
  } catch {
    return null
  }
}

/**
 * Come recordProjectFile, dal testo del file appena letto o scritto. Non fallisce mai: è solo un promemoria. Ogni
 * progetto riceve la cartella se non l'ha (il registro dei codici, vedi in cima), e così ogni progetto incluso con
 * moduli della memoria, con il percorso di chi lo include: i ricordi restano finché quel file c'è, ovunque stia.
 * Il testo è quello che vale in Arnia: per un file che ha ricevuto un codice nuovo (project-identity.ts), quello nuovo.
 */
export async function recordProjectText(userData: string, path: string, text: string): Promise<void> {
  const id = idOfText(text)
  if (!id) return
  const project = text.includes('"memory') ? projectOfText(text) : null
  const withMemory = project ? memoryProjectIds(project) : []
  await recordProjectFile(userData, id, path, true).catch(() => undefined)
  for (const other of withMemory) if (other !== id) await recordProjectFile(userData, other, path, true).catch(() => undefined)
}

type RecordedState = 'alive' | 'gone' | 'unknown'

/** Che cosa si sa di un file registrato: è ancora il progetto, non lo è più, o non si sa. */
async function fileState(path: string, projectId: string): Promise<RecordedState> {
  const info = await stat(path).catch((error: NodeJS.ErrnoException) => (error?.code === 'ENOENT' ? null : undefined))
  // Un file che c'è ma non si legge (permessi, disco lento): nel dubbio è vivo.
  if (info === undefined) return 'alive'
  if (info === null) {
    // Manca anche la sua cartella: un disco staccato o una cartella spostata, non si sa.
    const parent = await stat(dirname(path)).then((p) => p.isDirectory(), () => false)
    return parent ? 'gone' : 'unknown'
  }
  // Una cartella, o un file troppo grande per essere un progetto: non è più il progetto, e non si legge.
  if (!info.isFile() || info.size > MAX_PROJECT_BYTES) return 'gone'
  const text = await readFile(path, 'utf8').catch(() => undefined)
  if (text === undefined) return 'alive'
  const id = idOfText(text)
  // Illeggibile come progetto: nel dubbio è vivo. Un altro progetto allo stesso posto: questo non c'è più, a meno che
  // non lo includa (un Sotto-agente o un ciclo: i suoi ricordi servono a chi lo include).
  if (id === null) return 'alive'
  if (id === projectId) return 'alive'
  const project = text.includes(projectId) ? projectOfText(text) : null
  return project && includedProjectIds(project).includes(projectId) ? 'alive' : 'gone'
}

/**
 * Che cosa si sa dei file registrati: vivo se uno è ancora il progetto; non si sa se non ce ne sono o se di uno manca
 * la cartella; altrimenti (tutti mancano o sono un altro progetto) non c'è più.
 */
async function recordedState(dir: string, projectId: string): Promise<RecordedState> {
  const paths = await recordedPaths(dir)
  if (paths.length === 0) return 'unknown'
  const states = await Promise.all(paths.map((path) => fileState(path, projectId)))
  if (states.includes('alive')) return 'alive'
  return states.includes('unknown') ? 'unknown' : 'gone'
}

/** Le cartelle del cestino del sistema in cui può finire `path` (quella del disco del file, su Windows). */
export function systemTrashDirs(path: string, platform: NodeJS.Platform = process.platform, home = homedir()): string[] {
  // I percorsi si compongono con le regole del sistema chiesto, non di quello su cui gira il codice.
  if (platform === 'darwin') return [posix.join(home, '.Trash')]
  if (platform === 'win32') return [win32.join(win32.parse(path).root, '$Recycle.Bin')]
  return [posix.join(home, '.local', 'share', 'Trash', 'files')]
}

/** Il file nel cestino che è il progetto `projectId`, il più recente; null se non si trova o non si legge. */
async function findInTrash(dirs: readonly string[], original: string, projectId: string): Promise<string | null> {
  const name = basename(original)
  const stem = name.includes('.') && name.indexOf('.') > 0 ? name.slice(0, name.indexOf('.')) : name
  const candidates: string[] = []
  const look = async (dir: string, depth: number) => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      if (candidates.length >= MAX_TRASH_CANDIDATES) return
      // Il cestino di Windows ha una cartella per utente, e rinomina i file in $R…: si guarda un livello più giù.
      if (e.isDirectory() && depth > 0) await look(join(dir, e.name), depth - 1)
      else if (e.isFile() && (e.name.startsWith(stem) || e.name.startsWith('$R'))) candidates.push(join(dir, e.name))
    }
  }
  for (const dir of dirs) await look(dir, 1)
  let best: { path: string; at: number } | null = null
  for (const path of candidates) {
    const info = await stat(path).catch(() => null)
    if (!info || info.size > MAX_PROJECT_BYTES) continue
    const text = await readFile(path, 'utf8').catch(() => '')
    if (idOfText(text) === projectId && (!best || info.mtimeMs > best.at)) best = { path, at: info.mtimeMs }
  }
  return best?.path ?? null
}

/**
 * Arnia ha spostato nel cestino il file del progetto (`original`): se il progetto ha una cartella dei Documenti, si
 * cerca il file nel cestino (`trashDirs`) e lo si registra, e si lascia il segno `cestino` (vedi in cima). Mai un
 * errore: è solo un promemoria.
 */
export async function markTrashed(userData: string, projectId: string, original: string, trashDirs: readonly string[]): Promise<void> {
  try {
    if (!PROJECT_ID.test(projectId)) return
    const dir = projectDir(userData, projectId)
    if (!(await stat(dir).then((info) => info.isDirectory(), () => false))) return
    const found = await findInTrash(trashDirs, original, projectId)
    if (found) await recordProjectFile(userData, projectId, found)
    await writeAtomic(join(dir, TRASH_FILE), `${JSON.stringify({ path: found })}\n`)
  } catch {
    // Nulla: al peggio vale la regola dei 30 giorni.
  }
}

/** Il segno del cestino: null se il progetto non ci è passato; `path` il file nel cestino, se si è trovato. */
async function trashMark(dir: string): Promise<{ path: string | null } | null> {
  const text = await readFile(join(dir, TRASH_FILE), 'utf8').catch(() => null)
  if (text === null) return null
  try {
    const path = (JSON.parse(text) as { path?: unknown } | null)?.path
    return { path: typeof path === 'string' && isAbsolute(path) ? path : null }
  } catch {
    return { path: null }
  }
}

/**
 * Il ricontrollo subito prima di cancellare: vivo se il progetto è nella cartella dei progetti, e anche se la
 * cartella non si legge tutta (un file illeggibile potrebbe essere proprio lui) o non si legge affatto.
 */
export async function liveAtDeletion(liveIds: () => Promise<{ ids: ReadonlySet<string>; complete: boolean }>, projectId: string): Promise<boolean> {
  try {
    const { ids, complete } = await liveIds()
    return !complete || ids.has(projectId)
  } catch {
    return true
  }
}

/**
 * Gli archivi dei progetti che non ci sono più (vedi in cima): la prima volta si scrive la data in `orfano`, dopo 30
 * giorni (90 se non si sa dove stava il file) si chiude l'archivio nel processo (`beforeDelete`) e si cancella la
 * cartella. Se il progetto torna la data si toglie. `liveIds` sono i progetti vivi: nulla di loro si tocca. Dice
 * quali archivi ha cancellato.
 */
export async function sweepOrphans(
  userData: string,
  liveIds: ReadonlySet<string>,
  now: number,
  beforeDelete?: (projectId: string) => Promise<void>,
  /** Ricontrollo subito prima di cancellare: vero se il progetto è tornato vivo nel frattempo. */
  isLive?: (projectId: string) => Promise<boolean>,
  /** Subito prima di cancellare tutta la cartella (non il solo archivio): se non riesce, la cartella resta e si riprova. */
  beforeRemoveAll?: (projectId: string) => Promise<void>,
): Promise<string[]> {
  let names: string[]
  try {
    names = (await readdir(join(userData, 'documenti'), { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name)
  } catch {
    return []
  }
  const deleted: string[] = []
  for (const id of names) {
    // Una cartella con un nome che non è un codice di progetto non l'ha fatta Arnia: non si tocca.
    if (!PROJECT_ID.test(id)) continue
    const dir = projectDir(userData, id)
    const marker = join(dir, ORPHAN_FILE)
    const recorded = liveIds.has(id) ? 'alive' : await recordedState(dir, id)
    if (recorded === 'alive') {
      await rm(marker, { force: true }).catch(() => undefined)
      // Tornato nella cartella dei progetti (ripristinato): il segno del cestino non serve più.
      if (liveIds.has(id)) await rm(join(dir, TRASH_FILE), { force: true }).catch(() => undefined)
      continue
    }
    // Passato dal cestino: i caricati si cancellano solo se il file nel cestino si era trovato e ora non c'è più (il
    // cestino è stato svuotato). Altrimenti non si sa: dopo 90 giorni si toglie solo l'archivio.
    const trash = await trashMark(dir)
    const keepUploads = trash !== null && (trash.path === null || (await fileState(trash.path, id)) !== 'gone')
    const state = keepUploads ? 'unknown' : recorded
    const since = await readFile(marker, 'utf8').then(
      (text) => Date.parse(text.trim()),
      () => NaN,
    )
    if (!Number.isFinite(since) || since > now) {
      await writeFile(marker, new Date(now).toISOString(), 'utf8').catch(() => undefined)
      continue
    }
    if (now - since < (state === 'gone' ? ORPHAN_DAYS : UNKNOWN_ORPHAN_DAYS) * DAY_MS) continue
    // Già tolto l'archivio di un progetto nel cestino: nient'altro da fare.
    if (keepUploads && !(await Promise.all(ARCHIVE_FILES.map((f) => stat(join(dir, f)).then(() => true, () => false)))).includes(true)) continue
    try {
      await beforeDelete?.(id)
    } catch {
      // Il processo non l'ha chiuso: si riprova al prossimo avvio, senza cancellare un archivio forse aperto.
      continue
    }
    // Subito prima di cancellare: il progetto può essere stato aperto o ripristinato durante la pulizia.
    if ((isLive ? await isLive(id).catch(() => true) : false) || (await recordedState(dir, id)) === 'alive') continue
    if (keepUploads) {
      for (const file of ARCHIVE_FILES) await rm(join(dir, file), { force: true }).catch(() => undefined)
      continue
    }
    try {
      await beforeRemoveAll?.(id)
    } catch {
      continue
    }
    try {
      await rm(projectDir(userData, id), { recursive: true, force: true, maxRetries: 3 })
      deleted.push(id)
    } catch {
      // Un file ancora aperto (Windows): si riprova al prossimo avvio.
    }
  }
  return deleted
}
