// La Struttura: il flusso del progetto come albero, percorribile con le frecce.
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { sendsTo, type OutlineNode, type Problem } from '../../../shared/graph'
import type { Lang, ModuleDefinition } from '../../../shared/modules'
import type { Project } from '../../../shared/project'
import type { Settings } from '../../../shared/settings'
import type { Translate } from '../i18n'
import type { ProfileInfo } from '../services'
import { pollenOf } from '../experience/pollen'
import { usesModel } from '../util'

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

const pollenOfType = (type: string | undefined) => (type ? pollenOf(type) : undefined)

export function Tree(props: {
  label: string
  nodes: OutlineNode[]
  flat: FlatNode[]
  activeKey: string
  onActivate: (key: string) => void
  describe: (node: OutlineNode) => string
  /** Il tipo del modulo, per il piccolo esagono colorato accanto al nome. */
  typeOf?: (node: OutlineNode) => string | undefined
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

  const render = (nodes: OutlineNode[], parentKey: string | null, level: number): ReactNode =>
    nodes.map((node, i) => {
      const key = parentKey ? `${parentKey}/${i}` : String(i)
      const text = describe(node)
      return (
        // I tasti li gestisce l'albero (onKeyDown sotto), come vuole lo schema ARIA dell'albero: il clic è solo per il mouse.
        // eslint-disable-next-line jsx-a11y/click-events-have-key-events -- vedi sopra
        <div
          key={key}
          role="treeitem"
          data-key={key}
          aria-label={text}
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
          <span className="tree-label" data-pollen={node.reference ? undefined : pollenOfType(props.typeOf?.(node))}>
            {text}
          </span>
          {node.children.length > 0 && !closed.has(key) && <div role="group">{render(node.children, key, level + 1)}</div>}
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
    .map((path) => t('structure.port', { port: path.port.label[lang], list: path.list.join(', ') }))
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
  const remote =
    module && usesModel(module) && profiles.some((p) => p.id === module.config.profile && !p.local)
      ? t('structure.dataLeaves')
      : ''
  if (verbosity === 'brief') return [name, trouble].filter(Boolean).join('. ')
  const content =
    verbosity === 'detailed' && module ? (defOf(node.moduleId)?.summarize(module.config, lang) ?? '') : ''
  return [name, typeLabel === name ? '' : typeLabel, content, flow, remote, trouble].filter(Boolean).join('. ')
}
