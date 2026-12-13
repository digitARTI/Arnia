// Il linguaggio comune nella finestra vera (docs/superpowers/specs/2026-12-12-linguaggio-comune-design.md):
// schermate nelle due esperienze, di giorno, di sera, con i colori forzati e al 200%; axe pulito;
// un nome lungo che non fa scorrere di lato; le icone delle famiglie visibili; un progetto di prima
// con i moduli chiamati Ingresso e Uscita che si apre con i suoi nomi e arriva alla fine.
import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { controlla } from './support/axe'
import {
  aggiungiServizio,
  annuncio,
  apriProgetto,
  avviaArnia,
  cartellaTemporanea,
  chiudiArnia,
  esegui,
  finiteLeAnimazioni,
  MOD,
  ROOT,
  scorciatoia,
  type Arnia,
} from './support/arnia'
import { avviaFintoModello, RISPOSTA, type FintoModello } from './support/finto-modello'

const SCHERMATE = join(ROOT, 'test-results', 'schermate-linguaggio')
const LUNGO = 'Scrive la risposta con calma usando le istruzioni del negozio'

/** Sette moduli di cinque famiglie; Ingresso e Uscita con i nomi di prima. */
function progetto(servizio: string): string {
  const link = (from: string, fromPort: string, to: string, toPort: string) => ({ from: { module: from, port: fromPort }, to: { module: to, port: toPort } })
  const project = {
    format: 'arnia.project',
    version: 1,
    id: 'linguaggio',
    name: 'Linguaggio comune',
    description: 'Prova del linguaggio comune.',
    permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
    modules: [
      { id: 'ingresso', type: 'input', name: 'Ingresso', config: { question: 'Che cosa vuoi sapere?' } },
      { id: 'istruzioni', type: 'instructions', name: 'Istruzioni', config: { text: 'Rispondi in breve.' } },
      { id: 'modello', type: 'model', name: LUNGO, config: { profile: servizio, model: 'finto', temperature: 0.2 } },
      { id: 'trasforma', type: 'transform', name: 'Trasforma', config: { template: '{{first}}' } },
      { id: 'condizione', type: 'condition', name: 'È lunga?', config: { test: 'contains', value: 'cielo' } },
      { id: 'uscita', type: 'output', name: 'Uscita', config: { format: 'plain' } },
      { id: 'altra', type: 'output', name: 'Altra risposta', config: { format: 'plain' } },
    ],
    connections: [
      link('ingresso', 'text', 'modello', 'prompt'),
      link('istruzioni', 'text', 'modello', 'instructions'),
      link('modello', 'text', 'trasforma', 'first'),
      link('trasforma', 'text', 'condizione', 'text'),
      link('condizione', 'yes', 'uscita', 'text'),
      link('condizione', 'no', 'altra', 'text'),
    ],
  }
  const path = join(cartellaTemporanea(), 'linguaggio.arnia.json')
  writeFileSync(path, JSON.stringify(project, null, 2))
  return path
}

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

async function imposta(arnia: Arnia, ui: 'visual' | 'essential') {
  if ((await arnia.page.locator('html').getAttribute('data-ui')) !== ui) await scorciatoia(arnia, `${MOD}+Shift+E`)
  await expect(arnia.page.locator('html')).toHaveAttribute('data-ui', ui)
}

/** Ogni icona di famiglia ha una misura e un colore diverso dal suo fondo. */
async function iconeVisibili(page: Page) {
  const icone = await page.locator('.zones .fam-icon, .zones .cell-icon').evaluateAll((els) =>
    els.map((el) => {
      const box = el.getBoundingClientRect()
      const s = getComputedStyle(el)
      // Il fondo: quello dell'icona, oppure del primo antenato che ne ha uno.
      let fondo = s.backgroundColor
      for (let p = el.parentElement; p && (fondo === 'rgba(0, 0, 0, 0)' || fondo === 'transparent'); p = p.parentElement) fondo = getComputedStyle(p).backgroundColor
      return { w: box.width, h: box.height, tratto: s.stroke, fondo }
    }),
  )
  expect(icone.length).toBeGreaterThan(5)
  for (const icona of icone) {
    expect(icona.w).toBeGreaterThan(0)
    expect(icona.h).toBeGreaterThan(0)
    expect(icona.tratto).not.toBe(icona.fondo)
  }
}

