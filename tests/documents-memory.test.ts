// @vitest-environment node
// I vettori dei ricordi nel processo dei Documenti: archivio a parte, embedder finto.
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Embedder } from '../src/documents/embedder'
import { createDocumentsService, type DocumentsService } from '../src/documents/service'
import type { FromDocuments } from '../src/shared/documents-protocol'
import { cartellaTemporanea } from './fixtures/cartelle'

/** Tre «significati»: gatti, auto, cibo. Il testo punta verso la parola chiave che contiene. */
/** Gli id di una risposta a memory.nearest, nell'ordine dato. */
const idsOf = (reply: unknown): string[] => (reply as { body: { items: { id: string }[] } }).body.items.map((i) => i.id)
const TOPICS = ['gatto', 'auto', 'pizza']
const vec = (text: string) => {
  const v = new Float32Array(3)
  TOPICS.forEach((t, i) => {
    if (text.includes(t)) v[i] = 1
  })
  if (v.every((x) => x === 0)) v[0] = 0.01
  return v
}

function fakeEmbedder(modelId = 'finto-a', seen: string[] = []): Embedder {
  return {
    model: { id: modelId, dims: 3 },
    async passages(texts) {
      seen.push(...texts)
      return texts.map(vec)
    },
    async query(text) {
      seen.push(text)
      return vec(text)
    },
  }
}

const fp = (n: number) => String(n).padStart(64, '0')

const services: DocumentsService[] = []
afterEach(async () => {
  for (const service of services.splice(0)) await service.close()
})

async function setup(opts: { userData?: string; embedder?: Embedder | null; loadVec?: () => { ok: boolean; error?: string } } = {}) {
  const userData = opts.userData ?? cartellaTemporanea('arnia-memoria-vettori-')
  const sent: FromDocuments[] = []
  let nextId = 1
  const service = createDocumentsService({
    send: (m) => void sent.push(m),
    createEmbedder: async () => {
      if (opts.embedder === null) throw new Error('modello assente')
      return opts.embedder ?? fakeEmbedder()
    },
    model: { id: 'finto-a', dims: 3 },
    loadVec: opts.loadVec,
  })
  services.push(service)
  const request = async (type: string, body: Record<string, unknown> = {}) => {
    const id = nextId++
    await service.handle({ type, id, ...body })
    const reply = sent.find((m) => m.type === 'reply' && m.re === id)
    if (!reply || reply.type !== 'reply') throw new Error(`nessuna risposta a ${type}`)
    return reply
  }
  await request('hello', { userData, resources: join(userData, 'risorse'), lang: 'it' })
  return { service, request, userData }
}

const items = [
  { id: 'a', text: 'il gatto dorme', fingerprint: fp(1) },
  { id: 'b', text: 'la macchina è un auto veloce', fingerprint: fp(2) },
  { id: 'c', text: 'una pizza margherita', fingerprint: fp(3) },
]

