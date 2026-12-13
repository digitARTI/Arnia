// La seconda tappa del linguaggio comune nella finestra vera (docs/superpowers/specs/2026-12-13-linguaggio-comune-tappa-2-design.md):
// le finestre aperte da un modulo, "Che cosa può fare", le Impostazioni a gruppi, la pagina Progetti e il passo 5 della
// configurazione guidata. Per ognuna axe e tre schermate: tema chiaro, tema scuro, colori forzati. In più un'Approvazione
// con un nome di 60 caratteri al 200%: niente scorre di lato e l'etichetta del testo resta tutta sopra il campo.
// Il pannello Automazioni ha le sue schermate in pannello-automazioni.spec.ts.
import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { controlla } from './support/axe'
import { avviaArnia, cartellaTemporanea, chiudiArnia, finestreDiSistema, finiteLeAnimazioni, MOD, ROOT, scorciatoia, type Arnia } from './support/arnia'

const SCHERMATE = join(ROOT, 'test-results', 'schermate-linguaggio-2')
const LUNGO = 'Controlla con calma la risposta prima di mandarla al cliente'

/** Domanda → Approvazione (con il nome lungo) → Risposta; il rifiuto va in un'altra Risposta. */
function progetto(cartella: string, file = 'approvazione.arnia.json'): string {
  const link = (from: string, fromPort: string, to: string, toPort: string) => ({ from: { module: from, port: fromPort }, to: { module: to, port: toPort } })
  const project = {
    format: 'arnia.project',
    version: 1,
    id: 'linguaggio-2',
    name: 'Bozza da approvare',
    description: 'Chiede un testo e lo fa approvare prima di mostrarlo.',
    permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
    modules: [
      { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Che cosa vuoi scrivere?' } },
      { id: 'controllo', type: 'approval', name: LUNGO, config: { message: 'Va bene questo testo?' } },
      { id: 'risposta', type: 'output', name: 'Risposta', config: { format: 'plain' } },
      { id: 'scartato', type: 'output', name: 'Scartato', config: { format: 'plain' } },
    ],
    connections: [link('domanda', 'text', 'controllo', 'text'), link('controllo', 'approved', 'risposta', 'text'), link('controllo', 'rejected', 'scartato', 'text')],
  }
  const path = join(cartella, file)
  writeFileSync(path, JSON.stringify(project, null, 2))
  return path
}

/** axe e tre schermate della stessa cosa: chiaro, scuro, colori forzati. Alla fine la pagina torna chiara. */
async function treSchermate(page: Page, nome: string) {
  mkdirSync(SCHERMATE, { recursive: true })
  for (const [tema, media] of [
    ['chiaro', { colorScheme: 'light', forcedColors: 'none' }],
    ['scuro', { colorScheme: 'dark', forcedColors: 'none' }],
    ['colori-forzati', { colorScheme: 'light', forcedColors: 'active' }],
  ] as const) {
    await page.emulateMedia({ ...media, reducedMotion: 'reduce' })
    await finiteLeAnimazioni(page)
    if (tema !== 'colori-forzati') await controlla(page, `${nome}, ${tema}`)
    await page.screenshot({ path: join(SCHERMATE, `${nome}-${tema}.png`) })
  }
  await page.emulateMedia({ colorScheme: 'light', forcedColors: 'none', reducedMotion: 'reduce' })
}

let arnia: Arnia | undefined
test.afterEach(async () => {
  if (arnia) await chiudiArnia(arnia)
  arnia = undefined
})

test('le finestre del progetto: Che cosa può fare, Impostazioni, Domanda e Approvazione', async () => {
  arnia = await avviaArnia()
  const { page } = arnia
  await page.setViewportSize({ width: 1280, height: 860 })

  await finestreDiSistema(arnia.app, { apri: progetto(cartellaTemporanea()) })
  await scorciatoia(arnia, `${MOD}+O`)
  const poteri = page.getByRole('dialog', { name: /^Che cosa può fare / })
  await expect(poteri.getByRole('button', { name: 'Ho capito' })).toBeVisible()
  await expect(poteri).toContainText('Si ferma per farti approvare')
  await treSchermate(page, 'che-cosa-puo-fare')
  await page.keyboard.press('Escape')
  await expect(poteri).toBeHidden()

  await scorciatoia(arnia, `${MOD}+Comma`)
  const impostazioni = page.getByRole('dialog', { name: 'Impostazioni' })
  await impostazioni.getByRole('tab', { name: 'Aspetto' }).click()
  await expect(impostazioni.getByRole('combobox', { name: 'Tema' })).toBeVisible()
  await treSchermate(page, 'impostazioni-aspetto')
  await page.keyboard.press('Escape')
  await expect(impostazioni).toBeHidden()

  await page.keyboard.press('F5')
  const domanda = page.getByRole('dialog', { name: 'Che cosa vuoi scrivere?' })
  await expect(domanda.getByRole('textbox', { name: 'La tua risposta' })).toBeFocused()
  await treSchermate(page, 'domanda')
  await page.keyboard.type('Grazie per l’ordine, arriva lunedì.')
  await page.keyboard.press('Enter')

  const approva = page.getByRole('dialog', { name: 'Va bene questo testo?' })
  await expect(approva.getByRole('button', { name: 'Approva' })).toBeVisible()
  await treSchermate(page, 'approvazione')

  // [RF 5] Al 200%, con il nome lungo: niente scorre di lato e l'etichetta sta tutta sopra il campo.
  expect(LUNGO.length).toBeGreaterThanOrEqual(60)
  await page.setViewportSize({ width: 640, height: 450 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%'
  })
  await finiteLeAnimazioni(page)
  await page.screenshot({ path: join(SCHERMATE, 'approvazione-zoom-200.png'), fullPage: true })
  const largo = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(largo).toBeLessThanOrEqual(0)
  const etichetta = await approva.locator('.review-label > span').boundingBox()
  const campo = await approva.getByRole('textbox').boundingBox()
  expect(etichetta && campo).toBeTruthy()
  expect(etichetta!.y + etichetta!.height).toBeLessThanOrEqual(campo!.y + 0.5)
  // L'intestazione del modulo, con il nome lungo, sta tutta sopra il titolo e non lo copre.
  const testa = await approva.locator('.module-header').boundingBox()
  const domandaTitolo = await approva.getByRole('heading', { name: 'Va bene questo testo?' }).boundingBox()
  expect(testa && domandaTitolo).toBeTruthy()
  expect(testa!.y + testa!.height).toBeLessThanOrEqual(domandaTitolo!.y + 0.5)
  // La finestra è più alta dello schermo: scorre, e Approva si raggiunge.
  const bottone = approva.getByRole('button', { name: 'Approva' })
  await bottone.scrollIntoViewIfNeeded()
  await expect(bottone).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: join(SCHERMATE, 'approvazione-zoom-200-fondo.png') })
})

