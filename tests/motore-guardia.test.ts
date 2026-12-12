// @vitest-environment node
// Il motore si chiude da sé se il processo principale sparisce (src/engine/parent-watch.ts).
import { spawn } from 'node:child_process'
import { PARENT_ARG as MAIN_SIDE, engineArgs } from '../src/main/engine-args'
import { isAlive, PARENT_ARG, parentPidOf, watchParent } from '../src/engine/parent-watch'

describe('il motore guarda il processo principale', () => {
  it('l’argomento è lo stesso nei due lati, e il pid si legge solo se è valido', () => {
    expect(MAIN_SIDE).toBe(PARENT_ARG)
    expect(parentPidOf(engineArgs(false, 4242))).toBe(4242)
    expect(parentPidOf(['--arnia-orologio-manuale'])).toBeNull()
    expect(parentPidOf([`${PARENT_ARG}abc`])).toBeNull()
    expect(parentPidOf([`${PARENT_ARG}0`])).toBeNull()
    expect(parentPidOf([`${PARENT_ARG}-3`])).toBeNull()
  })

  it('gone arriva una volta sola, quando il principale non c’è più', () => {
    let alive = true
    let tick: (() => void) | null = null
    let cleared = 0
    const gone: number[] = []
    watchParent({
      pid: 4242,
      alive: () => alive,
      gone: () => gone.push(1),
      setInterval: (cb) => ((tick = cb), 'timer'),
      clearInterval: () => cleared++,
    })
    tick!()
    expect(gone).toEqual([])
    alive = false
    tick!()
    tick!()
    expect(gone).toEqual([1])
    expect(cleared).toBe(1)
  })

  it('dopo stop non dice più niente', () => {
    let tick: (() => void) | null = null
    const gone: number[] = []
    const watch = watchParent({ pid: 4242, alive: () => false, gone: () => gone.push(1), setInterval: (cb) => ((tick = cb), 't'), clearInterval: () => {} })
    watch.stop()
    tick!()
    expect(gone).toEqual([])
  })

  it('isAlive con un processo vero: c’è finché gira, poi no', async () => {
    expect(isAlive(process.pid)).toBe(true)
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore' })
    await new Promise((done) => child.once('spawn', done))
    expect(isAlive(child.pid!)).toBe(true)
    const exited = new Promise((done) => child.once('exit', done))
    child.kill()
    await exited
    expect(isAlive(child.pid!)).toBe(false)
  })
})
