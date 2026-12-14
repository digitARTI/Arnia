// @vitest-environment node
// I ricordi nell'archivio del motore (schema v3): salvataggio, quaderni, ricerca per parole.
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { MIGRATIONS } from '../src/engine/migrations'
import { openStore, type Store } from '../src/engine/store'
import { MEMORY_MAX_CHARS } from '../src/shared/memory'
import { cartellaTemporanea } from './fixtures/cartelle'

const base = { projectId: 'p1', notebook: 'principale', origin: 'manual' as const, originName: null, runId: null, test: false }
let n = 0
function add(store: Store, text: string, extra: Partial<Parameters<Store['addMemory']>[0]> = {}) {
  return store.addMemory({ ...base, text, at: 1000 + n++, ...extra })
}
function memory(): Store {
  return openStore(':memory:').store!
}

describe('schema v3', () => {
  it('un archivio v2 passa a v4 senza perdere nulla', () => {
    const dir = cartellaTemporanea('arnia-memoria-')
    const file = join(dir, 'archivio.db')
    const db = new DatabaseSync(file)
    MIGRATIONS[0]({ exec: (sql) => db.exec(sql) })
    MIGRATIONS[1]({ exec: (sql) => db.exec(sql) })
    db.exec('PRAGMA user_version = 2')
    db.exec("INSERT INTO runs (id, kind, status, queued_at) VALUES ('r1', 'manual', 'done', 5)")
    db.exec("INSERT INTO snapshots (hash, project_id, name, json, created_at) VALUES ('h', 'p1', 'P', '{}', 1)")
    db.exec(
      "INSERT INTO automations (id, name, project_id, snapshot_hash, trigger_kind, trigger_json, created_at, updated_at) VALUES ('a1', 'Auto', 'p1', 'h', 'schedule', '{}', 1, 1)",
    )
    db.exec("INSERT INTO conversation_memory (conversation_id, key, messages_json, at) VALUES ('c1', 'k', '[1]', 9)")
    db.close()

    const opened = openStore(file)
    expect(opened.schema).toBe(4)
    const store = opened.store!
    expect(store.runOf('r1')?.status).toBe('done')
    expect(store.memoryOf('c1', 'k')).toBe('[1]')
    expect(store.snapshotsCount()).toBe(1)
    expect(store.tables()).toEqual(expect.arrayContaining(['memories', 'memory_notebooks', 'memories_fts']))
    store.close()
    expect(existsSync(join(dir, 'archivio-prima-v4.db'))).toBe(true)
    const check = new DatabaseSync(file)
    expect((check.prepare('SELECT count(*) AS c FROM automations').get() as { c: number }).c).toBe(1)
    check.close()
  })
})