describe('i vettori dei ricordi', () => {
  it('upsert e nearest per significato', async () => {
    const seen: string[] = []
    const { request } = await setup({ embedder: fakeEmbedder('finto-a', seen) })
    expect((await request('memory.upsert', { projectId: 'p1', items })).ok).toBe(true)
    const reply = await request('memory.nearest', { projectId: 'p1', question: 'dov\'è la pizza?', limit: 2, candidates: null })
    expect(reply).toMatchObject({ ok: true, body: { items: [{ id: 'c', fingerprint: fp(3) }, expect.anything()], vectors: 'sqlite-vec' } })
    // I testi vanno all'embedder così come sono: i prefissi passage/query li mette lui.
    expect(seen).toContain('il gatto dorme')
    expect(seen).toContain("dov'è la pizza?")
  })

  it('nearest rispetta i candidati', async () => {
    const { request } = await setup()
    await request('memory.upsert', { projectId: 'p1', items })
    const reply = await request('memory.nearest', { projectId: 'p1', question: 'pizza', limit: 5, candidates: ['a', 'b'] })
    expect(idsOf(reply).sort()).toEqual(['a', 'b'])
    const none = await request('memory.nearest', { projectId: 'p1', question: 'pizza', limit: 5, candidates: [] })
    expect(idsOf(none)).toEqual([])
  })

  it('drop chiude l\'archivio del progetto: il file si può togliere e un nuovo uso lo ricrea vuoto', async () => {
    const { request, userData } = await setup()
    await request('memory.upsert', { projectId: 'p1', items })
    expect((await request('memory.drop', { projectId: 'p1' })).ok).toBe(true)
    rmSync(join(userData, 'memoria-vettori', 'p1.sqlite'), { force: true })
    // Un progetto mai aperto non è un errore.
    expect((await request('memory.drop', { projectId: 'mai-aperto' })).ok).toBe(true)
    const near = await request('memory.nearest', { projectId: 'p1', question: 'pizza', limit: 5, candidates: null })
    expect(idsOf(near)).toEqual([])
  })

  it('delete toglie i vettori', async () => {
    const { request } = await setup()
    await request('memory.upsert', { projectId: 'p1', items })
    await request('memory.delete', { projectId: 'p1', ids: ['c'] })
    const reply = await request('memory.nearest', { projectId: 'p1', question: 'pizza', limit: 5, candidates: null })
    expect(idsOf(reply)).not.toContain('c')
  })

  it('allinea i vettori mancanti e toglie quelli in più', async () => {
    const { request } = await setup()
    await request('memory.upsert', { projectId: 'p1', items })
    const reply = await request('memory.sync', {
      projectId: 'p1', start: true, end: true,
      // a uguale, b con un'altra impronta, d nuovo, c sparito
      items: [
        { id: 'a', fingerprint: fp(1) },
        { id: 'b', fingerprint: fp(9) },
        { id: 'd', fingerprint: fp(4) },
      ],
    })
    expect((reply as { body: { missing: string[] } }).body.missing.sort()).toEqual(['b', 'd'])
    const near = await request('memory.nearest', { projectId: 'p1', question: 'pizza', limit: 5, candidates: null })
    expect(idsOf(near)).not.toContain('c')
  })

  it('cambio di modello rifà tutto', async () => {
    const userData = cartellaTemporanea('arnia-memoria-vettori-')
    const first = await setup({ userData, embedder: fakeEmbedder('finto-a') })
    await first.request('memory.upsert', { projectId: 'p1', items })
    await first.service.close()
    const second = await setup({ userData, embedder: fakeEmbedder('finto-b') })
    const sync = await second.request('memory.sync', { projectId: 'p1', start: true, end: true, items: items.map(({ id, fingerprint }) => ({ id, fingerprint })) })
    expect((sync as { body: { missing: string[] } }).body.missing.sort()).toEqual(['a', 'b', 'c'])
    // I vettori del modello vecchio non rispondono più.
    const near = await second.request('memory.nearest', { projectId: 'p1', question: 'pizza', limit: 5, candidates: null })
    expect(idsOf(near)).toEqual([])
  })

  it('senza embedder risponde assenti', async () => {
    const { request } = await setup({ embedder: null })
    const near = await request('memory.nearest', { projectId: 'p1', question: 'pizza', limit: 5, candidates: null })
    expect(near).toMatchObject({ ok: true, body: { items: [], vectors: 'assenti' } })
    expect((await request('memory.upsert', { projectId: 'p1', items })).ok).toBe(false)
  })

  it("l'archivio sta fuori da documenti/", async () => {
    const { request, userData } = await setup()
    await request('memory.upsert', { projectId: 'p1', items })
    expect(existsSync(join(userData, 'memoria-vettori', 'p1.sqlite'))).toBe(true)
    expect(existsSync(join(userData, 'documenti'))).toBe(false)
    expect(readdirSync(userData)).toContain('memoria-vettori')
  })

  it('sync a blocchi: i vettori in più spariscono solo alla fine', async () => {
    const { request } = await setup()
    await request('memory.upsert', { projectId: 'p1', items })
    const first = await request('memory.sync', { projectId: 'p1', start: true, end: false, items: [{ id: 'a', fingerprint: fp(1) }] })
    expect((first as { body: { missing: string[] } }).body.missing).toEqual([])
    const near = async () =>
      idsOf(await request('memory.nearest', { projectId: 'p1', question: 'x', limit: 10, candidates: null })).sort()
    expect(await near()).toEqual(['a', 'b', 'c'])
    const last = await request('memory.sync', { projectId: 'p1', start: false, end: true, items: [{ id: 'b', fingerprint: fp(2) }, { id: 'n', fingerprint: fp(5) }] })
    expect((last as { body: { missing: string[] } }).body.missing).toEqual(['n'])
    // a (primo blocco) e b restano, c (mai visto) se ne va.
    expect(await near()).toEqual(['a', 'b'])
  })

  it('un blocco senza inizio è un errore', async () => {
    const { request } = await setup()
    const reply = await request('memory.sync', { projectId: 'p1', start: false, end: true, items: [] })
    expect(reply).toMatchObject({ ok: false, code: 'sync-not-started' })
  })

  it('senza sqlite-vec ripiega sulla memoria e risponde uguale', async () => {
    const { request } = await setup({ loadVec: () => ({ ok: false, error: 'no' }) })
    await request('memory.upsert', { projectId: 'p1', items })
    const reply = await request('memory.nearest', { projectId: 'p1', question: 'pizza', limit: 1, candidates: null })
    expect(reply).toMatchObject({ ok: true, body: { items: [{ id: 'c', fingerprint: fp(3) }], vectors: 'memoria' } })
    const some = await request('memory.nearest', { projectId: 'p1', question: 'pizza', limit: 5, candidates: ['a'] })
    expect(some).toMatchObject({ body: { items: [{ id: 'a', fingerprint: fp(1) }] } })
  })

  it("un ricordo scritto durante l'allineamento non viene tolto alla fine", async () => {
    const { request } = await setup()
    await request('memory.upsert', { projectId: 'p1', items })
    await request('memory.sync', { projectId: 'p1', start: true, end: false, items: [{ id: 'a', fingerprint: fp(1) }] })
    await request('memory.upsert', { projectId: 'p1', items: [{ id: 'n', text: 'un gatto nuovo', fingerprint: fp(7) }] })
    await request('memory.delete', { projectId: 'p1', ids: ['b'] })
    await request('memory.sync', { projectId: 'p1', start: false, end: true, items: [{ id: 'a', fingerprint: fp(1) }] })
    const near = await request('memory.nearest', { projectId: 'p1', question: 'x', limit: 10, candidates: null })
    expect(idsOf(near).sort()).toEqual(['a', 'n'])
  })

  it('rifare un ricordo non lo duplica, e alla fine i vettori di un altro modello se ne vanno', async () => {
    const userData = cartellaTemporanea('arnia-memoria-vettori-')
    const old = await setup({ userData, embedder: fakeEmbedder('finto-a') })
    await old.request('memory.upsert', { projectId: 'p1', items })
    await old.request('memory.upsert', { projectId: 'p1', items: [{ id: 'a', text: 'ancora il gatto', fingerprint: fp(8) }] })
    const once = await old.request('memory.nearest', { projectId: 'p1', question: 'gatto', limit: 10, candidates: null })
    expect(idsOf(once).filter((id) => id === 'a')).toHaveLength(1)
    expect(idsOf(once)).toHaveLength(3)
    await old.service.close()
    const next = await setup({ userData, embedder: fakeEmbedder('finto-b') })
    await next.request('memory.upsert', { projectId: 'p1', items: [items[0]] })
    await next.request('memory.sync', { projectId: 'p1', start: true, end: true, items: items.map(({ id, fingerprint }) => ({ id, fingerprint })) })
    // b e c erano del modello vecchio: tolti, non solo ignorati.
    const sync = await next.request('memory.sync', { projectId: 'p1', start: true, end: true, items: items.map(({ id, fingerprint }) => ({ id, fingerprint })) })
    expect((sync as { body: { missing: string[] } }).body.missing.sort()).toEqual(['b', 'c'])
  })
})
