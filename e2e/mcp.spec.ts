// Aggiunge dall'interfaccia il server MCP di prova (tests/fixtures/mcp-prova.mjs) e ne legge gli strumenti.
import { expect, test } from '@playwright/test'
import { join } from 'node:path'
import { annuncio, avviaArnia, chiudiArnia, MOD, ROOT, scorciatoia } from './support/arnia'

test('aggiunge un server MCP da tastiera e ne elenca gli strumenti', async () => {
  const arnia = await avviaArnia()
  const { page } = arnia
  // Sul Mac la scorciatoia passa dal menu nativo e arriva un attimo dopo: si scrive solo quando la ricerca ha il fuoco.
  const comandi = page.getByRole('dialog', { name: 'Tutti i comandi' })
  try {
    await scorciatoia(arnia, `${MOD}+Shift+P`)
    await expect(comandi.getByRole('textbox')).toBeFocused()
    await page.keyboard.type('server mcp')
    await page.keyboard.press('Enter')
    const elenco = page.getByRole('dialog', { name: 'Server MCP' })
    await expect(elenco.getByRole('option', { name: 'Aggiungi un server' })).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: 'Che tipo di server vuoi aggiungere?' })).toBeVisible()
    await page.keyboard.press('Enter')
    const modulo = page.getByRole('dialog', { name: 'Aggiungi un server: Programma su questo computer' })
    await expect(modulo.getByRole('textbox', { name: 'Nome' })).toBeFocused()
    await page.keyboard.type('Prova')
    await page.keyboard.press('Tab')
    await expect(modulo.getByRole('textbox', { name: 'Comando' })).toBeFocused()
    await page.keyboard.type(`"${process.execPath}" "${join(ROOT, 'tests/fixtures/mcp-prova.mjs')}"`)
    await page.keyboard.press('Enter')
    // Il server di prova dà i suoi strumenti in due pagine: devono arrivare tutti e quattro.
    await expect(annuncio(page)).toHaveText('Prova collegato: 4 strumenti.', { timeout: 30_000 })
    await scorciatoia(arnia, `${MOD}+Shift+P`)
    await expect(comandi.getByRole('textbox')).toBeFocused()
    await page.keyboard.type('server mcp')
    await page.keyboard.press('Enter')
    await expect(elenco.getByRole('option', { name: /^Prova/ })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(elenco).toBeHidden()
  } finally {
    await chiudiArnia(arnia)
  }
})
