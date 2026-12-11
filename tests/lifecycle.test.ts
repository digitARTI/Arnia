// @vitest-environment node
// La vita dell'app (docs/tappa-3.md, 6.2–6.3): finestra chiusa, uscita, seconda istanza, avvio all'accesso.
import { createLifecycle, readAutomations, type AutomationsState, type LifecycleDeps } from '../src/main/lifecycle'

function setup(over: Partial<{ keep: boolean; automations: AutomationsState; running: number; confirm: boolean; windowsClose: boolean }> = {}) {
  const log: string[] = []
  const state = { keep: true, automations: { active: 0, paused: false }, running: 0, confirm: true, windowsClose: true, ...over }
  const seen = new Set<string>()
  const deps: LifecycleDeps = {
    app: { quit: () => log.push('quit') },
    keepRunning: () => state.keep,
    automations: () => state.automations,
    running: () => state.running,
    confirmQuit: async (n) => {
      log.push(`confirm ${n}`)
      return state.confirm
    },
    closeWindows: async () => {
      log.push('close windows')
      return state.windowsClose
    },
    stopEngine: async (reason) => void log.push(`engine ${reason}`),
    showWindow: () => log.push('show'),
    closedNotice: () => log.push('notice'),
    memory: { has: (k) => seen.has(k), add: (k) => void seen.add(k) },
  }
  const life = createLifecycle(deps)
  const event = () => {
    const e = { prevented: false, preventDefault: () => (e.prevented = true) }
    return e
  }
  return { life, log, state, event }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('finestra chiusa', () => {
  it('senza automazioni attive Arnia esce, come prima', () => {
    const { life, log } = setup()
    life.windowAllClosed()
    expect(log).toEqual(['quit'])
  })

  it('con automazioni attive e l’impostazione accesa resta viva, e la prima volta dice dove trovarla', () => {
    const { life, log } = setup({ automations: { active: 2, paused: false } })
    life.windowAllClosed()
    life.windowAllClosed()
    expect(log).toEqual(['notice'])
  })

  it('anche con le automazioni in pausa resta viva: si riprendono dal menu dell’icona', () => {
    const { life, log } = setup({ automations: { active: 1, paused: true } })
    life.windowAllClosed()
    expect(log).toEqual(['notice'])
  })

  it('con l’impostazione spenta esce anche con automazioni attive', () => {
    const { life, log } = setup({ keep: false, automations: { active: 3, paused: false } })
    life.windowAllClosed()
    expect(log).toEqual(['quit'])
  })
})

describe('uscita', () => {
  it('senza esecuzioni: chiude le finestre, ferma il motore, poi esce davvero', async () => {
    const { life, log, event } = setup()
    const first = event()
    life.beforeQuit(first)
    expect(first.prevented).toBe(true)
    await settle()
    expect(log).toEqual(['close windows', 'engine quit', 'quit'])
    // La seconda uscita, quella di Arnia stessa, passa.
    const second = event()
    life.beforeQuit(second)
    expect(second.prevented).toBe(false)
  })

  it('con esecuzioni in corso chiede; "Annulla" lascia tutto com’era', async () => {
    const { life, log, event, state } = setup({ running: 2, confirm: false })
    life.beforeQuit(event())
    await settle()
    expect(log).toEqual(['confirm 2'])
    expect(life.quitting).toBe(false)
    // Ci si ripensa: "Ferma ed esci".
    state.confirm = true
    life.beforeQuit(event())
    await settle()
    expect(log).toEqual(['confirm 2', 'confirm 2', 'close windows', 'engine quit', 'quit'])
  })

  it('una finestra con modifiche non salvate tenuta aperta annulla l’uscita, e il motore resta acceso', async () => {
    const { life, log, event } = setup({ windowsClose: false })
    life.beforeQuit(event())
    await settle()
    expect(log).toEqual(['close windows'])
    expect(life.quitting).toBe(false)
  })

  it('mentre si chiude, altre richieste di uscita e la finestra chiusa non fanno nulla', async () => {
    const { life, log, event } = setup({ running: 1 })
    life.beforeQuit(event())
    const again = event()
    life.beforeQuit(again)
    expect(again.prevented).toBe(true)
    life.windowAllClosed()
    await settle()
    expect(log).toEqual(['confirm 1', 'close windows', 'engine quit', 'quit'])
  })

  it('lo spegnimento del computer chiude subito, senza domande', async () => {
    const { life, log, event } = setup({ running: 3 })
    life.systemShutdown()
    await settle()
    expect(log).toEqual(['engine shutdown', 'quit'])
    // L'uscita che segue passa.
    const e = event()
    life.beforeQuit(e)
    expect(e.prevented).toBe(false)
  })

  it('lo spegnimento durante la domanda non aspetta la risposta', async () => {
    const { life, log, event } = setup({ running: 1 })
    life.beforeQuit(event())
    life.systemShutdown()
    await settle()
    expect(log.slice(0, 3)).toEqual(['confirm 1', 'engine shutdown', 'quit'])
  })
})

describe('seconda istanza e avvio all’accesso', () => {
  it('una seconda apertura mostra la finestra; mentre Arnia esce no', async () => {
    const { life, log, event } = setup()
    life.secondInstance()
    expect(log).toEqual(['show'])
    life.beforeQuit(event())
    life.secondInstance()
    await settle()
    expect(log).toEqual(['show', 'close windows', 'engine quit', 'quit'])
  })

  it('partita all’accesso senza automazioni attive, termina da sola', () => {
    const { life, log } = setup()
    life.backgroundChecked()
    expect(log).toEqual(['quit'])
  })

  it('partita all’accesso con automazioni attive, resta', () => {
    const { life, log } = setup({ automations: { active: 1, paused: false } })
    life.backgroundChecked()
    expect(log).toEqual([])
  })
})

describe('risposta del motore alle automazioni', () => {
  const known = { active: 0, paused: false }
  it('conta le automazioni accese', () => {
    expect(readAutomations({ items: [{ id: 'a' }, { id: 'b', enabled: true }, { id: 'c', enabled: false }] }, known)).toEqual({ active: 2, paused: false })
  })
  it('legge la pausa quando c’è, altrimenti tiene quella nota', () => {
    expect(readAutomations({ items: [], paused: true }, known)).toEqual({ active: 0, paused: true })
    expect(readAutomations({ items: [] }, { active: 4, paused: true })).toEqual({ active: 0, paused: true })
  })
  it('una risposta strana vale zero automazioni', () => {
    for (const reply of [null, 'x', { ok: false, code: 'not-implemented' }, { items: 'no' }, { items: [null, 3] }]) {
      expect(readAutomations(reply, known)).toEqual({ active: 0, paused: false })
    }
  })
})
