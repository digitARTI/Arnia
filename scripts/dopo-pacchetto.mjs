// Gancio afterPack di electron-builder (electron-builder.yml), prima della firma.
// 1. Il motore WebAssembly di onnxruntime-web serve solo al Mac Intel, dove onnxruntime-node non ha la libreria
//    (src/documents/embedder.ts): si toglie dal solo pacchetto Mac arm64. Le sezioni mac di electron-builder.yml
//    valgono per tutte le architetture; per altre (universal) si lascia e si avvisa.
// 2. Controlla che nel pacchetto ci sia ciò che serve ai Documenti (scripts/controllo-pacchetto.mjs): se manca
//    qualcosa, il pacchetto si ferma.
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import builder from 'electron-builder'
import { cartellaRisorse, controllaPacchetto } from './controllo-pacchetto.mjs'

const { Arch } = builder

export default async function dopoPacchetto(context) {
  const piattaforma = context.electronPlatformName
  const arch = Arch[context.arch]
  const risorse = cartellaRisorse(context.appOutDir, piattaforma, context.packager.appInfo.productFilename)
  if (piattaforma === 'darwin') {
    if (context.arch === Arch.arm64) {
      rmSync(join(risorse, 'node_modules', 'onnxruntime-web'), { recursive: true, force: true })
      console.log('  • tolto onnxruntime-web (solo per il Mac Intel) da arm64')
    } else if (context.arch !== Arch.x64) {
      console.warn(`  • onnxruntime-web lasciato nel pacchetto ${arch}: serve al Mac Intel`)
    }
  }
  const { mancanti, avvisi } = controllaPacchetto(risorse, piattaforma, arch)
  for (const avviso of avvisi) console.warn(`  • ${avviso}`)
  if (mancanti.length > 0) {
    throw new Error(`Nel pacchetto ${piattaforma}-${arch} mancano i file dei Documenti:\n${mancanti.map((m) => `  - ${m}`).join('\n')}`)
  }
  console.log(`  • Documenti: nel pacchetto ${piattaforma}-${arch} c'è tutto`)
}
