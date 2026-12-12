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

test('con i colori forzati la zona corrente, la scelta e il pulsante principale restano distinguibili', async () => {
  const { page } = arnia
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' })
  await page.getByRole('treeitem').nth(1).focus()
  await finiteLeAnimazioni(page)
  mkdirSync(SCHERMATE, { recursive: true })
  await page.screenshot({ path: join(SCHERMATE, 'principale-colori-forzati.png') })
  const stile = (selettore: string) =>
    page.locator(selettore).first().evaluate((el) => {
      const s = getComputedStyle(el)
      return { outline: s.outlineStyle, outlineWidth: s.outlineWidth, border: s.borderTopStyle, borderWidth: s.borderTopWidth }
    })
  const corrente = await stile('section[data-current]')
  expect(corrente.outline).toBe('solid')
  expect(parseFloat(corrente.outlineWidth)).toBeGreaterThanOrEqual(2)
  // Ogni zona ha un bordo, perché senza ombre e senza fuga colorata i riquadri si confonderebbero.
  const zona = await stile('section[data-zone="library"]')
  expect(zona.border).toBe('solid')
  // La cella scelta (qui anche con un problema) usa i colori di sistema, non il miele.
  const cella = await page.locator('.telaino-cell.is-selected .cell-rim').first().evaluate((el) => getComputedStyle(el).stroke)
  const evidenza = await page.evaluate(() => {
    const probe = document.createElement('div')
    probe.style.color = 'Highlight'
    document.body.append(probe)
    const c = getComputedStyle(probe).color
    probe.remove()
    return c
  })
  expect(cella).toBe(evidenza)
  // La scorciatoia sul pulsante principale si legge: colore diverso dallo sfondo.
  const tasti = await page.locator('.bar-primary .bar-face .bar-keys').evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el.closest('.bar-primary')!).backgroundColor])
  expect(tasti[0]).not.toBe(tasti[1])
  const esegui = await stile('.bar-primary')
  expect(esegui.border).toBe('solid')
  expect(parseFloat(esegui.borderWidth)).toBeGreaterThanOrEqual(2)
})

test('Esegui è largo quanto Ferma: quando parte un’esecuzione la barra non si muove', async () => {
  const { page } = arnia
  const misure = await page.locator('.bar-primary').evaluate((el) => {
    const w = (s: string) => el.querySelector(s)!.getBoundingClientRect().width
    return { posto: w('.bar-swap'), esegui: w('.bar-face'), ferma: w('.bar-ghost') }
  })
  expect(misure.ferma).toBeGreaterThan(0)
  expect(misure.posto).toBeGreaterThanOrEqual(Math.max(misure.esegui, misure.ferma) - 0.5)
})
