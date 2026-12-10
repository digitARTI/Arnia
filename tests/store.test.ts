// @vitest-environment node
// L'archivio del motore (docs/tappa-3.md, sezione 3): schema, migrazioni, controllo, esecuzioni ed eventi.
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { SCHEMA_VERSION } from '../src/engine/migrations'
import { openStore, type Store } from '../src/engine/store'

const folder = () => mkdtempSync(join(tmpdir(), 'arnia-archivio-'))
const project = (id = 'p1', name = 'Riepilogo') => ({ format: 'arnia.project', id, name, modules: [] })

const TABLES = ['meta', 'snapshots', 'automations', 'runs', 'events', 'llm_calls', 'effects', 'pending', 'spend', 'trigger_state', 'trigger_seen']

describe('apertura e schema', () => {
  it('in memoria crea lo schema completo della versione 1', () => {
    const opened = openStore(':memory:')
    expect(opened.schema).toBe(SCHEMA_VERSION)
    expect(SCHEMA_VERSION).toBe(1)
    expect(opened.store!.tables()).toEqual(expect.arrayContaining(TABLES))
    opened.store!.close()
  })

  it('su file usa WAL, foreign_keys e auto_vacuum incrementale', () => {
    const dir = folder()
    const opened = openStore(join(dir, 'archivio.db'))
    expect(opened.store!.pragmas()).toEqual({ journal_mode: 'wal', foreign_keys: 1, auto_vacuum: 2, synchronous: 2 })
    opened.store!.close()
    // Riaperto, la versione resta e non si fa una copia: nessuna migrazione.
    const again = openStore(join(dir, 'archivio.db'))
    expect(again.schema).toBe(1)
    again.store!.close()
    expect(readdirSync(dir).filter((f) => f.startsWith('archivio-prima'))).toEqual([])
  })

  it('non apre un archivio di una versione più recente di Arnia', () => {
    const dir = folder()
    const file = join(dir, 'archivio.db')
    const db = new DatabaseSync(file)
    db.exec('PRAGMA user_version = 99')
    db.close()
    const opened = openStore(file)
    expect(opened).toEqual({ schema: 'newer', store: null, recovered: null })
  })

  it('prima di migrare un archivio esistente ne fa una copia', () => {
    const dir = folder()
    const file = join(dir, 'archivio.db')
    // Un archivio della "versione 0": esiste ma non ha tabelle.
    const db = new DatabaseSync(file)
    db.exec('CREATE TABLE vecchia (x)')
    db.close()
    const opened = openStore(file)
    expect(opened.schema).toBe(1)
    opened.store!.close()
    expect(existsSync(join(dir, 'archivio-prima-v1.db'))).toBe(true)
  })

  it('un archivio rovinato si mette da parte e si riparte, dicendolo', () => {
    const dir = folder()
    const file = join(dir, 'archivio.db')
    writeFileSync(file, 'questo non è un database SQLite '.repeat(200))
    const opened = openStore(file, { now: () => Date.UTC(2026, 11, 10) })
    expect(opened.schema).toBe(1)
    expect(opened.recovered).toBe('broken')
    expect(readdirSync(dir)).toContain('archivio-rotto-2026-12-10.db')
    opened.store!.close()
  })

  it('un archivio rovinato riparte dalla copia del giorno, se c’è', () => {
    const dir = folder()
    const first = openStore(join(dir, 'archivio.db')).store!
    first.saveSnapshot(project())
    first.backup()
    first.close()
    writeFileSync(join(dir, 'archivio.db'), 'rotto '.repeat(500))
    for (const extra of ['archivio.db-wal', 'archivio.db-shm']) if (existsSync(join(dir, extra))) writeFileSync(join(dir, extra), '')
    const opened = openStore(join(dir, 'archivio.db'))
    expect(opened.recovered).toBe('from-copy')
    expect(opened.store!.snapshotsCount()).toBe(1)
    opened.store!.close()
  })
})

