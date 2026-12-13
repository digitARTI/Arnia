// Operazioni sul grafo del progetto: validazione, struttura ad albero, modifiche.
import { compatible, type ModuleDefinition, type PortDef, type Registry } from './modules'
import { badFieldNames, fieldNames, references, slotOf } from './variables'
import { definitionOf, embedded, fieldNeeded, fieldShown, UNKNOWN_CONTEXT, type FieldContext } from './modules'
import { isInsideFolder } from './paths'
import type { Project, ProjectModule } from './project'

export type ProblemCode =
  | 'duplicate-id'
  | 'unknown-type'
  | 'missing-field'
  | 'missing-input'
  | 'too-many-inputs'
  | 'broken-connection'
  | 'incompatible-types'
  | 'cycle'
  /** Il progetto incluso in un Sotto-agente o in un Per ogni elemento non è utilizzabile. */
  | 'sub-invalid'
  /** Un richiamo {{…}} che non corrisponde a nulla: variabile che non esiste, ingresso non collegato, campo che il modulo collegato non dà. */
  | 'unknown-variable'
  /** Nomi di campo scritti male nei Campi della risposta di un Modello. */
  | 'bad-fields'
  /**
   * Un modulo che interroga un servizio in rete senza prezzo, in un progetto con limite di spesa (`unpricedModels`).
   * Non lo dà `validate`, che non sa quali servizi sono sul computer: lo aggiunge l'interfaccia. `detail` è il nome completo.
   */
  | 'no-price'
  /** Come 'no-price', per il servizio di riserva in rete senza prezzo (`unpricedBackups`): con il limite non parte mai. */
  | 'backup-no-price'
  /** Una cartella collegata ai Documenti fuori dai limiti del progetto (`permissions.folders` non vuoto). `detail` è il percorso. */
  | 'documents-outside-limits'
  /** Una cartella collegata ai Documenti non autorizzata su questo computer: si risolve con «Autorizza». `detail` è il percorso. */
  | 'documents-not-authorized'
  /**
   * Un progetto incluso (Sotto-agente, Per ogni elemento), o uno incluso dentro di lui, ha cartelle nei Documenti: non
   * si usano, i Documenti sono quelli del progetto che si esegue. Non rende inutilizzabile l'incluso.
   */
  | 'documents-in-included'

/** I campi di testo in cui valgono i richiami {{…}}, per tipo di modulo. */
export const TEXTS_WITH_VARIABLES: Record<string, string[]> = {
  input: ['question'],
  instructions: ['text'],
  approval: ['message'],
  transform: ['template'],
}

export interface Problem {
  code: ProblemCode
  moduleId?: string
  fieldId?: string
  portId?: string
  /** Ciò a cui il problema si riferisce, per esempio il richiamo scritto nel testo. */
  detail?: string
}

/** Quanti progetti possono stare uno dentro l'altro. */
export const MAX_DEPTH = 5

const isEmpty = (v: unknown): boolean => v === undefined || v === null || v === ''

export function sendsTo(project: Project, moduleId: string): string[] {
  return [...new Set(project.connections.filter((c) => c.from.module === moduleId).map((c) => c.to.module))]
}

export function receivesFrom(project: Project, moduleId: string): string[] {
  return [...new Set(project.connections.filter((c) => c.to.module === moduleId).map((c) => c.from.module))]
}

export function hasCycle(project: Project): boolean {
  const state = new Map<string, 1 | 2>()
  const visit = (id: string): boolean => {
    if (state.get(id) === 1) return true
    if (state.get(id) === 2) return false
    state.set(id, 1)
    for (const next of sendsTo(project, id)) if (visit(next)) return true
    state.set(id, 2)
    return false
  }
  return project.modules.some((m) => visit(m.id))
}

