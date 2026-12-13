// La verifica dentro Electron (docs/documenti-verifica.md): sqlite-vec dentro node:sqlite, onnxruntime tramite
// transformers.js e il modello multilingual-e5-small incluso nel pacchetto. Il processo dei documenti la fa quando
// riceve `{ type: 'verifica' }` (senza id: non fa parte del protocollo dei progetti). Non importa Electron.
//
// Le parti native non stanno nel bundle (electron.vite.config.ts): `sqlite-vec` e `onnxruntime-node` si caricano con
// require dalla cartella node_modules accanto all'asar (Resources/node_modules nell'app installata, quella del
// progetto in sviluppo), dove Node arriva risalendo dalle cartelle di questo file. Il modello sta in Resources/modelli
// nell'app installata, in build/modelli in sviluppo (scripts/modello-e5.mjs lo scarica).
import { join } from 'node:path'
import { createEmbedder, DIMS } from './embedder'
import { DocumentStore, loadSqliteVec } from './store'

export const MODEL = 'multilingual-e5-small'

/** Vero dentro l'app installata: questo file sta in Resources/app.asar/out/main. */
const packaged = __dirname.split(/[\\/]/).includes('app.asar')
/** Dove stanno modello e aiutanti quando il principale non lo dice (la verifica arriva senza hello). */
export const defaultResources = (): string => (packaged ? process.resourcesPath : join(__dirname, '..', '..', 'build'))

export interface Verifica {
  vec: boolean
  dims: number
  distance: number
  ms: number
}

export async function verifica(): Promise<Verifica> {
  const start = performance.now()
  // L'archivio in memoria: stessa strada dei progetti veri (sqlite-vec dentro node:sqlite), senza il ripiego.
  const store = DocumentStore.open(':memory:', { model: { id: MODEL, dims: DIMS }, loadVec: loadSqliteVec })
  try {
    const loaded = performance.now()
    const embedder = await createEmbedder({ modelDir: join(defaultResources(), 'modelli', MODEL) })
    const ready = performance.now()
    const text = 'Il contratto di locazione scade a marzo.'
    const [passage] = await embedder.passages([text])
    const query = await embedder.query("quando finisce l'affitto?")
    const embedded = performance.now()

    store.setSources([{ kind: 'uploads', path: '', recursive: false }])
    const id = store.markPending(store.sources()[0].id, 'verifica', { size: 0, mtime: 0, sha256: '' })
    store.saveDocument(id, [{ key: 0, page: null, heading: '', text, ocr: false }], [{ parent: 0, text }], [passage], [])
    const [hit] = store.nearest(query, 1)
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
