// @vitest-environment node
// Voce 13 e 17 delle rifiniture del motore: l'orologio spostabile del motore (solo in sviluppo) e gli argomenti
// con cui il principale avvia il motore.
import { MANUAL_CLOCK_ARG as ENGINE_SIDE, OffsetClock } from '../src/engine/dev-clock'
import { ENGINE_EXEC_ARGV, engineArgs, MANUAL_CLOCK_ARG } from '../src/main/engine-args'
import { parseFromMain, PROTOCOL_VERSION as v } from '../src/shared/protocol'

describe('orologio spostabile', () => {
  it('segue l’ora vera più uno scarto; portato avanti fa scattare in ordine ciò che è scaduto', () => {
    let real = 1_000
    const clock = new OffsetClock(() => real)
    const fired: string[] = []
    clock.setTimeout(() => fired.push('b'), 60_000)
    clock.setTimeout(() => {
      fired.push('a')
      // Un'attesa nuova già scaduta scatta nello stesso giro.
      clock.setTimeout(() => fired.push('a2'), 0)
    }, 30_000)
    const late = clock.setTimeout(() => fired.push('dopo'), 3_600_000)
    expect(clock.now()).toBe(1_000)
    clock.advanceTo(61_000)
    expect(fired).toEqual(['a', 'a2', 'b'])
    expect(clock.now()).toBe(61_000)
    // Mai indietro.
    clock.advanceTo(5)
    expect(clock.now()).toBe(61_000)
    real = 2_000
    expect(clock.now()).toBe(62_000)
    clock.clearTimeout(late)
    clock.advanceTo(10_000_000)
    expect(fired).toEqual(['a', 'a2', 'b'])
  })

  it('le attese non spostate scattano da sole, con il tempo vero', async () => {
    const clock = new OffsetClock()
    const done = new Promise<number>((resolve) => clock.setTimeout(() => resolve(clock.now()), 20))
    const start = clock.now()
    expect((await done) - start).toBeGreaterThanOrEqual(15)
  })

  it('il messaggio dev.clock è nel protocollo, senza risposta', () => {
    expect(parseFromMain({ v, type: 'dev.clock', to: 1_800_000_000_000 }).ok).toBe(true)
    expect(parseFromMain({ v, type: 'dev.clock', to: -1 }).ok).toBe(false)
  })
})

describe('argomenti del motore', () => {
  it('sempre --title=arnia-motore per l’eseguibile; l’orologio spostabile solo se chiesto (in sviluppo)', () => {
    expect(ENGINE_EXEC_ARGV).toEqual(['--title=arnia-motore'])
    expect(engineArgs(false, 4242)).toEqual(['--arnia-principale=4242'])
    expect(engineArgs(true, 4242)).toEqual(['--arnia-principale=4242', MANUAL_CLOCK_ARG])
    expect(engineArgs(false)).toEqual([`--arnia-principale=${process.pid}`])
    expect(MANUAL_CLOCK_ARG).toBe(ENGINE_SIDE)
  })
})
