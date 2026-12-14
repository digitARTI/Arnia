// Il codice di un progetto e i dati che Arnia gli lega su questo computer: ricordi, file caricati dei Documenti,
// cartelle e server autorizzati. Quei dati non viaggiano con il file, quindi un file non deve poterli prendere solo
// perché dichiara quel codice.
//
// Il registro dei codici (documents-files.ts, `progetto`) dice a quali file appartiene ogni codice. Quando un file si
// apre o si legge (Apri, Recenti, la cartella dei progetti, un progetto da includere):
// - è uno dei file registrati per il suo codice (o lo stesso file con un altro percorso): nulla cambia;
// - un file registrato esiste ancora e ha ancora quel codice: questo file riceve un codice nuovo, e lo si dice;
// - nessun file registrato è più il progetto (spostato, rinominato, ripristinato da una copia): il codice resta, e
//   il registro segue il file (lo registra chi apre, recordProjectText);
// - un progetto non noto (codice mai visto, o appena cambiato qui sopra) che incorpora Sotto-agenti o cicli con il
//   codice di un progetto noto (registrato, o con ricordi o Documenti): quei codici interni cambiano, a ogni livello.
//   Un progetto noto tiene i suoi inclusi: includere un proprio progetto ne condivide i ricordi per scelta.
// Il codice nuovo vale nel progetto in memoria, e nel file solo dal prossimo salvataggio: il file ricevuto non si
// sovrascrive. Finché non si salva, chi legge quel file dal disco (Memoria, Documenti) lo vede con il codice nuovo
// (`apply`). La sostituzione si ricorda in `<userData>/codici-nuovi.json` (percorso → codice sul disco e codici nuovi):
// riaperto in un'altra sessione, il file riceve gli stessi codici (i suoi ricordi e file caricati non restano orfani)
// e l'avviso non si ripete. Salvato con i codici nuovi, il ricordo si toglie (`saved`). Niente Electron qui.
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { newProjectId, type IdentityNotice } from '../shared/project-files'
import { hasProjectDir, isProjectId, recordedProjectPaths } from './documents-files'

/** Un file più grande non è un progetto (come in project-store.ts). */
const MAX_FILE_BYTES = 5 * 1024 * 1024
/** Quanti livelli di progetti inclusi si guardano (come in src/shared/memory.ts). */
const MAX_DEPTH = 5
/** Quante sostituzioni non salvate si ricordano: oltre, le più vecchie escono. */
const MAX_CHANGED = 200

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

export function createProjectIdentity(userData: string) {
  /** I file che hanno ricevuto codici nuovi non ancora salvati: il codice sul disco e la sostituzione. */
  const file = join(userData, 'codici-nuovi.json')
  const changed = readChanges(file)
  const store = () => {
    while (changed.size > MAX_CHANGED) changed.delete(changed.keys().next().value!)
    const data = Object.fromEntries([...changed].map(([path, c]) => [path, { id: c.id, ids: Object.fromEntries(c.ids), identity: c.identity }]))
    try {
      writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2), 'utf8')
      renameSync(`${file}.tmp`, file)
    } catch (error) {
      console.error('Codici nuovi non ricordati:', error)
    }
  }
  /** La sostituzione ricordata per il file, se vale ancora per il codice che ha sul disco; quelle superate si tolgono. */
  const changeOf = (path: string, raw: Json): Change | null => {
    const key = resolve(path)
    const before = changed.get(key)
    if (!before) return null
    if (raw.id === before.id) return before
    // Il file ora ha un altro codice: salvato con quello nuovo, o sostituito da un altro progetto.
    changed.delete(key)
    store()
    return null
  }

  /** Un file noto per il suo codice: registrato lui, oppure nessun file registrato è ancora il progetto. */
  const owner = async (path: string, id: string): Promise<{ known: boolean; other: string | null }> => {
    const recorded = await recordedProjectPaths(userData, id)
    if (recorded.length === 0) return { known: false, other: null }
    const key = resolve(path)
    if (recorded.some((p) => resolve(p) === key)) return { known: true, other: null }
    for (const p of recorded) {
      if (await sameFile(p, path)) return { known: true, other: null }
      const name = await holderName(p, id)
      if (name !== null) return { known: false, other: name }
    }
    return { known: true, other: null }
  }

  return {
    /** Il testo con cui il file vale in Arnia (con i codici nuovi, se servono) e, se sono cambiati, l'avviso. */
    async claim(path: string, text: string): Promise<Claimed> {
      let raw: unknown
      try {
        raw = JSON.parse(text)
      } catch {
        return { text }
      }
      if (!isObject(raw) || !isProjectId(raw.id)) return { text }
      const before = changeOf(path, raw)
      if (before) return { text: JSON.stringify(renamed(raw, before.ids).project, null, 2), identity: { ...before.identity, told: true } }
      const { known, other } = await owner(path, raw.id)
      if (known) return { text }
      const ids = new Map<string, string>()
      if (other !== null) ids.set(raw.id, newProjectId())
      const inner = new Set<string>()
      eachIncluded(raw, (_module, project) => void (isProjectId(project.id) && inner.add(project.id)))
      for (const id of inner) if (!ids.has(id) && (await hasProjectDir(userData, id))) ids.set(id, newProjectId())
      if (ids.size === 0) return { text }
      const result = renamed(raw, ids)
      const identity: IdentityNotice = { project: other, modules: result.modules }
      changed.set(resolve(path), { id: raw.id, ids, identity })
      store()
      return { text: JSON.stringify(result.project, null, 2), identity }
    },

    /** Il progetto letto dal disco come vale in Arnia: con i codici nuovi, se il file li ha ricevuti e non è stato salvato. */
    apply(path: string, raw: unknown): unknown {
      const before = isObject(raw) ? changeOf(path, raw) : null
      return before && isObject(raw) ? renamed(raw, before.ids).project : raw
    },

    /** Un file appena scritto: se non ha più il codice che aveva sul disco, la sostituzione non serve più. */
    saved(path: string, text: string): void {
      try {
        const raw: unknown = JSON.parse(text)
        if (isObject(raw)) changeOf(path, raw)
      } catch {
        // Non è un progetto: nulla da fare.
      }
    },
  }
}
