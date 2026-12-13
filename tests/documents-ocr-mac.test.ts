// L'aiutante OCR vero del Mac (build/ocr/mac/arnia-ocr), con Vision: solo su darwin.
import { execFileSync } from 'node:child_process'
import { existsSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cartellaTemporanea } from './fixtures/cartelle'
import { createOcr, OcrError, type Ocr } from '../src/documents/ocr'

const build = join(__dirname, '..', 'build')
const helper = join(build, 'ocr', 'mac', 'arnia-ocr')
const fx = (name: string) => join(__dirname, 'fixtures', 'documenti', name)

/** Un PDF di una pagina da 5000 × 5000 punti (quasi 70 pollici) con una riga di testo vettoriale. */
function bigPdf(): Buffer {
  const content = 'BT /F1 200 Tf 200 2500 Td (Il contratto scade a marzo) Tj ET'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 5000 5000] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ]
  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, i) => {
    offsets.push(pdf.length)
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf, 'latin1')
}

describe.skipIf(process.platform !== 'darwin')('OCR del sistema: l\'aiutante del Mac', () => {
  let ocr: Ocr
  beforeAll(() => {
    // Si ricompila se manca o se il sorgente è più nuovo del binario.
    const stale = !existsSync(helper) || statSync(join(build, 'ocr', 'mac', 'arnia-ocr.swift')).mtimeMs > statSync(helper).mtimeMs
    if (stale) execFileSync('sh', [join(build, 'ocr', 'mac', 'compila.sh')], { stdio: 'inherit' })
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

  it('legge una foto HEIC del telefono', async () => {
    const pages = await ocr.read(fx('foto.heic'), null)
    expect(pages[0].text).toContain('contratto')
    expect(pages[0].text).toContain('marzo')
  }, 60_000)

  it('una pagina enorme si legge a meno di 300 dpi invece di rinunciare', async () => {
    const dir = cartellaTemporanea('arnia-ocr-')
    const file = join(dir, 'grande.pdf')
    writeFileSync(file, bigPdf())
    const pages = await ocr.read(file, [1])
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
