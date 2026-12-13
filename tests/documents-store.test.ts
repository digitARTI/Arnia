// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DocumentStore, loadSqliteVec } from '../src/documents/store'
import type { ChildChunk, ParentChunk } from '../src/shared/documents'

// Ogni cartella temporanea si registra e si toglie a fine file, anche se una prova fallisce.
// Equivalente locale di cartellaTemporanea(prefisso) di tests/fixtures/cartelle.ts (arriverà con main): poi si sostituisce.
const cartelle: string[] = []
const cartellaTemporanea = (prefisso: string): string => {
  const cartella = mkdtempSync(join(tmpdir(), prefisso))
  cartelle.push(cartella)
  return cartella
}

let file: string
const opened: DocumentStore[] = []

beforeEach(() => {
  file = join(cartellaTemporanea('arnia-store-'), 'documenti.sqlite')
})
afterEach(() => {
  // prima si chiudono gli archivi, poi (in afterAll) si tolgono le cartelle
  for (const store of opened.splice(0)) {
    try {
      store.close()
    } catch {
      /* già chiuso */
    }
  }
})
afterAll(() => {
  for (const cartella of cartelle.splice(0)) rmSync(cartella, { recursive: true, force: true })
})

/** Un vettore normalizzato che punta verso la dimensione `axis`. */
const unit = (dims: number, axis: number, tilt = 0): Float32Array => {
  const v = new Float32Array(dims)
  v[axis] = 1
  v[(axis + 1) % dims] = tilt
  const norm = Math.hypot(...v)
  return v.map((x) => x / norm)
}

const parent = (key: number, text: string, extra: Partial<ParentChunk> = {}): ParentChunk => ({ key, page: 1, heading: 'Titolo', text, ocr: false, ...extra })
const child = (parentKey: number, text: string): ChildChunk => ({ parent: parentKey, text })

const modes = [
  ['con sqlite-vec', loadSqliteVec, true],
  ['in memoria (ripiego)', () => false, false],
] as const

