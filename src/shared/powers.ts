// Che cosa può fare un progetto: l'elenco ricavato dalla configurazione dei suoi moduli,
// compresi quelli dei progetti inclusi. Serve al riepilogo dei permessi; non decide nulla:
// i limiti li applicano il motore e il processo principale.
import { embedded } from './modules'
import { needsApproval } from './policy'
import type { Project } from './project'

export type Power = {
  /** Il nome del modulo, preceduto dai moduli esterni se sta in un progetto incluso. */
  module: string
  /** Vero se il modulo sta in un progetto incluso: lì ogni strumento che agisce chiede sempre il permesso. */
  inner: boolean
} & (
  | { kind: 'model'; profile: string; model: string }
  | { kind: 'read'; folder: string }
  /** `asks`: prima di ogni scrittura chiede il permesso. */
  | { kind: 'write'; folder: string; asks: boolean }
  | { kind: 'web' }
  /** `server`: il codice del server MCP. */
  | { kind: 'server'; server: string }
  /** Aspetta l'approvazione di una persona. */
  | { kind: 'review' }
)

const MAX_DEPTH = 5
const str = (value: unknown): string => (typeof value === 'string' ? value : '')

export function powersOf(project: Project, trail: string[] = []): Power[] {
  const found: Power[] = []
  for (const m of project.modules) {
    const base = { module: [...trail, m.name].join(' › '), inner: trail.length > 0 }
    const c = m.config
    if (m.type === 'model' || m.type === 'agent') found.push({ ...base, kind: 'model', profile: str(c.profile), model: str(c.model) })
    if (m.type === 'agent') {
      if (c.readFiles === true) found.push({ ...base, kind: 'read', folder: str(c.folder) })
      if (c.writeFiles === true) {
        found.push({ ...base, kind: 'write', folder: str(c.folder), asks: needsApproval({ name: 'write_file', inner: base.inner, config: c }) })
      }
      if (c.web === true) found.push({ ...base, kind: 'web' })
      const servers = Array.isArray(c.servers) ? c.servers.filter((s): s is string => typeof s === 'string') : []
      for (const server of servers) found.push({ ...base, kind: 'server', server })
    }
    if (m.type === 'knowledge') found.push({ ...base, kind: 'read', folder: str(c.folder) })
    if (m.type === 'approval') found.push({ ...base, kind: 'review' })
    if ((m.type === 'subagent' || m.type === 'loop') && trail.length < MAX_DEPTH) {
      const sub = embedded(c)
      if (sub) found.push(...powersOf(sub, [...trail, m.name]))
    }
  }
  return found
}
