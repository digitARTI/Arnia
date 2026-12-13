// La Struttura: il flusso del progetto come albero, percorribile con le frecce.
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { sendsTo, type OutlineNode, type Problem } from '../../../shared/graph'
import { familyOf, familyLabel, type Family } from '../../../shared/families'
import { ERROR_PORT, type Lang, type ModuleDefinition } from '../../../shared/modules'
import { signsOf } from '../../../shared/module-card'
import type { Project } from '../../../shared/project'
import type { Settings } from '../../../shared/settings'
import type { Translate } from '../i18n'
import type { ProfileInfo } from '../services'
import { FamilyIcon } from '../experience/Icons'

export interface FlatNode {
  key: string
  node: OutlineNode
  parentKey: string | null
}

export function flatten(nodes: OutlineNode[], parentKey: string | null = null): FlatNode[] {
  return nodes.flatMap((node, i) => {
    const key = parentKey ? `${parentKey}/${i}` : String(i)
    return [{ key, node, parentKey }, ...flatten(node.children, key)]
  })
}


/** Ciò che una riga della Struttura mostra a vista. Allo screen reader arriva la frase di describeNode. */
export interface TreeRow {
  reference: boolean
  family?: Family
  name: string
  /** Il tipo, solo se è diverso dal nome. */
  type?: string
  /** Il seguito, in piccolo: "consegna a Modello", "2 strade", "qui finisce". */
  next: string
  /** Le strade di un modulo che decide: dove porta ciascuna. */
  paths: { label: string; toId: string }[]
  /** "1 problema", "2 problemi", oppure niente. */
  trouble?: string
}

/** Le uscite che sono strade: quelle dei moduli che decidono la strada, e Non riesce. */
const isPath = (def: ModuleDefinition | undefined, portId: string) => familyOf(def?.type ?? '') === 'paths' || portId === ERROR_PORT.id

export function nodeView(
  node: OutlineNode,
  ctx: { t: Translate; lang: Lang; project: Project; problems: Problem[]; nameOf: (id: string) => string; defOf: (id: string) => ModuleDefinition | undefined },
): TreeRow {
  const { t, lang, project, problems, nameOf, defOf } = ctx
  const name = nameOf(node.moduleId)
  if (node.reference) return { reference: true, name: t('structure.reference', { name }), next: '', paths: [] }
  const def = defOf(node.moduleId)
  const typeLabel = def?.label[lang]
  const out = project.connections.filter((c) => c.from.module === node.moduleId)
  // Non riesce è già tra le uscite quando il modulo la usa: si aggiunge solo se manca, così non conta due volte.
  const ports = def ? (def.outputs.some((p) => p.id === ERROR_PORT.id) ? def.outputs : [...def.outputs, ERROR_PORT]) : []
  const paths = ports
    .filter((port) => isPath(def, port.id))
    .flatMap((port) => out.filter((c) => c.from.port === port.id).map((c) => ({ label: port.label[lang], toId: c.to.module })))
  const targets = sendsTo(project, node.moduleId).map(nameOf)
  const used = new Set(paths.map((path) => path.label)).size
  const next =
    targets.length === 0
      ? t('structure.end')
      : used > 1
        ? t('structure.paths', { n: String(used) })
        : t('structure.sendsTo.short', { list: targets.join(', ') })
  const count = problems.filter((p) => p.moduleId === node.moduleId).length
  const trouble = count === 0 ? undefined : count === 1 ? t('structure.problems.one') : t('structure.problems.other', { n: String(count) })
  return { reference: false, family: def ? familyOf(def.type) : undefined, name, type: typeLabel && typeLabel !== name ? typeLabel : undefined, next, paths, trouble }
}

