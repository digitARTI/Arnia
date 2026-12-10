// Disposizione automatica del diagramma. Le posizioni non stanno nel file di progetto:
// si calcolano ogni volta dal flusso, da sinistra a destra.
import type { Project } from './project'

export const NODE = { width: 176, height: 56, gapX: 64, gapY: 24, margin: 16 }

export interface LayoutNode {
  id: string
  column: number
  row: number
  x: number
  y: number
}

export interface LayoutEdge {
  from: string
  to: string
  /** Percorso SVG dal bordo destro del primo modulo al bordo sinistro del secondo. */
  path: string
}

export interface Layout {
  nodes: LayoutNode[]
  edges: LayoutEdge[]
  width: number
  height: number
}

export function layout(project: Project): Layout {
  const ids = project.modules.map((m) => m.id)
  const known = new Set(ids)
  const links = project.connections
    .map((c) => ({ from: c.from.module, to: c.to.module }))
    .filter((l) => known.has(l.from) && known.has(l.to) && l.from !== l.to)

  // Colonna: un passo dopo l'ultimo dei moduli da cui si riceve.
  // Il numero di passate è limitato, così un ciclo non blocca il calcolo.
  const column = new Map(ids.map((id) => [id, 0]))
  for (let pass = 0; pass < ids.length; pass++) {
    let changed = false
    for (const l of links) {
      const wanted = Math.min(column.get(l.from)! + 1, ids.length - 1)
      if (wanted > column.get(l.to)!) {
        column.set(l.to, wanted)
        changed = true
      }
    }
    if (!changed) break
  }

  // Riga: nell'ordine del progetto, poi vicino ai moduli da cui si riceve.
  const columns: string[][] = []
  for (const id of ids) (columns[column.get(id)!] ??= []).push(id)
  const row = new Map<string, number>()
  for (let c = 0; c < columns.length; c++) {
    const members = columns[c] ?? []
    const weight = (id: string): number => {
      const sources = links.filter((l) => l.to === id && row.has(l.from)).map((l) => row.get(l.from)!)
      return sources.length ? sources.reduce((a, b) => a + b, 0) / sources.length : members.indexOf(id)
    }
    const weights = new Map(members.map((id) => [id, weight(id)]))
    ;[...members]
      .sort((a, b) => weights.get(a)! - weights.get(b)! || members.indexOf(a) - members.indexOf(b))
      .forEach((id, i) => row.set(id, i))
  }

  const nodes = ids.map((id) => {
    const c = column.get(id)!
    const r = row.get(id)!
    return {
      id,
      column: c,
      row: r,
      x: NODE.margin + c * (NODE.width + NODE.gapX),
      y: NODE.margin + r * (NODE.height + NODE.gapY),
    }
  })
  const at = new Map(nodes.map((n) => [n.id, n]))
  const edges = links.map((l) => {
    const a = at.get(l.from)!
    const b = at.get(l.to)!
    const x1 = a.x + NODE.width
    const y1 = a.y + NODE.height / 2
    const x2 = b.x
    const y2 = b.y + NODE.height / 2
    const bend = Math.max(NODE.gapX / 2, Math.abs(x2 - x1) / 2)
    return { ...l, path: `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}` }
  })
  const maxColumn = Math.max(0, ...nodes.map((n) => n.column))
  const maxRow = Math.max(0, ...nodes.map((n) => n.row))
  return {
    nodes,
    edges,
    width: NODE.margin * 2 + (maxColumn + 1) * NODE.width + maxColumn * NODE.gapX,
    height: NODE.margin * 2 + (maxRow + 1) * NODE.height + maxRow * NODE.gapY,
  }
}
