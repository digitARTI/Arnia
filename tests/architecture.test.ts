// I confini tra i processi (docs/tappa-3.md, sezione 2): chi può importare che cosa.
// Si controllano i sorgenti, così un import sbagliato si vede prima di eseguire l'app.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const root = join(__dirname, '..')
const filesOf = (dir: string): string[] =>
  readdirSync(join(root, dir)).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(join(root, path)).isDirectory()) return filesOf(path)
    return /\.(ts|tsx)$/.test(name) ? [path] : []
  })
const read = (path: string) => readFileSync(join(root, path), 'utf8')
/** I moduli importati da un file (import e export … from). */
const importsOf = (path: string): string[] =>
  [...read(path).matchAll(/^\s*(?:import|export)\b[^'"]*?from\s+['"]([^'"]+)['"]|^\s*import\s+['"]([^'"]+)['"]/gm)].map((m) => m[1] ?? m[2])

describe('confini tra interfaccia, principale e motore', () => {
  it("l'interfaccia non esegue progetti: non importa runProject né il motore", () => {
    for (const file of filesOf('src/renderer')) {
      const text = read(file)
      expect(text, file).not.toMatch(/\brunProject\b/)
      for (const spec of importsOf(file)) {
        expect(spec, file).not.toMatch(/(^|\/)engine\/|^electron$|^node:/)
      }
    }
  })

  it('il preload non ha più beginRun, endRun e runTool', () => {
    const preload = read('src/preload/index.ts')
    for (const name of ['beginRun', 'endRun', 'runTool', "'run:begin'", "'run:end'", "'tool:run'"]) expect(preload).not.toContain(name)
    for (const name of ['startRun', 'answerRun', 'stopRun']) expect(preload).toContain(name)
  })

  it("il motore e i documenti non importano Electron, e solo i loro archivi usano node:sqlite", () => {
    for (const file of filesOf('src/engine')) {
      const specs = importsOf(file)
      expect(specs, file).not.toContain('electron')
      if (relative('src/engine', file) !== 'store.ts') expect(specs, file).not.toContain('node:sqlite')
    }
    for (const file of filesOf('src/documents')) {
      const specs = importsOf(file)
      expect(specs, file).not.toContain('electron')
      if (!['store.ts', 'memory-store.ts'].includes(relative('src/documents', file))) expect(specs, file).not.toContain('node:sqlite')
    }
    for (const dir of ['src/main', 'src/shared', 'src/renderer', 'src/preload']) {
      for (const file of filesOf(dir)) expect(importsOf(file), file).not.toContain('node:sqlite')
    }
  })

  it('ogni canale IPC si registra una volta sola, e mai dentro la creazione di una finestra', () => {
    const channels = new Map<string, string[]>()
    for (const file of filesOf('src/main')) {
      for (const m of read(file).matchAll(/ipcMain\.(?:handle|on)\(\s*'([^']+)'/g)) {
        channels.set(m[1], [...(channels.get(m[1]) ?? []), file])
      }
    }
    expect(channels.size).toBeGreaterThan(20)
    for (const [channel, where] of channels) expect(where, channel).toHaveLength(1)
    for (const file of ['src/main/index.ts', 'src/main/windows.ts']) expect(read(file), file).not.toMatch(/ipcMain\./)
    expect([...channels.keys()]).toEqual(expect.arrayContaining(['run:start', 'run:answer', 'run:stop']))
    for (const gone of ['run:begin', 'run:end', 'tool:run']) expect(channels.has(gone), gone).toBe(false)
  })
})
