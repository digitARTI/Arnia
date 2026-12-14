// @vitest-environment node
// I messaggi della memoria: tra motore e principale (protocol.ts) e tra principale e processo dei Documenti
// (documents-protocol.ts). Ogni messaggio valido passa, i campi fuori misura sono rifiutati.
import { parseDocumentsReply, parseToDocuments } from '../src/shared/documents-protocol'
import { parseFromEngine, parseFromMain, parseReply, PROTOCOL_VERSION } from '../src/shared/protocol'

const v = PROTOCOL_VERSION
const fp = 'a'.repeat(64)
const row = {
  id: 'm1', projectId: 'prog1', notebook: 'principale', text: 'ciao', createdAt: 1, updatedAt: 2,
  origin: 'chat', originName: null, runId: null, test: false, fingerprint: fp,
}

describe('memoria: dal principale al motore', () => {
  const valid: Record<string, unknown>[] = [
    { type: 'memory.notebooks', id: 1, projectId: 'prog1' },
    { type: 'memory.list', id: 2, projectId: 'prog1', notebook: 'principale', before: null, limit: 50 },
    { type: 'memory.list', id: 2, projectId: 'prog1', notebook: 'principale', before: { at: 5, id: 'm1' }, limit: 50 },
    { type: 'memory.get', id: 3, memoryId: 'm1' },
    { type: 'memory.add', id: 4, projectId: 'prog1', notebook: 'principale', text: 'x', origin: 'manual', originName: null, runId: null, test: false, at: 1 },
    { type: 'memory.update', id: 5, memoryId: 'm1', text: 'y', at: 2 },
    { type: 'memory.delete', id: 6, memoryId: 'm1' },
    { type: 'memory.search', id: 7, projectId: 'prog1', notebook: 'principale', question: 'che cosa', limit: 5, excludeRun: null, includeTests: false },
    { type: 'memory.createNotebook', id: 8, projectId: 'prog1', notebook: 'nuovo', at: 1 },
    { type: 'memory.deleteTests', id: 9, projectId: 'prog1', notebook: 'principale' },
    { type: 'memory.renameNotebook', id: 10, projectId: 'prog1', from: 'a', to: 'b' },
    { type: 'memory.deleteNotebook', id: 11, projectId: 'prog1', notebook: 'a' },
    { type: 'memory.purge', id: 12, projectId: 'prog1' },
    { type: 'memory.fingerprints', id: 13, projectId: 'prog1', after: null, limit: 500 },
    { type: 'memory.texts', id: 14, ids: ['m1', 'm2'] },
  ]
  it.each(valid)('accetta $type', (m) => {
    expect(parseFromMain({ v, ...m }).ok).toBe(true)
  })

  const add = valid[4]
  it('rifiuta un ricordo da 8001 caratteri, un progetto con maiuscole, un limite 0', () => {
    expect(parseFromMain({ v, ...add, text: 'x'.repeat(8000) }).ok).toBe(true)
    expect(parseFromMain({ v, ...add, text: 'x'.repeat(8001) }).ok).toBe(false)
    expect(parseFromMain({ v, ...add, projectId: 'Prog' }).ok).toBe(false)
    expect(parseFromMain({ v, ...add, notebook: '' }).ok).toBe(false)
    expect(parseFromMain({ v, ...add, notebook: 'q'.repeat(65) }).ok).toBe(false)
    expect(parseFromMain({ v, ...add, origin: 'altro' }).ok).toBe(false)
    expect(parseFromMain({ v, ...add, extra: 1 }).ok).toBe(false)
    expect(parseFromMain({ v, ...valid[1], limit: 0 }).ok).toBe(false)
    expect(parseFromMain({ v, ...valid[7], limit: 0 }).ok).toBe(false)
    expect(parseFromMain({ v, ...valid[7], limit: 21 }).ok).toBe(false)
  })
})

