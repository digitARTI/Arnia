import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { E5, chunkDocument, fuse, ftsQueries, keywordWeight } from '../src/shared/documents'

describe('chunkDocument', () => {
  it('i brani figli non superano 1200 caratteri più l\'intestazione e si sovrappongono di circa 150', () => {
    const text = Array.from({ length: 12 }, (_, i) => `Paragrafo ${i} ` + 'parola '.repeat(60)).join('\n\n')
    const { children } = chunkDocument('guida.txt', [{ page: null, text, ocr: false }])
    expect(children.length).toBeGreaterThan(2)
    for (const c of children) {
      const header = c.text.indexOf('\n') + 1
      expect(c.text.length - header).toBeLessThanOrEqual(1200)
      expect(c.text.startsWith('«guida.txt»')).toBe(true)
    }
    const a = children[0].text.slice(children[0].text.indexOf('\n') + 1)
    const b = children[1].text.slice(children[1].text.indexOf('\n') + 1)
    const tail = a.slice(-100)
    expect(b.includes(tail)).toBe(true)
    expect(b.indexOf(tail)).toBeLessThan(200)
    // la parte ripetuta è lunga circa 150 caratteri
    let shared = 0
    for (let n = 1; n <= 200; n++) if (b.startsWith(a.slice(-n))) shared = n
    expect(shared).toBeGreaterThanOrEqual(100)
    expect(shared).toBeLessThanOrEqual(150)
  })

  it('un testo senza spazi non fa mai superare 1200 caratteri al corpo', () => {
    const { children } = chunkDocument('x.txt', [{ page: null, text: 'x'.repeat(5000), ocr: false }])
    expect(children.length).toBeGreaterThan(3)
    for (const c of children) expect(c.text.length - (c.text.indexOf('\n') + 1)).toBeLessThanOrEqual(1200)
  })

  it('gli accenti scomposti dei PDF sono normalizzati nel testo dei brani', () => {
    const { children } = chunkDocument('a.pdf', [{ page: 1, text: 'perche\u0301 si paga', ocr: false }])
    expect(children[0].text).toContain('perché')
  })

  it('un paragrafo non si spezza se ci sta', () => {
    const p1 = 'Primo paragrafo ' + 'x'.repeat(500)
    const p2 = 'Secondo paragrafo ' + 'y'.repeat(500)
    const p3 = 'Terzo paragrafo ' + 'z'.repeat(500)
    const { children } = chunkDocument('a.txt', [{ page: null, text: [p1, p2, p3].join('\n\n'), ocr: false }])
    for (const p of [p1, p2, p3]) expect(children.some((c) => c.text.includes(p))).toBe(true)
  })

  it('una pagina resta un genitore con il suo numero', () => {
    const { parents, children } = chunkDocument('a.pdf', [
      { page: 1, text: 'Testo della prima pagina.', ocr: false },
      { page: 2, text: 'Testo della seconda pagina.', ocr: false },
    ])
    expect(parents.map((p) => p.page)).toEqual([1, 2])
    expect(children.map((c) => c.parent)).toEqual(parents.map((p) => p.key))
  })

  it('il testo da OCR resta segnato nel genitore', () => {
    const { parents } = chunkDocument('scan.pdf', [
      { page: 1, text: 'Testo normale.', ocr: false },
      { page: 2, text: 'Testo riconosciuto.', ocr: true },
    ])
    expect(parents.map((p) => p.ocr)).toEqual([false, true])
  })

  it('i titoli di sezione entrano nell\'intestazione e dividono i genitori', () => {
    const text = '# Scadenze\n\nIl contratto scade a giugno.\n\nPagamenti\n\nSi paga a trenta giorni.'
    const { parents, children } = chunkDocument('c.md', [{ page: null, text, ocr: false }])
    expect(parents.map((p) => p.heading)).toEqual(['Scadenze', 'Pagamenti'])
    expect(children[1].text.startsWith('«c.md» — Pagamenti\n')).toBe(true)
  })

  it('un genitore troppo lungo viene tagliato a 4000 caratteri', () => {
    const text = Array.from({ length: 20 }, (_, i) => `Par ${i} ` + 'q'.repeat(500)).join('\n\n')
    const { parents } = chunkDocument('l.txt', [{ page: 1, text, ocr: false }])
    expect(parents.length).toBeGreaterThan(1)
    for (const p of parents) expect(p.text.length).toBeLessThanOrEqual(4000)
  })
})

