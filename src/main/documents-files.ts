// I file dei Documenti nel principale: la cartella di ogni progetto (`<userData>/documenti/<projectId>`, la stessa che
// usa il processo dei documenti, src/documents/service.ts), i file caricati in `caricati/` e gli archivi dei progetti
// che non ci sono più.
//
// Il cestino è quello del sistema e Arnia non sa quando si svuota. Accanto a ogni archivio c'è `progetto`, con i
// percorsi in cui il principale ha visto il file del progetto (aperto, salvato, duplicato: uno per riga, il più
// recente per primo, al massimo 20). Un archivio è orfano solo se il suo progetto non è vivo (nella cartella dei
// progetti o aperto ora) e nessuno di quei file è più il progetto: tutti mancano o sono diventati un altro progetto.
// Allora si tiene 30 giorni da quando Arnia se ne accorge (data in `orfano`), poi si cancella. Senza `progetto`, o se
// manca la cartella di uno dei file registrati (un disco staccato, una cartella spostata), non si sa: 90 giorni. Se il progetto torna (ripristinato dal cestino) la data si toglie.
// I caricati possono essere l'unica copia di un file: nel dubbio si tiene.
//
// I caricati si copiano sempre, mai si spostano. Un file più grande dei limiti si copia comunque: lo segna il processo
// dei documenti tra i non letti («troppo grande»), con il nome, e la persona lo vede lì.
import { constants } from 'node:fs'
import { copyFile, cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join } from 'node:path'

/** Il codice di un progetto, come in src/shared/project.ts: solo così diventa il nome di una cartella. */
const PROJECT_ID = /^[a-z0-9][a-z0-9-]{0,63}$/
const ORPHAN_FILE = 'orfano'
const RECORD_FILE = 'progetto'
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

/** La cartella dei file caricati: la radice della fonte `uploads` del processo dei documenti. */
export function uploadsDir(userData: string, projectId: string): string {
  return join(projectDir(userData, projectId), 'caricati')
}

/** I nomi riservati di Windows, con qualsiasi estensione (CON, CON.txt, com1.tar.gz). */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i

/**
 * Un nome di file caricato: niente separatori, niente `:` (le unità e i flussi di Windows), niente `..`, niente NUL,
 * non vuoto, non `.`, non un nome riservato di Windows.
 */
export function validUploadName(name: string): boolean {
  return name !== '' && name !== '.' && !/[/\\:\0]/.test(name) && !name.includes('..') && !RESERVED.test(name)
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
 * Registra dove sta il file del progetto, accanto al suo archivio. Solo se la cartella dell'archivio c'è già (un
 * progetto che non usa i Documenti non ne riceve una), o con `create`. Un percorso non assoluto non si registra.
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
  await writeFile(record, `${paths.join('\n')}\n`, 'utf8')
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

/** Come recordProjectFile, dal testo del file appena letto o scritto. Non fallisce mai: è solo un promemoria. */
export async function recordProjectText(userData: string, path: string, text: string): Promise<void> {
  const id = idOfText(text)
  if (id) await recordProjectFile(userData, id, path).catch(() => undefined)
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
  // Illeggibile come progetto: nel dubbio è vivo. Un altro progetto allo stesso posto: questo non c'è più.
  if (id === null) return 'alive'
  return id === projectId ? 'alive' : 'gone'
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
    const state = liveIds.has(id) ? 'alive' : await recordedState(dir, id)
    if (state === 'alive') {
      await rm(marker, { force: true }).catch(() => undefined)
      continue
    }
    const since = await readFile(marker, 'utf8').then(
      (text) => Date.parse(text.trim()),
      () => NaN,
    )
    if (!Number.isFinite(since) || since > now) {
      await writeFile(marker, new Date(now).toISOString(), 'utf8').catch(() => undefined)
      continue
    }
    if (now - since < (state === 'gone' ? ORPHAN_DAYS : UNKNOWN_ORPHAN_DAYS) * DAY_MS) continue
    try {
      await beforeDelete?.(id)
    } catch {
      // Il processo non l'ha chiuso: si riprova al prossimo avvio, senza cancellare un archivio forse aperto.
      continue
    }
    // Subito prima di cancellare: il progetto può essere stato aperto o ripristinato durante la pulizia.
    if ((isLive ? await isLive(id).catch(() => true) : false) || (await recordedState(dir, id)) === 'alive') continue
    try {
      await rm(projectDir(userData, id), { recursive: true, force: true, maxRetries: 3 })
      deleted.push(id)
    } catch {
      // Un file ancora aperto (Windows): si riprova al prossimo avvio.
    }
  }
  return deleted
}
