// Gancio afterPack di electron-builder (electron-builder.yml). Il motore WebAssembly di onnxruntime-web serve solo
// al Mac Intel, dove onnxruntime-node non ha la libreria (src/documents/embedder.ts): dal pacchetto Mac arm64 si
// toglie, prima della firma. Le sezioni mac di electron-builder.yml valgono per tutte e due le architetture.
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import builder from 'electron-builder'

const { Arch } = builder

export default async function dopoPacchetto(context) {
  if (context.electronPlatformName !== 'darwin' || context.arch === Arch.x64) return
  const app = `${context.packager.appInfo.productFilename}.app`
  const web = join(context.appOutDir, app, 'Contents', 'Resources', 'node_modules', 'onnxruntime-web')
  rmSync(web, { recursive: true, force: true })
  console.log(`  • tolto onnxruntime-web (solo per il Mac Intel) da ${Arch[context.arch]}`)
}
