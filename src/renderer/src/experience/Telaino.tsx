// Il telaino: il diagramma dell'esperienza visiva. Il progetto è un favo tenuto controluce;
// ogni modulo è una cella e, durante l'esecuzione, l'ape porta il lavoro da una cella all'altra
// e le celle finite si chiudono con la cera.
//
// Tutto il disegno è nascosto agli screen reader: le stesse informazioni stanno nella
// Struttura e, in breve, nella didascalia sotto il disegno, identica a quella del diagramma piatto.
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import type { Project } from '../../../shared/project'
import { layout } from '../../../shared/layout'
import { familyOf } from '../../../shared/families'
import { builtinModules, type Lang } from '../../../shared/modules'
import type { Translate } from '../i18n'
import type { RunView } from './runView'
import { FAMILY_PATHS } from './Icons'

/** Raggio della cella e spazio di cera tra una cella e l'altra. */
const R = 62
const GAP = 7
const S = R + GAP / Math.sqrt(3)
const COL = 1.5 * S
const ROW = Math.sqrt(3) * S
const PAD = 26

const hexPath = (cx: number, cy: number, r: number) =>
  Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 3) * i
    return `${i === 0 ? 'M' : 'L'} ${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a)).toFixed(1)}`
  }).join(' ') + ' Z'

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

