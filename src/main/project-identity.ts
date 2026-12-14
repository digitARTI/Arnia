// Il codice di un progetto e i dati che Arnia gli lega su questo computer: ricordi, file caricati dei Documenti,
// cartelle e server autorizzati. Quei dati non viaggiano con il file, quindi un file non deve poterli prendere solo
// perché dichiara quel codice.
//
// Il registro dei codici (documents-files.ts, `progetto`) dice a quali file appartiene ogni codice. Quando un file si
// apre o si legge (Apri, Recenti, la cartella dei progetti, un progetto da includere):
// - è uno dei file registrati per il suo codice (o lo stesso file con un altro percorso): il codice resta;
// - un file registrato esiste ancora e ha ancora quel codice: questo file riceve un codice nuovo, e lo si dice;
// - nessun file registrato è più il progetto (spostato, rinominato, ripristinato da una copia): il codice resta, e
//   il registro segue il file (lo registra chi apre, recordProjectText).
// I progetti inclusi (Sotto-agente, Per ogni elemento, a ogni livello) si guardano sempre, noto o no il file: un codice
// incluso che appartiene a un progetto di questo computer (con la sua cartella in `documenti/`) resta solo se Arnia lo
// ha approvato per quel file, altrimenti cambia, e lo si dice. Approvati sono gli inclusi del testo che Arnia stessa ha
// scritto in quel file (Salva, la cartella dei progetti: `saved`), i codici nuovi dati qui, quelli di un duplicato
// (`copied`) e, una volta sola al primo avvio dopo questo cambiamento, quelli dei file già nella cartella dei
// progetti e tra i recenti (`seedKnownProjects`). Si ricordano in `<userData>/inclusi.json`: se il file si perde, nel
// dubbio i codici inclusi cambiano (con l'avviso), mai il contrario. Includere un proprio progetto e salvare ne
// condivide i ricordi per scelta.
// Il codice nuovo vale nel progetto in memoria, e nel file solo dal prossimo salvataggio: il file ricevuto non si
// sovrascrive. Finché non si salva, chi legge quel file dal disco (Memoria, Documenti) lo vede con il codice nuovo
// (`apply`). La sostituzione si ricorda in `<userData>/codici-nuovi.json` (percorso → codice sul disco e codici nuovi):
// riaperto in un'altra sessione, il file riceve gli stessi codici (i suoi ricordi e file caricati non restano orfani)
// e l'avviso non si ripete. Ogni scrittura di Arnia in quel percorso (`saved`), o il percorso registrato con il codice
// che il file ha ora, la toglie. Niente Electron qui.
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { newProjectId, type IdentityNotice } from '../shared/project-files'
import { hasProjectDir, isProjectId, readProjectWithin, recordedProjectPaths, seedProjectFile, seedProjectFromFile } from './documents-files'

/** Un file più grande non è un progetto (come in project-store.ts). */
const MAX_FILE_BYTES = 5 * 1024 * 1024
/** Quanti livelli di progetti inclusi si guardano (come in src/shared/memory.ts). */
const MAX_DEPTH = 5
/** Quante sostituzioni non salvate si ricordano: oltre, le più vecchie escono. */
const MAX_CHANGED = 200
/** Per quanti file si ricordano gli inclusi approvati: oltre, quelli non aperti né salvati da più tempo escono. */
const MAX_APPROVED = 1000
/** Quanto si aspetta un file all'avvio (un disco di rete che non risponde): poi si salta. */
const SEED_TIMEOUT_MS = 2000
/** Quanto al più chi apre un progetto aspetta la semina all'avvio. */
const SEED_CAP_MS = 10_000
/** Dopo quanti tentativi incompleti la migrazione degli inclusi si chiude comunque. */
const MAX_MIGRATION_ATTEMPTS = 5

export type Claimed = { text: string; identity?: IdentityNotice }
export type ProjectIdentity = ReturnType<typeof createProjectIdentity>

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

