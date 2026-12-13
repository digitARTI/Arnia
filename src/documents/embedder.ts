// L'embedder dei Documenti: trasforma brani e domande in vettori con il modello multilingual-e5-small (int8) che
// l'app porta con sé. Tutto in locale: niente rete, niente cache scritta altrove (docs/documenti-verifica.md).
//
// Due motori:
//  - 'node': onnxruntime-node, quello di transformers.js nel processo Node (Mac Apple Silicon, Windows, Linux).
//  - 'wasm': onnxruntime-web con i file WebAssembly presi da node_modules, solo per il Mac Intel (darwin-x64), dove
//    onnxruntime-node 1.30 non ha la libreria nativa.
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { cpus } from 'node:os'
import { basename, dirname, join, sep } from 'node:path'
import { E5 } from '../shared/documents'
import modelInfo from '../../scripts/modello-e5.json'

export const DIMS = 384
const BATCH = 16
const MODEL_NAME = 'multilingual-e5-small'

/** Il modello incluso nel pacchetto: l'archivio si apre con questo anche quando il modello non si carica, così i
 *  vettori già salvati non si buttano. */
export const EMBEDDER_MODEL = { id: `${MODEL_NAME}@${modelInfo.revision}-q8`, dims: DIMS }

export type Backend = 'node' | 'wasm'

/** Il motore da usare: WebAssembly solo sul Mac Intel, dove onnxruntime-node non ha la libreria. */
export function chooseBackend(platform: string = process.platform, arch: string = process.arch): Backend {
  return platform === 'darwin' && arch === 'x64' ? 'wasm' : 'node'
}

/** Ciò che transformers.js restituisce per «feature-extraction»: un tensore con `data` piatto e `dims`. */
export type Extractor = (
  texts: string[],
  options: { pooling: 'mean'; normalize: true },
) => Promise<{ data: ArrayLike<number>; dims: number[] }>

export interface ExtractorArgs {
  modelDir: string
  backend: Backend
  threads: number
}

export interface Embedder {
  model: { id: string; dims: number }
  passages(texts: string[], signal?: AbortSignal): Promise<Float32Array[]>
  query(text: string): Promise<Float32Array>
}

export interface EmbedderOptions {
  /** La cartella del modello (quella che contiene config.json e onnx/). */
  modelDir: string
  /** Predefinito: metà dei core, almeno 1. */
  threads?: number
  /** Solo per le prove: piattaforma e architettura da fingere nella scelta del motore. */
  platform?: string
  arch?: string
  /** Solo per le prove: sostituisce il caricamento vero di transformers.js. */
  loadExtractor?: (args: ExtractorArgs) => Promise<Extractor>
}

export class EmbedderUnavailableError extends Error {
  readonly code = 'embedder-unavailable'
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'EmbedderUnavailableError'
  }
}

function abortError(): Error {
  const error = new Error('Operazione annullata')
  error.name = 'AbortError'
  return error
}

function defaultThreads(): number {
  return Math.max(1, Math.floor(cpus().length / 2))
}

const localRequire = createRequire(join(__dirname, 'embedder.js'))

/**
 * Sul Mac Intel transformers.js (versione Node) cerca onnxruntime-node, che lì non c'è e fa fallire l'import. Gli si
 * mette al posto onnxruntime-web (versione Node, con i file .wasm della sua cartella dist) tramite il gancio
 * Symbol.for('onnxruntime') che transformers.js legge all'avvio, e un modulo vuoto al posto di onnxruntime-node.
 */
function prepareWasm(threads: number): void {
  const nodePath = localRequire.resolve('onnxruntime-node')
  // Il posto di onnxruntime-node lo prende un modulo che lancia se qualcuno lo usa davvero: così un ritorno al motore
  // nativo (che su Intel non c'è) non passa inosservato.
  const trappola = new Proxy(
    {},
    {
      get(_target, key) {
        if (typeof key === 'symbol' || key === '__esModule' || key === 'then') return undefined
        throw new Error(`onnxruntime-node usato sul motore WASM: ${String(key)}`)
      },
    },
  )
  localRequire.cache[nodePath] = { id: nodePath, filename: nodePath, loaded: true, exports: trappola, children: [], paths: [] } as never
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const web: any = localRequire('onnxruntime-web')
  // require.resolve dà dist/ort.node.min.js: i .wasm stanno nella stessa cartella.
  const dist = dirname(localRequire.resolve('onnxruntime-web')) + sep
  // I file .wasm si leggono da qui, mai da una CDN.
  web.env.wasm.wasmPaths = dist
  web.env.wasm.numThreads = threads
  ;(globalThis as Record<symbol, unknown>)[Symbol.for('onnxruntime')] = web
}

async function loadTransformers(args: ExtractorArgs): Promise<Extractor> {
  if (args.backend === 'wasm') prepareWasm(args.threads)
  const { env, pipeline } = await import('@huggingface/transformers')
  // Il modello si legge solo dal disco: niente rete, niente cache scritta altrove.
  env.allowRemoteModels = false
  env.allowLocalModels = true
  env.useFSCache = false
  env.localModelPath = dirname(args.modelDir)
  const sessionOptions = { intraOpNumThreads: args.threads, ...(args.backend === 'wasm' ? { executionProviders: ['wasm'] } : {}) }
  const extractor = await pipeline('feature-extraction', basename(args.modelDir), {
    dtype: 'q8',
    // Con onnxruntime-web messo a mano transformers.js non conosce dispositivi: 'auto' evita l'errore su «cpu» e i
    // fornitori li dà session_options (sopra).
    device: args.backend === 'node' ? ('cpu' as const) : ('auto' as const),
    session_options: sessionOptions,
  })
  return (texts, options) => extractor(texts, options) as never
}

export async function createEmbedder(opts: EmbedderOptions): Promise<Embedder> {
  const { modelDir } = opts
  for (const file of ['config.json', join('onnx', 'model_quantized.onnx')]) {
    if (!existsSync(join(modelDir, file))) {
      throw new EmbedderUnavailableError(`Il modello di ricerca per significato manca: ${join(modelDir, file)} non c'è`)
    }
  }
  const backend = chooseBackend(opts.platform, opts.arch)
  const threads = Math.max(1, Math.floor(opts.threads ?? defaultThreads()))
  let extract: Extractor
  try {
    extract = await (opts.loadExtractor ?? loadTransformers)({ modelDir, backend, threads })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new EmbedderUnavailableError(`Il motore della ricerca per significato non si carica: ${reason}`, { cause: error })
  }

  async function vectors(texts: string[]): Promise<Float32Array[]> {
    const { data, dims } = await extract(texts, { pooling: 'mean', normalize: true })
    const size = dims[dims.length - 1]
    if (size !== DIMS) {
      throw new EmbedderUnavailableError(`Il modello in ${modelDir} dà vettori da ${size} dimensioni, non ${DIMS}: cartella sbagliata`)
    }
    const flat = data instanceof Float32Array ? data : Float32Array.from(data)
    return texts.map((_, i) => flat.slice(i * size, (i + 1) * size))
  }

  return {
    model: EMBEDDER_MODEL,
    async passages(texts, signal) {
      const out: Float32Array[] = []
      for (let i = 0; i < texts.length; i += BATCH) {
        if (signal?.aborted) throw abortError()
        out.push(...(await vectors(texts.slice(i, i + BATCH).map(E5.passage))))
      }
      if (signal?.aborted) throw abortError()
      return out
    },
    async query(text) {
      return (await vectors([E5.query(text)]))[0]
    },
  }
}
