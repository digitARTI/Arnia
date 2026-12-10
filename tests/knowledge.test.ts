// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { knowledge } from '../src/main/knowledge'
import { ToolError } from '../src/main/tools'
import { passagesOf, select, stems } from '../src/shared/knowledge'

let root: string
let folder: string

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'arnia-conoscenza-'))
  folder = join(root, 'documenti')
  mkdirSync(join(folder, 'contratti'), { recursive: true })
  mkdirSync(join(folder, '.nascosta'))
  mkdirSync(join(folder, 'node_modules'))
  writeFileSync(
    join(folder, 'orari.txt'),
    '﻿Orari del negozio\n\nIl negozio è aperto dal lunedì al venerdì, dalle 9 alle 18.\n\nIl sabato è aperto solo la mattina, dalle 9 alle 13. La domenica è chiuso.\n',
  )
  writeFileSync(
    join(folder, 'resi.md'),
    '# Resi\n\nUn prodotto si può restituire entro 30 giorni dall’acquisto, con lo scontrino.\n\nIl rimborso arriva entro 14 giorni sullo stesso metodo di pagamento.\n',
  )
  writeFileSync(join(folder, 'contratti', 'fornitori.txt'), 'I fornitori vengono pagati a 60 giorni dalla fattura.\n')
  writeFileSync(join(folder, 'pagina.html'), '<html><head><style>p{color:red}</style></head><body><p>La spedizione costa 5 euro.</p></body></html>')
  writeFileSync(join(folder, 'foto.jpg'), Buffer.from([255, 216, 0, 1, 2, 0]))
  writeFileSync(join(folder, 'grande.txt'), 'orari '.repeat(500))
  writeFileSync(join(folder, '.nascosta', 'segreto.txt'), 'orari segreti del negozio')
  writeFileSync(join(folder, 'node_modules', 'x.txt'), 'orari del pacchetto')
  writeFileSync(join(root, 'fuori.txt'), 'orari fuori dalla cartella')
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

// Nelle prove "troppo grande" vuol dire più di 2000 byte.
const limits = { docBytes: 2000, docs: 2000 }

describe('scelta dei brani', () => {
  it('divide in brani senza spezzare i paragrafi che ci stanno', () => {
    expect(passagesOf('uno\n\ndue\n\ntre', 8)).toEqual(['uno\n\ndue', 'tre'])
    expect(passagesOf('a'.repeat(25), 10)).toEqual(['a'.repeat(10), 'a'.repeat(10), 'a'.repeat(5)])
    expect(passagesOf('  \n\n  ')).toEqual([])
  })

  it('riduce le parole alla radice e lascia stare quelle vuote', () => {
    expect(stems('Le fatture e la FATTURA')).toEqual(['fattu', 'fattu'])
    expect(stems('pagamento, pagamenti')).toEqual(['pagamen', 'pagamen'])
    expect(stems('È aperto il sabato? Alle 9')).toEqual(['aper', 'saba', '9'])
    expect(stems('perché così')).toEqual(['perc', 'cosi'])
  })

  it('mette per primo il brano che riguarda di più la domanda', () => {
    const docs = [
      { name: 'a.txt', text: 'Il gatto dorme sul divano.\n\n' + 'x '.repeat(400) + '\n\nIl cane abbaia in giardino.' },
      { name: 'b.txt', text: 'Ricetta della torta di mele.' },
    ]
    const r = select(docs, 'Dove abbaia il cane?', 'search', 6000)
    expect(r.passages).toBe(1)
    expect(r.used).toEqual(['a.txt'])
    expect(r.text).toBe('<document name="a.txt" part="3/3">\nIl cane abbaia in giardino.\n</document>')
    expect(select(docs, 'astronave', 'search', 6000)).toEqual({ text: '', passages: 0, used: [], cut: false })
    expect(select(docs, 'il la di', 'search', 6000).passages).toBe(0)
  })

  it('anche il nome del documento aiuta a trovarlo', () => {
    const docs = [
      { name: 'listino.txt', text: 'Pane 3 euro. Latte 2 euro.' },
      { name: 'note.txt', text: 'Telefonare a Luca.' },
    ]
    expect(select(docs, 'Che cosa dice il listino?', 'search', 6000).used).toEqual(['listino.txt'])
  })
})

