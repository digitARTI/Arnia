// Le autorizzazioni date dalla persona su questo computer, legate al progetto per cui le ha date:
// le cartelle scelte con la finestra di sistema e gli strumenti dei server MCP con "Consenti sempre".
// Una cartella scelta per un progetto non vale per un altro. E le automazioni consentite con la finestra di sistema:
// per ognuna l'impronta della copia congelata del progetto, così il motore non può eseguire altro (tappa 3, 2.6, punto 6).
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const isString = (value: unknown): value is string => typeof value === 'string'

/** Legge una mappa "progetto → elenco di testi" ignorando ciò che non ha quella forma. */
function readMap(value: unknown): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>()
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return map
  for (const [project, list] of Object.entries(value)) {
    if (project === '__proto__' || !Array.isArray(list)) continue
    const items = list.filter(isString)
    if (items.length > 0) map.set(project, new Set(items))
  }
  return map
}

/** Un'automazione consentita dalla persona. */
export interface AutomationGrant {
  name: string
  /** SHA-256 di (codice, copia ripulita del progetto, innesco): handlers/automations.ts. */
  fingerprint: string
  /** L'innesco così come è stato consentito: il motore non lo può cambiare. */
  trigger: Record<string, unknown>
  /** "Chiedi prima di ogni azione con effetti esterni" (2.6, punto 4). */
  confirmEffects: boolean
  /**
   * Accesa o spenta, come l'ha lasciata la persona: i segreti degli inneschi (la password IMAP) vanno al motore solo
   * per un'automazione accesa. Manca nei registri di prima: vale accesa, finché la persona non la spegne.
   */
  enabled?: boolean
}

function readAutomations(value: unknown): Map<string, AutomationGrant> {
  const map = new Map<string, AutomationGrant>()
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return map
  for (const [id, raw] of Object.entries(value)) {
    if (id === '__proto__' || typeof raw !== 'object' || raw === null) continue
    const { name, fingerprint, trigger, confirmEffects, enabled } = raw as Record<string, unknown>
    if (!isString(name) || !isString(fingerprint) || !/^[0-9a-f]{64}$/.test(fingerprint)) continue
    if (typeof trigger !== 'object' || trigger === null || Array.isArray(trigger) || typeof confirmEffects !== 'boolean') continue
    map.set(id, { name, fingerprint, trigger: trigger as Record<string, unknown>, confirmEffects, enabled: enabled !== false })
  }
  return map
}

const plain = (map: Map<string, Set<string>>): Record<string, string[]> =>
  Object.fromEntries([...map].filter(([, set]) => set.size > 0).map(([project, set]) => [project, [...set]]))

export class Grants {
  private folders = new Map<string, Set<string>>()
  private servers = new Map<string, Set<string>>()
  private automations = new Map<string, AutomationGrant>()

  constructor(private file: string) {
    try {
      const data = JSON.parse(readFileSync(file, 'utf8')) as { folders?: unknown; servers?: unknown; automations?: unknown }
      this.folders = readMap(data?.folders)
      this.servers = readMap(data?.servers)
      this.automations = readAutomations(data?.automations)
    } catch {
      // Nessuna autorizzazione ancora, o un file illeggibile: non si autorizza nulla.
    }
  }

  private write(): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      const temporary = `${this.file}.tmp`
      writeFileSync(temporary, JSON.stringify(
          { version: 1, folders: plain(this.folders), servers: plain(this.servers), automations: Object.fromEntries(this.automations) },
          null,
          2,
        ), 'utf8')
      renameSync(temporary, this.file)
    } catch (error) {
      console.error('Autorizzazioni non salvate:', error)
    }
  }

  hasFolder(project: string, folder: string): boolean {
    return this.folders.get(project)?.has(folder) === true
  }

  addFolder(project: string, folder: string): void {
    if (this.hasFolder(project, folder)) return
    this.folders.set(project, new Set([...(this.folders.get(project) ?? []), folder]))
    this.write()
  }

  /** Vero se per questo progetto la persona ha scelto "Consenti sempre" per lo strumento del server. */
  hasServerTool(project: string, server: string, tool: string): boolean {
    return this.servers.get(project)?.has(`${server}/${tool}`) === true
  }

  setServerTool(project: string, server: string, tool: string, always: boolean): void {
    const key = `${server}/${tool}`
    const set = new Set(this.servers.get(project) ?? [])
    if (always === set.has(key)) return
    if (always) set.add(key)
    else set.delete(key)
    this.servers.set(project, set)
    this.write()
  }

  /** L'automazione consentita con quel codice, o null. */
  automation(id: string): AutomationGrant | null {
    return this.automations.has(id) ? { ...this.automations.get(id)! } : null
  }

  /** Solo dopo la finestra di sistema (handlers/automations.ts). */
  setAutomation(id: string, grant: AutomationGrant): void {
    if (id === '__proto__') return
    this.automations.set(id, { ...grant })
    this.write()
  }

  /** Accende o spegne un'automazione consentita (la scelta della persona). Falso se non è consentita. */
  setAutomationEnabled(id: string, enabled: boolean): boolean {
    const grant = this.automations.get(id)
    if (!grant) return false
    if (grant.enabled !== enabled) {
      this.automations.set(id, { ...grant, enabled })
      this.write()
    }
    return true
  }

  /** Gli inneschi delle automazioni consentite e accese, per codice: per i segreti degli inneschi (email). */
  activeTriggers(): [string, Record<string, unknown>][] {
    return [...this.automations].filter(([, grant]) => grant.enabled !== false).map(([id, grant]) => [id, { ...grant.trigger }])
  }

  /** I codici di tutte le automazioni consentite, accese o spente (la pulizia della memoria: memory-sweep.ts). */
  automationIds(): string[] {
    return [...this.automations.keys()]
  }

  removeAutomation(id: string): void {
    if (this.automations.delete(id)) this.write()
  }

  /** Gli strumenti dei server con "Consenti sempre" per un progetto, come «server/strumento». */
  serverToolsOf(project: string): string[] {
    return [...(this.servers.get(project) ?? [])]
  }
}