describe('memoria: dal motore al principale', () => {
  const nearest = { v, type: 'memory.nearest', id: 1, projectId: 'prog1', notebook: 'principale', question: 'q', limit: 10, candidates: null }
  const changed = { v, type: 'memory.changed', projectId: 'prog1', upserts: [{ id: 'm1', text: 'ciao', fingerprint: fp }], deletes: ['m2'] }

  it('accetta memory.nearest (con id) e memory.changed (senza id)', () => {
    expect(parseFromEngine(nearest).ok).toBe(true)
    expect(parseFromEngine({ ...nearest, candidates: ['m1'] }).ok).toBe(true)
    expect(parseFromEngine(changed).ok).toBe(true)
    expect(parseFromEngine({ ...changed, id: 3 }).ok).toBe(false)
  })

  it('rifiuta valori fuori misura', () => {
    expect(parseFromEngine({ ...nearest, limit: 0 }).ok).toBe(false)
    expect(parseFromEngine({ ...nearest, limit: 201 }).ok).toBe(false)
    expect(parseFromEngine({ ...nearest, projectId: 'Prog' }).ok).toBe(false)
    expect(parseFromEngine({ ...nearest, candidates: Array.from({ length: 5001 }, (_, i) => `m${i}`) }).ok).toBe(false)
    const up = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, text: 't', fingerprint: fp }))
    expect(parseFromEngine({ ...changed, upserts: up(200) }).ok).toBe(true)
    expect(parseFromEngine({ ...changed, upserts: up(201) }).ok).toBe(false)
    expect(parseFromEngine({ ...changed, upserts: [{ id: 'm1', text: 'x'.repeat(8001), fingerprint: fp }] }).ok).toBe(false)
    expect(parseFromEngine({ ...changed, upserts: [{ id: 'm1', text: 't', fingerprint: 'zz' }] }).ok).toBe(false)
    expect(parseFromEngine({ ...changed, deletes: Array.from({ length: 5001 }, (_, i) => `m${i}`) }).ok).toBe(false)
  })

  it('controlla le risposte', () => {
    expect(parseReply('memory.nearest', { items: [{ id: 'm1', fingerprint: fp }], vectors: 'sqlite-vec' }).ok).toBe(true)
    expect(parseReply('memory.nearest', { items: [], vectors: 'altro' }).ok).toBe(false)
    // Ogni vettore porta l'impronta del testo da cui è fatto.
    expect(parseReply('memory.nearest', { items: [{ id: 'm1' }], vectors: 'memoria' }).ok).toBe(false)
    expect(parseReply('memory.nearest', { ids: ['m1'], vectors: 'memoria' }).ok).toBe(false)
    expect(parseReply('memory.add', row).ok).toBe(true)
    expect(parseReply('memory.add', { ...row, text: 'x'.repeat(8001) }).ok).toBe(false)
    expect(parseReply('memory.get', null).ok).toBe(true)
    expect(parseReply('memory.list', { items: [row] }).ok).toBe(true)
    expect(parseReply('memory.texts', { items: [row] }).ok).toBe(true)
    expect(parseReply('memory.notebooks', { items: [{ notebook: 'a', count: 2, tests: 0 }] }).ok).toBe(true)
    expect(parseReply('memory.fingerprints', { items: [{ id: 'm1', fingerprint: fp }] }).ok).toBe(true)
    expect(parseReply('memory.purge', { removed: 3 }).ok).toBe(true)
    expect(parseReply('memory.purge', { removed: -1 }).ok).toBe(false)
  })
})