/** I progetti inclusi direttamente (Sotto-agente, Per ogni elemento), con il modulo che li include, a ogni livello. */
function eachIncluded(project: Json, visit: (module: Json, inner: Json) => void, depth = 0): void {
  if (depth >= MAX_DEPTH || !Array.isArray(project.modules)) return
  for (const module of project.modules) {
    if (!isObject(module) || (module.type !== 'subagent' && module.type !== 'loop') || !isObject(module.config)) continue
    const inner = module.config.project
    if (!isObject(inner)) continue
    visit(module, inner)
    eachIncluded(inner, visit, depth + 1)
  }
}

/** Una copia del progetto con i codici cambiati (`ids`: vecchio → nuovo), e i nomi dei moduli il cui incluso è cambiato. */
function renamed(project: Json, ids: ReadonlyMap<string, string>): { project: Json; modules: IdentityNotice['modules'] } {
  const copy = JSON.parse(JSON.stringify(project)) as Json
  const modules: IdentityNotice['modules'] = []
  const next = typeof copy.id === 'string' ? ids.get(copy.id) : undefined
  if (next) copy.id = next
  eachIncluded(copy, (module, inner) => {
    const id = typeof inner.id === 'string' ? ids.get(inner.id) : undefined
    if (!id) return
    inner.id = id
    const name = typeof module.name === 'string' ? module.name : String(module.id)
    const kind = module.type === 'loop' ? 'loop' : 'subagent'
    if (!modules.some((m) => m.name === name && m.kind === kind)) modules.push({ name, kind })
  })
  return { project: copy, modules }
}

/** Lo stesso file con due percorsi (un collegamento, maiuscole diverse): stesso disco e stesso numero di file. */
async function sameFile(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([stat(a).catch(() => null), stat(b).catch(() => null)])
  return !!x && !!y && x.ino !== 0 && x.ino === y.ino && x.dev === y.dev
}

/** Il nome del progetto se il file c'è ancora e ha ancora il codice `id`; altrimenti null. */
async function holderName(path: string, id: string): Promise<string | null> {
  try {
    const info = await stat(path)
    if (!info.isFile() || info.size > MAX_FILE_BYTES) return null
    const raw: unknown = JSON.parse(await readFile(path, 'utf8'))
    if (!isObject(raw) || raw.id !== id) return null
    return typeof raw.name === 'string' && raw.name.trim() ? raw.name : basename(path)
  } catch {
    // Mancante o illeggibile: non si può dire che sia ancora il progetto.
    return null
  }
}

type Change = { id: string; ids: Map<string, string>; identity: IdentityNotice }

/** Le sostituzioni ricordate, lette dal file; ciò che non torna si salta. */
function readChanges(file: string): Map<string, Change> {
  const changes = new Map<string, Change>()
  try {
    const data: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (!isObject(data)) return changes
    for (const [path, value] of Object.entries(data)) {
      if (!isObject(value) || !isProjectId(value.id) || !isObject(value.ids) || !isObject(value.identity)) continue
      const ids = new Map(Object.entries(value.ids).filter((e): e is [string, string] => isProjectId(e[0]) && isProjectId(e[1])))
      const { project, modules } = value.identity
      if (ids.size === 0 || (project !== null && typeof project !== 'string') || !Array.isArray(modules)) continue
      const named = modules.filter((m): m is IdentityNotice['modules'][number] => isObject(m) && typeof m.name === 'string' && (m.kind === 'subagent' || m.kind === 'loop'))
      changes.set(path, { id: value.id, ids, identity: { project, modules: named } })
    }
  } catch {
    // Nessun file ancora, o illeggibile: si ricomincia.
  }
  return changes
}

/** I codici dei progetti inclusi, a ogni livello. */
function includedIds(project: Json): Set<string> {
  const ids = new Set<string>()
  eachIncluded(project, (_module, inner) => void (isProjectId(inner.id) && ids.add(inner.id)))
  return ids
}

/** Scrive un file JSON tutto o niente. Non fallisce: al peggio non si ricorda. */
function writeJson(file: string, data: unknown): void {
  try {
    writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2), 'utf8')
    renameSync(`${file}.tmp`, file)
  } catch (error) {
    console.error('Non salvato:', file, error)
  }
}