describe('schema v4: la chiave dei ricordi salvati da un modulo', () => {
  it('un archivio v3 con dei ricordi passa a v4: i ricordi restano, senza chiave, e la chiave nuova vale', () => {
    const dir = cartellaTemporanea('arnia-memoria-')
    const file = join(dir, 'archivio.db')
    const db = new DatabaseSync(file)
    for (const migrate of MIGRATIONS.slice(0, 3)) migrate({ exec: (sql) => db.exec(sql) })
    db.exec('PRAGMA user_version = 3')
    db.exec("INSERT INTO runs (id, kind, status, queued_at) VALUES ('r1', 'manual', 'done', 5)")
    db.exec(
      "INSERT INTO memories (id, project_id, notebook, text, created_at, updated_at, origin, run_id, fingerprint) VALUES ('vecchio', 'p1', 'principale', 'Rossi vuole lo sconto', 1, 1, 'manual', NULL, 'f')",
    )
    db.close()

    const opened = openStore(file)
    expect(opened.schema).toBe(4)
    const store = opened.store!
    expect(store.memoriesOf('p1', 'principale', null, 10).map((m) => m.text)).toEqual(['Rossi vuole lo sconto'])
    // La ricerca per parole funziona ancora sui ricordi di prima.
    expect(store.memoryWords('p1', 'principale', 'sconto', { limit: 5, excludeRun: null, includeTests: true })).toEqual(['vecchio'])
    expect(store.runOf('r1')).toMatchObject({ status: 'done', memory_scope: null })
    expect(store.tables()).toContain('memory_keys_held')
    expect(store.heldKeys()).toBe(0)
    const saved = store.saveMemory({ ...base, text: 'Nuovo', at: 10, key: 'k' })
    expect(saved.changed).toBe(true)
    expect(store.saveMemory({ ...base, text: 'Nuovo', at: 11, key: 'k' })).toEqual({ row: saved.row, changed: false })
    expect(store.memoriesOf('p1', 'principale', null, 10)).toHaveLength(2)
    store.close()
    expect(existsSync(join(dir, 'archivio-prima-v4.db'))).toBe(true)
  })

  it('una chiave trattenuta (ricordo corretto o cancellato a mano) non scrive più, anche dopo una cancellazione in blocco; eliminare il progetto le toglie', () => {
    const store = memory()
    const edited = store.saveMemory({ ...base, text: 'Arance', at: 100, key: 'a' }).row!
    store.updateMemory(edited.id, 'Arance corrette', 150, { byPerson: true })
    expect(store.saveMemory({ ...base, text: 'Arance', at: 200, key: 'a' })).toEqual({ row: null, changed: false })
    expect(store.memoryById([edited.id])[0].text).toBe('Arance corrette')
    const gone = store.saveMemory({ ...base, text: 'Banane', at: 100, key: 'b' }).row!
    expect(store.deleteMemory(gone.id)).toBe(true)
    expect(store.saveMemory({ ...base, text: 'Banane', at: 200, key: 'b' })).toEqual({ row: null, changed: false })
    expect(store.memoriesOf('p1', 'principale', null, 10).map((m) => m.text)).toEqual(['Arance corrette'])
    expect(store.heldKeys()).toEqual(2)
    // Rinominare il quaderno porta con sé le chiavi trattenute.
    store.renameNotebook('p1', 'principale', 'storico')
    expect(store.deleteNotebook('p1', 'principale')).toBe(0)
    expect(store.heldKeys()).toEqual(2)
    // Svuotare il quaderno trattiene anche le chiavi dei ricordi che cancella: un Salva rifatto non li riporta.
    const kept = store.saveMemory({ ...base, notebook: 'storico', text: 'Ciliegie', at: 300, key: 'c' }).row!
    expect(store.deleteNotebook('p1', 'storico')).toBe(2)
    expect(store.memoryById([kept.id])).toEqual([])
    expect(store.heldKeys()).toEqual(3)
    expect(store.saveMemory({ ...base, notebook: 'storico', text: 'Ciliegie', at: 400, key: 'c' })).toEqual({ row: null, changed: false })
    // Cancellare le prove trattiene le chiavi dei ricordi di prova cancellati.
    store.saveMemory({ ...base, test: true, text: 'Prova', at: 100, key: 't' })
    store.saveMemory({ ...base, text: 'Vera', at: 100, key: 'v' })
    expect(store.deleteTestMemories('p1', 'principale')).toBe(1)
    expect(store.saveMemory({ ...base, test: true, text: 'Prova', at: 200, key: 't' })).toEqual({ row: null, changed: false })
    expect(store.heldKeys()).toEqual(4)
    // Eliminare il progetto toglie tutto, chiavi comprese.
    const other = store.saveMemory({ ...base, projectId: 'p2', text: 'Datteri', at: 100, key: 'd' }).row!
    store.deleteMemory(other.id)
    expect(store.heldKeys()).toEqual(5)
    store.purgeMemories('p2')
    expect(store.heldKeys()).toEqual(4)
    store.purgeMemories('p1')
    expect(store.heldKeys()).toEqual(0)
  })

  it('le chiavi trattenute di una serie che non ha più esecuzioni nell’archivio si tolgono', () => {
    const store = memory()
    const hash = store.saveSnapshot({ id: 'p1', name: 'P' })
    for (const id of ['vecchia', 'nuova', 'ripresa']) store.insertRun({ id, kind: 'manual', snapshotHash: hash, projectName: 'P', at: 1000 })
    // «ripresa» continua la serie di «nuova» (la sua prima esecuzione).
    store.setMemoryScope('ripresa', 'nuova')
    const keyOf = (scope: string, site: string) => JSON.stringify([scope, 'p1', 'principale', site])
    for (const [scope, site] of [['vecchia', 'a'], ['nuova', 'b'], ['sparita', 'c']]) {
      store.deleteMemory(store.saveMemory({ ...base, text: site, at: 100, key: keyOf(scope, site) }).row!.id)
    }
    expect(store.heldKeys()).toBe(3)
    store.pruneLeftovers(0)
    // «sparita» non ha esecuzioni: la sua chiave va via. Le altre restano.
    expect(store.heldKeys()).toBe(2)
    // Tolta la prima esecuzione della serie, resta la ripresa: la chiave della serie resta.
    store.deleteRun('nuova')
    store.deleteRun('vecchia')
    store.pruneLeftovers(0)
    expect(store.heldKeys()).toBe(1)
    store.deleteRun('ripresa')
    store.pruneLeftovers(0)
    expect(store.heldKeys()).toBe(0)
  })

  it('dopo un rinomina del quaderno, la stessa chiave aggiorna il ricordo che ora sta nel quaderno nuovo', () => {
    const store = memory()
    const first = store.saveMemory({ ...base, text: 'Arance', at: 100, key: 'a' }).row!
    store.renameNotebook('p1', 'principale', 'storico')
    expect(store.saveMemory({ ...base, text: 'Banane', at: 200, key: 'a' }).row).toMatchObject({ id: first.id, notebook: 'storico', text: 'Banane' })
    expect(store.memoriesOf('p1', 'principale', null, 10)).toEqual([])
  })

  it('la stessa chiave riscrive il testo e tiene codice e data di creazione; chiavi diverse, ricordi diversi', () => {
    const store = memory()
    const first = store.saveMemory({ ...base, text: 'Arance', at: 100, key: 'a' }).row!
    const again = store.saveMemory({ ...base, text: 'Banane', at: 200, key: 'a' })
    expect(again.changed).toBe(true)
    expect(again.row).toMatchObject({ id: first.id, text: 'Banane', createdAt: 100, updatedAt: 200 })
    expect(again.row!.fingerprint).not.toBe(first.fingerprint)
    store.saveMemory({ ...base, text: 'Banane', at: 300, key: 'b' })
    // I ricordi a mano non hanno chiave: due uguali restano due.
    add(store, 'A mano')
    add(store, 'A mano')
    expect(store.memoriesOf('p1', 'principale', null, 10).map((m) => m.text).sort()).toEqual(['A mano', 'A mano', 'Banane', 'Banane'])
    // La ricerca trova il testo nuovo, non quello vecchio.
    expect(store.memoryWords('p1', 'principale', 'Arance', { limit: 5, excludeRun: null, includeTests: true })).toEqual([])
  })
})

