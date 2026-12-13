// @vitest-environment node
// Un solo controllo dei percorsi assoluti per tutto src/shared: il rischio di ciclo e il protocollo dei documenti.
import { describe, expect, it } from 'vitest'
import { cycleRiskOf, isAbsolutePath as cycleAbsolute } from '../src/shared/cycle'
import { isAbsolutePath as protocolAbsolute, parseToDocuments } from '../src/shared/documents-protocol'
import { isAbsolutePath, isInsideFolder } from '../src/shared/paths'

const absolute = ['/Users/io/Documenti', '/', 'C:\\Users\\io', 'c:/Users/io', '\\\\server\\condivisa']
const relative = ['Documenti', '../fuori', './qui', 'C:relativo', '\\\\', '\\cartella', '']

describe('percorsi assoluti', () => {
  it('Mac, Windows con lettera e cartelle di rete sì; relativi e mezzi percorsi no', () => {
    for (const path of absolute) expect(isAbsolutePath(path), path).toBe(true)
    for (const path of relative) expect(isAbsolutePath(path), path).toBe(false)
  })

  it('il rischio di ciclo e il protocollo dei documenti usano lo stesso controllo', () => {
    expect(cycleAbsolute).toBe(isAbsolutePath)
    expect(protocolAbsolute).toBe(isAbsolutePath)
  })

  it('il protocollo dei documenti rifiuta una fonte con un percorso relativo', () => {
    const open = (path: string) => parseToDocuments({ type: 'project.open', id: 1, projectId: 'p1', sources: [{ kind: 'folder', path, recursive: true }] })
    for (const path of absolute) expect(open(path).ok, path).toBe(true)
    for (const path of relative.filter(Boolean)) expect(open(path).ok, path).toBe(false)
  })

  it('il rischio di ciclo non giudica una cartella osservata con un percorso relativo', () => {
    // Il progetto non si guarda nemmeno: un percorso relativo si scarta prima.
    for (const folder of relative) expect(cycleRiskOf('file', { folder, recursive: true }, null as never), folder).toEqual([])
  })
})

describe('dentro una cartella', () => {
  it('la stessa cartella e le sottocartelle sì; un nome che comincia allo stesso modo no', () => {
    expect(isInsideFolder('/a/b', '/a/b')).toBe(true)
    expect(isInsideFolder('/a/b', '/a/b/c/d')).toBe(true)
    expect(isInsideFolder('/a/b/', '/a/b/c')).toBe(true)
    expect(isInsideFolder('/a/b', '/a/bc')).toBe(false)
    expect(isInsideFolder('/a/b', '/a')).toBe(false)
    expect(isInsideFolder('/a/b', '/a/b/../c')).toBe(false)
    expect(isInsideFolder('/', '/qualsiasi')).toBe(true)
  })

  it('maiuscole: su Windows non contano mai, sul Mac solo se lo si chiede', () => {
    expect(isInsideFolder('C:\\Lavoro', 'c:/lavoro/Doc')).toBe(true)
    expect(isInsideFolder('C:\\Lavoro', 'D:\\Lavoro')).toBe(false)
    expect(isInsideFolder('/Lavoro', '/lavoro/doc')).toBe(false)
    expect(isInsideFolder('/Lavoro', '/lavoro/doc', true)).toBe(true)
    expect(isInsideFolder('/lavoro', 'C:\\lavoro')).toBe(false)
    expect(isInsideFolder('/lavoro', 'relativa')).toBe(false)
    // `..` non risale oltre la radice: il disco o la cartella di rete restano.
    expect(isInsideFolder('C:\\lavoro', 'D:\\..\\C:\\lavoro')).toBe(false)
    expect(isInsideFolder('\\\\server\\condivisa', '\\\\altro\\x\\..\\..\\server\\condivisa')).toBe(false)
    expect(isInsideFolder('/lavoro', '/../../lavoro/x')).toBe(true)
  })
})
