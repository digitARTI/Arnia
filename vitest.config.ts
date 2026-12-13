import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  test: {
    // jsdom senza @napi-rs/canvas (tests/fixtures/ambiente-jsdom.ts).
    environment: './tests/fixtures/ambiente-jsdom.ts',
    globals: true,
    include: ['tests/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      // prova-tasti.ts è la prova manuale con tasti veri (ARNIA_PROVA): la sostituiscono le prove in e2e/.
      exclude: ['src/main/prova-tasti.ts', 'src/**/*.d.ts'],
      reporter: ['text-summary', 'text', 'html', 'json-summary'],
      // Soglie iniziali (righe 80, rami 75); quelle per cartella si alzano dopo.
      thresholds: { lines: 80, branches: 75 },
    },
  },
})