describe('ricordi', () => {
  it('salva, modifica, cancella', () => {
    const store = memory()
    const m = add(store, 'La signora Rossi preferisce le mail', { origin: 'chat', originName: 'Assistente', runId: 'r9', test: true })
    expect(m).toMatchObject({ projectId: 'p1', notebook: 'principale', origin: 'chat', originName: 'Assistente', runId: 'r9', test: true })
    expect(m.fingerprint).toBe(createHash('sha256').update(m.text).digest('hex'))
    expect(m.createdAt).toBe(m.updatedAt)
    expect(store.memoryById([m.id])).toEqual([m])

    const changed = store.updateMemory(m.id, 'Preferisce il telefono', 5000)!
    expect(changed).toMatchObject({ text: 'Preferisce il telefono', updatedAt: 5000, createdAt: m.createdAt })
    expect(changed.fingerprint).toBe(createHash('sha256').update('Preferisce il telefono').digest('hex'))
    expect(store.updateMemory('non-c-e', 'x', 1)).toBeNull()

    expect(store.deleteMemory(m.id)).toBe(true)
    expect(store.deleteMemory(m.id)).toBe(false)
    expect(store.memoryById([m.id])).toEqual([])
    store.close()
  })

  it('taglia i testi troppo lunghi e tiene allineata la ricerca', () => {
    const store = memory()
    const m = add(store, 'x'.repeat(MEMORY_MAX_CHARS + 50))
    expect([...m.text].length).toBe(MEMORY_MAX_CHARS)
    const a = add(store, 'fattura Bianchi')
    store.updateMemory(a.id, 'bolletta Verdi', 9000)
    const q = (t: string) => store.memoryWords('p1', 'principale', t, { limit: 5, excludeRun: null, includeTests: true })
    expect(q('fattura')).toEqual([])
    expect(q('bolletta')).toEqual([a.id])
    store.deleteMemory(a.id)
    expect(q('bolletta')).toEqual([])
    store.close()
  })

  it('memoriesOf a pagine dal più recente', () => {
    const store = memory()
    const ids = ['uno', 'due', 'tre', 'quattro', 'cinque'].map((t) => add(store, t, { notebook: 'a' }).id)
    add(store, 'altro', { notebook: 'b' })
    // Due ricordi con la stessa data restano in ordine di arrivo.
    const same = [add(store, 'x1', { notebook: 'a', at: 50000 }).id, add(store, 'x2', { notebook: 'a', at: 50000 }).id]
    const all = [...same.reverse(), ...ids.reverse()]
    const first = store.memoriesOf('p1', 'a', null, 3)
    expect(first.map((m) => m.id)).toEqual(all.slice(0, 3))
    const second = store.memoriesOf('p1', 'a', { at: first[2].createdAt, id: first[2].id }, 3)
    expect(second.map((m) => m.id)).toEqual(all.slice(3, 6))
    const third = store.memoriesOf('p1', 'a', { at: second[2].createdAt, id: second[2].id }, 3)
    expect(third.map((m) => m.id)).toEqual(all.slice(6))
    expect(store.memoriesOf('p1', 'a', null, 100)).toHaveLength(7)
    store.close()
  })
})

