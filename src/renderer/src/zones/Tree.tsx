// La Struttura: il flusso del progetto come albero, percorribile con le frecce.
import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import { sendsTo, type OutlineNode, type Problem } from '../../../shared/graph'
import type { Lang, ModuleDefinition } from '../../../shared/modules'
import type { Project } from '../../../shared/project'
import type { Settings } from '../../../shared/settings'
import type { Translate } from '../i18n'
import type { ProfileInfo } from '../services'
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

export function Tree(props: {
  label: string
  nodes: OutlineNode[]
  flat: FlatNode[]
  activeKey: string
  onActivate: (key: string) => void
  describe: (node: OutlineNode) => string
}) {
  const { flat, activeKey, onActivate, describe } = props
  const root = useRef<HTMLUListElement>(null)

  const go = (key: string | null | undefined) => {
    if (!key) return
    onActivate(key)
    root.current?.querySelector<HTMLElement>(`[data-key="${key}"]`)?.focus()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const i = flat.findIndex((f) => f.key === activeKey)
    if (i === -1) return
    const current = flat[i]
    const keys: Record<string, () => void> = {
      ArrowDown: () => go(flat[i + 1]?.key),
      ArrowUp: () => go(flat[i - 1]?.key),
      ArrowRight: () => go(flat.find((f) => f.parentKey === current.key)?.key),
      ArrowLeft: () => go(current.parentKey),
      Home: () => go(flat[0]?.key),
      End: () => go(flat[flat.length - 1]?.key),
    }
    const action = keys[event.key]
    if (!action) return
    event.preventDefault()
    action()
  }

  const render = (nodes: OutlineNode[], parentKey: string | null, level: number): ReactNode =>
    nodes.map((node, i) => {
      const key = parentKey ? `${parentKey}/${i}` : String(i)
      const text = describe(node)
      return (
        <li
          key={key}
          role="treeitem"
          data-key={key}
          aria-label={text}
          aria-level={level}
          aria-posinset={i + 1}
          aria-setsize={nodes.length}
          aria-selected={key === activeKey}
          aria-expanded={node.children.length ? true : undefined}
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
          <span className="tree-label">{text}</span>
          {node.children.length > 0 && <ul role="group">{render(node.children, key, level + 1)}</ul>}
        </li>
      )
    })

  return (
    <ul role="tree" aria-label={props.label} ref={root} onKeyDown={onKeyDown}>
      {render(props.nodes, null, 1)}
    </ul>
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
