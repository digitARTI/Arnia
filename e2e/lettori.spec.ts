// Difetti trovati ascoltando Arnia con Grillo e NVDA su Windows (docs/prove-lettori.md), provati nella finestra vera:
// in jsdom lo sfondo inert non trattiene il fuoco, e questi difetti non si vedono.
import { expect, test } from '@playwright/test'
import { avviaArnia, chiudiArnia, MOD, scorciatoia, type Arnia } from './support/arnia'

let arnia: Arnia
test.beforeEach(async () => {
  arnia = await avviaArnia()
})
test.afterEach(async () => {
  await chiudiArnia(arnia)
})

test('dopo «Aggiungi modulo» il fuoco va sul modulo nuovo, non torna su quello da cui si era partiti', async () => {
  const { page } = arnia
  await expect(page.getByRole('treeitem', { name: /^Domanda\./ })).toBeFocused()
  await scorciatoia(arnia, `${MOD}+Shift+A`)
  await expect(page.getByRole('dialog', { name: 'Aggiungi modulo' })).toBeVisible()
  await page.keyboard.type('risp')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('treeitem', { name: /^Risposta 2\./ })).toBeFocused()
})
