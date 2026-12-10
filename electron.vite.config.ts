import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

export default defineConfig({
  main: {},
  preload: {},
  // Il renderer minificato pesa circa la metà (da 1,06 MB a ~520 KB).
  renderer: { plugins: [react()], build: { minify: true } },
})