/** Vero se il progetto, o uno dei progetti che include (fino a MAX_DEPTH), ha cartelle nei Documenti. */
export function hasDocumentFolders(project: Project, depth = 0): boolean {
  if ((project.documents?.folders.length ?? 0) > 0) return true
  if (depth >= MAX_DEPTH) return false
  return project.modules.some((m) => {
    if (m.type !== 'subagent' && m.type !== 'loop') return false
    const sub = isEmpty(m.config.project) ? null : embedded(m.config)
    return sub !== null && hasDocumentFolders(sub, depth + 1)
  })
}

export function validate(project: Project, registry: Registry, depth = 0, ctx: FieldContext = UNKNOWN_CONTEXT): Problem[] {
  const problems: Problem[] = []
  const byId = new Map<string, ProjectModule>()
  for (const m of project.modules) {
    if (byId.has(m.id)) problems.push({ code: 'duplicate-id', moduleId: m.id })
    else byId.set(m.id, m)
  }
  for (const m of byId.values()) {
    const def = definitionOf(registry, m)
    if (!def) {
      problems.push({ code: 'unknown-type', moduleId: m.id })
      continue
    }
    for (const f of def.fields) {
      // Un campo che con questa configurazione non ha effetto non si mostra, e quindi non è mai richiesto.
      if (fieldShown(f, m.config, ctx) && fieldNeeded(f, m.config) && isEmpty(m.config[f.id])) {
        problems.push({ code: 'missing-field', moduleId: m.id, fieldId: f.id })
      }
    }
    if (m.type === 'model' && badFieldNames(m.config).length > 0) {
      problems.push({ code: 'bad-fields', moduleId: m.id, fieldId: 'fields', detail: badFieldNames(m.config).join(', ') })
    }
    // I richiami {{…}} devono corrispondere a qualcosa: è il controllo dei dati che passano tra i moduli.
    for (const fieldId of TEXTS_WITH_VARIABLES[m.type] ?? []) {
      for (const ref of references(typeof m.config[fieldId] === 'string' ? (m.config[fieldId] as string) : '')) {
        const slot = m.type === 'transform' ? slotOf(ref.name) : null
        let known: boolean
        if (!slot) known = ref.path.length === 0 && Object.hasOwn(project.variables ?? {}, ref.name)
        else {
          const source = project.connections.find((c) => c.to.module === m.id && c.to.port === slot)?.from
          const from = source ? byId.get(source.module) : undefined
          if (!source) known = false
          else if (ref.path.length === 0) known = true
          // Di un Modello si sa quali campi dà. Degli altri moduli no: il controllo avviene durante l'esecuzione.
          else if (from?.type === 'model' && source.port === 'text') known = ref.path.length === 1 && fieldNames(from.config).includes(ref.path[0])
          else known = true
        }
        if (!known) problems.push({ code: 'unknown-variable', moduleId: m.id, fieldId, detail: ref.raw })
      }
    }
    if ((m.type === 'subagent' || m.type === 'loop') && !isEmpty(m.config.project)) {
      const sub = embedded(m.config)
      const count = (type: string) => sub?.modules.filter((x) => x.type === type).length ?? 0
      const usable =
        sub !== null &&
        depth < MAX_DEPTH &&
        count('output') >= 1 &&
        (m.type !== 'loop' || count('input') === 1) &&
        validate(sub, registry, depth + 1, ctx).every((p) => p.code === 'documents-in-included')
      if (!usable) problems.push({ code: 'sub-invalid', moduleId: m.id, fieldId: 'project' })
      else if (hasDocumentFolders(sub)) problems.push({ code: 'documents-in-included', moduleId: m.id, fieldId: 'project' })
    }
    for (const port of def.inputs) {
      const n = project.connections.filter((c) => c.to.module === m.id && c.to.port === port.id).length
      if (port.required && n === 0) problems.push({ code: 'missing-input', moduleId: m.id, portId: port.id })
      if (!port.multiple && n > 1) problems.push({ code: 'too-many-inputs', moduleId: m.id, portId: port.id })
    }
  }
  const port = (moduleId: string, portId: string, side: 'inputs' | 'outputs'): PortDef | undefined => {
    const m = byId.get(moduleId)
    return m ? definitionOf(registry, m)?.[side].find((p) => p.id === portId) : undefined
  }
  for (const c of project.connections) {
    const from = port(c.from.module, c.from.port, 'outputs')
    const to = port(c.to.module, c.to.port, 'inputs')
    if (!from || !to) problems.push({ code: 'broken-connection', moduleId: c.to.module, portId: c.to.port })
    else if (!compatible(from.type, to.type)) {
      problems.push({ code: 'incompatible-types', moduleId: c.to.module, portId: c.to.port })
    }
  }
  if (hasCycle(project)) problems.push({ code: 'cycle' })
  // Le cartelle dei Documenti, solo al primo livello: autorizzazioni e caricati sono legati al progetto aperto.
  if (depth === 0) {
    const limits = project.permissions.folders
    for (const { path } of project.documents?.folders ?? []) {
      if (limits.length > 0 && !limits.some((limit) => isInsideFolder(limit, path, ctx.ignoreCase === true))) {
        problems.push({ code: 'documents-outside-limits', detail: path })
      }
      if (ctx.folderAuthorized?.(path) === false) problems.push({ code: 'documents-not-authorized', detail: path })
    }
  }
  return problems
}

