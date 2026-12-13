// La configurazione guidata al primo avvio, in Electron vero: cinque passi con la tastiera, axe a ogni passo
// in chiaro e in scuro, lo zoom al 200% e le schermate. Lo screen reader è finto (ARNIA_LETTORE=si).
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { avviaArnia, cartellaTemporanea, chiudiArnia, finiteLeAnimazioni, ROOT, type Arnia } from './support/arnia'

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']
const SCHERMATE = join(ROOT, 'test-results', 'schermate-onboarding')

let arnia: Arnia | null = null

test.afterEach(async () => {
  if (arnia) await chiudiArnia(arnia)
  arnia = null
})

async function controlla(page: Page, dove: string) {
  await finiteLeAnimazioni(page)
  for (const tema of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: tema, reducedMotion: 'reduce' })
    const risultato = await new AxeBuilder({ page }).setLegacyMode(true).withTags(WCAG).analyze()
    const violazioni = risultato.violations.map((v) => ({ regola: v.id, nodi: v.nodes.map((n) => `${n.target.join(' ')}: ${n.failureSummary?.split('\n')[1]?.trim() ?? ''}`) }))
    expect(violazioni, `violazioni di axe in ${dove}, ${tema}`).toEqual([])
  }
}

/** Tab fino al pulsante, poi Invio: come fa chi usa la tastiera. */
async function premi(page: Page, nome: string) {
  const pulsante = page.getByRole('button', { name: nome, exact: true })
  for (let i = 0; i < 30 && !(await pulsante.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab')
  await expect(pulsante).toBeFocused()
  await page.keyboard.press('Enter')
}

test('primo avvio: cinque passi con la tastiera, poi l’esempio nell’editor; al riavvio niente benvenuto', async () => {
  const dati = cartellaTemporanea()
  arnia = await avviaArnia({ dati, pagina: 'automatica', impostazioni: { onboarded: false }, env: { ARNIA_LETTORE: 'si' } })
  const { page } = arnia
  mkdirSync(SCHERMATE, { recursive: true })

  const titolo = page.getByRole('heading', { level: 1 })
  await expect(titolo).toHaveText('Benvenuto in Arnia, passo 1 di 6')
  await expect(titolo).toBeFocused()
  await controlla(page, 'passo 1')
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.screenshot({ path: join(SCHERMATE, 'benvenuto-1.png'), fullPage: true })

  await premi(page, 'Avanti')
  await expect(titolo).toHaveText('Come vuoi usare Arnia?, passo 2 di 6')
  await expect(titolo).toBeFocused()
  // Lo screen reader c'è: l'esperienza essenziale è proposta e già applicata.
  await expect(page.getByText('Ho visto che usi uno screen reader')).toBeVisible()
  await expect(page.getByRole('radio', { name: 'Essenziale' })).toBeChecked()
  await expect(page.locator('html')).toHaveAttribute('data-ui', 'essential')
  await controlla(page, 'passo 2')
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.screenshot({ path: join(SCHERMATE, 'benvenuto-2-scuro.png'), fullPage: true })

  await premi(page, 'Avanti')
  await expect(titolo).toHaveText('Aspetto, passo 3 di 6')
  await controlla(page, 'passo 3')

  await premi(page, 'Avanti')
  await expect(titolo).toHaveText('Il servizio AI, passo 4 di 6')
  // Ollama può esserci o no su questo computer: la pagina lo dice in tutti e due i casi.
  await expect(page.getByText(/Ollama (è sul tuo computer|non risponde)/)).toBeVisible()
  if (await page.getByText('Ollama non risponde').isVisible()) {
    await page.getByRole('radio', { name: 'Un servizio online con una chiave' }).check()
    await expect(page.getByRole('combobox', { name: 'Servizio' })).toBeVisible()
  }
  await controlla(page, 'passo 4')
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.screenshot({ path: join(SCHERMATE, 'benvenuto-4.png'), fullPage: true })

  await premi(page, 'Avanti')
  await expect(titolo).toHaveText('Come è fatto un progetto, passo 5 di 6')
  await expect(page.getByRole('list', { name: 'Le famiglie dei moduli' }).getByRole('listitem')).toHaveCount(6)
  await controlla(page, 'passo 5')
  await page.screenshot({ path: join(SCHERMATE, 'benvenuto-5.png'), fullPage: true })

  await premi(page, 'Avanti')
  await expect(titolo).toHaveText('Il primo progetto, passo 6 di 6')
  await expect(page.getByRole('radio', { name: 'Apri l’esempio guidato' })).toBeChecked()
  await controlla(page, 'passo 6')
  await page.screenshot({ path: join(SCHERMATE, 'benvenuto-6.png'), fullPage: true })

  await premi(page, 'Inizia')
  await expect(page.getByRole('tree')).toBeVisible()
  await expect(page.locator('.project-name')).toHaveText('Assistente')
  const file = join(dati, 'Progetti', 'assistente.arnia.json')
  expect(existsSync(file)).toBe(true)
  const impostazioni = JSON.parse(readFileSync(join(dati, 'settings.json'), 'utf8')) as { onboarded: boolean; ui: string; lastProject: string }
  expect(impostazioni).toMatchObject({ onboarded: true, ui: 'essential', lastProject: 'assistente.arnia.json' })

  await chiudiArnia(arnia)
  arnia = await avviaArnia({ dati, pagina: 'automatica', riavvio: true, env: { ARNIA_LETTORE: 'si' } })
  await expect(arnia.page.getByRole('tree')).toBeVisible()
  await expect(arnia.page.getByRole('heading', { level: 1, name: /Benvenuto/ })).toHaveCount(0)
})

test('Salta la configurazione porta ai progetti; al 200% di zoom i pulsanti restano raggiungibili', async () => {
  arnia = await avviaArnia({ pagina: 'automatica', impostazioni: { onboarded: false }, env: { ARNIA_LETTORE: 'no' } })
  const { page } = arnia
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Benvenuto in Arnia, passo 1 di 6')
  await page.setViewportSize({ width: 640, height: 450 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%'
  })
  mkdirSync(SCHERMATE, { recursive: true })
  await page.screenshot({ path: join(SCHERMATE, 'benvenuto-zoom-200.png'), fullPage: true })
  const salta = page.getByRole('button', { name: 'Salta la configurazione' })
  await salta.focus()
  await expect(salta).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await salta.click()
  await expect(page.getByRole('heading', { level: 1, name: 'Progetti' })).toBeFocused()
})
