// La pagina Progetti in Electron vero: la cartella dei progetti, la tastiera, il cestino, axe e le schermate.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { annuncio, avviaArnia, cartellaTemporanea, chiudiArnia, finiteLeAnimazioni, MOD, ROOT, scorciatoia, type Arnia } from './support/arnia'

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']
const SCHERMATE = join(ROOT, 'test-results', 'schermate-onboarding')

/** Un progetto valido: l'esempio Assistente con un altro nome e un altro id. */
const progetto = (id: string, name: string) =>
  JSON.stringify({ ...JSON.parse(readFileSync(join(ROOT, 'examples', 'assistente.arnia.json'), 'utf8')), id, name })

let arnia: Arnia
let cestino: string

test.beforeEach(async () => {
  const dati = cartellaTemporanea()
  const cartella = join(dati, 'Progetti')
  mkdirSync(cartella, { recursive: true })
  writeFileSync(join(cartella, 'riassunto-email.arnia.json'), progetto('p-riassunto001', 'Riassunto email'))
  writeFileSync(join(cartella, 'agente-documenti.arnia.json'), progetto('p-documenti01', 'Agente per i documenti'))
  cestino = cartellaTemporanea()
  arnia = await avviaArnia({ dati, pagina: 'automatica', impostazioni: { onboarded: true, migrated: true }, env: { ARNIA_CESTINO: cestino } })
})

test.afterEach(async () => {
  await chiudiArnia(arnia)
})

async function controlla(page: Page, dove: string) {
  await finiteLeAnimazioni(page)
  const risultato = await new AxeBuilder({ page }).setLegacyMode(true).withTags(WCAG).analyze()
  const violazioni = risultato.violations.map((v) => ({ regola: v.id, nodi: v.nodes.map((n) => `${n.target.join(' ')}: ${n.failureSummary?.split('\n')[1]?.trim() ?? ''}`) }))
  expect(violazioni, `violazioni di axe in ${dove}`).toEqual([])
}

test('si arriva sulla pagina, le frecce scorrono i progetti, Invio apre, Mod+Shift+K riporta qui', async () => {
  const { page } = arnia
  await expect(page.getByRole('heading', { level: 1, name: 'Progetti' })).toBeFocused()
  const tabella = page.getByRole('table', { name: 'Progetti' })
  await expect(tabella.getByRole('row')).toHaveCount(3)
  // Dopo i comandi della barra in alto viene la ricerca, poi la tabella.
  const cerca = page.getByRole('searchbox', { name: 'Cerca un progetto' })
  for (let i = 0; i < 6 && !(await cerca.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab')
  await expect(cerca).toBeFocused()
  await page.keyboard.press('Tab')
  const primo = tabella.getByRole('button').first()
  await expect(primo).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(tabella.getByRole('button').nth(1)).toBeFocused()
  const nome = await tabella.getByRole('button').nth(1).textContent()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tree')).toBeVisible()
  await expect(page.locator('.project-name')).toHaveText(nome ?? '')
  // Il file l'ha messo la prova, non Arnia: prima di tutto Arnia dice che cosa può fare.
  await expect(page.getByRole('dialog', { name: `Che cosa può fare ${nome}` })).toBeVisible()
  await page.keyboard.press('Escape')

  await scorciatoia(arnia, `${MOD}+Shift+K`)
  await expect(page.getByRole('heading', { level: 1, name: 'Progetti' })).toBeFocused()
})

test('Nuovo progetto vuoto: nasce nella cartella con il nome scritto e si apre nell’editor', async () => {
  const { page } = arnia
  await page.getByRole('button', { name: 'Nuovo progetto' }).click()
  const nome = page.getByRole('textbox', { name: 'Nome del progetto' })
  await expect(nome).toBeFocused()
  await nome.fill('Il mio agente')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Come vuoi partire?' })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.locator('.project-name')).toHaveText('Il mio agente')
  const file = join(arnia.dati, 'Progetti', 'il-mio-agente.arnia.json')
  expect(existsSync(file)).toBe(true)
  expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ name: 'Il mio agente' })
})

