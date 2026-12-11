// @vitest-environment node
// I messaggi del motore per il sistema (pacchetto Y): notifiche, coda, automazioni cambiate, motore fermo.
// Arrivano al principale già convalidati e vanno all'aggancio che index.ts collega all'icona e alle notifiche.
import { createRunHandlers, engineGaveUp, setEngineNotices, type RunHandlerDeps } from '../src/main/handlers/runs'
import { parseFromEngine, PROTOCOL_VERSION, type FromEngine } from '../src/shared/protocol'

const v = PROTOCOL_VERSION
const runs = createRunHandlers({} as RunHandlerDeps)
const deliver = async (raw: unknown) => {
  const parsed = parseFromEngine(raw)
  if (!parsed.ok) throw new Error(parsed.error)
  await runs.engineMessage(parsed.message as Exclude<FromEngine, { type: 'reply' }>)
}

describe('messaggi del motore per il sistema', () => {
  const got: unknown[] = []
  beforeEach(() => {
    got.length = 0
    setEngineNotices({
      notify: (n) => got.push(['notify', n]),
      pendingChanged: (n) => got.push(['pending', n]),
      automationsChanged: () => got.push(['automations']),
      gaveUp: () => got.push(['gaveUp']),
    })
  })

  it('una notifica arriva all’aggancio con i suoi campi', async () => {
    await deliver({ v, type: 'notify', kind: 'approval', automationId: 'a1', runId: 'r1', title: 'Riepilogo', body: 'x' })
    await deliver({ v, type: 'notify', kind: 'engine', title: 'Motore', body: '' })
    expect(got).toEqual([
      ['notify', { kind: 'approval', automationId: 'a1', runId: 'r1', title: 'Riepilogo', body: 'x' }],
      ['notify', { kind: 'engine', title: 'Motore', body: '' }],
    ])
  })

  it('il numero di domande in coda e le automazioni cambiate arrivano all’icona', async () => {
    await deliver({ v, type: 'pending.changed', count: 3 })
    await deliver({ v, type: 'automations.changed' })
    expect(got).toEqual([['pending', 3], ['automations']])
  })

  it('il motore che non si riavvia più', () => {
    engineGaveUp()
    expect(got).toEqual([['gaveUp']])
  })

  it('una notifica malformata non passa la convalida', () => {
    expect(parseFromEngine({ v, type: 'notify', kind: 'spam', title: 'x', body: '' }).ok).toBe(false)
    expect(parseFromEngine({ v, type: 'notify', kind: 'error', title: 'x'.repeat(201), body: '' }).ok).toBe(false)
    expect(parseFromEngine({ v, type: 'pending.changed', count: -1 }).ok).toBe(false)
  })
})
