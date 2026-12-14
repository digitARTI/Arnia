// Il ponte della memoria nel principale: i ricordi stanno nell'archivio del motore, i loro vettori nel processo dei
// Documenti. Il motore chiede i vettori più vicini (memory.nearest) e avvisa dei ricordi cambiati (memory.changed);
// il principale gira tutto al processo dei Documenti. Non dipende da Electron (tests/main-memory-bridge.test.ts).
//
// Allineamento: al primo uso di un progetto in ogni vita del processo dei Documenti (anche dopo un riavvio) si
// confrontano codici e impronte a blocchi (memory.fingerprints dal motore, memory.sync ai Documenti) e si rifanno i
// vettori che mancano (memory.texts, memory.upsert). Nessun salvataggio lo aspetta, e nemmeno una ricerca: finché non
// è finito, i ricordi nuovi si trovano per parole. Un allineamento non riuscito si ritenta al prossimo uso.
import type { DocumentsHost } from './documents-host'

/** Quante impronte per blocco chiedere al motore e mandare ai Documenti. */
export const SYNC_BLOCK = 500
/** Quanti testi per blocco: lo schema di memory.upsert ne accetta al più 200. */
export const TEXT_BLOCK = 200

type Vectors = 'sqlite-vec' | 'memoria' | 'assenti'

export interface MemoryBridgeDeps {
  documents: Pick<DocumentsHost, 'generation' | 'memoryUpsert' | 'memoryDelete' | 'memorySync' | 'memoryNearest'>
  engine: { request(type: string, body: Record<string, unknown>, timeout?: number): Promise<unknown> }
  log?(level: 'info' | 'warn' | 'error', text: string): void
}

export function createMemoryBridge(deps: MemoryBridgeDeps) {
  const { documents, engine } = deps
  const log = deps.log ?? ((level, text) => (level === 'info' ? console.log : console.error)(`[arnia] ${text}`))
  /** Il progetto è allineato con questo avvio del processo dei Documenti. */
  const synced = new Map<string, number>()
  /** Allineamenti in corso, uno per progetto: i blocchi di memory.sync non si devono mescolare. */
  const syncing = new Map<string, Promise<void>>()

  const sync = async (projectId: string): Promise<void> => {
    const missing: string[] = []
    let after: string | null = null
    let generation = 0
    for (let start = true; ; start = false) {
      const page = (await engine.request('memory.fingerprints', { projectId, after, limit: SYNC_BLOCK })) as { items: { id: string; fingerprint: string }[] }
      const end = page.items.length < SYNC_BLOCK
      const reply = await documents.memorySync(projectId, page.items, start, end)
      // L'avvio che ha risposto al primo blocco: se il processo riparte a metà, i blocchi dopo non riescono.
      if (start) generation = documents.generation()
      missing.push(...reply.missing)
      if (end) break
      after = page.items[page.items.length - 1].id
    }
    for (let i = 0; i < missing.length; i += TEXT_BLOCK) {
      const texts = (await engine.request('memory.texts', { ids: missing.slice(i, i + TEXT_BLOCK) })) as { items: { id: string; text: string; fingerprint: string }[] }
      if (texts.items.length > 0) await documents.memoryUpsert(projectId, texts.items.map(({ id, text, fingerprint }) => ({ id, text, fingerprint })))
    }
    synced.set(projectId, generation)
  }

  /** Allinea il progetto se con questo avvio dei Documenti non è ancora stato fatto. Non si aspetta. */
  const ensureSynced = (projectId: string): void => {
    const generation = documents.generation()
    if ((generation > 0 && synced.get(projectId) === generation) || syncing.has(projectId)) return
    const running = sync(projectId)
      .catch((error: { code?: string } | null) => log('warn', `memoria: allineamento dei vettori non riuscito (${error?.code ?? String(error)})`))
      .finally(() => syncing.delete(projectId))
    syncing.set(projectId, running)
  }

  return {
    /** I ricordi più vicini per significato, tra i candidati. Senza processo dei Documenti: nessuno, `assenti`. */
    async nearest(req: {
      projectId: string
      question: string
      limit: number
      candidates: string[] | null
    }): Promise<{ items: { id: string; fingerprint: string }[]; vectors: Vectors }> {
      ensureSynced(req.projectId)
      try {
        return await documents.memoryNearest(req.projectId, { question: req.question, limit: req.limit, candidates: req.candidates })
      } catch {
        return { items: [], vectors: 'assenti' }
      }
    },

    /** Ricordi cambiati nell'archivio del motore: i vettori si aggiornano. Un avviso perso non si ritenta. */
    changed(message: { projectId: string; upserts: { id: string; text: string; fingerprint: string }[]; deletes: string[] }): void {
      ensureSynced(message.projectId)
      const note = (what: string) => (error: { code?: string } | null) => log('warn', `memoria: ${what} dei vettori non riuscito (${error?.code ?? String(error)})`)
      if (message.upserts.length > 0) documents.memoryUpsert(message.projectId, message.upserts).catch(note('aggiornamento'))
      if (message.deletes.length > 0) documents.memoryDelete(message.projectId, message.deletes).catch(note('cancellazione'))
    },

    /** Solo per le prove: aspetta gli allineamenti in corso. */
    idle(): Promise<void> {
      return Promise.all([...syncing.values()]).then(() => undefined)
    },
  }
}

export type MemoryBridge = ReturnType<typeof createMemoryBridge>
