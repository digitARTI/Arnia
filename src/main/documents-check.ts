// Solo in sviluppo (ARNIA_VERIFICA_DOCUMENTI=1, letta con dev.ts): avvia il processo dei Documenti, gli chiede la
// verifica (sqlite-vec, onnxruntime, modello e5) e stampa la risposta. Nell'app installata devEnv dà sempre undefined,
// quindi qui non si arriva; il pacchetto si verifica da fuori (e2e/pacchetto.spec.ts). docs/documenti-verifica.md.
import { utilityProcess } from 'electron'
import { join } from 'node:path'

/** Avvia il processo, aspetta la risposta (al più 2 minuti) e lo chiude. */
export function checkDocuments(): Promise<unknown> {
  const child = utilityProcess.fork(join(__dirname, 'documents.js'), [], { serviceName: 'Arnia documenti', stdio: 'inherit' })
  return new Promise<unknown>((resolve) => {
    const timer = setTimeout(() => resolve({ type: 'verifica', ok: false, error: 'nessuna risposta in 2 minuti' }), 120_000)
    child.on('message', (message) => {
      clearTimeout(timer)
      resolve(message)
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      resolve({ type: 'verifica', ok: false, error: `processo terminato (codice ${code})` })
    })
    child.postMessage({ type: 'verifica' })
  }).finally(() => child.kill())
}
