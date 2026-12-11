// L'orologio spostabile del motore, solo in sviluppo (ARNIA_OROLOGIO=manuale, che il principale traduce
// nell'argomento --arnia-orologio-manuale). Segue l'ora vera più uno scarto: le attese normali scorrono come
// sempre, e una prova può portare il motore avanti fino a un orario (messaggio `dev.clock`) senza aspettarlo
// davvero (e2e/automazioni.spec.ts). Nell'app installata il principale non passa mai l'argomento.
import type { Clock } from './triggers/types'

export const MANUAL_CLOCK_ARG = '--arnia-orologio-manuale'

interface Timer {
  due: number
  callback: () => void
  real: ReturnType<typeof setTimeout>
}

export class OffsetClock implements Clock {
  private offset = 0
  private next = 1
  private timers = new Map<number, Timer>()

  constructor(private readonly realNow: () => number = Date.now) {}

  now = (): number => this.realNow() + this.offset

  setTimeout = (callback: () => void, ms: number): unknown => {
    const handle = this.next++
    this.arm(handle, this.now() + Math.max(0, ms), callback)
    return handle
  }

  clearTimeout = (handle: unknown): void => {
    const timer = this.timers.get(handle as number)
    if (!timer) return
    clearTimeout(timer.real)
    this.timers.delete(handle as number)
  }

  /**
   * Porta l'ora avanti fino a `to` (mai indietro). Ciò che scade nel frattempo scatta in ordine, ognuno alla sua ora:
   * un'attesa nuova creata da una di queste scatta a sua volta se cade entro `to`.
   */
  advanceTo(to: number): void {
    if (!Number.isFinite(to) || to <= this.now()) return
    for (;;) {
      const due = [...this.timers.entries()].filter(([, t]) => t.due <= to).sort((a, b) => a[1].due - b[1].due)[0]
      if (!due) break
      if (due[1].due > this.now()) this.offset += due[1].due - this.now()
      this.clearTimeout(due[0])
      due[1].callback()
    }
    if (to > this.now()) this.offset += to - this.now()
    // Gli altri si riarmano sul tempo che resta adesso.
    for (const [handle, timer] of [...this.timers]) {
      clearTimeout(timer.real)
      this.arm(handle, timer.due, timer.callback)
    }
  }

  private arm(handle: number, due: number, callback: () => void): void {
    const real = setTimeout(
      () => {
        this.timers.delete(handle)
        callback()
      },
      Math.max(0, due - this.now()),
    )
    this.timers.set(handle, { due, callback, real })
  }
}
