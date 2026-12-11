// @vitest-environment node
// Il fuso orario del sistema riletto a processo acceso (docs/tappa-3-rifiniture-motore.md, voce 4).
import { execFileSync } from 'node:child_process'
import { intlZone, systemZone, validZone, watchZone } from '../src/main/timezone'

/** Il fuso del sistema come lo vede un processo appena partito, senza TZ. */
function freshZone(): string {
  const env = { ...process.env }
  delete env.TZ
  return execFileSync(process.execPath, ['-p', 'Intl.DateTimeFormat().resolvedOptions().timeZone'], { env, encoding: 'utf8' }).trim()
}

describe('il fuso del sistema a processo acceso', () => {
  const before = process.env.TZ
  afterEach(() => {
    if (before === undefined) delete process.env.TZ
    else process.env.TZ = before
  })

  it('assegnare TZ cambia il fuso del processo, e systemZone rilegge quello vero del sistema', () => {
    const system = freshZone()
    const other = system === 'Asia/Tokyo' ? 'America/New_York' : 'Asia/Tokyo'
    // Il processo "tiene" un fuso diverso da quello del sistema, come dopo un viaggio.
    process.env.TZ = other
    expect(intlZone()).toBe(other)
    expect(systemZone(process.env, undefined)).toBe(system)
    expect(intlZone()).toBe(system)
    expect(process.env.TZ).toBeUndefined()
  })

  it('con un TZ dato all’avvio (prove, sviluppo) resta quello', () => {
    process.env.TZ = 'Asia/Tokyo'
    expect(systemZone(process.env, 'Asia/Tokyo')).toBe('Asia/Tokyo')
    expect(process.env.TZ).toBe('Asia/Tokyo')
  })

  it('validZone accetta solo i fusi che Intl conosce', () => {
    expect(validZone('Europe/Rome')).toBe(true)
    expect(validZone('Marte/Base')).toBe(false)
    expect(validZone('')).toBe(false)
  })

  it('watchZone dice solo i cambiamenti, al controllo periodico o chiesto', () => {
    let zone = 'Europe/Rome'
    const changed: string[] = []
    let tick: (() => void) | null = null
    const watch = watchZone({ read: () => zone, changed: (z) => changed.push(z), setInterval: (cb) => ((tick = cb), {}) })
    tick!()
    expect(changed).toEqual([])
    zone = 'Asia/Tokyo'
    watch.check()
    tick!()
    expect(changed).toEqual(['Asia/Tokyo'])
    expect(watch.current()).toBe('Asia/Tokyo')
    zone = 'Marte/Base'
    tick!()
    expect(changed).toEqual(['Asia/Tokyo'])
  })
})