describe('quaderni', () => {
  it('notebooksOf conta prove e mostra i quaderni vuoti creati a mano', () => {
    const store = memory()
    add(store, 'uno', { notebook: 'clienti' })
    add(store, 'due', { notebook: 'clienti', test: true })
    add(store, 'tre', { notebook: 'altro progetto', projectId: 'p2' })
    expect(store.createNotebook('p1', 'vuoto', 1)).toBe(true)
    expect(store.createNotebook('p1', 'vuoto', 2)).toBe(false)
    expect(store.createNotebook('p1', 'clienti', 2)).toBe(false)
    expect(store.notebooksOf('p1')).toEqual([
      { notebook: 'clienti', count: 2, tests: 1 },
      { notebook: 'vuoto', count: 0, tests: 0 },
    ])
    store.close()
  })

  it('rinomina unisce i quaderni', () => {
    const store = memory()
    add(store, 'a1', { notebook: 'a' })
    add(store, 'a2', { notebook: 'a' })
    add(store, 'b1', { notebook: 'b' })
    expect(store.renameNotebook('p1', 'a', 'c')).toBe(2)
    expect(store.notebooksOf('p1').map((x) => x.notebook)).toEqual(['b', 'c'])
    expect(store.renameNotebook('p1', 'c', 'b')).toBe(2)
    expect(store.notebooksOf('p1')).toEqual([{ notebook: 'b', count: 3, tests: 0 }])
    // Un quaderno vuoto si rinomina lo stesso.
    store.createNotebook('p1', 'v', 1)
    expect(store.renameNotebook('p1', 'v', 'w')).toBe(0)
    expect(store.notebooksOf('p1').map((x) => x.notebook)).toEqual(['b', 'w'])
    store.close()
  })

  it('cancella solo le prove', () => {
    const store = memory()
    add(store, 'vero', { notebook: 'a' })
    add(store, 'prova uno', { notebook: 'a', test: true })
    add(store, 'prova due', { notebook: 'a', test: true })
    add(store, 'prova altrove', { notebook: 'b', test: true })
    expect(store.deleteTestMemories('p1', 'a')).toBe(2)
    expect(store.memoriesOf('p1', 'a', null, 10).map((m) => m.text)).toEqual(['vero'])
    expect(store.memoriesOf('p1', 'b', null, 10)).toHaveLength(1)
    expect(store.deleteNotebook('p1', 'a')).toBe(1)
    expect(store.notebooksOf('p1').map((x) => x.notebook)).toEqual(['b'])
    store.close()
  })

  it('purgeMemories toglie solo quel progetto', () => {
    const store = memory()
    add(store, 'uno', { projectId: 'p1' })
    add(store, 'due', { projectId: 'p1', notebook: 'x' })
    const keep = add(store, 'uno', { projectId: 'p2' })
    store.createNotebook('p2', 'vuoto', 1)
    expect(store.purgeMemories('p1')).toBe(2)
    expect(store.notebooksOf('p1')).toEqual([])
    expect(store.notebooksOf('p2')).toHaveLength(2)
    expect(store.memoryById([keep.id])).toHaveLength(1)
    expect(store.memoryWords('p1', 'principale', 'uno', { limit: 5, excludeRun: null, includeTests: true })).toEqual([])
    store.close()
  })
})