export function Tree(props: {
  label: string
  nodes: OutlineNode[]
  flat: FlatNode[]
  activeKey: string
  onActivate: (key: string) => void
  describe: (node: OutlineNode) => string
  view: (node: OutlineNode) => TreeRow
  /** Come si dice la strada da cui si arriva a una riga ("Strada Approvato"): entra nel nome che si sente. */
  pathName: (port: string) => string
  /** Invio su un modulo: di solito porta alle sue proprietà. */
  onEnter?: (key: string) => void
}) {
  const { flat, activeKey, onActivate, describe } = props
  const root = useRef<HTMLDivElement>(null)
  // I rami chiusi: di partenza è tutto aperto, come prima.
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
  const typed = useRef({ text: '', at: 0 })

  const hiddenBy = (f: FlatNode) => {
    for (let p = f.parentKey; p; p = flat.find((x) => x.key === p)?.parentKey ?? null) if (closed.has(p)) return true
    return false
  }
  // Solo i moduli che si vedono: le frecce saltano quelli dentro un ramo chiuso.
  const visible = flat.filter((f) => !hiddenBy(f))
  const hasChildren = (f: FlatNode) => f.node.children.length > 0
  const setOpen = (keys: string[], open: boolean) =>
    setClosed((now) => {
      const next = new Set(now)
      for (const key of keys) {
        if (open) next.delete(key)
        else next.add(key)
      }
      return next
    })

  const go = (key: string | null | undefined) => {
    if (!key) return
    onActivate(key)
    root.current?.querySelector<HTMLElement>(`[data-key="${key}"]`)?.focus()
  }
  // Scrivere le prime lettere di un nome porta al modulo dopo che comincia così.
  const typeahead = (char: string, from: number) => {
    const now = Date.now()
    const text = (now - typed.current.at < 700 ? typed.current.text : '') + char.toLowerCase()
    typed.current = { text, at: now }
    const order = [...visible.slice(from + (text.length === 1 ? 1 : 0)), ...visible.slice(0, from + 1)]
    return order.find((f) => describe(f.node).toLowerCase().startsWith(text))?.key
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const i = visible.findIndex((f) => f.key === activeKey)
    if (i === -1) return
    const current = visible[i]
    const isOpen = hasChildren(current) && !closed.has(current.key)
    const keys: Record<string, () => void> = {
      ArrowDown: () => go(visible[i + 1]?.key),
      ArrowUp: () => go(visible[i - 1]?.key),
      // Destra apre un ramo chiuso, oppure entra nel primo figlio; sinistra fa il contrario.
      ArrowRight: () =>
        hasChildren(current) && !isOpen ? setOpen([current.key], true) : go(flat.find((f) => f.parentKey === current.key)?.key),
      ArrowLeft: () => (isOpen ? setOpen([current.key], false) : go(current.parentKey)),
      Home: () => go(visible[0]?.key),
      End: () => go(visible[visible.length - 1]?.key),
      // L'asterisco apre tutti i rami allo stesso livello.
      '*': () => setOpen(flat.filter((f) => f.parentKey === current.parentKey && hasChildren(f)).map((f) => f.key), true),
      Enter: () => props.onEnter?.(current.key),
    }
    const action = keys[event.key] ?? (event.key.length === 1 && event.key !== ' ' ? () => go(typeahead(event.key, i)) : undefined)
    if (!action) return
    event.preventDefault()
    action()
  }

  const render = (nodes: OutlineNode[], parentKey: string | null, level: number, parent?: TreeRow): ReactNode =>
    nodes.map((node, i) => {
      const key = parentKey ? `${parentKey}/${i}` : String(i)
      const text = describe(node)
      const row = props.view(node)
      // La strada da cui si arriva qui, se il modulo sopra decide.
      const path = parent?.paths.find((p) => p.toId === node.moduleId)?.label
      return (
        // I tasti li gestisce l'albero (onKeyDown sotto), come vuole lo schema ARIA dell'albero: il clic è solo per il mouse.
        // eslint-disable-next-line jsx-a11y/click-events-have-key-events -- vedi sopra
        <div
          key={key}
          role="treeitem"
          data-key={key}
          aria-label={path ? `${props.pathName(path)}. ${text}` : text}
          aria-level={level}
          aria-posinset={i + 1}
          aria-setsize={nodes.length}
          aria-selected={key === activeKey}
          aria-expanded={node.children.length ? !closed.has(key) : undefined}
          tabIndex={key === activeKey ? 0 : -1}
          onFocus={(event) => {
            if (event.target === event.currentTarget) onActivate(key)
          }}
          onClick={(event) => {
            event.stopPropagation()
            // La selezione non deve dipendere dall'arrivo del focus, che manca se la finestra non è in primo piano.
            onActivate(key)
            go(key)
          }}
        >
          <span className="tree-label" aria-hidden="true" data-reference={row.reference || undefined}>
            {path && <span className="tree-path">{path}</span>}
            {row.family && <FamilyIcon family={row.family} />}
            <span className="tree-text">
              <span className="tree-name">{row.name}</span>
              {row.type && <span className="tree-type">{row.type}</span>}
              {row.trouble && <span className="tree-trouble">{row.trouble}</span>}
              {row.next && <span className="tree-next">{row.next}</span>}
            </span>
          </span>
          {node.children.length > 0 && !closed.has(key) && <div role="group">{render(node.children, key, level + 1, row)}</div>}
        </div>
      )
    })

  return (
    // Il fuoco sta sul nodo corrente (tabindex mobile), non sull'albero: così Tab porta subito a un nodo con il suo nome.
    // eslint-disable-next-line jsx-a11y/interactive-supports-focus -- vedi sopra
    <div role="tree" aria-label={props.label} ref={root} onKeyDown={onKeyDown}>
      {render(props.nodes, null, 1)}
    </div>
  )
}