test('F2 rinomina il file; Canc, dopo la conferma, lo sposta nel cestino', async () => {
  const { page } = arnia
  const tabella = page.getByRole('table', { name: 'Progetti' })
  await tabella.getByRole('button', { name: 'Riassunto email' }).focus()
  await page.keyboard.press('F2')
  const campo = page.getByRole('textbox', { name: 'Nuovo nome' })
  await campo.fill('Riassunto della posta')
  await page.keyboard.press('Enter')
  await expect(annuncio(page)).toHaveText('Rinominato in «Riassunto della posta».')
  const rinominato = tabella.getByRole('button', { name: 'Riassunto della posta' })
  await expect(rinominato).toBeFocused()
  const cartella = join(arnia.dati, 'Progetti')
  expect(readdirSync(cartella).sort()).toEqual(['agente-documenti.arnia.json', 'riassunto-della-posta.arnia.json'])

  await page.keyboard.press('Delete')
  const conferma = page.getByRole('dialog', { name: 'Spostare «Riassunto della posta» nel cestino?' })
  await expect(conferma.getByRole('button', { name: 'Sposta nel cestino' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(annuncio(page)).toHaveText('«Riassunto della posta» spostato nel cestino.')
  await expect(tabella.getByRole('button', { name: 'Agente per i documenti' })).toBeFocused()
  expect(readdirSync(cartella)).toEqual(['agente-documenti.arnia.json'])
  expect(readdirSync(cestino)).toEqual(['riassunto-della-posta.arnia.json'])
})

for (const ui of ['visual', 'essential'] as const) {
  for (const tema of ['light', 'dark'] as const) {
    test(`axe e schermate: ${ui === 'visual' ? 'visiva' : 'essenziale'}, ${tema === 'light' ? 'chiaro' : 'scuro'}`, async () => {
      const { page } = arnia
      if (ui === 'essential') await page.getByRole('button', { name: 'Passa all’esperienza essenziale' }).click()
      await page.emulateMedia({ colorScheme: tema, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-ui', ui)
      await expect(page.getByRole('table', { name: 'Progetti' })).toBeVisible()
      mkdirSync(SCHERMATE, { recursive: true })
      const nome = `${ui}-${tema}`
      await controlla(page, `Progetti, ${nome}`)
      await page.screenshot({ path: join(SCHERMATE, `progetti-${nome}.png`), fullPage: true })
      await page.getByRole('button', { name: 'Nuovo progetto' }).click()
      await page.keyboard.press('Enter')
      await expect(page.getByRole('dialog', { name: 'Come vuoi partire?' })).toBeVisible()
      await controlla(page, `Come vuoi partire, ${nome}`)
      await page.screenshot({ path: join(SCHERMATE, `progetti-nuovo-${nome}.png`), fullPage: true })
    })
  }
}

test('una cartella vuota invita a cominciare; al 200% di zoom i comandi restano raggiungibili', async () => {
  await chiudiArnia(arnia)
  arnia = await avviaArnia({ pagina: 'automatica', impostazioni: { onboarded: true, migrated: true } })
  const { page } = arnia
  await expect(page.getByRole('heading', { level: 2, name: 'Ancora nessun progetto' })).toBeVisible()
  mkdirSync(SCHERMATE, { recursive: true })
  await controlla(page, 'Progetti vuota')
  await page.screenshot({ path: join(SCHERMATE, 'progetti-vuota.png'), fullPage: true })
  await page.setViewportSize({ width: 640, height: 450 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%'
  })
  await page.screenshot({ path: join(SCHERMATE, 'progetti-zoom-200.png'), fullPage: true })
  const esempio = page.getByRole('button', { name: 'Apri l’esempio' })
  await esempio.focus()
  await expect(esempio).toBeInViewport()
  await esempio.click()
  await expect(page.locator('.project-name')).toHaveText('Assistente')
})

test('un nome di 200 caratteri a 1024 pixel: niente scorrimento di lato, i comandi restano raggiungibili', async () => {
  const { page } = arnia
  const lungo = 'Agente che legge le email del negozio e prepara le risposte '.repeat(4).slice(0, 200).trim()
  writeFileSync(join(arnia.dati, 'Progetti', 'lungo.arnia.json'), progetto('p-lungo000001', lungo))
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.reload()
  const tabella = page.getByRole('table', { name: 'Progetti' })
  await expect(tabella.getByRole('row')).toHaveCount(4)
  await finiteLeAnimazioni(page)
  const largo = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(await largo()).toBeLessThanOrEqual(0)
  // Le azioni della riga lunga stanno nella finestra.
  const riga = tabella.getByRole('row').filter({ has: page.getByRole('button', { name: lungo }) })
  for (const azione of await riga.getByRole('button').all()) {
    const box = await azione.boundingBox()
    expect(box && box.x + box.width).toBeLessThanOrEqual(1024)
  }
  await page.screenshot({ path: join(SCHERMATE, 'progetti-nome-lungo-1024.png'), fullPage: true })

  // Nell'editor il nome sta nella barra in alto senza spingere fuori i comandi.
  await page.getByRole('button', { name: lungo }).click()
  await expect(page.getByRole('tree')).toBeVisible()
  // Il file l'ha messo la prova: prima Arnia dice che cosa può fare.
  await page.getByRole('dialog', { name: `Che cosa può fare ${lungo}` }).getByRole('button', { name: 'Ho capito' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await finiteLeAnimazioni(page)
  await expect(page.locator('.project-name')).toBeVisible()
  expect(await largo()).toBeLessThanOrEqual(0)
  const esegui = await page.getByRole('button', { name: /^Esegui/ }).boundingBox()
  expect(esegui && esegui.x + esegui.width).toBeLessThanOrEqual(1024)
  await page.locator('.project-name').scrollIntoViewIfNeeded()
  await page.mouse.move(0, 0)
  await page.screenshot({ path: join(SCHERMATE, 'editor-nome-lungo-1024.png') })
})

test('chiusa una finestra con Esc, il fuoco torna al pulsante che l’aveva aperta', async () => {
  const { page } = arnia
  const nuovo = page.getByRole('button', { name: 'Nuovo progetto', exact: true }).first()
  await nuovo.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Nuovo progetto' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(nuovo).toBeFocused()
  // Due finestre in catena: il nome, poi "Come vuoi partire?". Chiusa la seconda, si torna al pulsante di partenza.
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Nuovo progetto' })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Come vuoi partire?' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(nuovo).toBeFocused()
  // Lo stesso per Rinomina, dalle azioni della riga scelta.
  await page.getByRole('table', { name: 'Progetti' }).getByRole('button').first().focus()
  const rinomina = page.getByRole('button', { name: /^Rinomina/ })
  await rinomina.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(rinomina).toBeFocused()
})