describe('memoryWords', () => {
  const opts = { limit: 10, excludeRun: null, includeTests: true }

  it('la domanda non può comandare FTS5', () => {
    const store = memory()
    add(store, "la pratica dell'INPS e una frase con AND e NEAR")
    for (const q of ['AND', '"', 'a*', 'NEAR(x y)', "dell'INPS", 'OR OR', '(', 'col:val', '-x']) {
      expect(() => store.memoryWords('p1', 'principale', q, opts), q).not.toThrow()
    }
    expect(store.memoryWords('p1', 'principale', "dell'INPS", opts)).toHaveLength(1)
    store.close()
  })

  it('ordina per pertinenza e non esce dal quaderno o dal progetto', () => {
    const store = memory()
    const best = add(store, 'rimborso spese viaggio Milano')
    const some = add(store, 'viaggio in treno')
    add(store, 'viaggio altrove', { notebook: 'b' })
    add(store, 'viaggio altro progetto', { projectId: 'p2' })
    expect(store.memoryWords('p1', 'principale', 'rimborso spese viaggio', opts)).toEqual([best.id, some.id])
    expect(store.memoryWords('p1', 'principale', 'viaggio', { ...opts, limit: 1 })).toHaveLength(1)
    store.close()
  })

  it('esclude la stessa esecuzione e le prove se richiesto', () => {
    const store = memory()
    const own = add(store, 'listino prezzi', { runId: 'r1' })
    const other = add(store, 'listino prezzi vecchio', { runId: 'r2' })
    const manual = add(store, 'listino a mano')
    const proof = add(store, 'listino di prova', { test: true })
    const ask = (o: { excludeRun?: string | null; includeTests?: boolean }) => store.memoryWords('p1', 'principale', 'listino', { ...opts, ...o }).sort()
    expect(ask({})).toEqual([own.id, other.id, manual.id, proof.id].sort())
    expect(ask({ excludeRun: 'r1' })).toEqual([other.id, manual.id, proof.id].sort())
    expect(ask({ includeTests: false })).toEqual([own.id, other.id, manual.id].sort())
    expect(ask({ excludeRun: 'r1', includeTests: false })).toEqual([other.id, manual.id].sort())
    store.close()
  })

  it('con la domanda vuota dà i più recenti', () => {
    const store = memory()
    const ids = ['a', 'b', 'c'].map((t) => add(store, t).id)
    expect(store.memoryWords('p1', 'principale', '', { ...opts, limit: 2 })).toEqual([ids[2], ids[1]])
    expect(store.memoryWords('p1', 'principale', '   ', { ...opts, limit: 5 })).toEqual([ids[2], ids[1], ids[0]])
    store.close()
  })

  it('memoryFingerprints va a pagine per codice', () => {
    const store = memory()
    for (const t of ['a', 'b', 'c']) add(store, t)
    add(store, 'z', { projectId: 'p2' })
    const page1 = store.memoryFingerprints('p1', null, 2)
    const page2 = store.memoryFingerprints('p1', page1[1].id, 2)
    expect(page1).toHaveLength(2)
    expect(page2).toHaveLength(1)
    expect([...page1, ...page2].map((r) => r.id)).toEqual([...page1, ...page2].map((r) => r.id).sort())
    store.close()
  })
})
