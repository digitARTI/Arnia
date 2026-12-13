// Il controllo del pacchetto (scripts/controllo-pacchetto.mjs) su cartelle finte: che cosa chiede per ogni
// piattaforma, che cosa trova mancante, e che i ripieghi voluti non lo fermino.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { cartellaRisorse, controllaPacchetto, fileRichiesti } from '../scripts/controllo-pacchetto.mjs'
import { cartellaTemporanea } from './fixtures/cartelle'

/** Una cartella di risorse finta con i file dati (non vuoti). */
function risorseFinte(file: string[]): string {
  const radice = cartellaTemporanea('arnia-controllo-pacchetto-')
  for (const nome of file) {
    const percorso = join(radice, ...nome.split('/'))
    mkdirSync(dirname(percorso), { recursive: true })
    writeFileSync(percorso, 'x')
  }
  return radice
}

const COMBINAZIONI = [
  ['darwin', 'arm64'],
  ['darwin', 'x64'],
  ['win32', 'x64'],
  ['win32', 'arm64'],
] as const

describe('controllo del pacchetto dei Documenti', () => {
  it.each(COMBINAZIONI)('%s-%s: con tutti i file non manca niente e non avvisa', (piattaforma, arch) => {
    const { file } = fileRichiesti(piattaforma, arch)
    expect(controllaPacchetto(risorseFinte(file), piattaforma, arch)).toEqual({ mancanti: [], avvisi: [] })
  })

  it.each(COMBINAZIONI)('%s-%s: in una cartella vuota mancano tutti, modello compreso', (piattaforma, arch) => {
    const { mancanti } = controllaPacchetto(cartellaTemporanea('arnia-controllo-pacchetto-'), piattaforma, arch)
    expect(mancanti).toEqual(fileRichiesti(piattaforma, arch).file)
    expect(mancanti).toContain('modelli/multilingual-e5-small/onnx/model_quantized.onnx')
    expect(mancanti).toContain('modelli/multilingual-e5-small/tokenizer.json')
  })

  it('chiede la libreria di onnxruntime-node e sqlite-vec nativo dove ci sono', () => {
    expect(fileRichiesti('darwin', 'arm64').file).toEqual(
      expect.arrayContaining([
        'node_modules/onnxruntime-node/bin/napi-v6/darwin/arm64/onnxruntime_binding.node',
        'node_modules/onnxruntime-node/bin/napi-v6/darwin/arm64/libonnxruntime.1.dylib',
        'node_modules/sqlite-vec-darwin-arm64/vec0.dylib',
      ]),
    )
    expect(fileRichiesti('win32', 'x64').file).toEqual(
      expect.arrayContaining([
        'node_modules/onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime_binding.node',
        'node_modules/onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime.dll',
        'node_modules/sqlite-vec-windows-x64/vec0.dll',
      ]),
    )
    expect(fileRichiesti('win32', 'arm64').file).toContain('node_modules/onnxruntime-node/bin/napi-v6/win32/arm64/onnxruntime_binding.node')
  })

  it('non chiede i ripieghi voluti: sqlite-vec sul Mac Intel e su Windows ARM, onnxruntime-node sul Mac Intel', () => {
    const intel = fileRichiesti('darwin', 'x64').file
    expect(intel.some((f) => f.includes('sqlite-vec-darwin'))).toBe(false)
    expect(intel.some((f) => f.includes('napi-v6'))).toBe(false)
    expect(intel).toContain('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm')
    expect(fileRichiesti('win32', 'arm64').file.some((f) => f.includes('sqlite-vec-windows'))).toBe(false)
  })

  it('segnala un solo file mancante, e un file vuoto come mancante', () => {
    const { file } = fileRichiesti('win32', 'x64')
    const radice = risorseFinte(file.filter((f) => !f.endsWith('vec0.dll')))
    writeFileSync(join(radice, 'modelli', 'multilingual-e5-small', 'config.json'), '')
    expect(controllaPacchetto(radice, 'win32', 'x64').mancanti).toEqual(['modelli/multilingual-e5-small/config.json', 'node_modules/sqlite-vec-windows-x64/vec0.dll'])
  })

  it('per le combinazioni che non conosce controlla solo il modello e avvisa', () => {
    const { file, avvisi } = fileRichiesti('darwin', 'universal')
    expect(file.every((f) => !f.includes('napi-v6') && !f.includes('sqlite-vec-'))).toBe(true)
    expect(avvisi).toEqual(['parti native dei Documenti non controllate per darwin-universal: solo il modello'])
  })

  it('trova le risorse dentro l’app sul Mac e accanto all’eseguibile altrove', () => {
    expect(cartellaRisorse('/uscita', 'darwin', 'Arnia')).toBe(join('/uscita', 'Arnia.app', 'Contents', 'Resources'))
    expect(cartellaRisorse('/uscita', 'win32', 'Arnia')).toBe(join('/uscita', 'resources'))
  })
})
