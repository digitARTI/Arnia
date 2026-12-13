// Il processo dei documenti: un utilityProcess come il motore (src/main/documents-host.ts lo avvia e lo riavvia).
// Qui solo il collegamento alla porta: i messaggi li tratta service.ts (src/shared/documents-protocol.ts).
// Non importa Electron.
//
// Resta anche la verifica di docs/documenti-verifica.md: `{ type: 'verifica' }`, senza id, riceve
// `{ type: 'verifica', ok, vec, dims, distance, ms }` (src/main/documents-check.ts e e2e/pacchetto.spec.ts).
import { lowerPriority } from './ocr'
import { createDocumentsService } from './service'
import { verifica } from './verifica'

// «A bassa priorità» (la specifica): leggere centinaia di documenti non deve rallentare il resto del computer.
lowerPriority()

const port = (process as { parentPort?: Electron.ParentPort }).parentPort

function send(message: unknown): void {
  if (port) port.postMessage(message)
  else process.send?.(message)
}

const service = createDocumentsService({ send })

async function receive(message: unknown): Promise<void> {
  const type = (message as { type?: unknown } | null)?.type
  if (type === 'verifica') {
    try {
      send({ type: 'verifica', ok: true, ...(await verifica()) })
    } catch (error) {
      send({ type: 'verifica', ok: false, error: String((error as Error)?.stack ?? error) })
    }
    return
  }
  await service.handle(message)
  // Dopo la risposta a shutdown il processo esce da solo (il principale lo termina comunque dopo 5 s).
  if (type === 'shutdown') setImmediate(() => process.exit(0))
}

if (port) port.on('message', (event) => void receive(event.data))
else process.on('message', (message) => void receive(message))

process.on('uncaughtException', (error) => {
  console.error('[arnia] documenti: errore non gestito', error)
  process.exit(70)
})
