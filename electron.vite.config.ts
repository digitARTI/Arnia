import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

// Il pacchetto esclude node_modules (electron-builder.yml): le dipendenze del processo principale
// e del motore vanno dentro il bundle, altrimenti l'app impacchettata non trova `zod` e non parte.
// Eccezione: le parti native dei Documenti hanno file `.node` / `.dylib` / `.dll`, che non stanno in un bundle né in un
// asar. `onnxruntime-node` (con `onnxruntime-common`, che transformers.js deve condividere con lui) e `sqlite-vec` restano
// esterni: electron-builder.yml li copia in Resources/node_modules, dove `require` li trova risalendo da app.asar.
// `sharp` (immagini, nativo) non serve: al suo posto un modulo vuoto (src/documents/sharp-assente.ts).
const nativi = ['onnxruntime-node', 'onnxruntime-common', 'sqlite-vec']

export default defineConfig({
  // Tre ingressi nel processo principale: l'app, il motore e i Documenti (due utilityProcess, src/engine e src/documents).
  main: {
    resolve: { alias: { sharp: new URL('./src/documents/sharp-assente.ts', import.meta.url).pathname } },
    build: {
      externalizeDeps: false,
      rollupOptions: {
        input: { index: 'src/main/index.ts', engine: 'src/engine/index.ts', documents: 'src/documents/index.ts' },
        external: ['electron', /^node:/, ...nativi],
      },
    },
  },
  preload: { build: { externalizeDeps: false, rollupOptions: { external: ['electron', /^node:/] } } },
  // Il renderer minificato pesa circa la metà (da 1,06 MB a ~520 KB).
  renderer: { plugins: [react()], build: { minify: true } },
})
