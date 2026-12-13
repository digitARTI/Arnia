// @vitest-environment node
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DocumentStore, loadSqliteVec, tryLoadSqliteVec } from '../src/documents/store'
import type { ChildChunk, ParentChunk } from '../src/shared/documents'
import { cartellaTemporanea } from './fixtures/cartelle'

let file: string
const opened: DocumentStore[] = []

beforeEach(() => {
  file = join(cartellaTemporanea('arnia-store-'), 'documenti.sqlite')
})
afterEach(() => {
  // gli archivi si chiudono prima che la cartella sia tolta (close è idempotente)
  for (const store of opened.splice(0)) store.close()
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

    it('con un elenco di fonti cerca solo nei loro documenti, per parole, per vicinanza e per intero', () => {
      const store = open()
      store.setSources([
        { kind: 'folder', path: '/approvata', recursive: true },
        { kind: 'folder', path: '/dopo', recursive: true },
      ])
      const [a, b] = store.sources()
      // Nella fonte non consentita molti brani più vicini alla domanda: non devono mai passare.
      for (let i = 0; i < 30; i++) {
        const id = store.markPending(b.id, `riservato-${i}.txt`, sig)
        store.saveDocument(id, [parent(0, `Referto riservato ${i} sulla locazione.`)], [child(0, `referto locazione ${i}`)], [unit(4, 0)], [])
      }
      const id = store.markPending(a.id, 'fattura.txt', sig)
      store.saveDocument(id, [parent(0, 'Fattura della locazione.')], [child(0, 'fattura locazione')], [unit(4, 1)], [])

      const words = store.keyword('"locazione"', 5, [a.id])
      expect(words).toHaveLength(1)
      const near = store.nearest(unit(4, 0), 3, undefined, [a.id])
      expect(near.map((n) => n.chunk)).toEqual([words[0].chunk])
      expect(store.parentsOf([...store.keyword('"locazione"', 50).map((w) => w.chunk)], [a.id]).map((p) => p.parent.document)).toEqual(['fattura.txt'])
      expect(store.readyParents(10_000, [a.id]).parents.map((p) => p.document)).toEqual(['fattura.txt'])
      // Un elenco vuoto non trova nulla; senza elenco, tutto.
      expect(store.keyword('"locazione"', 5, [])).toEqual([])
      expect(store.nearest(unit(4, 0), 3, undefined, [])).toEqual([])
      expect(store.readyParents(10_000, []).parents).toEqual([])
      expect(store.keyword('"locazione"', 50)).toHaveLength(31)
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
      store.markPending(store.sources()[0].id, 'a.txt', { size: 11, mtime: 2, sha256: 'def' })
      expect(store.keyword('vecchio', 5)).toEqual([])
      expect(store.documents()[0]).toMatchObject({ state: 'pending', sha256: 'def' })
      store.saveDocument(id, [parent(0, 'nuovo testo')], [child(0, 'nuovo testo')], [unit(4, 1)], [])
      expect(store.keyword('vecchio', 5)).toEqual([])
      expect(store.keyword('nuovo', 5)).toHaveLength(1)
      expect(store.nearest(unit(4, 0), 10)).toHaveLength(1)
    })

    it('un documento pronto rimesso in attesa e chiuso a metà, riaperto, è in attesa e senza brani', () => {
      const store = open()
      store.setSources([{ kind: 'folder', path: '/c', recursive: false }])
      const source = store.sources()[0].id
      const id = store.markPending(source, 'a.txt', sig)
      store.saveDocument(id, [parent(0, 'vecchio testo')], [child(0, 'vecchio testo')], [unit(4, 0)], [])
      expect(store.markPending(source, 'a.txt', { size: 12, mtime: 3, sha256: 'xyz' })).toBe(id)
      store.close()
      const again = open()
      expect(again.documents()[0]).toMatchObject({ id, state: 'pending', sha256: 'xyz' })
      expect(again.keyword('vecchio', 5)).toEqual([])
      expect(again.nearest(unit(4, 0), 5)).toEqual([])
      expect(again.chunksForRevectoring(10)).toEqual([])
      expect(again.needsVectors).toBe(false)
    })

    it('chiudere due volte non dà errore, e un errore dentro una transazione resta quello vero', () => {
      const store = open()
      store.close()
      expect(() => store.close()).not.toThrow()
      const other = open()
      other.setSources([{ kind: 'folder', path: '/c', recursive: false }])
      const id = other.markPending(other.sources()[0].id, 'a.txt', sig)
      expect(() => other.saveDocument(id, [parent(0, 'x')], [child(7, 'x')], [unit(4, 0)], [])).toThrow(/genitore/)
    })

    it('un numero di vettori diverso dai brani non salva nulla', () => {
      const store = open()
      store.setSources([{ kind: 'folder', path: '/c', recursive: false }])
      const id = store.markPending(store.sources()[0].id, 'a.txt', sig)
      expect(() => store.saveDocument(id, [parent(0, 'x')], [child(0, 'x')], [unit(4, 0), unit(4, 1)], [])).toThrow()
      expect(store.documents()[0].state).toBe('pending')
    })

    it('senza embedder i brani si salvano senza vettori e restano da fare', () => {
      const store = open()
      store.setSources([{ kind: 'folder', path: '/c', recursive: false }])
      const id = store.markPending(store.sources()[0].id, 'a.txt', sig)
      store.saveDocument(id, [parent(0, 'delta epsilon')], [child(0, 'delta'), child(0, 'epsilon')], [], [])
      expect(store.documents()[0].state).toBe('ready')
      expect(store.keyword('delta', 5)).toHaveLength(1)
      expect(store.needsVectors).toBe(true)
      expect(store.nearest(unit(4, 0), 5)).toEqual([])
      const todo = store.chunksForRevectoring(10)
      expect(todo.map((t) => t.text)).toEqual(['delta', 'epsilon'])
      store.saveVectors(todo.map((t, i) => ({ id: t.id, vector: unit(4, i) })))
      expect(store.needsVectors).toBe(false)
      expect(store.nearest(unit(4, 1), 1)[0].chunk).toBe(todo[1].id)
    })

    it('un documento letto in parte resta pronto con il suo motivo', () => {
      const store = open()
      store.setSources([{ kind: 'folder', path: '/c', recursive: false }])
      const id = store.markPending(store.sources()[0].id, 'a.pdf', sig)
      store.saveDocument(id, [parent(0, 'zeta')], [child(0, 'zeta')], [unit(4, 0)], [1, 2], 'ocr-limit')
      expect(store.documents()[0]).toMatchObject({ state: 'ready', reason: 'ocr-limit', ocrPages: [1, 2] })
    })

    it('un documento si ritrova per id', () => {
      const store = open()
      store.setSources([{ kind: 'folder', path: '/c', recursive: false }])
      const id = store.markPending(store.sources()[0].id, 'a.txt', sig)
      expect(store.document(id)).toMatchObject({ id, rel: 'a.txt', state: 'pending' })
      store.remove(id)
      expect(store.document(id)).toBeUndefined()
    })

    it('aggiornare la firma non tocca brani né stato', () => {
      const store = open()
      store.setSources([{ kind: 'folder', path: '/c', recursive: false }])
      const id = store.markPending(store.sources()[0].id, 'a.txt', sig)
      store.saveDocument(id, [parent(0, 'eta')], [child(0, 'eta')], [unit(4, 0)], [])
      store.setSignature(id, { size: 99, mtime: 7, sha256: 'def' })
      expect(store.documents()[0]).toMatchObject({ state: 'ready', size: 99, mtime: 7, sha256: 'def' })
      expect(store.keyword('eta', 5)).toHaveLength(1)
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

describe('archivio: parametri e caricamento di sqlite-vec', () => {
  it('le dimensioni del modello devono essere un intero positivo', () => {
    for (const dims of [0, -3, 2.5, Number.NaN]) {
      expect(() => DocumentStore.open(file, { model: { id: 'prova', dims }, loadVec: () => false })).toThrow(/Dimensioni/)
    }
  })

  it('tryLoadSqliteVec dice perché non parte e chiude le estensioni', () => {
    const db = new DatabaseSync(':memory:') // senza allowExtension: il caricamento fallisce
    const result = tryLoadSqliteVec(db)
    expect(result.ok).toBe(false)
    expect(result.error).toEqual(expect.any(String))
    db.close()
    const good = new DatabaseSync(':memory:', { allowExtension: true })
    expect(tryLoadSqliteVec(good)).toEqual({ ok: true })
    expect(() => good.loadExtension('/non/esiste')).toThrow()
    good.close()
  })

  it('con sqlite-vec un limite enorme non rompe la ricerca', () => {
    const store = DocumentStore.open(file, { model: { id: 'prova', dims: 4 }, loadVec: loadSqliteVec })
    opened.push(store)
    store.setSources([{ kind: 'folder', path: '/c', recursive: false }])
    const id = store.markPending(store.sources()[0].id, 'a.txt', { size: 1, mtime: 1, sha256: 'a' })
    store.saveDocument(id, [parent(0, 'x')], [child(0, 'x')], [unit(4, 0)], [])
    expect(store.nearest(unit(4, 0), 1_000_000)).toHaveLength(1)
  })
})