describe('lettura della cartella', () => {
  it('trova i brani giusti e dice da quali documenti vengono', async () => {
    const r = await knowledge(folder, { query: 'Il negozio è aperto il sabato?', mode: 'search', maxChars: 6000 }, undefined, limits)
    expect(r.files).toBe(4)
    expect(r.used).toEqual(['orari.txt'])
    expect(r.text).toContain('<document name="orari.txt" part="1/1">')
    expect(r.text).toContain('Il sabato è aperto solo la mattina')
    expect(r.text.startsWith('<document')).toBe(true)
    expect(r.text).not.toContain('﻿')
    expect(r.cut).toBe(false)
  })

  it('legge le sottocartelle e toglie i tag dalle pagine', async () => {
    expect((await knowledge(folder, { query: 'Quando si pagano i fornitori?' }, undefined, limits)).used).toEqual(['contratti/fornitori.txt'])
    const page = await knowledge(folder, { query: 'Quanto costa la spedizione?' }, undefined, limits)
    expect(page.text).toBe('<document name="pagina.html" part="1/1">\nLa spedizione costa 5 euro.\n</document>')
  })

  it('salta e riferisce i file troppo grandi e quelli che non sono testo; non entra nelle cartelle nascoste', async () => {
    const r = await knowledge(folder, { query: 'orari segreti del pacchetto' }, undefined, limits)
    expect(r.tooLarge).toEqual(['grande.txt'])
    expect(r.tooLargeCount).toBe(1)
    expect(r.notText).toEqual(['foto.jpg'])
    expect(r.notTextCount).toBe(1)
    expect(r.used).toEqual(['orari.txt'])
    expect(r.text).not.toMatch(/segreti|pacchetto|fuori/)
  })

  it('"tutti i documenti" li passa in ordine di nome finché ci stanno, e dice se ha tagliato', async () => {
    const all = await knowledge(folder, { query: '', mode: 'all', maxChars: 6000 }, undefined, limits)
    expect(all.used).toEqual(['contratti/fornitori.txt', 'orari.txt', 'pagina.html', 'resi.md'])
    expect(all.cut).toBe(false)
    const short = await knowledge(folder, { query: '', mode: 'all', maxChars: 200 }, undefined, limits)
    expect(short.used).toEqual(['contratti/fornitori.txt', 'orari.txt'])
    expect(short.cut).toBe(true)
    expect(short.text.length).toBeLessThan(200 + 2 * 60)
  })

  it('con poco spazio passa i brani migliori e dice che altro testo utile è rimasto fuori', async () => {
    const r = await knowledge(folder, { query: 'giorni', maxChars: 200 }, undefined, limits)
    expect(r.passages).toBe(1)
    expect(r.cut).toBe(true)
  })

  it('se i documenti sono troppi lo dice', async () => {
    const r = await knowledge(folder, { query: 'negozio' }, undefined, { docBytes: 2000, docs: 2 })
    expect(r.truncated).toBe(true)
    expect(r.files).toBeLessThanOrEqual(2)
  })

  it('legge anche i file di testo salvati da Windows in altre codifiche', async () => {
    const other = join(root, 'codifiche')
    mkdirSync(other)
    writeFileSync(join(other, 'vecchio.txt'), Buffer.from('Il caffè costa più di un euro.', 'latin1'))
    writeFileSync(join(other, 'blocconote.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Il tè è gratis il lunedì.', 'utf16le')]))
    const r = await knowledge(other, { query: '', mode: 'all' })
    expect(r.notTextCount).toBe(0)
    expect(r.text).toContain('Il tè è gratis il lunedì.')
    expect(r.text).toContain('Il caffè costa più di un euro.')
    expect(r.text).not.toContain(String.fromCharCode(0xfffd))
    expect(r.text).not.toContain(String.fromCharCode(0xfeff))
  })

  it('una cartella che non esiste più dà un errore chiaro', async () => {
    const error = await knowledge(join(root, 'sparita'), { query: 'x' }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ToolError)
    expect((error as ToolError).code).toBe('not-found')
  })
})
