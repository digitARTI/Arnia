import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

// Il pacchetto esclude node_modules (electron-builder.yml): le dipendenze del processo principale
// e del motore vanno dentro il bundle, altrimenti l'app impacchettata non trova `zod` e non parte.
export default defineConfig({
  // Due ingressi nel processo principale: l'app e il motore (utilityProcess, src/engine).
  main: {
    build: {
      externalizeDeps: false,
      rollupOptions: {
        input: { index: 'src/main/index.ts', engine: 'src/engine/index.ts' },
        external: ['electron', /^node:/],
      },
    },
  },
  preload: { build: { externalizeDeps: false, rollupOptions: { external: ['electron', /^node:/] } } },
  // Il renderer minificato pesa circa la metà (da 1,06 MB a ~520 KB).
  renderer: { plugins: [react()], build: { minify: true } },
})
