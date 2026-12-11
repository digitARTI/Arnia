// L'innesco a orario nel motore (docs/tappa-3.md, 5.1) con un orologio finto: catena di timer, sospensione,
// recupero una volta o salto, riavvio, cambio di fuso, ora legale, nessuna doppia esecuzione.
import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { createScheduleTrigger, factory, ruleDigest, type ScheduleNote } from '../src/engine/triggers/schedule'
import { TRIGGER_FACTORIES } from '../src/engine/triggers'
import type { AutomationDef, Clock, TriggerContext, TriggerPayload } from '../src/engine/triggers/types'
import type { ScheduleRule } from '../src/shared/schedule'

const at = (iso: string) => Date.parse(iso)
const MIN = 60_000

/** Un orologio finto: il tempo va avanti solo quando lo dice la prova. Con `sleep` passa senza che i timer scattino. */
class FakeClock implements Clock {
  t: number
  private seq = 0
  timers = new Map<number, { at: number; cb: () => void }>()
  delays: number[] = []
  constructor(iso: string) {
    this.t = at(iso)
  }
  now = () => this.t
  setTimeout = (cb: () => void, ms: number) => {
    const id = ++this.seq
    this.delays.push(ms)
    this.timers.set(id, { at: this.t + ms, cb })
    return id
  }
  clearTimeout = (handle: unknown) => {
    this.timers.delete(handle as number)
  }
  /** Fa scorrere il tempo e scattare i timer nell'ordine. */
  advance(ms: number) {
    const end = this.t + ms
    for (;;) {
      const due = [...this.timers.entries()].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
      if (!due) break
      this.timers.delete(due[0])
      this.t = Math.max(this.t, due[1].at)
      due[1].cb()
    }
    this.t = end
  }
  advanceTo(iso: string) {
    this.advance(at(iso) - this.t)
  }
  /** Il computer dorme: il tempo passa e nessun timer scatta; al risveglio scattano in ritardo. */
  sleep(ms: number) {
    this.t += ms
  }
}

function automation(rule: ScheduleRule, missed: 'catch-up' | 'skip' = 'catch-up'): AutomationDef {
  return {
    id: 'a1',
    name: 'Riepilogo mattino',
    projectId: 'p1',
    snapshotHash: 'h',
    triggerKind: 'schedule',
    trigger: rule,
    missed,
    concurrency: 'queue',
    maxParallel: 1,
    enabled: true,
  }
}

interface Harness {
  ctx: TriggerContext
  fired: { payload: TriggerPayload; key: string | null; at: number }[]
  fails: { code: string; detail: string }[]
  state: { value: unknown }
}

function harness(clock: FakeClock, def: AutomationDef, state: { value: unknown } = { value: undefined }): Harness {
  const fired: Harness['fired'] = []
  const fails: Harness['fails'] = []
  const ctx: TriggerContext = {
    automation: def,
    clock,
    state: { get: () => state.value, set: (v) => (state.value = structuredClone(v)) },
    seen: () => false,
    fire: (payload, key) => fired.push({ payload, key, at: clock.now() }),
    fail: (code, detail) => fails.push({ code, detail }),
  }
  return { ctx, fired, fails, state }
}

const daily830: ScheduleRule = { repeat: 'daily', times: ['08:30'] }
const ROME = () => 'Europe/Rome'

