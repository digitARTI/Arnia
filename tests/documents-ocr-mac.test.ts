// L'aiutante OCR vero del Mac (build/ocr/mac/arnia-ocr), con Vision: solo su darwin.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createOcr, OcrError, type Ocr } from '../src/documents/ocr'

const build = join(__dirname, '..', 'build')
const helper = join(build, 'ocr', 'mac', 'arnia-ocr')
const fx = (name: string) => join(__dirname, 'fixtures', 'documenti', name)

describe.skipIf(process.platform !== 'darwin')('OCR del sistema: l\'aiutante del Mac', () => {
  let ocr: Ocr
  beforeAll(() => {
    if (!existsSync(helper)) execFileSync('sh', [join(build, 'ocr', 'mac', 'compila.sh')], { stdio: 'inherit' })
    ocr = createOcr({ platform: 'darwin', resources: build })
  }, 300_000)
  afterAll(() => ocr?.close())

  it('legge scansione.pdf', async () => {
    const pages = await ocr.read(fx('scansione.pdf'), [1])
    expect(pages).toHaveLength(1)
    expect(pages[0].page).toBe(1)
    expect(pages[0].text).toContain('contratto')
    expect(pages[0].text).toContain('marzo')
  }, 60_000)

  it('legge foto.png', async () => {
    const pages = await ocr.read(fx('foto.png'), null)
    expect(pages).toHaveLength(1)
    expect(pages[0].page).toBeNull()
    expect(pages[0].text).toContain('contratto')
    expect(pages[0].text).toContain('marzo')
  }, 60_000)

  it('un file che non si legge è unreadable', async () => {
    const error = await ocr.read(fx('contratto.docx'), null).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(OcrError)
    expect((error as OcrError).code).toBe('unreadable')
    const missing = await ocr.read(fx('scansione.pdf'), [9]).catch((e: unknown) => e)
    expect((missing as OcrError).code).toBe('unreadable')
  }, 60_000)
})
