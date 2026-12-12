// La finestra principale dopo il restyle sul modello di Tassello (docs/superpowers/specs/2026-12-12-restyle-tassello-design.md):
// schermate nelle due esperienze, di giorno e di sera, per il confronto a vista.
import { expect, test } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { controlla } from './support/axe'
import { apriProgetto, avviaArnia, chiudiArnia, finiteLeAnimazioni, MOD, progettoDiProva, ROOT, scorciatoia, type Arnia } from './support/arnia'

const SCHERMATE = join(ROOT, 'test-results', 'schermate-finestra')

let arnia: Arnia
test.beforeEach(async () => {
  arnia = await avviaArnia()
  await apriProgetto(arnia, progettoDiProva('agente-documenti', 'locale'))
})
test.afterEach(async () => {
  await chiudiArnia(arnia)
})

async function imposta(arnia: Arnia, ui: 'visual' | 'essential') {
  if ((await arnia.page.locator('html').getAttribute('data-ui')) !== ui) await scorciatoia(arnia, `${MOD}+Shift+E`)
}

for (const ui of ['visual', 'essential'] as const) {
  for (const tema of ['light', 'dark'] as const) {
    test(`schermata: ${ui === 'visual' ? 'visiva' : 'essenziale'}, ${tema === 'light' ? 'chiaro' : 'scuro'}`, async () => {
      const { page } = arnia
      await page.setViewportSize({ width: 1440, height: 900 })
      await imposta(arnia, ui)
      await page.emulateMedia({ colorScheme: tema, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-ui', ui)
      await page.getByRole('treeitem').nth(1).focus()
      await finiteLeAnimazioni(page)
      await controlla(page, `finestra principale, ${ui}, ${tema}`)
      mkdirSync(SCHERMATE, { recursive: true })
      await page.screenshot({ path: join(SCHERMATE, `principale-${ui}-${tema}.png`) })
      // Tre colonne di riquadri: Moduli a sinistra, Diagramma al centro, Proprietà a destra, allineati in alto.
      const box = async (zona: string) => (await page.locator(`[data-zone="${zona}"]`).boundingBox())!
      const [libreria, diagramma, proprieta] = [await box('library'), await box('diagram'), await box('properties')]
      expect(Math.abs(libreria.y - diagramma.y)).toBeLessThanOrEqual(1)
      expect(Math.abs(proprieta.y - diagramma.y)).toBeLessThanOrEqual(1)
      expect(libreria.x + libreria.width).toBeLessThan(diagramma.x)
      expect(diagramma.x + diagramma.width).toBeLessThan(proprieta.x)
    })
  }
}

test('al 200% la finestra scorre in verticale e mai in orizzontale', async () => {
  const { page } = arnia
  await page.setViewportSize({ width: 640, height: 450 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%'
  })
  await finiteLeAnimazioni(page)
  mkdirSync(SCHERMATE, { recursive: true })
  await page.screenshot({ path: join(SCHERMATE, 'principale-zoom-200.png'), fullPage: true })
  const largo = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(largo).toBeLessThanOrEqual(0)
  const impostazioni = page.getByRole('group', { name: 'Barra di stato' }).getByRole('button', { name: 'Impostazioni' })
  await impostazioni.focus()
  await expect(impostazioni).toBeInViewport()
})