describe('memoria: dal principale al processo dei Documenti', () => {
  const valid: Record<string, unknown>[] = [
    { type: 'memory.upsert', id: 1, projectId: 'prog1', items: [{ id: 'm1', text: 'ciao', fingerprint: fp }] },
    { type: 'memory.delete', id: 2, projectId: 'prog1', ids: ['m1'] },
    { type: 'memory.sync', id: 3, projectId: 'prog1', start: true, end: true, items: [{ id: 'm1', fingerprint: fp }] },
    { type: 'memory.nearest', id: 4, projectId: 'prog1', question: 'q', limit: 5, candidates: null },
    { type: 'memory.nearest', id: 4, projectId: 'prog1', question: 'q', limit: 5, candidates: ['m1'] },
  ]
  it.each(valid)('accetta $type', (m) => {
    expect(parseToDocuments(m).ok).toBe(true)
  })

  it('rifiuta valori fuori misura', () => {
    const item = (text: string) => ({ id: 'm1', text, fingerprint: fp })
    expect(parseToDocuments({ ...valid[0], items: [item('x'.repeat(8001))] }).ok).toBe(false)
    expect(parseToDocuments({ ...valid[0], items: Array.from({ length: 201 }, () => item('t')) }).ok).toBe(false)
    expect(parseToDocuments({ ...valid[0], projectId: 'Prog' }).ok).toBe(false)
    expect(parseToDocuments({ ...valid[3], limit: 0 }).ok).toBe(false)
    expect(parseToDocuments({ ...valid[3], limit: 201 }).ok).toBe(false)
    expect(parseToDocuments({ ...valid[2], items: [{ id: 'm1', fingerprint: 'x' }] }).ok).toBe(false)
    expect(parseToDocuments({ ...valid[1], ids: Array.from({ length: 5001 }, (_, i) => `m${i}`) }).ok).toBe(false)
  })

  it('controlla le risposte', () => {
    expect(parseDocumentsReply('memory.sync', { missing: ['m1'] }).ok).toBe(true)
    expect(parseDocumentsReply('memory.sync', { missing: 'm1' }).ok).toBe(false)
    expect(parseDocumentsReply('memory.nearest', { items: [{ id: 'm1', fingerprint: fp }], vectors: 'memoria' }).ok).toBe(true)
    expect(parseDocumentsReply('memory.nearest', { items: [], vectors: 'x' }).ok).toBe(false)
    expect(parseDocumentsReply('memory.nearest', { items: [{ id: 'm1', fingerprint: 'zz' }], vectors: 'memoria' }).ok).toBe(false)
    expect(parseDocumentsReply('memory.upsert', {}).ok).toBe(true)
  })
})

describe('memoria: i limiti contano i caratteri, non le unità UTF-16', () => {
  // 🐝 è un carattere solo, ma due unità UTF-16: 8000 api sono un ricordo lungo quanto il limite.
  const bees = (n: number) => '🐝'.repeat(n)
  const add = { v, type: 'memory.add', id: 4, projectId: 'prog1', notebook: 'principale', text: 'x', origin: 'manual', originName: null, runId: null, test: false, at: 1 }

  it('8000 emoji passano ovunque ci sia il testo di un ricordo, 8001 no', () => {
    for (const [n, ok] of [[8000, true], [8001, false]] as const) {
      const text = bees(n)
      expect(parseFromMain({ ...add, text }).ok).toBe(ok)
      expect(parseFromMain({ v, type: 'memory.update', id: 5, memoryId: 'm1', text, at: 2 }).ok).toBe(ok)
      expect(parseFromEngine({ v, type: 'memory.changed', projectId: 'prog1', upserts: [{ id: 'm1', text, fingerprint: fp }], deletes: [] }).ok).toBe(ok)
      expect(parseReply('memory.add', { ...row, text }).ok).toBe(ok)
      expect(parseReply('memory.texts', { items: [{ ...row, text }] }).ok).toBe(ok)
      expect(parseToDocuments({ type: 'memory.upsert', id: 1, projectId: 'prog1', items: [{ id: 'm1', text, fingerprint: fp }] }).ok).toBe(ok)
    }
  })

  it('un nome di quaderno di 64 emoji passa, 65 no', () => {
    expect(parseFromMain({ ...add, notebook: bees(64) }).ok).toBe(true)
    expect(parseFromMain({ ...add, notebook: bees(65) }).ok).toBe(false)
    expect(parseFromMain({ v, type: 'memory.renameNotebook', id: 10, projectId: 'prog1', from: 'a', to: bees(64) }).ok).toBe(true)
    expect(parseReply('memory.notebooks', { items: [{ notebook: bees(65), count: 1, tests: 0 }] }).ok).toBe(false)
  })
})
