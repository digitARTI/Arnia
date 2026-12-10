// Ripresa di un'esecuzione: che cosa si può tenere di quella precedente.
// Si tiene il risultato di un modulo solo se né lui né ciò che lo alimenta è cambiato da allora.
import { executionOrder } from './engine'
import type { Project } from './project'
import { references } from './variables'

/** Ciò che resta di un'esecuzione: il progetto com'era, i moduli riusciti e ciò che hanno prodotto. */
export interface Checkpoint {
  project: Project
  /** I moduli riusciti, nell'ordine in cui sono finiti. */
  done: string[]
  /** Per ogni modulo riuscito, i valori messi sulle sue uscite. */
  values: Record<string, Record<string, unknown>>
}

// Un modulo è lo stesso se non sono cambiati il tipo, i campi, i valori delle variabili che cita
// e ciò a cui è collegato in ingresso. Il nome non conta.
const signature = (project: Project, id: string): string | null => {
  const module = project.modules.find((m) => m.id === id)
  if (!module) return null
  // L'ordine dei collegamenti allo stesso ingresso conta (Unisci li unisce in quell'ordine); quello tra ingressi diversi no.
  const incoming = project.connections
    .filter((c) => c.to.module === id)
    .map((c) => ({ port: c.to.port, from: `${c.from.module}.${c.from.port}` }))
    .sort((a, b) => (a.port < b.port ? -1 : a.port > b.port ? 1 : 0))
    .map((c) => `${c.from}>${c.port}`)
  const variables = project.variables ?? {}
  const cited = references(JSON.stringify(module.config))
    .filter((ref) => ref.path.length === 0 && Object.hasOwn(variables, ref.name))
    .map((ref) => [ref.name, variables[ref.name]])
    .sort()
  return JSON.stringify([module.type, module.config, incoming, cited])
}

/**
 * I moduli dell'esecuzione precedente che non vanno rifatti nel progetto di adesso.
 * Con `from` si riparte da quel modulo: lui e tutto ciò che ne dipende vengono rifatti.
 */
export function keepable(saved: Checkpoint, project: Project, from?: string): string[] {
  const order = executionOrder(project)
  if (!order) return []
  const tainted = new Set<string>()
  // Nell'ordine di esecuzione chi alimenta un modulo viene sempre prima di lui.
  for (const module of order) {
    const sources = project.connections.filter((c) => c.to.module === module.id).map((c) => c.from.module)
    // Si rifà anche chi riceve da un modulo che non era riuscito: quello si rifà, e il suo risultato può cambiare.
    const rerun = (s: string) => tainted.has(s) || !saved.done.includes(s)
    if (module.id === from || signature(project, module.id) !== signature(saved.project, module.id) || sources.some(rerun)) {
      tainted.add(module.id)
    }
  }
  // Le Uscite si rifanno sempre: costano nulla e danno il risultato finale.
  return order.filter((m) => saved.done.includes(m.id) && !tainted.has(m.id) && m.type !== 'output').map((m) => m.id)
}

/** I valori dei soli moduli tenuti, pronti per il motore. */
export function keptValues(saved: Checkpoint, kept: string[]): Record<string, unknown> {
  return Object.assign({}, ...kept.map((id) => saved.values[id] ?? {}))
}