/** Gli inclusi approvati per ogni file, letti dal file; ciò che non torna si salta. */
function readApproved(file: string): Map<string, Set<string>> {
  const approved = new Map<string, Set<string>>()
  try {
    const data: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (isObject(data)) {
      for (const [path, ids] of Object.entries(data)) if (Array.isArray(ids)) approved.set(path, new Set(ids.filter(isProjectId)))
    }
  } catch {
    // Nessun file, o illeggibile: nessun incluso approvato.
  }
  return approved
}

/** La migrazione in corso, letta dal file; null se non è mai cominciata (o il file non si legge). */
function readMigration(file: string): { paths: string[]; folderListed: boolean; attempts: number } | null {
  try {
    const data: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (!isObject(data) || !Array.isArray(data.paths) || typeof data.attempts !== 'number') return null
    return { paths: data.paths.filter((p): p is string => typeof p === 'string'), folderListed: data.folderListed === true, attempts: data.attempts }
  } catch {
    return null
  }
}

/** Il testo di un progetto come oggetto, o null. */
function parsed(text: string): Json | null {
  try {
    const raw: unknown = JSON.parse(text)
    return isObject(raw) ? raw : null
  } catch {
    return null
  }
}

export function createProjectIdentity(userData: string, opts: { maxApproved?: number } = {}) {
  const maxApproved = opts.maxApproved ?? MAX_APPROVED
  /** I file che hanno ricevuto codici nuovi non ancora salvati: il codice sul disco e la sostituzione. */
  const changesFile = join(userData, 'codici-nuovi.json')
  const changed = readChanges(changesFile)
  const approvedFile = join(userData, 'inclusi.json')
  const approved = readApproved(approvedFile)
  /** Il segno che gli inclusi dei file già presenti al primo avvio dopo questo cambiamento sono stati approvati. */
  const migratedMark = join(userData, 'inclusi-migrati')
  /** La migrazione non ancora conclusa: i file di allora rimasti da leggere, e quanti tentativi. */
  const migrationFile = join(userData, 'inclusi-migrazione.json')
  /** Chi apre aspetta la semina del registro all'avvio (seedKnownProjects). */
  let ready: Promise<unknown> = Promise.resolve()

  const storeChanges = () => {
    while (changed.size > MAX_CHANGED) changed.delete(changed.keys().next().value!)
    writeJson(changesFile, Object.fromEntries([...changed].map(([path, c]) => [path, { id: c.id, ids: Object.fromEntries(c.ids), identity: c.identity }])))
  }
  const storeApproved = () => {
    while (approved.size > maxApproved) approved.delete(approved.keys().next().value!)
    writeJson(approvedFile, Object.fromEntries([...approved].map(([path, ids]) => [path, [...ids]])))
  }
  /**
   * Gli inclusi approvati per un file diventano `ids`, e il file torna il più recente (esce per ultimo). Si scrive solo
   * se cambia qualcosa, anche solo il posto.
   */
  const approve = (key: string, ids: ReadonlySet<string>) => {
    const before = approved.get(key)
    if (!before && ids.size === 0) return
    const last = [...approved.keys()].at(-1) === key
    if (last && before && before.size === ids.size && [...ids].every((id) => before.has(id))) return
    approved.delete(key)
    approved.set(key, new Set(ids))
    storeApproved()
  }
  const forget = (key: string) => {
    if (changed.delete(key)) storeChanges()
  }
  /** La sostituzione ricordata per il file, se vale ancora per il codice che ha sul disco; quelle superate si tolgono. */
  const changeOf = (key: string, raw: Json): Change | null => {
    const before = changed.get(key)
    if (!before) return null
    if (raw.id === before.id) return before
    // Il file ora ha un altro codice: salvato con quello nuovo, o sostituito da un altro progetto.
    forget(key)
    return null
  }

  /**
   * Di chi è il codice del file: `here` se il file è registrato per quel codice (o è lo stesso file con un altro
   * percorso); `other` il nome dell'altro file vivo con quel codice; `trusted` gli inclusi approvati che il file porta
   * con sé (i suoi, e quelli del file registrato di cui è lo spostamento o un altro percorso).
   */
  const owner = async (path: string, id: string): Promise<{ here: boolean; other: string | null; trusted: Set<string> }> => {
    const key = resolve(path)
    const trusted = new Set(approved.get(key) ?? [])
    const recorded = await recordedProjectPaths(userData, id)
    const carry = (paths: string[]) => {
      for (const p of paths) for (const x of approved.get(resolve(p)) ?? []) trusted.add(x)
    }
    if (recorded.some((p) => resolve(p) === key)) return { here: true, other: null, trusted }
    for (const p of recorded) {
      if (await sameFile(p, path)) {
        carry([p])
        return { here: true, other: null, trusted }
      }
      const name = await holderName(p, id)
      if (name !== null) return { here: false, other: name, trusted }
    }
    // Spostato o rinominato: gli inclusi approvati del vecchio percorso seguono il file.
    carry(recorded)
    return { here: false, other: null, trusted }
  }

  return {
    /** Il testo con cui il file vale in Arnia (con i codici nuovi, se servono) e, se sono cambiati, l'avviso. */
    async claim(path: string, text: string): Promise<Claimed> {
      await ready.catch(() => undefined)
      const raw = parsed(text)
      if (!raw || !isProjectId(raw.id)) return { text }
      const key = resolve(path)
      const { here, other, trusted } = await owner(path, raw.id)
      // Il percorso registrato con il codice che il file ha ora vale più di un ricordo di codici nuovi.
      if (here) forget(key)
      const before = changeOf(key, raw)
      const ids = new Map(before?.ids ?? [])
      let fresh = false
      if (!before && other !== null) {
        ids.set(raw.id, newProjectId())
        fresh = true
      }
      const inner = includedIds(raw)
      // Un incluso che ha ricevuto un codice nuovo prima di essere approvato (aperto prima che la migrazione finisse) e
      // che il file sul disco porta ancora con il codice originale, ora approvato: torna il suo codice.
      let restored = false
      for (const from of [...ids.keys()]) {
        if (from === raw.id || !inner.has(from) || !trusted.has(from)) continue
        ids.delete(from)
        restored = true
      }
      if (restored && ids.size === 0) forget(key)
      for (const id of inner) {
        if (ids.has(id) || trusted.has(id) || !(await hasProjectDir(userData, id))) continue
        ids.set(id, newProjectId())
        fresh = true
      }
      if (ids.size === 0) {
        approve(key, trusted)
        return { text }
      }
      const result = renamed(raw, ids)
      const identity: IdentityNotice = fresh ? { project: before ? before.identity.project : other, modules: result.modules } : { project: before!.identity.project, modules: result.modules, told: true }
      if (fresh || restored) {
        changed.delete(key)
        changed.set(key, { id: raw.id, ids, identity: { project: identity.project, modules: identity.modules } })
        storeChanges()
      }
      // I codici inclusi nuovi sono di Arnia: approvati per questo file, anche quando sarà salvato con quelli.
      const mine = new Set(trusted)
      for (const [from, to] of ids) if (inner.has(from)) mine.add(to)
      approve(key, mine)
      return { text: JSON.stringify(result.project, null, 2), identity }
    },

    /** Il progetto letto dal disco come vale in Arnia: con i codici nuovi, se il file li ha ricevuti e non è stato salvato. */
    apply(path: string, raw: unknown): unknown {
      const before = isObject(raw) ? changeOf(resolve(path), raw) : null
      return before && isObject(raw) ? renamed(raw, before.ids).project : raw
    },

    /** Arnia ha scritto `text` in quel file (Salva, la cartella dei progetti): i suoi inclusi sono approvati. */
    saved(path: string, text: string): void {
      const key = resolve(path)
      forget(key)
      const raw = parsed(text)
      if (raw) approve(key, includedIds(raw))
    },

    /** Un file rinominato da Arnia: approvazioni e codici nuovi lo seguono. */
    moved(from: string, to: string): void {
      const [a, b] = [resolve(from), resolve(to)]
      if (a === b) return
      const change = changed.get(a)
      if (change) {
        changed.delete(a)
        changed.set(b, change)
        storeChanges()
      }
      const ids = approved.get(a)
      approved.delete(a)
      if (ids) approve(b, ids)
      else storeApproved()
    },

    /** Una copia fatta da Arnia (Duplica): ha gli inclusi approvati dell'originale, non di più. */
    copied(from: string, to: string): void {
      approve(resolve(to), approved.get(resolve(from)) ?? new Set())
    },

    /**
     * Una volta sola, dopo questo cambiamento: gli inclusi dei file già presenti (recenti, cartella dei progetti) sono
     * approvati, perché c'erano prima e sono della persona. Il primo tentativo fissa l'elenco dei file di allora
     * (`inclusi-migrazione.json`); i tentativi dopo guardano solo quelli rimasti da leggere, mai un file arrivato dopo.
     * Fa eccezione la cartella dei progetti non leggibile al primo tentativo: i suoi file entrano nell'elenco la prima
     * volta che si legge. Un file che manca (anche con la sua cartella, una chiavetta staccata) è fatto; uno che non
     * risponde si riprova all'avvio dopo. Dopo 5 tentativi la migrazione si chiude comunque.
     */
    async migrate(recent: readonly string[], folder: readonly string[] | null, timeoutMs = SEED_TIMEOUT_MS): Promise<void> {
      if (existsSync(migratedMark)) return
      const state = readMigration(migrationFile)
      const paths = new Set(state ? state.paths : recent.map((p) => resolve(p)))
      let folderListed = state?.folderListed ?? false
      if (!folderListed && folder) {
        for (const p of folder) paths.add(resolve(p))
        folderListed = true
      }
      const attempts = (state?.attempts ?? 0) + 1
      const pending: string[] = []
      for (const path of paths) {
        const read = await readProjectWithin(path, timeoutMs)
        if (read === 'unknown') pending.push(path)
        const raw = read === 'gone' || read === 'unknown' ? null : parsed(read.text)
        if (raw) approve(path, new Set([...(approved.get(path) ?? []), ...includedIds(raw)]))
      }
      if ((pending.length === 0 && folderListed) || attempts >= MAX_MIGRATION_ATTEMPTS) {
        writeJson(migratedMark, { at: new Date().toISOString() })
        rmSync(migrationFile, { force: true })
      } else writeJson(migrationFile, { paths: pending, folderListed, attempts })
    },

    /** Chi apre aspetta `work` (la semina all'avvio) prima di decidere. */
    after(work: Promise<unknown>): void {
      const previous = ready
      ready = Promise.allSettled([previous, work])
    },
  }
}