for (const ui of ['visual', 'essential'] as const) {
  for (const tema of ['light', 'dark'] as const) {
    test(`schermata: ${ui === 'visual' ? 'visiva' : 'essenziale'}, ${tema === 'light' ? 'chiaro' : 'scuro'}`, async () => {
      const { page } = arnia
      await page.setViewportSize({ width: 1440, height: 900 })
      await imposta(arnia, ui)
      await page.emulateMedia({ colorScheme: tema, reducedMotion: 'reduce' })
      await page.getByRole('treeitem', { name: /^È lunga\?/ }).focus()
      await finiteLeAnimazioni(page)
      await controlla(page, `linguaggio comune, ${ui}, ${tema}`)
      await iconeVisibili(page)
      mkdirSync(SCHERMATE, { recursive: true })
      await page.screenshot({ path: join(SCHERMATE, `linguaggio-${ui}-${tema}.png`) })
    })
  }
}

test('[RF 4] con i colori forzati le icone delle famiglie si vedono', async () => {
  const { page } = arnia
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' })
  await page.getByRole('treeitem', { name: /^È lunga\?/ }).focus()
  await finiteLeAnimazioni(page)
  await controlla(page, 'linguaggio comune, colori forzati')
  await iconeVisibili(page)
  mkdirSync(SCHERMATE, { recursive: true })
  await page.screenshot({ path: join(SCHERMATE, 'linguaggio-colori-forzati.png') })
})

test('con i colori forzati la riga scelta usa i colori di sistema, testo e icona compresi', async () => {
  const { page } = arnia
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' })
  await page.getByRole('treeitem', { name: /^È lunga\?/ }).focus()
  await page.getByRole('listbox').getByRole('option').first().click()
  await finiteLeAnimazioni(page)
  const sistema = await page.evaluate(() => {
    const probe = document.createElement('span')
    probe.style.color = 'HighlightText'
    document.body.append(probe)
    const c = getComputedStyle(probe).color
    probe.remove()
    return c
  })
  const testo = await page.evaluate(() => {
    const probe = document.createElement('span')
    probe.style.color = 'CanvasText'
    document.body.append(probe)
    const c = getComputedStyle(probe).color
    probe.remove()
    return c
  })
  // Il contorno del fuoco sulla riga dell'albero è di sistema, non il miele.
  await page.getByRole('treeitem', { name: /^È lunga\?/ }).focus()
  const contorno = await page.locator('[role=treeitem]:focus > .tree-label').evaluate((el) => getComputedStyle(el).outlineColor)
  expect(contorno).toBe(testo)
  const riga = page.locator('[role=treeitem][aria-selected=true] > .tree-label').first()
  const opzione = page.locator('[role=option][aria-selected=true]').first()
  for (const scelta of [riga, opzione]) {
    const colori = await scelta.evaluate((el) =>
      [...el.querySelectorAll('*')]
        .filter((child) => child.textContent?.trim() && child.children.length === 0 && getComputedStyle(child).display !== 'none' && !child.closest('.visually-hidden'))
        .map((child) => getComputedStyle(child).color),
    )
    expect(colori.length).toBeGreaterThan(0)
    for (const colore of colori) expect(colore).toBe(sistema)
    const tratti = await scelta.locator('.fam-icon').evaluateAll((icone) => icone.map((i) => getComputedStyle(i).stroke))
    for (const tratto of tratti) expect(tratto).toBe(sistema)
  }
})

