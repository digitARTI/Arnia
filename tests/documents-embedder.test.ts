// @vitest-environment node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { cartellaTemporanea } from './fixtures/cartelle'
import { chooseBackend, createEmbedder, type Extractor } from '../src/documents/embedder'

const DIMS = 384

// Una cartella che sembra il modello (basta che i file ci siano: il «pipeline» è finto).
function fakeModelDir(): string {
  const dir = join(cartellaTemporanea('arnia-e5-'), 'multilingual-e5-small')
  mkdirSync(join(dir, 'onnx'), { recursive: true })
  writeFileSync(join(dir, 'config.json'), '{}')
  writeFileSync(join(dir, 'onnx', 'model_quantized.onnx'), 'x')
  return dir
}

// Un finto estrattore: registra i testi che riceve e risponde con vettori di una sola cifra (il numero d'ordine).
function fakeExtractor() {
  const calls: string[][] = []
  const optionsSeen: unknown[] = []
  const extractor: Extractor = async (texts, options) => {
    calls.push([...texts])
    optionsSeen.push(options)
    const data = new Float32Array(texts.length * DIMS)
    texts.forEach((_, i) => (data[i * DIMS] = calls.length * 1000 + i))
    return { data, dims: [texts.length, DIMS] }
  }
  return { extractor, calls, optionsSeen }
}

async function build(extra: Partial<Parameters<typeof createEmbedder>[0]> = {}) {
  const fake = fakeExtractor()
  const seen: { backend?: string; threads?: number }[] = []
  const embedder = await createEmbedder({
    modelDir: fakeModelDir(),
    loadExtractor: async (args) => {
      seen.push({ backend: args.backend, threads: args.threads })
      return fake.extractor
    },
    ...extra,
  })
  return { embedder, ...fake, seen }
}

