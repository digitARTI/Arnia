// @vitest-environment node
// Controlli sul codice del processo principale: ciò che non si può provare senza avviare Electron.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { contentSecurityPolicy } from '../src/main/csp'

const mainDir = join(__dirname, '..', 'src', 'main')
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []))

describe('configurazione di Electron (punto 10)', () => {
  it('le variabili ARNIA_* e l’indirizzo di sviluppo si leggono solo attraverso dev.ts, che le spegne nell’app installata', () => {
    for (const file of sources(mainDir)) {
      if (file.endsWith('dev.ts')) continue
      const text = readFileSync(file, 'utf8')
      expect([file, /process\.env\.(ARNIA_\w+|ELECTRON_RENDERER_URL)/.test(text)]).toEqual([file, false])
    }
    const dev = readFileSync(join(mainDir, 'dev.ts'), 'utf8')
    expect(dev).toMatch(/app\.isPackaged \? undefined/)
  })

  it('l’interfaccia non riceve permessi del browser (fotocamera, microfono, posizione…)', () => {
    const index = readFileSync(join(mainDir, 'index.ts'), 'utf8')
    expect(index).toMatch(/setPermissionRequestHandler\(\(_webContents, _permission, callback\) => callback\(false\)\)/)
    expect(index).toMatch(/setPermissionCheckHandler\(\(\) => false\)/)
  })

  it('c’è una CSP anche in sviluppo, ed è stretta nell’app installata', () => {
    const index = readFileSync(join(mainDir, 'index.ts'), 'utf8')
    expect(index).not.toMatch(/if \(!devUrl\)/)
    const packaged = contentSecurityPolicy(undefined)
    expect(packaged).toContain("script-src 'self';")
    expect(packaged).toContain("connect-src 'none'")
    expect(packaged).toContain("object-src 'none'")
    const dev = contentSecurityPolicy('http://localhost:5173')
    expect(dev).toContain("object-src 'none'")
    expect(dev).toContain('connect-src http://localhost:5173 ws://localhost:5173')
    expect(dev).not.toContain('*')
  })
})
