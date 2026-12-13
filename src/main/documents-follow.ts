// Quali progetti il processo dei documenti tiene aperti con lettura e sorveglianza, e con quali fonti. Le cartelle
// collegate si seguono mentre Arnia è aperta e si ricontrollano all'avvio (spec dei Documenti, obiettivo 4): non solo
// quando il progetto è mostrato nell'editor, ma anche quando lo usa un'automazione accesa, o un'esecuzione che cerca
// nei suoi Documenti. Niente Electron qui.
//
// Ogni progetto può essere chiesto da più parti (l'editor, ciascuna automazione accesa, ciascuna esecuzione che cerca
// nei Documenti, finché non finisce: chiave `run:<runId>`), ognuna con le sue
// fonti: al processo va la loro unione. Una ricerca guarda poi solo le fonti della sua esecuzione (roots, nel
// messaggio search), quindi l'unione non allarga ciò che un'automazione può leggere.
import { powersOf } from '../shared/powers'
import type { Project } from '../shared/project'
import type { DocumentSource } from './documents-host'

export interface DocumentsFollowDeps {
  host: {
    open(projectId: string, sources: DocumentSource[]): Promise<void>
    /** Chiude il progetto nel processo (lettura e sorveglianza): nessuno lo segue più. */
    close?(projectId: string): Promise<void>
  }
}

export interface DocumentsFollow {
  /** Le fonti chieste da `key` per il progetto, e il progetto si (ri)apre sempre: un nuovo confronto con le cartelle. */
  open(projectId: string, key: string, sources: DocumentSource[]): Promise<void>
  /** Come open, ma si riapre solo se l'unione delle fonti cambia (o il progetto non è stato ancora aperto). */
  ensure(projectId: string, key: string, sources: DocumentSource[]): Promise<void>
  /** `key` non chiede più nulla per il progetto: se ne restano altri, si riapre con le loro fonti; se no, si chiude. */
  drop(projectId: string, key: string): Promise<void>
  /** `key` non chiede più nulla per nessun progetto (la fine di un'esecuzione: `run:<runId>`). */
  dropKey(key: string): Promise<void>
  /** Chi chiede il progetto adesso. */
  keys(projectId: string): string[]
  /** I progetti seguiti in questa sessione: per gli archivi orfani valgono vivi. */
  ids(): string[]
}

const keyOf = (s: DocumentSource) => (s.kind === 'uploads' ? 'uploads' : `folder:${s.path}`)

export function createDocumentsFollow(deps: DocumentsFollowDeps): DocumentsFollow {
  /** Progetto → chi lo chiede → le sue fonti. */
  const wanted = new Map<string, Map<string, DocumentSource[]>>()
  /** Progetto → l'unione mandata l'ultima volta con successo. */
  const sent = new Map<string, string>()

  /** Le cartelle nell'ordine in cui compaiono (con le sottocartelle se qualcuno le vuole), poi i caricati. */
  function union(projectId: string): DocumentSource[] {
    const folders = new Map<string, DocumentSource & { kind: 'folder' }>()
    let uploads = false
    for (const list of wanted.get(projectId)?.values() ?? []) {
      for (const s of list) {
        if (s.kind === 'uploads') uploads = true
        else {
          const seen = folders.get(keyOf(s))
          folders.set(keyOf(s), seen ? { ...seen, recursive: seen.recursive || s.recursive } : s)
        }
      }
    }
    return [...folders.values(), ...(uploads ? [{ kind: 'uploads' as const }] : [])]
  }

  async function send(projectId: string, always: boolean): Promise<void> {
    const sources = union(projectId)
    const json = JSON.stringify(sources)
    if (!always && sent.get(projectId) === json) return
    sent.delete(projectId)
    await deps.host.open(projectId, sources)
    sent.set(projectId, json)
  }

  function set(projectId: string, key: string, sources: DocumentSource[]): void {
    const keys = wanted.get(projectId) ?? new Map<string, DocumentSource[]>()
    keys.set(key, sources)
    wanted.set(projectId, keys)
  }

  async function drop(projectId: string, key: string): Promise<void> {
    const keys = wanted.get(projectId)
    if (!keys?.delete(key)) return
    if (keys.size > 0) return send(projectId, false)
    wanted.delete(projectId)
    sent.delete(projectId)
    await deps.host.close?.(projectId)
  }

  return {
    async open(projectId, key, sources) {
      set(projectId, key, sources)
      await send(projectId, true)
    },
    async ensure(projectId, key, sources) {
      set(projectId, key, sources)
      await send(projectId, false)
    },
    drop,
    async dropKey(key) {
      for (const [projectId, keys] of [...wanted]) {
        if (keys.has(key)) await drop(projectId, key)
      }
    },
    keys: (projectId) => [...(wanted.get(projectId)?.keys() ?? [])],
    ids: () => [...wanted.keys()],
  }
}

/** Vero se il progetto usa i Documenti: ha cartelle collegate, o una Conoscenza sui Documenti (anche in un incluso). */
export function usesDocuments(project: Project): boolean {
  return (project.documents?.folders.length ?? 0) > 0 || powersOf(project).some((p) => p.kind === 'read' && p.documents === true)
}

export interface FollowAutomationsDeps {
  /** I codici delle automazioni consentite e accese (grants.activeTriggers). */
  active(): string[]
  /** La copia approvata di un'automazione, controllata con la sua impronta; null se non torna. */
  snapshot(id: string): Promise<Project | null>
  /** Le fonti di una copia (documents-access.ts, sourcesOf). */
  sources(project: Project): DocumentSource[]
}

const AUTOMATION = 'automation:'

/**
 * Allinea i progetti seguiti per conto delle automazioni: quelle accese che usano i Documenti aprono il loro progetto
 * con le fonti della copia approvata; quelle spente o tolte non chiedono più nulla. Un'automazione di cui il motore
 * non dà la copia (fermo, lento) resta com'era: lo si saprà al prossimo cambio. Mai un errore.
 */
export async function followAutomations(deps: FollowAutomationsDeps, follow: DocumentsFollow): Promise<void> {
  const keep = new Set<string>()
  for (const id of deps.active()) {
    const key = AUTOMATION + id
    let project: Project | null
    try {
      project = await deps.snapshot(id)
    } catch {
      keep.add(key)
      continue
    }
    if (!project || !usesDocuments(project)) continue
    keep.add(key)
    await follow.ensure(project.id, key, deps.sources(project)).catch(() => undefined)
  }
  for (const projectId of follow.ids()) {
    for (const key of follow.keys(projectId)) {
      if (key.startsWith(AUTOMATION) && !keep.has(key)) await follow.drop(projectId, key).catch(() => undefined)
    }
  }
}
