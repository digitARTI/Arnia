// Tappa 3, pacchetto F: ciò che il motore offre al processo del motore (docs/tappa-3.md, 4.4 e 4.5).
// Orologio iniettato, tempo rimasto iniziale, avviso del tempo rimasto, identificativo delle domande.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { executionOrder, runProject, type RunEvent, type RunHost } from '../src/shared/engine'
import { loadProject, type Project } from '../src/shared/project'

const example = (): Project => {
  const loaded = loadProject(JSON.parse(readFileSync(join(__dirname, '..', 'examples', 'assistente.arnia.json'), 'utf8')))
  if (!loaded.ok) throw new Error('esempio non valido')
  return loaded.project
}

function host(overrides: Partial<RunHost> = {}) {
  const events: RunEvent[] = []
  const h: RunHost = {
    askInput: async () => 'Ciao',
    chat: async () => ({ text: 'Buongiorno' }),
    emit: (event) => events.push(event),
    ...overrides,
  }
  return { h, events }
}

describe('domande con identificativo', () => {
  it('askInput e pause ricevono un identificativo deterministico', async () => {
    const asked: string[] = []
    const paused: string[] = []
    const { h } = host({
      askInput: async (_id, _q, site) => (asked.push(site ?? ''), 'Ciao'),
      pause: async (_id, _r, site) => (paused.push(site ?? ''), true),
    })
    expect(await runProject(example(), h)).toBe('done')
    expect(asked).toEqual(['domanda#1'])
    // La pausa non consuma un ordinale: con o senza passo per passo gli identificativi delle chiamate restano gli stessi.
    expect(paused).toEqual(executionOrder(example())!.map((m) => `${m.id}#pause`))
  })

  it('anche la richiesta di un’Approvazione umana porta il suo identificativo', async () => {
    const p = example()
    p.modules.splice(3, 0, { id: 'controllo', type: 'approval', name: 'Controllo', config: { message: 'Va bene?' } })
    p.connections = p.connections.filter((c) => c.to.module !== 'risposta')
    p.connections.push({ from: { module: 'modello', port: 'text' }, to: { module: 'controllo', port: 'text' } })
    p.connections.push({ from: { module: 'controllo', port: 'approved' }, to: { module: 'risposta', port: 'text' } })
    const sites: string[] = []
    const { h } = host({ review: async (_id, request) => (sites.push(request.site ?? ''), { approved: true, text: request.text }) })
    expect(await runProject(p, h)).toBe('done')
    expect(sites).toEqual(['controllo#1'])
  })
})

describe('tempo massimo con orologio e tempo rimasto', () => {
  it('usa l’orologio dell’ospite e parte dal tempo rimasto dato', async () => {
    vi.useFakeTimers()
    try {
      let clock = 0
      const left: number[] = []
      const p = example()
      const { h, events } = host({
        now: () => clock,
        budgetMs: 5_000,
        onBudget: (ms) => left.push(ms),
        chat: (_call, _delta, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('fermato')))),
        askInput: async () => {
          clock += 60_000 // la persona ci mette un minuto: non conta
          return 'Ciao'
        },
      })
      const run = runProject(p, h)
      await vi.advanceTimersByTimeAsync(4_999)
      expect(events.some((e) => e.type === 'error')).toBe(false)
      await vi.advanceTimersByTimeAsync(2)
      expect(await run).toBe('error')
      expect(events.at(-1)).toMatchObject({ type: 'error', code: 'timeout' })
      // Detto all'inizio dell'attesa della persona e alla fine di ogni modulo riuscito.
      expect(left.length).toBeGreaterThanOrEqual(2)
      expect(left.every((ms) => ms <= 5_000 && ms >= 0)).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
})
