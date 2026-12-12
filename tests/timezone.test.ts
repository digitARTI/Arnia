// @vitest-environment node
// Il fuso orario del sistema riletto a processo acceso (docs/tappa-3-rifiniture-motore.md, voce 4).
import { execFileSync } from 'node:child_process'
import { intlZone, systemZone, validZone, watchZone, windowsZoneReader, type RunFile } from '../src/main/timezone'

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

  // Su Windows togliere TZ porta a UTC: lì vale windowsZoneReader (sotto).
  it.skipIf(process.platform === 'win32')('assegnare TZ cambia il fuso del processo, e systemZone rilegge quello vero del sistema', () => {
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

  it('watchZone con una lettura che arriva dopo (Windows): fuso di partenza, prima lettura subito, poi i cambiamenti', async () => {
    let zone = 'Europe/Rome'
    let reads = 0
    const changed: string[] = []
    let tick: (() => void) | null = null
    const watch = watchZone({
      read: async () => (reads++, zone),
      initial: 'Europe/Rome',
      changed: (z) => changed.push(z),
      setInterval: (cb) => ((tick = cb), {}),
    })
    expect(reads).toBe(1)
    zone = 'Asia/Tokyo'
    tick!()
    await Promise.resolve()
    await Promise.resolve()
    expect(changed).toEqual(['Asia/Tokyo'])
    expect(watch.current()).toBe('Asia/Tokyo')
    const failing = watchZone({ read: () => Promise.reject(new Error('no')), initial: 'Europe/Rome', changed: (z) => changed.push(z), setInterval: () => ({}) })
    failing.check()
    await Promise.resolve()
    expect(failing.current()).toBe('Europe/Rome')
  })
})

describe('il fuso del sistema su Windows (windowsZoneReader)', () => {
  function fake(ids: string[], zone = 'Asia/Tokyo') {
    const calls: { file: string; args: string[]; env?: NodeJS.ProcessEnv }[] = []
    const run: RunFile = async (file, args, env) => {
      calls.push({ file, args, env })
      return file.endsWith('tzutil.exe') ? `${ids.shift() ?? 'fine'}\r\n` : zone
    }
    return { run, calls }
  }

  it('tzutil a ogni lettura; un processo nuovo senza TZ solo quando il fuso di Windows cambia', async () => {
    const { run, calls } = fake(['W. Europe Standard Time', 'W. Europe Standard Time', 'Tokyo Standard Time'])
    const env: NodeJS.ProcessEnv = { SystemRoot: 'C:\\Windows', TZ: 'Europe/Rome' }
    const read = windowsZoneReader({ run, env, execPath: 'arnia.exe', start: 'Europe/Rome', fixed: undefined })
    expect(await read()).toBe('Europe/Rome')
    expect(await read()).toBe('Europe/Rome')
    expect(calls.map((c) => c.file)).toEqual(['C:\\Windows\\System32\\tzutil.exe', 'C:\\Windows\\System32\\tzutil.exe'])
    expect(await read()).toBe('Asia/Tokyo')
    const child = calls[3]
    expect(child.file).toBe('arnia.exe')
    expect(child.env?.ELECTRON_RUN_AS_NODE).toBe('1')
    expect(child.env && 'TZ' in child.env).toBe(false)
    expect(env.TZ).toBe('Asia/Tokyo')
  })

  it('una lettura non valida non cambia niente e si riprova al controllo dopo', async () => {
    const { run } = fake(['A', 'B', 'B'], 'Marte/Base')
    const env: NodeJS.ProcessEnv = { SystemRoot: 'C:\\Windows' }
    const read = windowsZoneReader({ run, env, execPath: 'arnia.exe', start: 'Europe/Rome', fixed: undefined })
    expect(await read()).toBe('Europe/Rome')
    await expect(read()).rejects.toThrow()
    expect(env.TZ).toBeUndefined()
    await expect(read()).rejects.toThrow()
  })

  it('con un TZ dato all’avvio non legge niente', async () => {
    const { run, calls } = fake(['A'])
    const read = windowsZoneReader({ run, env: {}, fixed: 'Asia/Tokyo' })
    expect(await read()).toBe(intlZone())
    expect(calls).toEqual([])
  })

  it.runIf(process.platform === 'win32')('sul Windows vero il processo nuovo dice il fuso del sistema', async () => {
    let n = 0
    const run: RunFile = async (file, args, env) =>
      file.endsWith('tzutil.exe') ? `id-${n++}` : execFileSync(file, args, { env, encoding: 'utf8' })
    const read = windowsZoneReader({ run, env: { ...process.env }, start: 'Etc/Unknown', fixed: undefined })
    await read()
    expect(await read()).toBe(freshZone())
  })
})
