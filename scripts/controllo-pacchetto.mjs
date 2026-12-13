// Che cosa deve esserci nelle risorse di un pacchetto perché i Documenti funzionino (electron-builder.yml,
// extraResources), per piattaforma e architettura. Lo usa scripts/dopo-pacchetto.mjs dopo ogni pacchetto: se manca
// qualcosa, il pacchetto si ferma invece di uscire senza ricerca per significato.
// Ripieghi voluti, che quindi non si chiedono: sqlite-vec sul Mac Intel (c'è solo se il pacchetto è costruito su un
// Mac Intel; altrimenti i vettori si confrontano in memoria) e su Windows ARM (non esiste sqlite-vec-windows-arm64).
import { readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const MODELLO = 'modelli/multilingual-e5-small'
const { files: FILE_DEL_MODELLO } = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'modello-e5.json'), 'utf8'))

/** I file da trovare sotto le risorse (percorsi con `/`) e gli avvisi per i casi che non si sanno controllare. */
export function fileRichiesti(piattaforma, arch) {
  const file = [
    ...Object.keys(FILE_DEL_MODELLO).map((nome) => `${MODELLO}/${nome}`),
    'node_modules/onnxruntime-common/package.json',
    'node_modules/onnxruntime-node/package.json',
    'node_modules/sqlite-vec/index.cjs',
  ]
  const avvisi = []
  const onnx = (os, librerie) => librerie.map((nome) => `node_modules/onnxruntime-node/bin/napi-v6/${os}/${arch}/${nome}`)
  if (piattaforma === 'darwin' && arch === 'arm64') {
    file.push(...onnx('darwin', ['onnxruntime_binding.node', 'libonnxruntime.1.dylib']))
    file.push('node_modules/sqlite-vec-darwin-arm64/vec0.dylib', 'ocr/mac/arnia-ocr')
  } else if (piattaforma === 'darwin' && arch === 'x64') {
    // onnxruntime-node non ha la libreria per il Mac Intel: lì l'embedder usa onnxruntime-web (WebAssembly).
    file.push(
      'node_modules/onnxruntime-web/package.json',
      'node_modules/onnxruntime-web/dist/ort.node.min.js',
      'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs',
      'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm',
      'node_modules/onnxruntime-web/node_modules/onnxruntime-common/package.json',
      'ocr/mac/arnia-ocr',
    )
  } else if (piattaforma === 'win32' && arch === 'x64') {
    file.push(...onnx('win32', ['onnxruntime_binding.node', 'onnxruntime.dll']))
    file.push('node_modules/sqlite-vec-windows-x64/vec0.dll', 'ocr/win/arnia-ocr.ps1')
  } else if (piattaforma === 'win32' && arch === 'arm64') {
    file.push(...onnx('win32', ['onnxruntime_binding.node', 'onnxruntime.dll']), 'ocr/win/arnia-ocr.ps1')
  } else {
    avvisi.push(`parti native dei Documenti non controllate per ${piattaforma}-${arch}: solo il modello`)
  }
  return { file, avvisi }
}

/** Le risorse di un pacchetto: dentro l'app sul Mac, accanto all'eseguibile altrove. */
export function cartellaRisorse(appOutDir, piattaforma, nomeApp) {
  return piattaforma === 'darwin' ? join(appOutDir, `${nomeApp}.app`, 'Contents', 'Resources') : join(appOutDir, 'resources')
}

/** I file richiesti che mancano (o sono vuoti) sotto `risorse`, e gli avvisi. */
export function controllaPacchetto(risorse, piattaforma, arch) {
  const { file, avvisi } = fileRichiesti(piattaforma, arch)
  const mancanti = file.filter((nome) => {
    try {
      return statSync(join(risorse, ...nome.split('/'))).size === 0
    } catch {
      return true
    }
  })
  return { mancanti, avvisi }
}
