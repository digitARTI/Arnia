// Porta in Playwright la prova con tasti veri (ARNIA_PROVA=tasti): template, struttura,
// zone, salvataggio. Le scorciatoie usano Ctrl su Windows e Linux, Cmd sul Mac.
import { expect, test } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { annuncio, avviaArnia, chiudiArnia, MOD, zonaAttiva, type Arnia, scorciatoia } from './support/arnia'

let arnia: Arnia
test.beforeEach(async () => {
  arnia = await avviaArnia()
})
test.afterEach(async () => {
  await chiudiArnia(arnia)
})

test('dal template al progetto salvato, solo con la tastiera', async () => {
  const { page } = arnia
  const tree = page.getByRole('tree')
  await expect(page.getByRole('treeitem').first()).toBeFocused()

  await scorciatoia(arnia, `${MOD}+Shift+N`)
  const templates = page.getByRole('dialog', { name: 'Da quale template vuoi partire?' })
  await expect(templates).toBeVisible()
  await expect(templates.getByRole('option', { name: /^Assistente\./ })).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(templates).toBeHidden()
  await expect(annuncio(page)).toContainText(/^Creato Riassunto di un testo/)
  await expect(tree).toHaveAccessibleName('Struttura di Riassunto di un testo')

  // Rinomina con F2: il campo prende il fuoco, Invio conferma.
  await page.keyboard.press('ArrowDown')
  await expect(tree.getByRole('treeitem', { name: /^Modello\./ })).toBeFocused()
  await page.keyboard.press('F2')
  const nome = page.getByRole('textbox').and(page.locator(':focus'))
  await nome.fill('Cervello')
  await page.keyboard.press('Enter')
  await expect(annuncio(page)).toHaveText('Modulo rinominato in Cervello.')
  await expect(tree.getByRole('treeitem', { name: /^Cervello\./ })).toBeFocused()

  // Aggiungi un modulo cercandolo, poi annulla.
  await scorciatoia(arnia, `${MOD}+Shift+A`)
  const aggiungi = page.getByRole('dialog', { name: 'Aggiungi modulo' })
  await expect(aggiungi.getByRole('searchbox', { name: 'Cerca' })).toBeFocused()
  await page.keyboard.type('risp')
  await expect(aggiungi.getByRole('option').first()).toHaveAccessibleName(/^Risposta\./)
  await page.keyboard.press('Enter')
  await expect(annuncio(page)).toContainText('Modulo Risposta')
  const moduli = await tree.getByRole('treeitem').count()
  await scorciatoia(arnia, `${MOD}+Z`)
  await expect(annuncio(page)).toContainText('Annullato')
  await expect(tree.getByRole('treeitem')).toHaveCount(moduli - 1)

  // Duplica ed elimina la copia.
  await expect(tree.getByRole('treeitem', { name: /^Cervello\./ })).toBeFocused()
  await scorciatoia(arnia, `${MOD}+D`)
  await expect(annuncio(page)).toContainText('duplicato come Cervello 2')
  await expect(tree.getByRole('treeitem', { name: /^Cervello 2\./ })).toBeFocused()
  await page.keyboard.press('Delete')
  await expect(annuncio(page)).toContainText('Modulo Cervello 2 eliminato')
  await expect(tree.getByRole('treeitem', { name: /^Cervello 2\./ })).toHaveCount(0)
  // Dopo l'eliminazione il fuoco resta nella Struttura, su un altro modulo.
  await expect(tree.getByRole('treeitem').and(page.locator(':focus'))).toHaveCount(1)

  // F6 gira per tutte le zone e torna alla Struttura: Documenti e Memoria vengono subito dopo (ZONES in ZoneSection.tsx).
  // Problemi c'è solo se ci sono problemi.
  const conProblemi = (await page.getByRole('region', { name: 'Problemi' }).count()) > 0
  const giro = ['Documenti', 'Memoria', 'Proprietà', ...(conProblemi ? ['Problemi'] : []), 'Registro', 'Diagramma', 'Moduli', 'Struttura']
  for (const zona of giro) {
    await page.keyboard.press('F6')
    await expect.poll(() => zonaAttiva(page)).toBe(zona)
  }
  await page.keyboard.press('Shift+F6')
  await expect.poll(() => zonaAttiva(page)).toBe('Moduli')
  await page.keyboard.press('F6')

  // Salva: il progetto nato dal template sta già nella cartella dei progetti, e Salva scrive lì senza chiedere.
  const file = join(arnia.dati, 'Progetti', 'riassunto-di-un-testo.arnia.json')
  expect(existsSync(file)).toBe(true)
  await scorciatoia(arnia, `${MOD}+S`)
  const names = () => (JSON.parse(readFileSync(file, 'utf8')) as { modules: { name: string }[] }).modules.map((m) => m.name)
  await expect.poll(names).toContain('Cervello')
  await expect(page).not.toHaveTitle(/^•/)
})

test('le finestre si aprono e si chiudono con la tastiera, e il fuoco torna dove era', async () => {
  const { page } = arnia
  const primo = page.getByRole('treeitem').first()
  await expect(primo).toBeFocused()

  await scorciatoia(arnia, `${MOD}+Comma`)
  const impostazioni = page.getByRole('dialog', { name: 'Impostazioni' })
  await expect(impostazioni).toBeVisible()
  await expect(impostazioni.getByRole('combobox', { name: 'Lingua' })).toHaveValue('it')
  await page.keyboard.press('Escape')
  await expect(impostazioni).toBeHidden()
  await expect(primo).toBeFocused()

  await scorciatoia(arnia, `${MOD}+Shift+P`)
  const comandi = page.getByRole('dialog', { name: 'Tutti i comandi' })
  await expect(comandi.getByRole('textbox')).toBeFocused()
  await page.keyboard.type('servizi')
  await expect(comandi.getByRole('option', { name: 'Servizi AI' })).toBeVisible()
  await page.keyboard.press('Enter')
  const servizi = page.getByRole('dialog', { name: 'Servizi AI' })
  await expect(servizi.getByRole('option', { name: /^Ollama/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(servizi).toBeHidden()

  await page.keyboard.press('F1')
  const guida = page.getByRole('dialog')
  await expect(guida).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(guida).toBeHidden()
  await expect(primo).toBeFocused()
})
