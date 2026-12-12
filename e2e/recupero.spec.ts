// Porta in Playwright la prova di arresto e recupero (ARNIA_PROVA=arresto e recupero):
// l'app viene terminata di colpo con modifiche non salvate e al riavvio le ritrova.
import { expect, test } from '@playwright/test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { annuncio, apriProgetto, avviaArnia, cartellaTemporanea, finestreDiSistema, MOD, progettoDiProva, scorciatoia, terminaArnia } from './support/arnia'

test('dopo un arresto improvviso le modifiche non salvate si recuperano', async () => {
  const dati = cartellaTemporanea()
  const primo = await avviaArnia({ dati })
  const file = progettoDiProva('assistente', 'ollama')
  await apriProgetto(primo, file)
  const tree = primo.page.getByRole('tree')
  await tree.getByRole('treeitem', { name: /^Modello\./ }).focus()
  await scorciatoia(primo, `${MOD}+D`)
  await expect(annuncio(primo.page)).toContainText('duplicato come Modello 2')
  await expect(primo.page).toHaveTitle(/^•/)
  // La bozza viene scritta poco dopo la modifica.
  await expect.poll(() => existsSync(join(dati, 'bozza.json')), { timeout: 10_000 }).toBe(true)
  terminaArnia(primo.app)
  await primo.app.waitForEvent('close').catch(() => {})

  const secondo = await avviaArnia({ dati })
  try {
    await expect(annuncio(secondo.page)).toContainText('Recuperato Assistente, con le modifiche non salvate')
    await expect(secondo.page.getByRole('tree').getByRole('treeitem', { name: /^Modello 2\./ })).toBeVisible()
    await expect(secondo.page).toHaveTitle(/^•/)
    // Salvato, la bozza sparisce.
    await finestreDiSistema(secondo.app, { salva: file })
    await scorciatoia(secondo, `${MOD}+S`)
    await expect(secondo.page).not.toHaveTitle(/^•/)
    await expect.poll(() => existsSync(join(dati, 'bozza.json'))).toBe(false)
  } finally {
    await secondo.app.close()
  }
})