export interface OutlineNode {
  moduleId: string
  /** Vero se il modulo è già comparso più in alto: qui è solo un rimando. */
  reference: boolean
  children: OutlineNode[]
}

// La vista struttura: si parte dai moduli che non ricevono nulla e si segue il flusso.
// Un modulo con più ingressi compare per intero la prima volta e poi come rimando.
export function outline(project: Project): OutlineNode[] {
  const seen = new Set<string>()
  const build = (id: string): OutlineNode => {
    if (seen.has(id)) return { moduleId: id, reference: true, children: [] }
    seen.add(id)
    return { moduleId: id, reference: false, children: sendsTo(project, id).map(build) }
  }
  const roots = project.modules.filter((m) => receivesFrom(project, m.id).length === 0)
  const nodes = roots.map((m) => build(m.id))
  // Moduli raggiungibili solo attraverso un ciclo: vanno mostrati comunque.
  for (const m of project.modules) if (!seen.has(m.id)) nodes.push(build(m.id))
  return nodes
}

export function addModule(project: Project, def: ModuleDefinition, name: string): { project: Project; id: string } {
  const used = new Set(project.modules.map((m) => m.id))
  let n = 1
  // Il codice del modulo è in minuscolo: il formato non accetta maiuscole (saveFile → savefile-1).
  const base = def.type.toLowerCase()
  while (used.has(`${base}-${n}`)) n += 1
  const id = `${base}-${n}`
  const config: Record<string, unknown> = {}
  for (const f of def.fields) if (f.default !== undefined) config[f.id] = f.default
  return { project: { ...project, modules: [...project.modules, { id, type: def.type, name, config }] }, id }
}

export function updateConfig(project: Project, moduleId: string, fieldId: string, value: unknown): Project {
  return {
    ...project,
    modules: project.modules.map((m) =>
      m.id === moduleId ? { ...m, config: { ...m.config, [fieldId]: value } } : m,
    ),
  }
}

export interface Endpoint {
  module: string
  port: string
}

export interface ConnectionOption {
  from: Endpoint
  to: Endpoint
}

const sameConnection = (a: ConnectionOption, b: ConnectionOption): boolean =>
  a.from.module === b.from.module &&
  a.from.port === b.from.port &&
  a.to.module === b.to.module &&
  a.to.port === b.to.port

export function connect(project: Project, option: ConnectionOption): Project {
  if (project.connections.some((c) => sameConnection(c, option))) return project
  return {
    ...project,
    connections: [...project.connections, { from: { ...option.from }, to: { ...option.to } }],
  }
}

export function disconnect(project: Project, option: ConnectionOption): Project {
  return { ...project, connections: project.connections.filter((c) => !sameConnection(c, option)) }
}

