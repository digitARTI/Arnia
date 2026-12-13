import { defineConfig } from '@playwright/test'

// Prove end-to-end: avviano l'app compilata (npm run build) con Playwright _electron.
export default defineConfig({
  testDir: 'e2e',
  // Le cartelle temporanee delle prove si cancellano alla fine del giro, anche se una prova fallisce.
  globalSetup: './e2e/support/pulizia.ts',
  // Una sola app per volta: ogni prova apre una finestra vera e la tastiera è condivisa.
  workers: 1,
  fullyParallel: false,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { trace: 'retain-on-failure', screenshot: 'only-on-failure' },
})
