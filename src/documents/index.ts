// Il processo dei Documenti: un utilityProcess come il motore (src/main/documents-host.ts lo avvia).
// Per ora fa solo la verifica (docs/documenti-verifica.md): sqlite-vec dentro node:sqlite, onnxruntime tramite
// transformers.js e il modello multilingual-e5-small incluso nel pacchetto. Non importa Electron.
//
// Le parti native non stanno nel bundle (electron.vite.config.ts): `sqlite-vec` e `onnxruntime-node` si caricano con
// require dalla cartella node_modules accanto all'asar (Resources/node_modules nell'app installata, quella del
// progetto in sviluppo), dove Node arriva risalendo dalle cartelle di questo file. Il modello sta in Resources/modelli
// nell'app installata, in build/modelli in sviluppo (scripts/modello-e5.mjs lo scarica).
import { env, pipeline } from '@huggingface/transformers'
import { DocumentStore, loadSqliteVec } from './store'
import { join } from 'node:path'

export const MODEL = 'multilingual-e5-small'
export const DIMS = 384

/** Vero dentro l'app installata: questo file sta in Resources/app.asar/out/main. */
const packaged = __dirname.split(/[\\/]/).includes('app.asar')
const resources = packaged ? process.resourcesPath : join(__dirname, '..', '..', 'build')

// Il modello si legge solo dal disco: niente rete, niente cache scritta altrove.
env.allowRemoteModels = false
env.allowLocalModels = true
env.localModelPath = join(resources, 'modelli')
env.useFSCache = false

export interface Verifica {
  vec: boolean
  dims: number
  distance: number
  ms: number
}

async function verifica(): Promise<Verifica> {
  const start = performance.now()
  // L'archivio in memoria: stessa strada dei progetti veri (sqlite-vec dentro node:sqlite), senza il ripiego.
  const store = DocumentStore.open(':memory:', { model: { id: MODEL, dims: DIMS }, loadVec: loadSqliteVec })
  try {
    const loaded = performance.now()

    const extractor = await pipeline('feature-extraction', MODEL, { dtype: 'q8', device: 'cpu' })
    const ready = performance.now()
    const output = await extractor(['passage: Il contratto di locazione scade a marzo.', "query: quando finisce l'affitto?"], {
      pooling: 'mean',
      normalize: true,
    })
    const [passage, query] = output.tolist() as number[][]
    const embedded = performance.now()

    store.setSources([{ kind: 'uploads', path: '', recursive: false }])
    const id = store.markPending(store.sources()[0].id, 'verifica', { size: 0, mtime: 0, sha256: '' })
    const text = 'Il contratto di locazione scade a marzo.'
    store.saveDocument(
      id,
      [{ key: 0, page: null, heading: '', text, ocr: false }],
      [{ parent: 0, text }],
      [new Float32Array(passage)],
      [],
    )
    const [hit] = store.nearest(new Float32Array(query), 1)
    await extractor.dispose()
    const end = performance.now()
    console.log(
      `[arnia] documenti: sqlite-vec in ${Math.round(loaded - start)} ms, modello in ${Math.round(ready - loaded)} ms, ` +
        `vettori in ${Math.round(embedded - ready)} ms, ricerca in ${Math.round(end - embedded)} ms`,
    )
    return {
      vec: store.vec && hit !== undefined,
      dims: passage.length,
      distance: hit?.distance ?? Number.NaN,
      ms: Math.round(end - start),
    }
  } finally {
    store.close()
  }
}

const port = (process as { parentPort?: Electron.ParentPort }).parentPort

function send(message: unknown): void {
  if (port) port.postMessage(message)
  else process.send?.(message)
}

async function receive(message: unknown): Promise<void> {
  if ((message as { type?: unknown } | null)?.type !== 'verifica') return
  try {
    send({ type: 'verifica', ok: true, ...(await verifica()) })
  } catch (error) {
    send({ type: 'verifica', ok: false, error: String((error as Error)?.stack ?? error) })
  }
}

if (port) port.on('message', (event) => void receive(event.data))
else process.on('message', (message) => void receive(message))

process.on('uncaughtException', (error) => {
  console.error('[arnia] documenti: errore non gestito', error)
  process.exit(70)
})
