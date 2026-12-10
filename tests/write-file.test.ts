// @vitest-environment node
import { linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runTool } from '../src/main/tools'

let root: string
let folder: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'arnia-scrittura-'))
  folder = join(root, 'lavoro')
  mkdirSync(folder)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('scrittura di un file', () => {
  it('sostituisce il file senza toccare un collegamento fisso verso un file fuori dalla cartella', async () => {
    const outside = join(root, 'fuori.txt')
    writeFileSync(outside, 'originale')
    linkSync(outside, join(folder, 'dentro.txt'))
    await runTool('write_file', { path: 'dentro.txt', content: 'nuovo' }, { folder })
    expect(readFileSync(join(folder, 'dentro.txt'), 'utf8')).toBe('nuovo')
    expect(readFileSync(outside, 'utf8')).toBe('originale')
  })

  it('non lascia file temporanei', async () => {
    await runTool('write_file', { path: 'a.txt', content: 'uno' }, { folder })
    await runTool('write_file', { path: 'a.txt', content: 'due' }, { folder })
    expect(readdirSync(folder)).toEqual(['a.txt'])
    expect(readFileSync(join(folder, 'a.txt'), 'utf8')).toBe('due')
  })
})