export function removeModule(project: Project, moduleId: string): Project {
  return {
    ...project,
    modules: project.modules.filter((m) => m.id !== moduleId),
    connections: project.connections.filter((c) => c.from.module !== moduleId && c.to.module !== moduleId),
  }
}

export function renameModule(project: Project, moduleId: string, name: string): Project {
  return { ...project, modules: project.modules.map((m) => (m.id === moduleId ? { ...m, name } : m)) }
}

// I collegamenti che si possono creare da o verso un modulo: tipi compatibili,
// ingresso ancora libero, nessun ciclo. È l'elenco proposto dal comando "Collega a".
export function connectionOptions(project: Project, registry: Registry, moduleId: string): ConnectionOption[] {
  const self = project.modules.find((m) => m.id === moduleId)
  const def = self && definitionOf(registry, self)
  if (!self || !def) return []
  const free = (id: string, port: PortDef): boolean =>
    port.multiple === true || !project.connections.some((c) => c.to.module === id && c.to.port === port.id)
  const candidates: ConnectionOption[] = []
  for (const other of project.modules) {
    const otherDef = definitionOf(registry, other)
    if (other.id === moduleId || !otherDef) continue
    for (const out of def.outputs) {
      for (const inp of otherDef.inputs) {
        if (compatible(out.type, inp.type) && free(other.id, inp)) {
          candidates.push({ from: { module: moduleId, port: out.id }, to: { module: other.id, port: inp.id } })
        }
      }
    }
    for (const out of otherDef.outputs) {
      for (const inp of def.inputs) {
        if (compatible(out.type, inp.type) && free(moduleId, inp)) {
          candidates.push({ from: { module: other.id, port: out.id }, to: { module: moduleId, port: inp.id } })
        }
      }
    }
  }
  return candidates.filter(
    (c) => !project.connections.some((x) => sameConnection(x, c)) && !hasCycle(connect(project, c)),
  )
}

/** Copia un modulo con la sua configurazione, subito dopo l'originale. La copia non è collegata. */
export function duplicateModule(project: Project, moduleId: string, name: string): { project: Project; id: string } | null {
  const index = project.modules.findIndex((m) => m.id === moduleId)
  if (index === -1) return null
  const original = project.modules[index]
  const used = new Set(project.modules.map((m) => m.id))
  let n = 1
  const base = original.type.toLowerCase()
  while (used.has(`${base}-${n}`)) n += 1
  const id = `${base}-${n}`
  const copy = { id, type: original.type, name, config: structuredClone(original.config) }
  const modules = [...project.modules.slice(0, index + 1), copy, ...project.modules.slice(index + 1)]
  return { project: { ...project, modules }, id }
}

/**
 * Scambia di posto due moduli vicini nella struttura. Al primo livello (parentId null) conta
 * l'ordine dei moduli; sotto un modulo conta l'ordine dei suoi collegamenti in uscita.
 */
export function swapSiblings(project: Project, parentId: string | null, a: string, b: string): Project {
  if (parentId === null) {
    const i = project.modules.findIndex((m) => m.id === a)
    const j = project.modules.findIndex((m) => m.id === b)
    if (i === -1 || j === -1) return project
    const modules = [...project.modules]
    ;[modules[i], modules[j]] = [modules[j], modules[i]]
    return { ...project, modules }
  }
  const slots: number[] = []
  project.connections.forEach((c, i) => {
    if (c.from.module === parentId && (c.to.module === a || c.to.module === b)) slots.push(i)
  })
  if (slots.length < 2) return project
  const first = project.connections[slots[0]].to.module
  const group = (id: string) => slots.map((i) => project.connections[i]).filter((c) => c.to.module === id)
  const reordered = [...group(first === a ? b : a), ...group(first)]
  const connections = [...project.connections]
  slots.forEach((slot, i) => {
    connections[slot] = reordered[i]
  })
  return { ...project, connections }
}
