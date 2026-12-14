// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Origins } from '../src/main/origins'
import { createProjectStore } from '../src/main/project-store'
import { emptyProject } from '../src/renderer/src/util'
import { copyUploads, projectDir } from '../src/main/documents-files'
import { cartellaTemporanea } from './fixtures/cartelle'

// Una copia che non riesce, uguale su ogni sistema: togliere i permessi a una cartella non basta su Windows.
const copies = vi.hoisted(() => ({ fail: false, vanish: '' }))
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  return {
    ...actual,
    copyFile: (async (...args: Parameters<typeof actual.copyFile>) => {
      if (copies.fail) throw Object.assign(new Error('copia non riuscita'), { code: 'EACCES' })
      return actual.copyFile(...args)
    }) as typeof actual.copyFile,
    // Un file che sparisce proprio mentre si legge: tolto, poi la lettura non lo trova.
    readFile: (async (...args: Parameters<typeof actual.readFile>) => {
      if (copies.vanish && String(args[0]).endsWith(copies.vanish)) {
        await actual.rm(String(args[0]), { force: true })
        throw Object.assign(new Error('non c’è più'), { code: 'ENOENT' })
      }
      return actual.readFile(...args)
    }) as typeof actual.readFile,
  }
})

let root: string
let dir: string
let origins: Origins
const approved: string[] = []
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'arnia-progetti-'))
  dir = join(root, 'Arnia')
  origins = new Origins(join(root, 'origini.json'))
  approved.length = 0
  recorded.length = 0
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const recorded: { path: string; id: string }[] = []
const store = (opts: { trash?: (path: string) => Promise<void>; folder?: string; isDefault?: boolean; userData?: string } = {}) =>
  createProjectStore({
    recorded: (path, text) => void recorded.push({ path, id: JSON.parse(text).id }),
    ...(opts.userData ? { copyDocuments: (from: string, to: string) => copyUploads(opts.userData!, from, to) } : {}),
    dir: () => opts.folder ?? dir,
    isDefaultDir: () => opts.isDefault ?? true,
    trash: opts.trash ?? (async (path) => rmSync(path)),
    origins,
    approve: (path) => approved.push(path),
  })
const json = (file: string) => JSON.parse(readFileSync(join(dir, file), 'utf8'))