/** Il testo di un modulo nella Struttura: nome, tipo, dove manda, se i dati escono, problemi. */
export function describeNode(
  node: OutlineNode,
  ctx: {
    t: Translate
    lang: Lang
    project: Project
    problems: Problem[]
    profiles: ProfileInfo[]
    verbosity: Settings['verbosity']
    nameOf: (id: string) => string
    defOf: (id: string) => ModuleDefinition | undefined
  },
): string {
  const { t, lang, project, problems, profiles, verbosity, nameOf, defOf } = ctx
  const name = nameOf(node.moduleId)
  if (node.reference) return t('structure.reference', { name })
  const typeLabel = defOf(node.moduleId)?.label[lang]
  const targets = sendsTo(project, node.moduleId).map(nameOf)
  const outputs = defOf(node.moduleId)?.outputs ?? []
  // Con più uscite si dice dove porta ciascuna strada.
  const paths = outputs
    .map((port) => ({
      port,
      list: project.connections.filter((c) => c.from.module === node.moduleId && c.from.port === port.id).map((c) => nameOf(c.to.module)),
    }))
    .filter((path) => path.list.length > 0)
    // Le uscite dei moduli che decidono la strada, e Non riesce, sono strade; le altre sono dati con un nome.
    .map((path) =>
      t(isPath(defOf(node.moduleId), path.port.id) ? 'structure.port' : 'structure.data', {
        port: path.port.label[lang],
        list: path.list.join(', '),
      }),
    )
  const flow =
    targets.length === 0
      ? t('structure.end')
      : outputs.length > 1
        ? paths.join('; ')
        : t('structure.sendsTo', { list: targets.join(', ') })
  const count = problems.filter((p) => p.moduleId === node.moduleId).length
  const trouble =
    count === 0 ? '' : count === 1 ? t('structure.problems.one') : t('structure.problems.other', { n: String(count) })
  const module = project.modules.find((m) => m.id === node.moduleId)
  // La stessa regola della scheda del modulo: conta anche il servizio di riserva.
  const localProfile = (id: string) => profiles.some((p) => p.id === id && p.local)
  // La stessa regola della scheda del modulo, per ogni modulo: anche Sotto-agente, Per ogni elemento e la bozza email.
  const remote = module && signsOf(module, { localProfile }).includes('network') ? t('structure.dataLeaves') : ''
  if (verbosity === 'brief') return [name, trouble].filter(Boolean).join('. ')
  const content =
    verbosity === 'detailed' && module ? (defOf(node.moduleId)?.summarize(module.config, lang) ?? '') : ''
  const def = defOf(node.moduleId)
  const head = verbosity === 'detailed' && def ? `${name}, ${familyLabel(def.type, lang).toLowerCase()}` : name
  return [head, typeLabel === name ? '' : typeLabel, content, flow, remote, trouble].filter(Boolean).join('. ')
}