describe('esecuzioni ed eventi', () => {
  let store: Store
  beforeEach(() => {
    store = openStore(':memory:').store!
  })
  afterEach(() => store.close())

  it('salva le copie dei progetti una volta sola, per impronta', () => {
    const a = store.saveSnapshot(project())
    const b = store.saveSnapshot(project())
    expect(a).toBe(b)
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(store.snapshotOf(a)).toEqual(project())
    expect(store.snapshotsCount()).toBe(1)
  })

  it('registra un’esecuzione, i suoi eventi in ordine e il suo esito', () => {
    const hash = store.saveSnapshot(project())
    store.insertRun({ id: 'r1', kind: 'manual', snapshotHash: hash, projectName: 'Riepilogo', at: 1000 })
    store.appendEvent('r1', 0, { type: 'module-start', moduleId: 'm' }, 1001)
    store.appendEvent('r1', 1, { type: 'values', moduleId: 'm', values: { 'm.text': 'ciao' } }, 1002)
    store.appendEvent('r1', 2, { type: 'done' }, 1003)
    store.endRun('r1', 'done', '', 1004)
    expect(store.eventsOf('r1').map((e) => e.type)).toEqual(['module-start', 'values', 'done'])
    expect(store.runOf('r1')).toMatchObject({ id: 'r1', kind: 'manual', status: 'done', started_at: 1000, ended_at: 1004 })
  })

  it('trova l’ultima esecuzione a mano di un progetto, per riprenderla', () => {
    const one = store.saveSnapshot(project('p1'))
    const other = store.saveSnapshot(project('p2', 'Altro'))
    store.insertRun({ id: 'r1', kind: 'manual', snapshotHash: one, projectName: 'Riepilogo', at: 1 })
    store.insertRun({ id: 'r2', kind: 'chat', snapshotHash: one, projectName: 'Riepilogo', at: 2 })
    store.insertRun({ id: 'r3', kind: 'manual', snapshotHash: other, projectName: 'Altro', at: 3 })
    store.insertRun({ id: 'r4', kind: 'manual', snapshotHash: one, projectName: 'Riepilogo', at: 4 })
    expect(store.lastRun('p1', 'manual')).toEqual({ id: 'r4', snapshotHash: one })
    expect(store.lastRun('p3', 'manual')).toBeNull()
  })

  it('all’avvio segna "interrotta" ogni esecuzione a mano rimasta a metà', () => {
    const hash = store.saveSnapshot(project())
    store.insertRun({ id: 'r1', kind: 'manual', snapshotHash: hash, projectName: 'x', at: 1 })
    store.insertRun({ id: 'r2', kind: 'case', snapshotHash: hash, projectName: 'x', at: 2 })
    store.insertRun({ id: 'r3', kind: 'manual', snapshotHash: hash, projectName: 'x', at: 3 })
    store.endRun('r3', 'done', '', 4)
    expect(store.interruptManual(10)).toBe(2)
    expect(store.runOf('r1')!.status).toBe('interrupted')
    expect(store.runOf('r3')!.status).toBe('done')
  })

  it('ogni domanda alla persona è una riga, con la sua risposta', () => {
    const hash = store.saveSnapshot(project())
    store.insertRun({ id: 'r1', kind: 'manual', snapshotHash: hash, projectName: 'x', at: 1 })
    store.openPending({ id: 'a1', runId: 'r1', site: 'domanda#1', kind: 'input', question: { question: 'Che cosa?' }, at: 2 })
    expect(store.pendingOf('a1')).toMatchObject({ status: 'open', kind: 'input' })
    store.answerPending('a1', 'Una nota', 'window', 3)
    expect(store.pendingOf('a1')).toMatchObject({ status: 'answered', answer_json: '"Una nota"' })
    store.cancelPending('r1', 4)
    expect(store.pendingOf('a1')!.status).toBe('answered')
  })

  it('cancellare un’esecuzione cancella i suoi eventi', () => {
    const hash = store.saveSnapshot(project())
    store.insertRun({ id: 'r1', kind: 'manual', snapshotHash: hash, projectName: 'x', at: 1 })
    store.appendEvent('r1', 0, { type: 'done' }, 2)
    store.deleteRun('r1')
    expect(store.eventsOf('r1')).toEqual([])
  })
})
