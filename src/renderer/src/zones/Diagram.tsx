import { useMemo } from 'react'
import { familyLabel } from '../../../shared/families'
import { layout, NODE } from '../../../shared/layout'
import { builtinModules, type Lang } from '../../../shared/modules'
import type { Project } from '../../../shared/project'
import type { Translate } from '../i18n'
import { clip } from '../util'

// Il diagramma è un'immagine del flusso per chi vede. Chi usa uno screen reader trova
// le stesse informazioni nella Struttura e, in breve, nella descrizione sotto il disegno.
export function Diagram(props: {
  project: Project
  lang: Lang
  t: Translate
  selectedId: string | undefined
  troubled: Set<string | undefined>
  onSelect: (id: string) => void
  /** Con il dettaglio massimo la didascalia dice anche la famiglia. */
  detailed?: boolean
}) {
  const { project, lang, t } = props
  const plan = useMemo(() => layout(project), [project])
  if (project.modules.length === 0) return <p>{t('diagram.empty')}</p>
  const description = diagramDescription(project, t, plan, { lang, detailed: !!props.detailed })
  return (
    <figure className="diagram">
      <svg width={plan.width} height={plan.height} viewBox={`0 0 ${plan.width} ${plan.height}`} aria-hidden="true">
        <defs>
          <marker id="diagram-arrow" markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto">
            <path className="diagram-arrow" d="M 0 0 L 10 4 L 0 8 z" />
          </marker>
        </defs>
        {plan.edges.map((e, i) => (
          <path key={i} className="diagram-edge" d={e.path} markerEnd="url(#diagram-arrow)" />
        ))}
        {plan.nodes.map((n) => {
          const module = project.modules.find((m) => m.id === n.id)!
          const type = builtinModules.get(module.type)?.label[lang] ?? module.type
          const classes = [
            'diagram-node',
            n.id === props.selectedId ? 'is-selected' : '',
            props.troubled.has(n.id) ? 'has-problem' : '',
          ]
          return (
            <g
              key={n.id}
              className={classes.filter(Boolean).join(' ')}
              data-module={n.id}
              transform={`translate(${n.x} ${n.y})`}
              onClick={() => props.onSelect(n.id)}
            >
              <rect width={NODE.width} height={NODE.height} rx="6" />
              <text x="12" y="24">
                {clip(module.name, 20)}
              </text>
              <text className="diagram-type" x="12" y="43">
                {clip(type, 24)}
              </text>
            </g>
          )
        })}
      </svg>
      <figcaption>{description}</figcaption>
    </figure>
  )
}

/** Il diagramma detto a parole: quanti moduli e collegamenti, chi manda a chi, chi è isolato. */
export function diagramDescription(
  project: Project,
  t: Translate,
  plan = layout(project),
  opts: { lang: Lang; detailed: boolean } = { lang: 'it', detailed: false },
): string {
  const name = (id: string) => project.modules.find((m) => m.id === id)?.name ?? id
  const familyOfId = (id: string) => familyLabel(project.modules.find((m) => m.id === id)?.type ?? '', opts.lang).toLowerCase()
  const link = (from: string, to: string) =>
    opts.detailed
      ? t('diagram.link.family', { from: name(from), family: familyOfId(from), to: name(to) })
      : t('diagram.link', { from: name(from), to: name(to) })
  const linked = new Set(plan.edges.flatMap((e) => [e.from, e.to]))
  return [
    t(plan.edges.length === 1 ? 'diagram.summary.one' : 'diagram.summary.other', {
      name: project.name,
      modules: t(project.modules.length === 1 ? 'count.modules.one' : 'count.modules.other', { n: String(project.modules.length) }),
      n: String(plan.edges.length),
    }),
    ...plan.edges.map((e) => link(e.from, e.to)),
    ...project.modules.filter((m) => !linked.has(m.id)).map((m) => t('diagram.alone', { name: m.name })),
    t('diagram.note'),
  ].join(' ')
}