for (const [name, loadVec, expectVec] of modes) {
  describe(`archivio di un progetto ${name}`, () => {
    const open = (dims = 4, path = file) => {
      const store = DocumentStore.open(path, { model: { id: 'prova', dims }, loadVec })
      opened.push(store)
      return store
    }
    const sig = { size: 10, mtime: 1, sha256: 'abc' }

    it('salva un documento e lo ritrova per parole e per vicinanza', () => {
      const store = open()
      expect(store.vec).toBe(expectVec)
      store.setSources([{ kind: 'folder', path: '/cartella', recursive: true }])
      const [source] = store.sources()
      const id = store.markPending(source.id, 'contratti/locazione.pdf', sig)
      store.saveDocument(
        id,
        [parent(0, 'Il contratto di locazione scade a marzo.'), parent(1, 'Ricetta della torta di mele.', { page: 2, ocr: true })],
        [child(0, 'contratto di locazione'), child(1, 'torta di mele')],
        [unit(4, 0), unit(4, 2)],
        [2],
      )
      const [doc] = store.documents(source.id)
      expect(doc).toMatchObject({ id, rel: 'contratti/locazione.pdf', state: 'ready', reason: null, ocrPages: [2], size: 10, sha256: 'abc' })

      const byWords = store.keyword('"locazione"', 5)
      expect(byWords).toHaveLength(1)
      expect(typeof byWords[0].rank).toBe('number')
      const [locazione] = byWords
      const near = store.nearest(unit(4, 2, 0.1), 2)
      expect(near).toHaveLength(2)
      expect(near[0].distance).toBeLessThan(near[1].distance)
      expect(near[0].chunk).not.toBe(locazione.chunk)
      expect(near[1].chunk).toBe(locazione.chunk)

      const vectors = store.vectorsOf([locazione.chunk])
      expect(Array.from(vectors.get(locazione.chunk)!)).toEqual(Array.from(unit(4, 0)))
      const parents = store.parentsOf([near[0].chunk])
      expect(parents).toHaveLength(1)
      expect(parents[0].chunk).toBe(near[0].chunk)
      expect(parents[0].parent).toMatchObject({ text: 'Ricetta della torta di mele.', page: 2, ocr: true, heading: 'Titolo', document: 'contratti/locazione.pdf' })
    })

    it('«perche» trova «perché»', () => {
      const store = open()
      store.setSources([{ kind: 'uploads', path: '', recursive: false }])
      const id = store.markPending(store.sources()[0].id, 'note.txt', sig)
      store.saveDocument(id, [parent(0, 'Perché il cielo è blu')], [child(0, 'Perché il cielo è blu')], [unit(4, 1)], [])
      expect(store.keyword('perche', 5)).toHaveLength(1)
      expect(store.keyword('PERCHÉ', 5)).toHaveLength(1)
    })

    it('un documento a metà non risulta pronto', () => {
      const store = open()
      store.setSources([{ kind: 'folder', path: '/c', recursive: false }])
      const id = store.markPending(store.sources()[0].id, 'a.txt', sig)
      store.close()
      const again = open()
      const [doc] = again.documents()
      expect(doc).toMatchObject({ id, state: 'pending' })
      expect(again.keyword('"a"', 5)).toEqual([])
      expect(again.chunksForRevectoring(10)).toEqual([])
    })

    it('salvare di nuovo un documento sostituisce i brani vecchi', () => {
      const store = open()
      store.setSources([{ kind: 'folder', path: '/c', recursive: false }])
      const id = store.markPending(store.sources()[0].id, 'a.txt', sig)
      store.saveDocument(id, [parent(0, 'vecchio testo')], [child(0, 'vecchio testo')], [unit(4, 0)], [])
      store.markPending(id, 'a.txt', { size: 11, mtime: 2, sha256: 'def' })
      expect(store.keyword('vecchio', 5)).toEqual([])
      expect(store.documents()[0]).toMatchObject({ state: 'pending', sha256: 'def' })
      store.saveDocument(id, [parent(0, 'nuovo testo')], [child(0, 'nuovo testo')], [unit(4, 1)], [])
      expect(store.keyword('vecchio', 5)).toEqual([])
      expect(store.keyword('nuovo', 5)).toHaveLength(1)
      expect(store.nearest(unit(4, 0), 10)).toHaveLength(1)
    })

    it('un numero di vettori diverso dai brani non salva nulla', () => {
      const store = open()
      store.setSources([{ kind: 'folder', path: '/c', recursive: false }])
      const id = store.markPending(store.sources()[0].id, 'a.txt', sig)
      expect(() => store.saveDocument(id, [parent(0, 'x')], [child(0, 'x')], [], [])).toThrow()
      expect(store.documents()[0].state).toBe('pending')
    })

    it('cambiare modello chiede di rifare i vettori e non mescola', () => {
      const store = open(4)
      store.setSources([{ kind: 'folder', path: '/c', recursive: false }])
      const id = store.markPending(store.sources()[0].id, 'a.txt', sig)
      store.saveDocument(id, [parent(0, 'uno due tre')], [child(0, 'uno due'), child(0, 'tre')], [unit(4, 0), unit(4, 1)], [])
      expect(store.needsVectors).toBe(false)
      store.close()

      const again = open(6)
      expect(again.needsVectors).toBe(true)
      expect(again.nearest(unit(6, 0), 5)).toEqual([])
      expect(again.keyword('uno', 5)).toHaveLength(1)
      const todo = again.chunksForRevectoring(1)
      expect(todo).toHaveLength(1)
      again.saveVectors([{ id: todo[0].id, vector: unit(6, 0) }])
      expect(again.needsVectors).toBe(true)
      expect(again.nearest(unit(6, 0), 5)).toEqual([])
      const rest = again.chunksForRevectoring(10)
      expect(rest).toHaveLength(1)
      expect(rest[0].id).not.toBe(todo[0].id)
      again.saveVectors([{ id: rest[0].id, vector: unit(6, 3) }])
      expect(again.needsVectors).toBe(false)
      expect(again.chunksForRevectoring(10)).toEqual([])
      expect(again.nearest(unit(6, 3), 1)[0].chunk).toBe(rest[0].id)
      again.close()

      const raw = new DatabaseSync(file)
      const sql = (raw.prepare("SELECT sql FROM sqlite_master WHERE name = 'chunks_vec'").get() as { sql?: string } | undefined)?.sql
      if (expectVec) expect(sql).toContain('float[6]')
      else expect(sql).toBeUndefined()
      raw.close()
    })

    it('togliere una fonte toglie i suoi documenti, brani e vettori', () => {
      const store = open()
      store.setSources([
        { kind: 'folder', path: '/a', recursive: true },
        { kind: 'folder', path: '/b', recursive: false },
      ])
      const [a, b] = store.sources()
      const first = store.markPending(a.id, 'a.txt', sig)
      store.saveDocument(first, [parent(0, 'alfa')], [child(0, 'alfa')], [unit(4, 0)], [])
      const second = store.markPending(b.id, 'b.txt', sig)
      store.saveDocument(second, [parent(0, 'beta')], [child(0, 'beta')], [unit(4, 1)], [])

      store.setSources([{ kind: 'folder', path: '/b', recursive: true }])
      expect(store.sources()).toEqual([{ id: b.id, kind: 'folder', path: '/b', recursive: true }])
      expect(store.documents().map((d) => d.id)).toEqual([second])
      expect(store.keyword('alfa', 5)).toEqual([])
      expect(store.keyword('beta', 5)).toHaveLength(1)
      const near = store.nearest(unit(4, 0), 10)
      expect(near).toHaveLength(1)
      expect(store.parentsOf(near.map((n) => n.chunk))[0].parent.text).toBe('beta')
    })

    it('un file saltato o tolto non lascia brani', () => {
      const store = open()
      store.setSources([{ kind: 'folder', path: '/c', recursive: false }])
      const id = store.markPending(store.sources()[0].id, 'a.txt', sig)
      store.saveDocument(id, [parent(0, 'gamma')], [child(0, 'gamma')], [unit(4, 0)], [])
      store.skip(id, 'damaged')
      expect(store.documents()[0]).toMatchObject({ state: 'skipped', reason: 'damaged' })
      expect(store.keyword('gamma', 5)).toEqual([])
      expect(store.nearest(unit(4, 0), 5)).toEqual([])
      store.remove(id)
      expect(store.documents()).toEqual([])
    })
  })
}