test('la pagina Progetti dice di che cosa è fatto ogni progetto', async () => {
  const dati = cartellaTemporanea()
  mkdirSync(join(dati, 'Progetti'), { recursive: true })
  progetto(join(dati, 'Progetti'))
  arnia = await avviaArnia({ dati, pagina: 'automatica', impostazioni: { onboarded: true, migrated: true } })
  const { page } = arnia
  await page.setViewportSize({ width: 1280, height: 860 })
  const tabella = page.getByRole('table', { name: 'Progetti' })
  await expect(tabella.getByRole('cell', { name: 'parte, decide la strada, risponde' })).toBeVisible()
  await treSchermate(page, 'progetti')
})

test('la configurazione guidata, passo 5: come è fatto un progetto', async () => {
  arnia = await avviaArnia({ pagina: 'automatica', impostazioni: { onboarded: false } })
  const { page } = arnia
  await page.setViewportSize({ width: 1280, height: 860 })
  const titolo = page.getByRole('heading', { level: 1 })
  await expect(titolo).toHaveText('Benvenuto in Arnia, passo 1 di 6')
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Avanti' }).click()
  await expect(titolo).toHaveText('Come è fatto un progetto, passo 5 di 6')
  await expect(page.getByRole('list', { name: 'Le famiglie dei moduli' }).getByRole('listitem')).toHaveCount(6)
  await treSchermate(page, 'benvenuto-passo-5')
})