test('[RF 4] con i colori forzati, dopo un’esecuzione le icone delle celle finite si vedono', async () => {
  const { page } = arnia
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' })
  await esegui(page, 'Di che colore è il cielo sereno di giorno?')
  await expect(annuncio(page)).toContainText('Esecuzione terminata')
  await finiteLeAnimazioni(page)
  // Con i colori forzati l'icona usa il colore del testo di sistema, qualunque tema scelga chi la guarda:
  // un colore dell'app (per esempio il quasi-nero sopra il miele) sparirebbe su un contrasto scuro.
  const testo = await page.evaluate(() => {
    const probe = document.createElement('span')
    probe.style.color = 'CanvasText'
    document.body.append(probe)
    const c = getComputedStyle(probe).color
    probe.remove()
    return c
  })
  const tratti = await page.locator('.telaino-cell.run-done .cell-icon').evaluateAll((icone) => icone.map((i) => getComputedStyle(i).stroke))
  expect(tratti.length).toBeGreaterThan(3)
  for (const tratto of tratti) expect(tratto).toBe(testo)
  mkdirSync(SCHERMATE, { recursive: true })
  await page.screenshot({ path: join(SCHERMATE, 'linguaggio-colori-forzati-dopo.png') })
})

test('[RF 3] al 200% un nome di 60 caratteri non fa scorrere di lato', async () => {
  const { page } = arnia
  expect(LUNGO.length).toBeGreaterThanOrEqual(60)
  await page.setViewportSize({ width: 640, height: 450 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%'
  })
  await page.getByRole('treeitem', { name: new RegExp(`^${LUNGO}\\.`) }).focus()
  await finiteLeAnimazioni(page)
  mkdirSync(SCHERMATE, { recursive: true })
  await page.screenshot({ path: join(SCHERMATE, 'linguaggio-zoom-200.png'), fullPage: true })
  const largo = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(largo).toBeLessThanOrEqual(0)
  // Niente resta coperto: in ogni riga della Struttura la pastiglia della strada, il nome e il seguito non si
  // sovrappongono, e il nome della riga a fuoco è davvero quello che si vede in quel punto.
  const sovrapposti = await page.locator('.tree-label').evaluateAll((labels) => {
    const box = (el: Element | null) => el?.getBoundingClientRect() ?? null
    const overlap = (a: DOMRect | null, b: DOMRect | null) => !!a && !!b && a.width > 0 && b.width > 0 && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1
    return labels.flatMap((label) => {
      const [path, name, next] = ['.tree-path', '.tree-name', '.tree-next'].map((s) => box(label.querySelector(s)))
      return overlap(path, name) || overlap(name, next) || overlap(path, next) ? [label.textContent] : []
    })
  })
  expect(sovrapposti).toEqual([])
  const nome = page.locator('[role=treeitem]:focus > .tree-label .tree-name')
  await nome.scrollIntoViewIfNeeded()
  const visto = await nome.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const hit = document.elementFromPoint(r.left + Math.min(10, r.width / 2), r.top + r.height / 2)
    return !!hit && (hit === el || el.contains(hit))
  })
  expect(visto).toBe(true)
})

test('[RF 5] un progetto con Ingresso e Uscita tiene i suoi nomi e arriva alla fine', async () => {
  const { page } = arnia
  await expect(page.getByRole('treeitem', { name: /^Ingresso\. Domanda\. consegna a: / })).toHaveCount(1)
  await expect(page.getByRole('treeitem', { name: /^Strada Sì\. Uscita\. Risposta\. qui finisce/ })).toHaveCount(1)
  await esegui(page, 'Di che colore è il cielo sereno di giorno?')
  // L'annuncio usa il nome dato al modulo, non il tipo.
  await expect(annuncio(page)).toContainText(`Esecuzione terminata. Uscita: ${RISPOSTA}`)
  const registro = page.getByRole('region', { name: 'Registro' })
  await expect(registro.locator('.result-box')).toContainText(RISPOSTA)
  // Il passo del modulo con la famiglia: l'icona c'è.
  await expect(registro.locator('.steps li').filter({ hasText: /^Ingresso\./ }).locator('[data-family="starts"]')).toHaveCount(1)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await finiteLeAnimazioni(page)
  mkdirSync(SCHERMATE, { recursive: true })
  await page.screenshot({ path: join(SCHERMATE, 'linguaggio-dopo-esecuzione.png') })
})
