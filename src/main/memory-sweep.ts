// La pulizia della memoria dei progetti che non ci sono più, con la stessa attesa dei file caricati dei Documenti
// (documents-files.ts, sweepOrphans: 30 giorni se si sa dove stava il file, 90 se no). Un'unica via:
//  1. ogni progetto che ha ricordi riceve la sua cartella dei Documenti, se non l'ha (l'àncora: senza file registrato,
//     quindi 90 giorni); chi usa la sezione l'ha già, con il file registrato;
//  2. sweepOrphans fa la sua attesa e, subito prima di cancellare tutta la cartella, toglie la memoria (ricordi e
//     vettori); se il motore non risponde la cartella resta e si riprova alla pulizia dopo;
//  3. i file di vettori rimasti senza progetto, senza cartella e fuori dalla cartella dei progetti si tolgono.
// Un codice è vivo se è nella cartella dei progetti, aperto, seguito dai Documenti, incluso (Sotto-agente o ciclo, a
// ogni livello) in un progetto della cartella o in una copia approvata di un'automazione (`moreLive`), oppure se un
// file registrato accanto alla sua cartella è ancora il progetto o lo include. Un progetto con moduli della memoria,
// aperto o salvato ovunque, registra il suo file (documents-files.ts, recordProjectText): spostarlo fuori dalla
// cartella dei progetti o cambiare cartella dei progetti non perde nulla finché il file c'è; se il file sparisce
// valgono i 30 giorni. Niente Electron qui.
import { ensureProjectDir, hasProjectDir, projectGone, sweepOrphans } from './documents-files'
import type { MemoryHandlers } from './handlers/memory'

export interface MemorySweepDeps {
  userData: string
  now: number
  /** I progetti vivi (cartella dei progetti, aperti, seguiti). */
  liveIds: ReadonlySet<string>
  memory: Pick<MemoryHandlers, 'projects' | 'purge' | 'sweepVectors'>
  /** Aspetta che il motore sia pronto (o rinuncia). */
  engineReady?: () => Promise<unknown>
  /** Le chiusure dei Documenti prima e subito prima di cancellare (services.ts). */
  beforeDelete?: (projectId: string) => Promise<void>
  isLive?: (projectId: string) => Promise<boolean>
  /** Altri codici vivi, chiesti quando il motore è pronto: le copie approvate delle automazioni e i loro inclusi. */
  moreLive?: () => Promise<Iterable<string>>
}

export async function sweepMemoryAndDocuments(deps: MemorySweepDeps): Promise<string[]> {
  await deps.engineReady?.().catch(() => undefined)
  const more = deps.moreLive ? await deps.moreLive().catch(() => null) : []
  // Le automazioni non si leggono (motore fermo o lento): non si sa quali codici usano, quindi nulla si cancella.
  if (more === null) return []
  const liveIds = new Set([...deps.liveIds, ...more])
  const isLive = async (id: string) => liveIds.has(id) || (deps.isLive ? await deps.isLive(id) : false)
  // 1. L'àncora. Il motore che non risponde: nessuna àncora in più, e nessuna cartella si cancella senza di lui (2).
  const withMemory = await deps.memory.projects().catch(() => [] as string[])
  for (const id of withMemory) if (!(await hasProjectDir(deps.userData, id))) await ensureProjectDir(deps.userData, id).catch(() => undefined)
  // 2. L'attesa dei Documenti, con la memoria tolta insieme alla cartella.
  const deleted = await sweepOrphans(deps.userData, liveIds, deps.now, deps.beforeDelete, deps.isLive, (id) => deps.memory.purge(id))
  // 3. I vettori senza più nessuno.
  await deps.memory.sweepVectors((id) => projectGone(deps.userData, id, isLive))
  return deleted
}
