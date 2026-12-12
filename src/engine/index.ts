// Il processo del motore. In Arnia è un utilityProcess (process.parentPort); nelle prove un processo
// Node avviato con child_process.fork (process.send). Solo questo file tocca il trasporto.
import { MANUAL_CLOCK_ARG, OffsetClock } from './dev-clock'
import { Engine } from './engine'
import { parentPidOf, watchParent } from './parent-watch'

const port = (process as { parentPort?: Electron.ParentPort }).parentPort
// Solo in sviluppo il principale passa l'argomento: un orologio che le prove possono portare avanti (`dev.clock`).
const manual = process.argv.includes(MANUAL_CLOCK_ARG) ? new OffsetClock() : null

const engine = new Engine({
  ...(manual ? { clock: manual, advanceClock: (to: number) => manual.advanceTo(to) } : {}),
  send: (message) => {
    if (port) port.postMessage(message)
    else process.send?.(message)
  },
})

if (port) port.on('message', (event) => engine.receive(event.data))
else process.on('message', (message) => engine.receive(message))

// Un errore non previsto non deve lasciare il motore a metà: si scrive e si termina, il principale lo riavvia.
process.on('uncaughtException', (error) => {
  console.error('[arnia] motore: errore non gestito', error)
  process.exit(70)
})

// Se il principale sparisce senza chiudere il motore, il motore si chiude da sé (parent-watch.ts).
const parent = parentPidOf(process.argv)
if (parent !== null) {
  watchParent({
    pid: parent,
    gone: () => {
      console.error('[arnia] motore: il processo principale non c’è più, mi chiudo')
      engine.shutdown('parent-gone')
      process.exit(0)
    },
  })
}