describe('innesco a orario', () => {
  it('è registrato nel motore', () => {
    expect(TRIGGER_FACTORIES.schedule).toBe(factory)
  })

  it('parte all’ora giusta, una volta, con i suoi campi, e poi il giorno dopo', async () => {
    const clock = new FakeClock('2026-12-11T06:00:00Z')
    const h = harness(clock, automation(daily830))
    const trigger = createScheduleTrigger({ timeZone: ROME, lang: () => 'it' })
    await trigger.start(h.ctx)
    expect(trigger.nextDue()).toBe(at('2026-12-11T07:30:00Z'))
    clock.advanceTo('2026-12-11T07:29:59Z')
    expect(h.fired).toHaveLength(0)
    clock.advanceTo('2026-12-11T07:30:05Z')
    expect(h.fired).toHaveLength(1)
    expect(h.fired[0].at).toBe(at('2026-12-11T07:30:00Z'))
    expect(h.fired[0].key).toBe(`schedule:${at('2026-12-11T07:30:00Z')}`)
    expect(h.fired[0].payload).toEqual({
      fields: { quando: 'venerdì 11 dicembre alle 8:30', giorno: '2026-12-11', recuperata: 'no' },
      untrusted: false,
      // Voce 16: l'istante previsto e l'impronta della regola com'era, per chi legge la cronologia.
      due: at('2026-12-11T07:30:00Z'),
      rule: createHash('sha256').update(JSON.stringify(daily830)).digest('hex'),
    })
    expect(h.fired[0].payload.rule).toBe(ruleDigest(daily830))
    clock.advanceTo('2026-12-12T07:31:00Z')
    expect(h.fired.map((f) => f.at)).toEqual([at('2026-12-11T07:30:00Z'), at('2026-12-12T07:30:00Z')])
    await trigger.stop()
  })

  it('nessun timer dura più di 60 secondi', async () => {
    const clock = new FakeClock('2026-12-11T06:00:00Z')
    const trigger = createScheduleTrigger({ timeZone: ROME })
    await trigger.start(harness(clock, automation(daily830)).ctx)
    clock.advance(3 * 86_400_000)
    expect(Math.max(...clock.delays)).toBeLessThanOrEqual(60_000)
    expect(Math.min(...clock.delays)).toBeGreaterThanOrEqual(0)
    await trigger.stop()
  })

  it('con un ritardo fino a 2 minuti parte normalmente', async () => {
    const clock = new FakeClock('2026-12-11T07:29:00Z')
    const h = harness(clock, automation(daily830))
    const trigger = createScheduleTrigger({ timeZone: ROME })
    await trigger.start(h.ctx)
    clock.sleep(2 * MIN)
    trigger.wake()
    expect(h.fired).toHaveLength(1)
    expect(h.fired[0].payload.fields.recuperata).toBe('no')
    await trigger.stop()
  })

  it('sospensione con "recupera una volta": al risveglio parte una sola esecuzione, recuperata', async () => {
    const clock = new FakeClock('2026-12-11T06:00:00Z')
    const notes: ScheduleNote[] = []
    const h = harness(clock, automation({ repeat: 'minutes', every: 5, anchor: at('2026-12-10T23:00:00Z') }))
    const trigger = createScheduleTrigger({ timeZone: ROME, note: (_a, n) => notes.push(n) })
    await trigger.start(h.ctx)
    clock.advanceTo('2026-12-11T06:05:01Z')
    expect(h.fired).toHaveLength(1)
    clock.sleep(3 * 60 * MIN) // tre ore di sospensione: 36 occorrenze perse
    clock.advance(0) // il timer scatta in ritardo
    expect(h.fired).toHaveLength(2)
    const late = h.fired[1]
    expect(late.payload.fields.recuperata).toBe('sì')
    expect(late.payload.fields.quando).toBe('venerdì 11 dicembre alle 10:05')
    expect(late.key).toBe(`schedule:${at('2026-12-11T09:05:00Z')}`)
    expect(notes).toEqual([])
    expect(trigger.nextDue()).toBe(at('2026-12-11T09:10:00Z'))
    await trigger.stop()
  })

  it('sospensione con "salta": nessuna esecuzione e una nota del salto', async () => {
    const clock = new FakeClock('2026-12-11T06:00:00Z')
    const notes: ScheduleNote[] = []
    const h = harness(clock, automation(daily830, 'skip'))
    const trigger = createScheduleTrigger({ timeZone: ROME, lang: () => 'it', note: (_a, n) => notes.push(n) })
    await trigger.start(h.ctx)
    clock.sleep(4 * 60 * MIN)
    trigger.wake()
    expect(h.fired).toHaveLength(0)
    expect(notes).toEqual([
      {
        kind: 'skipped',
        due: at('2026-12-11T07:30:00Z'),
        count: 1,
        text: 'Saltata alle 8:30: computer spento o in sospensione.',
      },
    ])
    expect(trigger.nextDue()).toBe(at('2026-12-12T07:30:00Z'))
    await trigger.stop()
  })

  it('il risveglio due volte nello stesso istante non fa due esecuzioni', async () => {
    const clock = new FakeClock('2026-12-11T06:00:00Z')
    const h = harness(clock, automation(daily830))
    const trigger = createScheduleTrigger({ timeZone: ROME })
    await trigger.start(h.ctx)
    clock.sleep(3 * 60 * MIN)
    trigger.wake()
    trigger.wake()
    clock.advance(0)
    expect(h.fired).toHaveLength(1)
    await trigger.stop()
  })

  it('Arnia spenta per due giorni: all’avvio recupera una volta', async () => {
    const clock = new FakeClock('2026-12-11T06:00:00Z')
    const state = { value: undefined as unknown }
    const first = createScheduleTrigger({ timeZone: ROME })
    await first.start(harness(clock, automation(daily830), state).ctx)
    await first.stop()
    clock.sleep(2 * 86_400_000)
    const h = harness(clock, automation(daily830), state)
    const second = createScheduleTrigger({ timeZone: ROME })
    await second.start(h.ctx)
    expect(h.fired).toHaveLength(1)
    expect(h.fired[0].payload.fields).toMatchObject({ giorno: '2026-12-12', recuperata: 'sì' })
    expect(second.nextDue()).toBe(at('2026-12-13T07:30:00Z'))
    await second.stop()
  })

  it('Arnia spenta con "salta": all’avvio annota il salto con il numero delle occorrenze', async () => {
    const clock = new FakeClock('2026-12-11T06:00:00Z')
    const state = { value: undefined as unknown }
    await createScheduleTrigger({ timeZone: ROME }).start(harness(clock, automation(daily830, 'skip'), state).ctx)
    clock.sleep(2 * 86_400_000)
    const notes: ScheduleNote[] = []
    const h = harness(clock, automation(daily830, 'skip'), state)
    const trigger = createScheduleTrigger({ timeZone: ROME, lang: () => 'en', note: (_a, n) => notes.push(n) })
    await trigger.start(h.ctx)
    expect(h.fired).toHaveLength(0)
    expect(notes).toEqual([{ kind: 'skipped', due: at('2026-12-11T07:30:00Z'), count: 2, text: 'Skipped at 8:30 and 1 more time: computer off or asleep.' }])
    await trigger.stop()
  })

  it('riavvio senza occorrenze perse: nessuna esecuzione, stessa scadenza', async () => {
    const clock = new FakeClock('2026-12-11T06:00:00Z')
    const state = { value: undefined as unknown }
    await createScheduleTrigger({ timeZone: ROME }).start(harness(clock, automation(daily830), state).ctx)
    clock.sleep(30 * MIN)
    const h = harness(clock, automation(daily830), state)
    const trigger = createScheduleTrigger({ timeZone: ROME })
    await trigger.start(h.ctx)
    expect(h.fired).toHaveLength(0)
    expect(trigger.nextDue()).toBe(at('2026-12-11T07:30:00Z'))
    await trigger.stop()
  })

  it('una regola cambiata riparte da adesso, senza recuperi', async () => {
    const clock = new FakeClock('2026-12-11T06:00:00Z')
    const state = { value: undefined as unknown }
    await createScheduleTrigger({ timeZone: ROME }).start(harness(clock, automation(daily830), state).ctx)
    clock.sleep(2 * 86_400_000)
    const other: ScheduleRule = { repeat: 'daily', times: ['18:00'] }
    const h = harness(clock, automation(other), state)
    const trigger = createScheduleTrigger({ timeZone: ROME })
    await trigger.start(h.ctx)
    expect(h.fired).toHaveLength(0)
    expect(trigger.nextDue()).toBe(at('2026-12-13T17:00:00Z'))
    await trigger.stop()
  })

  it('arresto tra l’esecuzione e il salvataggio: al riavvio la stessa chiave, quindi nessun doppione', async () => {
    const clock = new FakeClock('2026-12-11T07:29:30Z')
    const state = { value: undefined as unknown }
    const h1 = harness(clock, automation(daily830), state)
    const trigger = createScheduleTrigger({ timeZone: ROME })
    await trigger.start(h1.ctx)
    const saved = structuredClone(state.value)
    clock.advance(MIN)
    expect(h1.fired).toHaveLength(1)
    await trigger.stop()
    state.value = saved // lo stato dopo l'esecuzione non è arrivato in archivio
    const h2 = harness(clock, automation(daily830), state)
    const again = createScheduleTrigger({ timeZone: ROME })
    await again.start(h2.ctx)
    expect(h2.fired.map((f) => f.key)).toEqual([h1.fired[0].key])
    await again.stop()
  })

  it('cambio di fuso: ricalcola la prossima esecuzione e lo annota', async () => {
    const clock = new FakeClock('2026-12-11T06:00:00Z')
    let zone = 'Europe/Rome'
    const notes: ScheduleNote[] = []
    const h = harness(clock, automation(daily830))
    const trigger = createScheduleTrigger({ timeZone: () => zone, lang: () => 'it', note: (_a, n) => notes.push(n) })
    await trigger.start(h.ctx)
    zone = 'America/New_York'
    clock.advance(31_000)
    expect(notes).toEqual([{ kind: 'zone', from: 'Europe/Rome', to: 'America/New_York', text: 'Fuso orario cambiato da Europe/Rome a America/New_York: orari ricalcolati.' }])
    expect(trigger.nextDue()).toBe(at('2026-12-11T13:30:00Z'))
    clock.advanceTo('2026-12-11T13:31:00Z')
    expect(h.fired).toHaveLength(1)
    await trigger.stop()
  })

  it('ora legale a Roma: alle 8:00 sull’orologio prima e dopo il cambio', async () => {
    const clock = new FakeClock('2027-03-26T12:00:00Z')
    const h = harness(clock, automation({ repeat: 'daily', times: ['08:00'] }))
    const trigger = createScheduleTrigger({ timeZone: ROME, lang: () => 'it' })
    await trigger.start(h.ctx)
    clock.advanceTo('2027-03-29T12:00:00Z')
    expect(h.fired.map((f) => new Date(f.at).toISOString())).toEqual([
      '2027-03-27T07:00:00.000Z',
      '2027-03-28T06:00:00.000Z',
      '2027-03-29T06:00:00.000Z',
    ])
    expect(h.fired[1].payload.fields.quando).toBe('domenica 28 marzo alle 8:00')
    await trigger.stop()
  })

  it('ora legale a New York in autunno: le 1:30 una volta sola', async () => {
    const clock = new FakeClock('2027-11-06T12:00:00Z')
    const h = harness(clock, automation({ repeat: 'daily', times: ['01:30'] }))
    const trigger = createScheduleTrigger({ timeZone: () => 'America/New_York' })
    await trigger.start(h.ctx)
    clock.advanceTo('2027-11-08T12:00:00Z')
    expect(h.fired.map((f) => new Date(f.at).toISOString())).toEqual(['2027-11-07T05:30:00.000Z', '2027-11-08T06:30:00.000Z'])
    await trigger.stop()
  })

  it('fine mese: il 31 a febbraio parte l’ultimo giorno', async () => {
    const clock = new FakeClock('2027-02-27T12:00:00Z')
    const h = harness(clock, automation({ repeat: 'monthly', day: 31, time: '09:00' }))
    const trigger = createScheduleTrigger({ timeZone: ROME })
    await trigger.start(h.ctx)
    clock.advanceTo('2027-03-01T12:00:00Z')
    expect(h.fired.map((f) => f.payload.fields.giorno)).toEqual(['2027-02-28'])
    await trigger.stop()
  })

  it('una regola non valida mette l’automazione in errore', async () => {
    const clock = new FakeClock('2026-12-11T06:00:00Z')
    const def = { ...automation(daily830), trigger: { repeat: 'cron', expr: '* * * * *' } }
    const h = harness(clock, def)
    const trigger = createScheduleTrigger({ timeZone: ROME })
    await trigger.start(h.ctx)
    expect(h.fails.map((f) => f.code)).toEqual(['schedule-invalid'])
    expect(clock.timers.size).toBe(0)
  })

  it('un errore del distributore non ferma la catena', async () => {
    const clock = new FakeClock('2026-12-11T07:29:30Z')
    const h = harness(clock, automation(daily830))
    let calls = 0
    h.ctx.fire = () => {
      calls++
      throw new Error('archivio occupato')
    }
    const trigger = createScheduleTrigger({ timeZone: ROME })
    await trigger.start(h.ctx)
    clock.advance(MIN)
    expect(h.fails).toEqual([{ code: 'schedule-fire', detail: 'archivio occupato' }])
    clock.advanceTo('2026-12-12T07:31:00Z')
    expect(calls).toBe(2)
    await trigger.stop()
  })

  it('dopo stop non resta nessun timer e non parte più niente', async () => {
    const clock = new FakeClock('2026-12-11T06:00:00Z')
    const h = harness(clock, automation(daily830))
    const trigger = createScheduleTrigger({ timeZone: ROME })
    await trigger.start(h.ctx)
    await trigger.stop()
    expect(clock.timers.size).toBe(0)
    trigger.wake()
    clock.advance(86_400_000)
    expect(h.fired).toHaveLength(0)
  })
})
