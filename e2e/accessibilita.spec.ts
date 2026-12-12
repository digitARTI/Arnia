// Controllo automatico con axe-core in Chromium vero: a differenza delle prove in jsdom,
// qui si calcolano gli stili, quindi si può controllare anche il contrasto dei colori.
import { expect, test } from '@playwright/test'
import { controlla } from './support/axe'
import { aggiungiServizio, apriProgetto, avviaArnia, chiudiArnia, esegui, FINE, annuncio, MOD, progettoDiProva, type Arnia, scorciatoia } from './support/arnia'
import { avviaFintoModello, type FintoModello } from './support/finto-modello'

let arnia: Arnia
let modello: FintoModello
test.beforeEach(async () => {
  modello = await avviaFintoModello()
  arnia = await avviaArnia()
})
test.afterEach(async () => {
  await chiudiArnia(arnia)
  await modello.chiudi()
})

for (const tema of ['light', 'dark'] as const) {
  test(`schermata principale e finestre, tema ${tema === 'light' ? 'chiaro' : 'scuro'}`, async () => {
    const { page } = arnia
    await page.emulateMedia({ colorScheme: tema })
    await controlla(page, 'schermata principale')

    await scorciatoia(arnia, `${MOD}+Shift+N`)
    await expect(page.getByRole('dialog', { name: 'Da quale template vuoi partire?' })).toBeVisible()
    await controlla(page, 'scelta del template')
    await page.keyboard.press('Escape')

    await scorciatoia(arnia, `${MOD}+Comma`)
    await expect(page.getByRole('dialog', { name: 'Impostazioni' })).toBeVisible()
    await controlla(page, 'Impostazioni')
    await page.keyboard.press('Escape')

    await page.keyboard.press('F1')
    await expect(page.getByRole('dialog')).toBeVisible()
    await controlla(page, 'Guida rapida')
    await page.keyboard.press('Escape')

    // L'esperienza essenziale usa gli stessi colori con un'altra disposizione: si controlla anche lei.
    await scorciatoia(arnia, `${MOD}+Shift+E`)
    await expect(page.locator('html')).toHaveAttribute('data-ui', 'essential')
    await controlla(page, 'schermata principale, esperienza essenziale')
  })
}

test('dopo un’esecuzione, con Registro e risultato', async () => {
  const { page } = arnia
  const servizio = await aggiungiServizio(page, modello.baseUrl)
  await apriProgetto(arnia, progettoDiProva('assistente', servizio))
  await esegui(page, 'Ciao')
  await expect(annuncio(page)).toHaveText(FINE)
  await controlla(page, 'Registro dopo l’esecuzione')
})