export function Telaino(props: {
  project: Project
  lang: Lang
  t: Translate
  selectedId: string | undefined
  troubled: Set<string | undefined>
  onSelect: (id: string) => void
  run: RunView
  /** Falso con il movimento ridotto: niente ape in volo, niente parallasse. */
  motion: boolean
  /** La descrizione testuale del diagramma, la stessa del diagramma piatto. */
  caption: string
}) {
  const { project, lang, t, run } = props
  const plan = useMemo(() => layout(project), [project])

  // Le celle stanno sul reticolo del favo: colonne affiancate, quelle dispari mezza cella più in basso.
  const cells = useMemo(
    () =>
      plan.nodes.map((n) => ({
        id: n.id,
        cx: PAD + R + n.column * COL,
        cy: PAD + ROW / 2 + n.row * ROW + (n.column % 2 === 1 ? ROW / 2 : 0),
      })),
    [plan],
  )
  const at = new Map(cells.map((c) => [c.id, c]))
  const columns = Math.max(1, ...plan.nodes.map((n) => n.column + 1))
  const rows = Math.max(1, ...plan.nodes.map((n) => n.row + 1)) + (columns > 1 ? 0.5 : 0)
  const width = PAD * 2 + 2 * R + (columns - 1) * COL
  // Alto quanto serve alle celle che ci sono, non al reticolo intero: niente cera vuota in fondo.
  const height = Math.max(PAD * 2 + ROW, ...cells.map((c) => c.cy + ROW / 2 + PAD))

  // La cera vuota del telaino: celle senza modulo sullo stesso reticolo, solo da guardare.
  const foundation = useMemo(() => {
    const paths: string[] = []
    for (let c = -1; c <= columns; c++) {
      for (let r = -1; r <= Math.ceil(rows); r++) {
        const cx = PAD + R + c * COL
        const cy = PAD + ROW / 2 + r * ROW + (Math.abs(c) % 2 === 1 ? ROW / 2 : 0)
        paths.push(hexPath(cx, cy, R))
      }
    }
    return paths.join(' ')
  }, [columns, rows])

  // Il percorso di un collegamento: un arco leggero da centro a centro, così passa tra le celle.
  const edges = plan.edges.map((e) => {
    const a = at.get(e.from)!
    const b = at.get(e.to)!
    const mx = (a.cx + b.cx) / 2
    const my = (a.cy + b.cy) / 2
    const dx = b.cx - a.cx
    const dy = b.cy - a.cy
    const bend = 0.16
    const qx = mx - dy * bend
    const qy = my + dx * bend
    // Il punto a metà della curva e la sua direzione: lì sta la freccia.
    const hx = 0.25 * a.cx + 0.5 * qx + 0.25 * b.cx
    const hy = 0.25 * a.cy + 0.5 * qy + 0.25 * b.cy
    const angle = (Math.atan2(b.cy - a.cy, b.cx - a.cx) * 180) / Math.PI
    return { ...e, d: `M ${a.cx} ${a.cy} Q ${qx} ${qy} ${b.cx} ${b.cy}`, hx, hy, angle }
  })

  // L'ape: quando un modulo comincia a lavorare vola dalla cella che gli ha passato il lavoro.
  // Si decide durante il disegno, quando cambia il modulo che lavora (lo schema di React per lo stato che segue le prop).
  const [flight, setFlight] = useState<{ d: string; key: number } | null>(null)
  const [lastCurrent, setLastCurrent] = useState<string | undefined>(undefined)
  if (run.current !== lastCurrent) {
    setLastCurrent(run.current)
    const from = run.current && props.motion ? edges.find((e) => e.to === run.current && run.cells[e.from] === 'done') : undefined
    if (from) setFlight((f) => ({ d: from.d, key: (f?.key ?? 0) + 1 }))
  }
  // Finito il volo l'ape se ne va davvero: niente ali che battono per sempre.
  useEffect(() => {
    if (!flight) return
    const timer = setTimeout(() => setFlight(null), 1300)
    return () => clearTimeout(timer)
  }, [flight])

  // Parallasse: il telaino si inclina appena verso il puntatore. Un aggiornamento per fotogramma.
  const stage = useRef<HTMLDivElement>(null)
  const frame = useRef(0)
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!props.motion || !stage.current) return
    const box = stage.current.getBoundingClientRect()
    const x = ((event.clientX - box.left) / box.width) * 2 - 1
    const y = ((event.clientY - box.top) / box.height) * 2 - 1
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      stage.current?.style.setProperty('--px', x.toFixed(3))
      stage.current?.style.setProperty('--py', y.toFixed(3))
    })
  }
  const onPointerLeave = () => {
    cancelAnimationFrame(frame.current)
    stage.current?.style.setProperty('--px', '0')
    stage.current?.style.setProperty('--py', '0')
  }
  useEffect(() => () => cancelAnimationFrame(frame.current), [])

  if (project.modules.length === 0) return <p>{t('diagram.empty')}</p>

  const done = Object.values(run.cells).filter((s) => s === 'done' || s === 'failed' || s === 'skipped').length
  const currentName = project.modules.find((m) => m.id === run.current)?.name ?? ''
  const narration =
    run.status === 'idle'
      ? t('telaino.idle')
      : run.status === 'done'
        ? t('telaino.done')
        : run.status === 'stopped'
          ? t('telaino.stopped')
          : run.status === 'failed'
            ? t('telaino.failed', { name: project.modules.find((m) => m.id === run.failedAt)?.name ?? currentName })
            : [
                t('telaino.step', { i: String(Math.min(done + 1, project.modules.length)), n: String(project.modules.length) }),
                run.waiting ? t('telaino.waiting') : currentName ? t('telaino.running', { name: currentName }) : '',
              ]
                .filter(Boolean)
                .join(' ')
  const viewBox = `0 0 ${width.toFixed(0)} ${height.toFixed(0)}`

  return (
    <figure className="telaino" data-status={run.status} data-motion={props.motion ? "on" : "off"}>
      <div
        className="telaino-stage"
        ref={stage}
        aria-hidden="true"
        onPointerMove={onPointerMove}
        onPointerLeave={onPointerLeave}
      >
        <div className="telaino-frame" style={{ aspectRatio: `${width.toFixed(0)} / ${height.toFixed(0)}`, ['--ratio' as string]: (width / height).toFixed(3) }}>
          <svg className="telaino-layer telaino-wax" viewBox={viewBox} aria-hidden="true" focusable="false">
            <path d={foundation} />
          </svg>
          <svg className="telaino-layer telaino-cells" viewBox={viewBox} aria-hidden="true" focusable="false">
            {edges.map((e, i) => (
              <g key={i} className={`telaino-trail${run.cells[e.from] === 'done' ? ' is-walked' : ''}`}>
                <path className="diagram-edge" d={e.d} />
              </g>
            ))}
            {cells.map((c) => {
              const module = project.modules.find((m) => m.id === c.id)!
              const type = builtinModules.get(module.type)?.label[lang] ?? module.type
              // Il tipo si scrive solo se dice qualcosa in più del nome.
              const showType = type !== module.name
              const family = familyOf(module.type)
              const state = run.cells[c.id]
              const classes = [
                'telaino-cell',
                c.id === props.selectedId ? 'is-selected' : '',
                props.troubled.has(c.id) ? 'has-problem' : '',
                state ? `run-${state}` : '',
                c.id === run.current ? 'is-current' : '',
              ]
              return (
                <g
                  key={c.id}
                  className={classes.filter(Boolean).join(' ')}
                  data-module={c.id}
                  data-family={family}
                  onClick={() => props.onSelect(c.id)}
                >
                  <path className="cell-rim" d={hexPath(c.cx, c.cy, R)} />
                  <path className="cell-fill" d={hexPath(c.cx, c.cy, R - 7)} />
                  <path className="cell-cap" d={hexPath(c.cx, c.cy, R - 7)} />
                  <svg className={`cell-icon fam-${family}`} x={c.cx - 13} y={c.cy - 46} width="26" height="26" viewBox="0 0 20 20">
                    {FAMILY_PATHS[family].map((d) => (
                      <path key={d} d={d} />
                    ))}
                  </svg>
                  <text className="cell-name" x={c.cx} y={showType ? c.cy + 6 : c.cy + 14} textAnchor="middle">
                    {clip(module.name, 14)}
                  </text>
                  {showType && (
                    <text className="cell-type" x={c.cx} y={c.cy + 28} textAnchor="middle">
                      {clip(type, 18)}
                    </text>
                  )}
                  {props.troubled.has(c.id) && (
                    <text className="cell-mark" x={c.cx - R * 0.5} y={c.cy - R * 0.42} textAnchor="middle">
                      !
                    </text>
                  )}
                </g>
              )
            })}
            {/* Le frecce stanno sopra le celle, su un tondo di cera: si legge da dove a dove va il flusso. */}
            {edges.map((e, i) => (
              <g
                key={`v${i}`}
                className={`telaino-way${run.cells[e.from] === 'done' ? ' is-walked' : ''}`}
                transform={`translate(${e.hx.toFixed(1)} ${e.hy.toFixed(1)}) rotate(${e.angle.toFixed(1)})`}
              >
                <circle className="telaino-knot" r="13" />
                <path className="telaino-chevron" d="M -6.5 -6.5 L 7 0 L -6.5 6.5 L -2.5 0 Z" />
              </g>
            ))}
          </svg>
          {props.motion && flight && (
            <svg className="telaino-layer telaino-air" viewBox={viewBox} aria-hidden="true" focusable="false">
              <g key={flight.key} className="bee">
                <animateMotion dur="0.9s" fill="freeze" rotate="auto" path={flight.d} keySplines="0.3 0 0.2 1" keyTimes="0;1" calcMode="spline" />
                {/* Arrivata, l'ape sparisce: non resta a coprire il nome del modulo. */}
                <animate attributeName="opacity" from="1" to="0" begin="0.9s" dur="0.35s" fill="freeze" />
                <ellipse className="bee-wing" cx="-3" cy="-7" rx="6" ry="3.6" />
                <ellipse className="bee-wing" cx="4" cy="-7" rx="6" ry="3.6" />
                <ellipse className="bee-body" cx="0" cy="0" rx="10" ry="6.2" />
                <path className="bee-stripe" d="M -3.5 -5.8 V 5.8 M 2.2 -6 V 6" />
              </g>
            </svg>
          )}
        </div>
      </div>
      {/* A vista il telaino si spiega da sé; a parole lo dicono la narrazione e la didascalia. */}
      <p className="telaino-narration visually-hidden">{narration}</p>
      <figcaption className="visually-hidden">{props.caption}</figcaption>
    </figure>
  )
}
