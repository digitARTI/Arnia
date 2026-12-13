// Il processo dei Documenti: un utilityProcess come il motore (src/main/documents-host.ts lo avvia).
// Per ora fa solo la verifica (docs/documenti-verifica.md): sqlite-vec dentro node:sqlite, onnxruntime tramite
// transformers.js e il modello multilingual-e5-small incluso nel pacchetto. Non importa Electron.
//
// Le parti native non stanno nel bundle (electron.vite.config.ts): `sqlite-vec` e `onnxruntime-node` si caricano con
// require dalla cartella node_modules accanto all'asar (Resources/node_modules nell'app installata, quella del
// progetto in sviluppo), dove Node arriva risalendo dalle cartelle di questo file. Il modello sta in Resources/modelli
// nell'app installata, in build/modelli in sviluppo (scripts/modello-e5.mjs lo scarica).
import { env, pipeline } from '@huggingface/transformers'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { getLoadablePath } from 'sqlite-vec'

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
  const db = new DatabaseSync(':memory:', { allowExtension: true })
  try {
    db.loadExtension(getLoadablePath())
    const version = db.prepare('SELECT vec_version() AS v').get() as { v?: string } | undefined
    const loaded = performance.now()
    db.exec(`CREATE VIRTUAL TABLE brani USING vec0(embedding float[${DIMS}] distance_metric=cosine)`)

    const extractor = await pipeline('feature-extraction', MODEL, { dtype: 'q8', device: 'cpu' })
    const ready = performance.now()
    const output = await extractor(['passage: Il contratto di locazione scade a marzo.', "query: quando finisce l'affitto?"], {
      pooling: 'mean',
      normalize: true,
    })
    const [passage, query] = output.tolist() as number[][]
    const embedded = performance.now()

    const blob = (vector: number[]) => new Uint8Array(new Float32Array(vector).buffer)
    // vec0 vuole un intero vero per rowid: node:sqlite lega i number come REAL, i BigInt come INTEGER.
    db.prepare('INSERT INTO brani(rowid, embedding) VALUES (?, ?)').run(1n, blob(passage))
    const hit = db.prepare('SELECT rowid, distance FROM brani WHERE embedding MATCH ? AND k = 1').get(blob(query)) as
      | { rowid: number; distance: number }
      | undefined
    await extractor.dispose()
    const end = performance.now()
    console.log(
      `[arnia] documenti: sqlite-vec ${version?.v ?? '?'} in ${Math.round(loaded - start)} ms, modello in ${Math.round(ready - loaded)} ms, ` +
        `vettori in ${Math.round(embedded - ready)} ms, ricerca in ${Math.round(end - embedded)} ms`,
    )
    return {
      vec: typeof version?.v === 'string' && hit?.rowid === 1,
      dims: passage.length,
      distance: hit?.distance ?? Number.NaN,
      ms: Math.round(end - start),
    }
  } finally {
    db.close()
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