/**
 * La semina del registro all'avvio: prima i recenti (i file che la persona ha aperto), poi la cartella dei progetti,
 * registrando un file solo per un codice che non ne ha ancora; al primo avvio dopo questo cambiamento anche gli inclusi
 * di quei file sono approvati. Chi apre un progetto intanto aspetta. Mai un errore.
 */
export function seedKnownProjects(
  identity: Pick<ProjectIdentity, 'migrate' | 'after'>,
  userData: string,
  recent: readonly string[],
  folderFiles: () => Promise<readonly { path: string; id: string }[]>,
  opts: { timeoutMs?: number; capMs?: number } = {},
): Promise<void> {
  const timeoutMs = opts.timeoutMs ?? SEED_TIMEOUT_MS
  const work = (async () => {
    // La cartella dei progetti ha più tempo (tanti file); se non risponde vale come non letta.
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<null>((done) => (timer = setTimeout(() => done(null), timeoutMs * 10)))
    const folder = await Promise.race([folderFiles().catch(() => null), late]).finally(() => clearTimeout(timer))
    // Un file che non risponde in tempo si salta: né registrato né approvato.
    for (const path of recent) await seedProjectFromFile(userData, path, timeoutMs)
    for (const { path, id } of folder ?? []) await seedProjectFile(userData, id, path)
    await identity.migrate(recent, folder ? folder.map((f) => f.path) : null, timeoutMs)
  })().catch(() => undefined)
  // Chi apre aspetta anche la migrazione (i propri inclusi aperti prima di lei cambierebbero codice), ma al più `capMs`.
  let timer: ReturnType<typeof setTimeout> | undefined
  const capped = Promise.race([work, new Promise<void>((done) => (timer = setTimeout(done, opts.capMs ?? SEED_CAP_MS)))]).finally(() => clearTimeout(timer))
  identity.after(capped)
  return work
}
