// I nomi dei file dei progetti nella cartella di Arnia: ricavati dal nome, sempre validi e unici.
// L'interfaccia passa al processo principale solo questi nomi, mai percorsi.
import type { Origin } from './policy'
import type { Project } from './project'

export const PROJECT_EXT = '.arnia.json'

/** Il nome del file (senza estensione) da un nome di progetto: minuscole, senza accenti, solo lettere, cifre e trattini. */
export function slugOf(name: string): string {
  const slug = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '')
  return slug || 'progetto'
}

/** Un nome di file libero nella cartella: `nome.arnia.json`, poi `nome-2.arnia.json` e così via. */
export function uniqueFileName(name: string, existing: readonly string[]): string {
  const taken = new Set(existing.map((f) => f.toLowerCase()))
  const base = slugOf(name)
  for (let n = 1; ; n++) {
    const file = `${n === 1 ? base : `${base}-${n}`}${PROJECT_EXT}`
    if (!taken.has(file)) return file
  }
}

/** Vero per un nome di file di progetto della cartella: niente separatori, niente "..", niente caratteri di controllo. */
export function isProjectFile(file: unknown): file is string {
  return (
    typeof file === 'string' &&
    file.length <= 80 &&
    file.endsWith(PROJECT_EXT) &&
    file.length > PROJECT_EXT.length &&
    !/[\\/]/.test(file) &&
    !file.includes('..') &&
    // eslint-disable-next-line no-control-regex -- i caratteri di controllo sono proprio ciò che si rifiuta.
    !/[\u0000-\u001f\u007f]/.test(file)
  )
}

/** Un nome mostrato libero: "Nuovo progetto", poi "Nuovo progetto 2" e così via. */
export function uniqueName(name: string, existing: readonly string[]): string {
  const taken = new Set(existing)
  if (!taken.has(name)) return name
  for (let n = 2; ; n++) if (!taken.has(`${name} ${n}`)) return `${name} ${n}`
}

/** Un identificativo nuovo per un progetto: i permessi su cartelle e strumenti sono legati a questo. */
export function newProjectId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  return `p-${Array.from(bytes, (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('')}`
}

export interface ProjectEntry {
  file: string
  name: string
  /** Ultima modifica, in ms. */
  modified: number
  /** Quanti moduli ha; null se il file non si legge come progetto. */
  modules: number | null
  /** Il modello da cui è nato, se c'è (per esempio 'assistente' per l'esempio guidato). */
  template?: string
  /** La descrizione del progetto, se non è vuota. */
  description?: string
  /** I tipi dei suoi moduli, per sapere di quali famiglie è fatto; vuoto se il file non si legge. */
  types?: string[]
}

/** La voce dell'elenco di un progetto; senza progetto (il file non si legge) il nome è quello del file. */
export function projectEntry(file: string, project: Project | null, modified: number): ProjectEntry {
  return {
    file,
    name: project?.name ?? file.slice(0, -PROJECT_EXT.length),
    modified,
    modules: project ? project.modules.length : null,
    ...(project?.template ? { template: project.template } : {}),
    ...(project?.description?.trim() ? { description: project.description.trim() } : {}),
    types: project ? project.modules.map((m) => m.type) : [],
  }
}

export type ProjectList = { ok: true; entries: ProjectEntry[] } | { ok: false; code: 'missing' | 'unreadable' }

/**
 * Un file aperto che ha ricevuto codici nuovi (src/main/project-identity.ts): `project` è il nome dell'altro progetto
 * che ha lo stesso codice (null se il codice del progetto non è cambiato); `modules` i moduli (Sotto-agente o ciclo Per
 * ogni elemento) il cui progetto incluso aveva il codice di un progetto di questo computer. `told`: l'avviso è già
 * stato dato a un'apertura precedente; il progetto ha comunque i codici nuovi da salvare.
 */
export interface IdentityNotice {
  project: string | null
  modules: { name: string; kind: 'subagent' | 'loop' }[]
  told?: boolean
}

export interface OpenedProject {
  file: string
  path: string
  text: string
  origin: Origin | null
  identity?: IdentityNotice
}

/** Ciò che l'interfaccia può chiedere alla cartella dei progetti (window.arnia.projects). */
export interface ProjectsApi {
  /** `migrated`: quanti recenti sono stati appena copiati nella cartella, una volta sola. */
  list(): Promise<ProjectList & { migrated?: number }>
  create(project: Project): Promise<{ file: string; path: string } | null>
  open(file: string): Promise<OpenedProject | null>
  rename(file: string, name: string): Promise<{ file: string } | null>
  duplicate(file: string): Promise<{ file: string } | null>
  trash(file: string): Promise<{ ok: boolean }>
  /** Sceglie un file altrove e ne mette una copia nella cartella; null se la persona rinuncia. */
  importFrom(): Promise<{ file: string } | { error: 'not-a-project' | 'too-big' } | null>
  dir(): Promise<string>
  /** Sceglie un'altra cartella; null se la persona rinuncia. */
  chooseDir(): Promise<string | null>
}

/** L'ultimo progetto aperto dopo una rinomina (si segue il file nuovo) o il cestino (non c'è più niente da riaprire). */
export function lastAfter(last: string | null, change: { renamed: string; to: string } | { trashed: string }): string | null {
  if ('trashed' in change) return last === change.trashed ? null : last
  return last === change.renamed ? change.to : last
}