describe('la cartella dei progetti', () => {
  it('crea file unici anche con lo stesso nome, e li elenca con il nome scritto', async () => {
    const s = store()
    const a = await s.create(emptyProject('Prova'))
    const b = await s.create(emptyProject('Prova'))
    expect([a.file, b.file]).toEqual(['prova.arnia.json', 'prova-2.arnia.json'])
    expect(approved).toEqual([join(dir, 'prova.arnia.json'), join(dir, 'prova-2.arnia.json')])
    const list = await s.list()
    expect(list.ok && list.entries.map((e) => [e.name, e.modules])).toEqual([
      ['Prova', 0],
      ['Prova', 0],
    ])
    expect(origins.of(join(dir, a.file))).toBe('this-computer')
  })

  it('l’elenco porta la descrizione e i tipi dei moduli, per la colonna "Fatto di"', async () => {
    const s = store()
    const base = emptyProject('Bozza')
    const modules = [
      { id: 'domanda', type: 'input', name: 'Domanda', config: { question: '?' } },
      { id: 'modello', type: 'model', name: 'Modello', config: {} },
      { id: 'risposta', type: 'output', name: 'Risposta', config: {} },
    ]
    await s.create({ ...base, description: 'Scrive una bozza', modules })
    await s.create(emptyProject('Vuoto'))
    const list = await s.list()
    const byName = Object.fromEntries((list.ok ? list.entries : []).map((e) => [e.name, e]))
    expect(byName.Bozza.description).toBe('Scrive una bozza')
    expect(byName.Bozza.types).toEqual(['input', 'model', 'output'])
    expect('description' in byName.Vuoto).toBe(false)
    expect(byName.Vuoto.types).toEqual([])
  })

  it('un file che sparisce mentre si legge la cartella non fa fallire l’elenco', async () => {
    const s = store()
    await s.create(emptyProject('Resta'))
    // Un collegamento che punta a niente: readdir lo vede, stat no, come un file appena tolto.
    symlinkSync(join(root, 'non-esiste.arnia.json'), join(dir, 'sparito.arnia.json'))
    const list = await s.list()
    expect(list.ok && list.entries.map((e) => e.name)).toEqual(['Resta'])
  })

  it('un file che sparisce mentre lo si legge si salta, invece di sembrare illeggibile', async () => {
    const s = store()
    await s.create(emptyProject('Resta'))
    await s.create(emptyProject('Sparisce'))
    copies.vanish = 'sparisce.arnia.json'
    try {
      const list = await s.list()
      expect(list.ok && list.entries.map((e) => e.name)).toEqual(['Resta'])
    } finally {
      copies.vanish = ''
    }
  })

  it('apre solo nomi di file della cartella', async () => {
    const s = store()
    await s.create(emptyProject('Prova'))
    expect(await s.open('../fuori.arnia.json')).toBeNull()
    expect(await s.open('assente.arnia.json')).toBeNull()
    const opened = await s.open('prova.arnia.json')
    expect(opened).toMatchObject({ file: 'prova.arnia.json', path: join(dir, 'prova.arnia.json'), origin: 'this-computer' })
    expect(JSON.parse(opened!.text).name).toBe('Prova')
  })

  it('rinomina il progetto e il suo file', async () => {
    const s = store()
    await s.create(emptyProject('Prova'))
    expect(await s.rename('prova.arnia.json', 'Nuovo nome')).toEqual({ file: 'nuovo-nome.arnia.json' })
    expect(json('nuovo-nome.arnia.json').name).toBe('Nuovo nome')
    expect(existsSync(join(dir, 'prova.arnia.json'))).toBe(false)
    expect(origins.of(join(dir, 'nuovo-nome.arnia.json'))).toBe('this-computer')
    expect(await s.rename('prova.arnia.json', 'X')).toBeNull()
  })

  it('duplica con un id nuovo e un nome libero', async () => {
    const s = store()
    const original = emptyProject('Prova')
    await s.create(original)
    const copy = await s.duplicate('prova.arnia.json')
    expect(copy).not.toBeNull()
    const data = json(copy!.file)
    expect(data.id).not.toBe(original.id)
    expect(data.name).toBe('Prova (copia)')
  })

  it('duplicare un progetto ricevuto dà una copia ancora ricevuta: la prima esecuzione chiede ancora', async () => {
    const s = store()
    await s.list()
    writeFileSync(join(dir, 'arrivato.arnia.json'), JSON.stringify(emptyProject('Arrivato')))
    const copy = await s.duplicate('arrivato.arnia.json')
    expect(origins.of(join(dir, copy!.file))).toBe('received')
    await s.create(emptyProject('Mio'))
    const mine = await s.duplicate('mio.arnia.json')
    expect(origins.of(join(dir, mine!.file))).toBe('this-computer')
  })

  it('la migrazione non si ferma a un file che non si copia, e dice quanti non sono riusciti', async () => {
    const s = store()
    await s.list()
    const good = join(root, 'buono.arnia.json')
    writeFileSync(good, JSON.stringify(emptyProject('Buono')))
    copies.fail = true
    try {
      const result = await s.migrate([good])
      expect(result).toEqual({ copied: 0, failed: 1, map: {} })
    } finally {
      copies.fail = false
    }
    expect(await s.migrate([good])).toEqual({ copied: 1, failed: 0, map: { [good]: join(dir, 'buono.arnia.json') } })
  })

  it('elimina solo spostando nel cestino: se il cestino non riesce, il file resta', async () => {
    const failing = store({ trash: () => Promise.reject(new Error('niente cestino')) })
    await failing.create(emptyProject('Prova'))
    expect(await failing.trash('prova.arnia.json')).toEqual({ ok: false })
    expect(existsSync(join(dir, 'prova.arnia.json'))).toBe(true)
    expect(await store().trash('prova.arnia.json')).toEqual({ ok: true })
    expect(existsSync(join(dir, 'prova.arnia.json'))).toBe(false)
  })

  it('dopo il cestino dice ai Documenti quale progetto e da dove; se il cestino rifiuta, nulla', async () => {
    const trashed: [string, string][] = []
    const withDocs = (trash?: (path: string) => Promise<void>) =>
      createProjectStore({
        dir: () => dir,
        isDefaultDir: () => true,
        trash: trash ?? (async (path) => rmSync(path)),
        origins,
        approve: () => {},
        trashed: (id, path) => void trashed.push([id, path]),
      })
    const { file } = await withDocs().create({ ...emptyProject('Cestino'), id: 'da-cestinare' })
    expect(await withDocs(() => Promise.reject(new Error('no'))).trash(file)).toEqual({ ok: false })
    expect(trashed).toEqual([])
    expect(await withDocs().trash(file)).toEqual({ ok: true })
    expect(trashed).toEqual([['da-cestinare', join(dir, file)]])
  })

  it('importa una copia con un id nuovo e la provenienza dell’originale', async () => {
    const s = store()
    await s.list()
    const received = join(root, 'ricevuto.arnia.json')
    writeFileSync(received, JSON.stringify(emptyProject('Arrivato')))
    const mine = join(root, 'mio.arnia.json')
    const mineText = JSON.stringify(emptyProject('Mio'))
    writeFileSync(mine, mineText)
    origins.saved(mine, mineText)
    const a = await s.importCopy(received)
    const b = await s.importCopy(mine)
    expect('file' in a && origins.of(join(dir, a.file))).toBe('received')
    expect('file' in b && origins.of(join(dir, b.file))).toBe('this-computer')
    expect('file' in b && json(b.file).id).not.toBe(JSON.parse(mineText).id)
    const notProject = join(root, 'altro.json')
    writeFileSync(notProject, '{"ciao":1}')
    expect(await s.importCopy(notProject)).toEqual({ error: 'not-a-project' })
  })

  it('copia una volta i recenti fuori dalla cartella, con lo stesso id', async () => {
    const s = store()
    const outside = join(root, 'fuori.arnia.json')
    const project = emptyProject('Fuori')
    writeFileSync(outside, JSON.stringify(project))
    const inside = await s.create(emptyProject('Dentro'))
    const result = await s.migrate([outside, join(dir, inside.file), join(root, 'assente.arnia.json')])
    expect(result.copied).toBe(1)
    expect(result.map[outside]).toBe(join(dir, 'fuori.arnia.json'))
    expect(json('fuori.arnia.json').id).toBe(project.id)
    expect(existsSync(outside)).toBe(true)
  })

  it('una cartella scelta che manca non si crea da sé: lo dice', async () => {
    expect(await store({ folder: join(root, 'chiavetta'), isDefault: false }).list()).toEqual({ ok: false, code: 'missing' })
  })

  it('un file illeggibile compare comunque, senza numero di moduli', async () => {
    const s = store()
    await s.list()
    writeFileSync(join(dir, 'rotto.arnia.json'), 'non è json')
    const list = await s.list()
    expect(list.ok && list.entries).toEqual([expect.objectContaining({ file: 'rotto.arnia.json', name: 'rotto', modules: null })])
  })

  it('duplicare un progetto copia i suoi caricati; importarlo no', async () => {
    const userData = cartellaTemporanea('arnia-progetti-caricati-')
    const s = store({ userData })
    const original = emptyProject('Con documenti')
    const { file, path } = await s.create(original)
    const uploads = join(projectDir(userData, original.id), 'caricati')
    mkdirSync(join(uploads, 'sotto'), { recursive: true })
    writeFileSync(join(uploads, 'nota.pdf'), 'uno')
    writeFileSync(join(uploads, 'sotto', 'altra.txt'), 'due')
    // L'archivio non si copia: la copia si rilegge da sé.
    writeFileSync(join(projectDir(userData, original.id), 'archivio.sqlite'), 'x')
    const copy = await s.duplicate(file)
    const copyId = json(copy!.file).id as string
    expect(readFileSync(join(projectDir(userData, copyId), 'caricati', 'nota.pdf'), 'utf8')).toBe('uno')
    expect(readFileSync(join(projectDir(userData, copyId), 'caricati', 'sotto', 'altra.txt'), 'utf8')).toBe('due')
    expect(existsSync(join(projectDir(userData, copyId), 'archivio.sqlite'))).toBe(false)
    expect(existsSync(join(uploads, 'nota.pdf'))).toBe(true)
    const imported = await s.importCopy(path)
    const importedId = 'file' in imported ? (json(imported.file).id as string) : ''
    expect(importedId).not.toBe('')
    expect(existsSync(projectDir(userData, importedId))).toBe(false)
    // Senza caricati, duplicare non crea nulla.
    const empty = await s.create(emptyProject('Vuoto'))
    const emptyCopy = await s.duplicate(empty.file)
    expect(existsSync(projectDir(userData, json(emptyCopy!.file).id as string))).toBe(false)
  })

  it('legge, cambia e scrive un progetto della cartella, tenendo la provenienza', async () => {
    const s = store()
    const { file, path } = await s.create(emptyProject('Mio'))
    expect((await s.read(file))?.name).toBe('Mio')
    expect(await s.read('../fuori.arnia.json')).toBeNull()
    const changed = await s.update(file, (p) => ({ ...p, documents: { folders: [{ path: '/x', recursive: true }] } }))
    expect(changed?.documents?.folders).toHaveLength(1)
    expect(json(file).documents).toEqual({ folders: [{ path: '/x', recursive: true }] })
    expect(origins.of(path)).toBe('this-computer')
    writeFileSync(join(dir, 'arrivato.arnia.json'), JSON.stringify(emptyProject('Arrivato')))
    await s.update('arrivato.arnia.json', (p) => p)
    expect(origins.of(join(dir, 'arrivato.arnia.json'))).toBe('received')
    expect(await s.update('manca.arnia.json', (p) => p)).toBeNull()
  })

  it('dice i codici dei progetti della cartella, e se un file non si legge', async () => {
    const s = store()
    const a = emptyProject('A')
    await s.create(a)
    expect(await s.liveIds()).toEqual({ ids: new Set([a.id]), complete: true })
    writeFileSync(join(dir, 'rotto.arnia.json'), 'non è json')
    expect(await s.liveIds()).toEqual({ ids: new Set([a.id]), complete: false })
  })

  it('tra i codici vivi anche i progetti inclusi a ogni livello (i loro ricordi servono a chi li include)', async () => {
    const s = store()
    const deep = { ...emptyProject('Profondo'), id: 'profondo' }
    const middle = { ...emptyProject('Mezzo'), id: 'mezzo', modules: [{ id: 's', type: 'subagent', name: 'S', config: { project: deep } }] }
    const outer = { ...emptyProject('Fuori'), modules: [{ id: 'c', type: 'loop', name: 'C', config: { project: middle } }] }
    await s.create(outer)
    expect(await s.liveIds()).toEqual({ ids: new Set([outer.id, 'mezzo', 'profondo']), complete: true })
  })

  it('dice dove sta il file di ogni progetto che apre, crea, rinomina, duplica, importa o cambia', async () => {
    const s = store()
    const p = emptyProject('Uno')
    const { file, path } = await s.create(p)
    await s.open(file)
    const renamed = await s.rename(file, 'Due')
    const copy = await s.duplicate(renamed!.file)
    await s.update(renamed!.file, (x) => x)
    expect(recorded.map((r) => [r.path, r.id])).toEqual([
      [path, p.id],
      [path, p.id],
      [join(dir, 'due.arnia.json'), p.id],
      [join(dir, copy!.file), json(copy!.file).id],
      [join(dir, 'due.arnia.json'), p.id],
    ])
  })
})
