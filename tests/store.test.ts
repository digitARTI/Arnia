// @vitest-environment node
// L'archivio del motore (docs/tappa-3.md, sezione 3): schema, migrazioni, controllo, esecuzioni ed eventi.
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { MIGRATIONS, SCHEMA_VERSION } from '../src/engine/migrations'
import { openStore, type Store } from '../src/engine/store'
import { cartellaTemporanea } from './fixtures/cartelle'

const folder = () => cartellaTemporanea('arnia-archivio-')
const project = (id = 'p1', name = 'Riepilogo') => ({ format: 'arnia.project', id, name, modules: [] })

const TABLES = ['meta', 'snapshots', 'automations', 'runs', 'events', 'llm_calls', 'effects', 'pending', 'spend', 'trigger_state', 'trigger_seen', 'trigger_entries', 'system_events', 'conversation_memory', 'memory_notebooks', 'memories', 'memory_keys_held']

describe('apertura e schema', () => {
  it('in memoria crea lo schema completo della versione 4', () => {
    const opened = openStore(':memory:')
    expect(opened.schema).toBe(SCHEMA_VERSION)
    expect(SCHEMA_VERSION).toBe(4)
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
    expect(again.schema).toBe(4)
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
    expect(opened.schema).toBe(4)
    opened.store!.close()
    expect(existsSync(join(dir, 'archivio-prima-v4.db'))).toBe(true)
  })

  it('un archivio della versione 1 passa alla 4 tenendo i dati, con una copia prima', () => {
    const dir = folder()
    const file = join(dir, 'archivio.db')
    const db = new DatabaseSync(file)
    MIGRATIONS[0]({ exec: (sql) => db.exec(sql) })
    db.exec('PRAGMA user_version = 1')
    db.exec("INSERT INTO meta (key, value) VALUES ('paused', '1')")
    db.close()
    const opened = openStore(file)
    expect(opened.schema).toBe(4)
    expect(opened.store!.meta('paused')).toBe('1')
    expect(opened.store!.tables()).toEqual(expect.arrayContaining(['trigger_entries', 'system_events', 'conversation_memory', 'memory_notebooks', 'memories']))
    opened.store!.close()
    expect(existsSync(join(dir, 'archivio-prima-v4.db'))).toBe(true)
  })

  it('un archivio rovinato si mette da parte e si riparte, dicendolo', () => {
    const dir = folder()
    const file = join(dir, 'archivio.db')
    writeFileSync(file, 'questo non è un database SQLite '.repeat(200))
    const opened = openStore(file, { now: () => Date.UTC(2026, 11, 10) })
    expect(opened.schema).toBe(4)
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

describe('rifiniture del motore: chiavi viste, elenco di base, eventi del sistema, memoria', () => {
  const automationRow = (id: string, hash: string) => ({
    id,
    name: 'Cartella',
    project_id: 'p1',
    snapshot_hash: hash,
    source_path: null,
    trigger_kind: 'file' as const,
    trigger_json: '{}',
    inputs_json: '{}',
    missed: 'catch-up' as const,
    concurrency: 'queue' as const,
    max_parallel: 1,
    ask_effects: 1,
    notify_json: '{}',
    day_cap_usd: null,
    month_cap_usd: null,
    max_runs_day: 100,
    pending_hours: 72,
    enabled: 1,
    state: 'ok' as const,
    state_detail: null,
    next_due: null,
    last_fired: null,
    ledger: 'firma',
    created_at: 1,
    updated_at: 1,
  })
  function opened() {
    const store = openStore(':memory:').store!
    const hash = store.saveSnapshot(project() as never)
    store.saveAutomation(automationRow('a1', hash))
    return { store, hash }
  }

  it('seen controlla senza registrare; la chiave si registra con l’esecuzione in fila, nella stessa transazione', () => {
    const { store, hash } = opened()
    expect(store.seen('a1', 'file:a.txt|1|2|x')).toBe(false)
    expect(store.seen('a1', 'file:a.txt|1|2|x')).toBe(false)
    const run = { id: 'r1', automationId: 'a1', snapshotHash: hash, projectName: 'P', trigger: {}, dedupKey: 'file:a.txt|1|2|x', status: 'queued' as const, at: 5, seenKey: 'file:a.txt|1|2|x' }
    expect(store.insertAutomationRun(run)).toBe(true)
    expect(store.seen('a1', 'file:a.txt|1|2|x')).toBe(true)
    // Un doppione non entra, e la chiave resta vista.
    expect(store.insertAutomationRun({ ...run, id: 'r2' })).toBe(false)
    expect(store.seen('a1', 'file:a.txt|1|2|x')).toBe(true)
    store.close()
  })

  it('l’elenco di base si scrive a righe, si ricomincia con replace e sparisce con l’automazione', () => {
    const { store } = opened()
    store.writeTriggerEntries('a1', [['a.txt', '1:2'], ['b.txt', '3:4']], true)
    store.writeTriggerEntries('a1', [['a.txt', null], ['c.txt', '5:6']])
    expect(store.triggerEntries('a1')).toEqual(new Map([['b.txt', '3:4'], ['c.txt', '5:6']]))
    store.writeTriggerEntries('a1', [['d.txt', '7:8']], true)
    expect(store.triggerEntries('a1')).toEqual(new Map([['d.txt', '7:8']]))
    store.removeAutomation('a1')
    expect(store.triggerEntries('a1').size).toBe(0)
    store.close()
  })

  it('gli eventi del sistema si leggono dal più recente, nel periodo, e la pulizia toglie i vecchi', () => {
    const { store } = opened()
    store.addSystemEvent('suspend', null, 10)
    store.addSystemEvent('resume', null, 20)
    store.addSystemEvent('timezone', 'Asia/Tokyo', 30)
    expect(store.systemEvents({})).toEqual([
      { at: 30, event: 'timezone', detail: 'Asia/Tokyo' },
      { at: 20, event: 'resume', detail: null },
      { at: 10, event: 'suspend', detail: null },
    ])
    expect(store.systemEvents({ from: 15, to: 25 })).toEqual([{ at: 20, event: 'resume', detail: null }])
    expect(store.systemEvents({ limit: 1 })).toHaveLength(1)
    store.pruneLeftovers(25)
    expect(store.systemEvents({}).map((e) => e.at)).toEqual([30])
    store.close()
  })

  it('la memoria di una conversazione resta per codice e per modulo', () => {
    const { store } = opened()
    expect(store.memoryOf('c1', 'm1')).toBeNull()
    store.setMemory('c1', 'm1', '[1]', 5)
    store.setMemory('c1', 'm1', '[1,2]', 6)
    expect(store.memoryOf('c1', 'm1')).toBe('[1,2]')
    expect(store.memoryOf('c2', 'm1')).toBeNull()
    store.close()
  })
})