describe('ftsQueries', () => {
  it('toglie le parole vuote italiane', () => {
    const q = ftsQueries('qual è la scadenza del contratto?')
    expect(q.any).toContain('"scadenza"')
    expect(q.any).toContain('"contratto"')
    for (const w of ['"la"', '"del"', '"qual"']) expect(q.any).not.toContain(w)
  })

  it('la domanda non può comandare FTS5', () => {
    const q = ftsQueries('"a" AND b* NEAR(c) -d dell\'INPS')
    expect(q.any).not.toBeNull()
    for (const t of q.any!.split(' OR ')) expect(t).toMatch(/^"[^"]*(""[^"]*)*"$/)
    expect(q.any).toContain('"inps"')
    expect(q.any).not.toContain('"dell"')
    const db = new DatabaseSync(':memory:')
    db.exec('CREATE VIRTUAL TABLE t USING fts5(body, tokenize="unicode61 remove_diacritics 2")')
    db.exec("INSERT INTO t(body) VALUES ('la nota dell''INPS e altro')")
    for (const s of [q.any!, q.phrase!]) {
      expect(() => db.prepare('SELECT rowid FROM t WHERE t MATCH ?').all(s)).not.toThrow()
    }
    expect(db.prepare('SELECT rowid FROM t WHERE t MATCH ?').all(q.any!).length).toBe(1)
    db.close()
  })

  it('gli accenti scomposti non spezzano la parola', () => {
    const q = ftsQueries('citta\u0300 scade')
    expect(q.any).toContain('"città"')
    const db = new DatabaseSync(':memory:')
    db.exec('CREATE VIRTUAL TABLE t USING fts5(body, tokenize="unicode61 remove_diacritics 2")')
    db.exec("INSERT INTO t(body) VALUES ('citta scade')")
    expect(db.prepare('SELECT rowid FROM t WHERE t MATCH ?').all('"città"').length).toBe(1)
    db.close()
  })

  it('una domanda di sole parole vuote non cerca per parole', () => {
    expect(ftsQueries('che cosa è il di la?')).toEqual({ phrase: null, any: null })
  })
})

describe('fuse', () => {
  it('mette prima un brano trovato da tutte e due', () => {
    expect(fuse([1, 2, 3], [9, 2, 8], { keywordWeight: 0.5 })[0]).toBe(2)
  })
  it('rispetta il peso delle parole', () => {
    expect(fuse([1, 2], [3, 4], { keywordWeight: 0.9 })[0]).toBe(1)
    expect(fuse([1, 2], [3, 4], { keywordWeight: 0.1 })[0]).toBe(3)
  })
  it('a parità resta l\'ordine di prima apparizione', () => {
    expect(fuse([1], [2], { keywordWeight: 0.5 })).toEqual([1, 2])
  })
})

describe('keywordWeight', () => {
  it('pesa come GPT4All', () => {
    expect(keywordWeight('scadenza contratto', true)).toBe(0.9)
    expect(keywordWeight('scadenza contratto', false)).toBe(0.75)
    expect(keywordWeight('alfa beta gamma delta epsilon zeta eta theta iota', false)).toBe(0.25)
    expect(keywordWeight('alfa beta gamma delta', false)).toBeCloseTo(0.75 - (2 / 6) * 0.5, 5)
  })
})

describe('E5', () => {
  it('aggiunge i prefissi', () => {
    expect(E5.passage('x')).toBe('passage: x')
    expect(E5.query('x')).toBe('query: x')
  })
})