describe('embedder (con un estrattore finto)', () => {
  it('aggiunge passage: ai brani', async () => {
    const { embedder, calls } = await build()
    await embedder.passages(['Il contratto scade a marzo.'])
    expect(calls).toEqual([['passage: Il contratto scade a marzo.']])
  })

  it('aggiunge query: alla domanda', async () => {
    const { embedder, calls } = await build()
    const vector = await embedder.query("quando finisce l'affitto?")
    expect(calls).toEqual([["query: quando finisce l'affitto?"]])
    expect(vector).toBeInstanceOf(Float32Array)
    expect(vector).toHaveLength(DIMS)
  })

  it('chiede vettori normalizzati con pooling mean', async () => {
    const { embedder, optionsSeen } = await build()
    await embedder.query('ciao')
    expect(optionsSeen[0]).toEqual({ pooling: 'mean', normalize: true })
  })

  it('divide in lotti da 16', async () => {
    const { embedder, calls } = await build()
    const texts = Array.from({ length: 40 }, (_, i) => `brano ${i}`)
    const vectors = await embedder.passages(texts)
    expect(calls.map((c) => c.length)).toEqual([16, 16, 8])
    expect(vectors).toHaveLength(40)
    // i vettori tornano nell'ordine dei testi (la prima cifra è il numero d'ordine nel lotto)
    expect(vectors[0][0]).toBe(1000)
    expect(vectors[16][0]).toBe(2000)
    expect(vectors[39][0]).toBe(3007)
  })

  it("l'annullamento ferma tra un lotto e l'altro", async () => {
    const controller = new AbortController()
    const fake = fakeExtractor()
    // si annulla mentre il primo lotto è in corso: il secondo non deve partire
    const extractor: Extractor = async (texts, options) => {
      const result = await fake.extractor(texts, options)
      controller.abort()
      return result
    }
    const embedder = await createEmbedder({ modelDir: fakeModelDir(), loadExtractor: async () => extractor })
    const texts = Array.from({ length: 40 }, (_, i) => `brano ${i}`)
    await expect(embedder.passages(texts, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(fake.calls).toHaveLength(1)
  })

  it('un segnale già annullato non fa nemmeno il primo lotto', async () => {
    const { embedder, calls } = await build()
    await expect(embedder.passages(['a'], AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
    expect(calls).toEqual([])
  })

  it("l'id del modello porta la revisione fissata e q8, le dimensioni sono 384", async () => {
    const { embedder } = await build()
    expect(embedder.model.dims).toBe(384)
    expect(embedder.model.id).toMatch(/^multilingual-e5-small@[0-9a-f]{40}-q8$/)
  })

  it('i thread predefiniti sono metà dei core, almeno uno', async () => {
    const { seen } = await build()
    expect(seen[0].threads).toBeGreaterThanOrEqual(1)
    const { seen: seen2 } = await build({ threads: 3 })
    expect(seen2[0].threads).toBe(3)
  })

  it('senza la cartella del modello fallisce con embedder-unavailable', async () => {
    await expect(createEmbedder({ modelDir: join(tmpdir(), 'arnia-non-esiste', 'multilingual-e5-small') })).rejects.toMatchObject({
      code: 'embedder-unavailable',
      message: expect.stringContaining('modello'),
    })
  })

  it('se il motore non parte fallisce con embedder-unavailable', async () => {
    await expect(
      createEmbedder({
        modelDir: fakeModelDir(),
        loadExtractor: async () => {
          throw new Error('onnxruntime non si carica')
        },
      }),
    ).rejects.toMatchObject({ code: 'embedder-unavailable', message: expect.stringContaining('onnxruntime non si carica') })
  })
})

describe('vettori di un modello sbagliato', () => {
  it('con dimensioni diverse da 384 fallisce con embedder-unavailable', async () => {
    const storto: Extractor = async (texts) => ({ data: new Float32Array(texts.length * 768), dims: [texts.length, 768] })
    const embedder = await createEmbedder({ modelDir: fakeModelDir(), loadExtractor: async () => storto })
    await expect(embedder.query('ciao')).rejects.toMatchObject({ code: 'embedder-unavailable' })
  })
})

describe('transformers.js: le versioni su cui poggia il motore WASM', () => {
  const root = join(__dirname, '..')
  const pinned = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).dependencies as Record<string, string>)[
    '@huggingface/transformers'
  ]

  it('la versione in package.json è fissa, senza ^ o ~', () => {
    expect(pinned).toMatch(/^\d+\.\d+\.\d+$/)
  })

  it("la versione installata è quella fissata (se cambia, rifare le prove WASM)", () => {
    const installed = JSON.parse(readFileSync(join(root, 'node_modules', '@huggingface', 'transformers', 'package.json'), 'utf8')).version
    expect(installed).toBe(pinned)
  })

  it('il sorgente di transformers.js ha ancora i due punti d\'aggancio del motore WASM', () => {
    const dist = readFileSync(join(root, 'node_modules', '@huggingface', 'transformers', 'dist', 'transformers.node.mjs'), 'utf8')
    expect(dist).toContain('Symbol.for("onnxruntime")')
    expect(dist).toContain('requireFromHere("onnxruntime-node")')
  })
})

describe('scelta del motore', () => {
  it('Mac Intel usa WASM, tutto il resto onnxruntime-node', () => {
    expect(chooseBackend('darwin', 'x64')).toBe('wasm')
    expect(chooseBackend('darwin', 'arm64')).toBe('node')
    expect(chooseBackend('win32', 'x64')).toBe('node')
    expect(chooseBackend('linux', 'x64')).toBe('node')
  })

  it('createEmbedder passa il motore scelto dalla piattaforma', async () => {
    const intel = await build({ platform: 'darwin', arch: 'x64' })
    expect(intel.seen[0].backend).toBe('wasm')
    const arm = await build({ platform: 'darwin', arch: 'arm64' })
    expect(arm.seen[0].backend).toBe('node')
  })
})
