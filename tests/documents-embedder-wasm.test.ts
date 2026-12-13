// @vitest-environment node
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { chooseBackend, createEmbedder } from '../src/documents/embedder'

const modelDir = join(__dirname, '..', 'build', 'modelli', 'multilingual-e5-small')
const present = existsSync(join(modelDir, 'onnx', 'model_quantized.onnx'))

const dot = (a: Float32Array, b: Float32Array) => a.reduce((sum, x, i) => sum + x * b[i], 0)

afterEach(() => vi.restoreAllMocks())

// Il motore WASM del Mac Intel con il modello vero, forzato con piattaforma e architettura finte: serve un file a
// parte, perché transformers.js sceglie il motore una volta sola per processo.
for (const [name, platform, arch] of [['motore WASM (Mac Intel)', 'darwin', 'x64']] as const) {
  describe.skipIf(!present)(`embedder con il modello vero, ${name}`, () => {
    it('«affitto» è più vicino a «locazione» che a «ricetta»; 384 dimensioni; niente rete', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch')
      const embedder = await createEmbedder({ modelDir, platform, arch })
      expect(embedder.model.dims).toBe(384)
      const [affitto, locazione, ricetta] = await embedder.passages(['affitto', 'locazione', 'ricetta'])
      expect(affitto).toHaveLength(384)
      expect(Math.abs(dot(affitto, affitto) - 1)).toBeLessThan(0.01)
      expect(dot(affitto, locazione)).toBeGreaterThan(dot(affitto, ricetta))
      const domanda = await embedder.query("quando finisce l'affitto?")
      const contratto = (await embedder.passages(['Il contratto di locazione scade a marzo.']))[0]
      const torta = (await embedder.passages(['Per la torta servono uova, farina e zucchero.']))[0]
      expect(dot(domanda, contratto)).toBeGreaterThan(dot(domanda, torta))
      expect(fetchSpy).not.toHaveBeenCalled()
    }, 120_000)
  })
}

describe.skipIf(!present)('il motore WASM è davvero quello in uso', () => {
  it("onnxruntime-web ha preso il posto di onnxruntime-node e i file .wasm sono locali", () => {
    const ort = (globalThis as Record<symbol, { env?: { wasm?: { wasmPaths?: unknown } } }>)[Symbol.for('onnxruntime')]
    expect(ort).toBeDefined()
    expect(String(ort.env?.wasm?.wasmPaths)).toContain('node_modules')
  })
})
