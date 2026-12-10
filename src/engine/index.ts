// Il processo del motore. In Arnia è un utilityProcess (process.parentPort); nelle prove un processo
// Node avviato con child_process.fork (process.send). Solo questo file tocca il trasporto.
import { Engine } from './engine'

const port = (process as { parentPort?: Electron.ParentPort }).parentPort

const engine = new Engine({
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
