// Solo in sviluppo: ARNIA_PROVA_SETTIMANA=<cartella della prova> attiva le due automazioni della prova di una
// settimana (tools/prova-settimana, docs/tappa-3-P.md) da `stato.json`, senza il pannello. Passa dallo stesso gestore
// del pannello (`automation:activate`): la finestra di sistema è quella vera, oppure la risposta di ARNIA_CONFERME.
// La cartella osservata si autorizza per il progetto come farebbe la persona con la finestra di sistema.
// Un'automazione della prova già attiva non si rifà: all'avvio successivo non succede niente.
import { join } from 'node:path'
import { withAnchor } from '../shared/schedule'

export const ORARIO = 'prova-settimana-orario'
export const CARTELLA = 'prova-settimana-cartella'

interface Stato {
  cartella: string
  nomi: { orario: string; cartella: string }
}

export interface ProvaDeps {
  readFile(path: string): string
  /** Gli id delle automazioni che il motore conosce. */
  existing(): Promise<string[]>
  activate(request: unknown): Promise<{ ok: boolean; code?: string }>
  allowFolder(project: string, folder: string): void
  now(): number
  timeZone(): string
  log(line: string): void
}

/** Le due richieste di attivazione, come le manderebbe il pannello. */
export function provaActivations(stato: Stato, orario: { id: string }, cartella: { id: string }, now: number, timeZone: string) {
  // Ogni ora, a partire dall'ora piena dopo adesso; se il computer era spento, recupera una volta.
  const next = new Date(now)
  const from = `${String((Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone }).format(next)) + 1) % 24).padStart(2, '0')}:00`
  const rule = withAnchor({ repeat: 'hours', every: 1, from }, now, timeZone)
  return [
    {
      id: ORARIO,
      name: stato.nomi.orario,
      trigger: { kind: 'schedule', ...rule },
      projectId: orario.id,
      options: { inputs: { ingresso: 'quando' }, missed: 'catch-up' as const },
    },
    {
      id: CARTELLA,
      name: stato.nomi.cartella,
      trigger: { kind: 'file', folder: stato.cartella, recursive: true, when: 'new-or-changed', types: 'all', extensions: [], existing: 'ignore' },
      projectId: cartella.id,
      options: { inputs: { ingresso: 'nome' } },
    },
  ]
}

/** Attiva quelle che mancano. Restituisce, per ognuna, com'è andata. */
export async function activateProva(base: string, deps: ProvaDeps): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  let stato: Stato
  let projects: Record<string, { id: string }>
  try {
    stato = JSON.parse(deps.readFile(join(base, 'stato.json'))) as Stato
    projects = {
      [ORARIO]: JSON.parse(deps.readFile(join(base, 'prova-orario.arnia.json'))) as { id: string },
      [CARTELLA]: JSON.parse(deps.readFile(join(base, 'prova-cartella.arnia.json'))) as { id: string },
    }
  } catch (error) {
    deps.log(`[prova-settimana] stato.json o i progetti non si leggono in ${base}: ${String(error)}`)
    return { errore: 'stato' }
  }
  const known = new Set(await deps.existing())
  for (const a of provaActivations(stato, projects[ORARIO], projects[CARTELLA], deps.now(), deps.timeZone())) {
    if (known.has(a.id)) {
      out[a.id] = 'già attiva'
      continue
    }
    if (a.trigger.kind === 'file') deps.allowFolder(a.projectId, stato.cartella)
    const { projectId: _p, ...request } = a
    const reply = await deps.activate({ ...request, project: projects[a.id] })
    out[a.id] = reply.ok ? 'attivata' : (reply.code ?? 'non attivata')
    deps.log(`[prova-settimana] ${a.name}: ${out[a.id]}`)
  }
  return out
}
