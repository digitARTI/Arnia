// Le schede e i campi che compaiono quando servono, nella finestra vera
// (docs/superpowers/specs/2026-12-13-schede-e-campi-design.md): schermate di giorno, di sera, con i colori forzati
// e al 200%; axe pulito; al 200% le schede vanno a capo e nessuna resta coperta.
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { controlla } from './support/axe'
import { aggiungiServizio, apriProgetto, avviaArnia, cartellaTemporanea, chiudiArnia, finiteLeAnimazioni, ROOT, type Arnia } from './support/arnia'
import { avviaFintoModello, type FintoModello } from './support/finto-modello'

const SCHERMATE = join(ROOT, 'test-results', 'schermate-schede')

/** Un Agente in rete senza prezzo, sotto un limite di spesa: le quattro schede e un problema in "Costi e riserva". */
function progetto(servizio: string): string {
  const project = {
    format: 'arnia.project',
    version: 1,
    id: 'schede',
    name: 'Schede',
    description: 'Prova delle schede.',
    permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: 1, maxMinutes: 10 },
    modules: [
      { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Che cosa?' } },
      { id: 'agente', type: 'agent', name: 'Agente', config: { profile: servizio, model: 'finto', web: true } },
      { id: 'risposta', type: 'output', name: 'Risposta', config: { format: 'plain' } },
    ],
    connections: [
      { from: { module: 'domanda', port: 'text' }, to: { module: 'agente', port: 'prompt' } },
      { from: { module: 'agente', port: 'text' }, to: { module: 'risposta', port: 'text' } },
    ],
  }
  const path = join(cartellaTemporanea(), 'schede.arnia.json')
  writeFileSync(path, JSON.stringify(project, null, 2))
  return path
}

/** Sceglie una voce del menu dell'app per nome. */
const voceDelMenu = (app: ElectronApplication, nome: string) =>
  app.evaluate(({ Menu }, nome) => {
    const cerca = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
      for (const item of items) {
        if (item.label === nome) return item
        const dentro = item.submenu ? cerca(item.submenu.items) : undefined
        if (dentro) return dentro
      }
      return undefined
    }
    const item = cerca(Menu.getApplicationMenu()?.items ?? [])
    if (!item) throw new Error(`voce assente: ${nome}`)
    item.click()
  }, nome)

let modello: FintoModello
let arnia: Arnia
test.beforeEach(async () => {
  modello = await avviaFintoModello()
  arnia = await avviaArnia()
  await apriProgetto(arnia, progetto(await aggiungiServizio(arnia.page, modello.baseUrl)))
})
test.afterEach(async () => {
  await chiudiArnia(arnia)
  await modello.chiudi()
})

const proprieta = (page: Page) => page.getByRole('form', { name: 'Proprietà di Agente' })
const foto = async (page: Page, nome: string) => {
  mkdirSync(SCHERMATE, { recursive: true })
  await page.screenshot({ path: join(SCHERMATE, `${nome}.png`) })
}

for (const tema of ['light', 'dark'] as const) {
  test(`Proprietà, modulo dell'automazione e guida a schede, ${tema === 'light' ? 'di giorno' : 'di sera'}`, async () => {
    const { page, app } = arnia
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.emulateMedia({ colorScheme: tema, reducedMotion: 'reduce' })
    await page.getByRole('treeitem', { name: /^Agente\./ }).focus()
    const form = proprieta(page)
    // In modalità semplice il problema sul prezzo mostra da sé le impostazioni avanzate.
    await expect(form.getByRole('tab')).toHaveText(['Modello', 'Cosa può usare', 'Costi e riserva, 1 problema', 'Se non riesce'])
    await form.getByRole('tab', { name: /^Costi e riserva/ }).click()
    await finiteLeAnimazioni(page)
    await controlla(page, `proprietà a schede, ${tema}`)
    await foto(page, `proprieta-${tema}`)

    await voceDelMenu(app, 'Nuova automazione da questo progetto')
    const modulo = page.getByRole('dialog', { name: /^Nuova automazione da Schede/ })
    await modulo.getByRole('tab', { name: 'Come gira' }).click()
    await expect(modulo.getByRole('textbox', { name: 'Al giorno' })).toBeVisible()
    await finiteLeAnimazioni(page)
    await controlla(page, `modulo dell'automazione a schede, ${tema}`)
    await foto(page, `automazione-${tema}`)
    await page.keyboard.press('Escape')
    await expect(modulo).toBeHidden()

    await page.keyboard.press('F1')
    const guida = page.getByRole('dialog', { name: 'Guida rapida' })
    await expect(guida.getByRole('tab')).toHaveCount(5)
    await page.keyboard.press('ArrowRight')
    await finiteLeAnimazioni(page)
    await controlla(page, `guida a schede, ${tema}`)
    await foto(page, `guida-${tema}`)
  })
}

test('con i colori forzati la scheda scelta si riconosce', async () => {
  const { page } = arnia
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' })
  await page.getByRole('treeitem', { name: /^Agente\./ }).focus()
  const scelta = proprieta(page).getByRole('tab', { selected: true })
  await expect(scelta).toHaveText('Modello')
  const contorno = await scelta.evaluate((el) => getComputedStyle(el).outlineStyle)
  expect(contorno).not.toBe('none')
  await controlla(page, 'proprietà a schede, colori forzati')
  await foto(page, 'proprieta-colori-forzati')
})

test('al 200% le schede vanno a capo e nessuna resta coperta', async () => {
  const { page } = arnia
  await page.setViewportSize({ width: 640, height: 450 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%'
  })
  await page.getByRole('treeitem', { name: /^Agente\./ }).focus()
  const schede = proprieta(page).getByRole('tab')
  await expect(schede).toHaveCount(4)
  for (const scheda of await schede.all()) {
    await scheda.scrollIntoViewIfNeeded()
    const libera = await scheda.evaluate((el) => {
      const box = el.getBoundingClientRect()
      const sopra = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
      return sopra === el || el.contains(sopra)
    })
    expect(libera).toBe(true)
  }
  const lato = await proprieta(page).evaluate((el) => el.scrollWidth - el.clientWidth)
  expect(lato).toBeLessThanOrEqual(1)
  await foto(page, 'proprieta-zoom-200')
})
