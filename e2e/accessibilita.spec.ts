// Controllo automatico con axe-core in Chromium vero: a differenza delle prove in jsdom,
// qui si calcolano gli stili, quindi si può controllare anche il contrasto dei colori.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { aggiungiServizio, apriProgetto, avviaArnia, chiudiArnia, finiteLeAnimazioni, esegui, FINE, annuncio, MOD, progettoDiProva, type Arnia, scorciatoia } from './support/arnia'
import { avviaFintoModello, type FintoModello } from './support/finto-modello'

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']

// Violazioni già note, che riguardano il renderer (lo sta ridisegnando un'altra sessione).
// Restano visibili come annotazioni nel rapporto; una violazione nuova fa fallire la prova.
// Da togliere appena corrette: vedi docs/rapporto-qualita.md.
const NOTE: Record<string, string> = {
  'label-content-name-mismatch':
    'Opzioni e nodi della Struttura hanno un nome accessibile ("Ingresso. Chiede…") diverso dal testo visibile ("Ingresso Chiede…"): WCAG 2.5.3.',
}

async function controlla(page: Page, dove: string) {
  // Una finestra che sta ancora comparendo (animazione di opacità) lascia vedere la scena sfumata dietro: axe segna
  // il contrasto di tutto il testo come incerto, e nella Guida rapida non resta nessun elemento controllato.
  // Era la causa della prova che falliva a volte su "contrasto controllato". Si aspetta la fine delle animazioni.
  await finiteLeAnimazioni(page)
  // Modalità legacy: quella normale apre una pagina nuova, cosa che Electron non consente.
  const risultato = await new AxeBuilder({ page }).setLegacyMode(true).withTags(WCAG).analyze()
  const violazioni = risultato.violations.map((v) => ({
    regola: v.id,
    impatto: v.impact,
    nodi: v.nodes.map((n) => `${n.target.join(' ')}: ${n.failureSummary?.split('\n')[1]?.trim() ?? ''}`),
  }))
  for (const v of violazioni.filter((v) => NOTE[v.regola])) {
    test.info().annotations.push({ type: `axe nota: ${v.regola}`, description: `${dove}, ${v.nodi.length} elementi. ${NOTE[v.regola]}` })
  }
  expect(violazioni.filter((v) => !NOTE[v.regola]), `violazioni di axe in ${dove}`).toEqual([])
  // Il contrasto deve essere stato davvero controllato, non saltato.
  expect(risultato.passes.some((r) => r.id === 'color-contrast'), 'contrasto controllato').toBe(true)
  const incerti = risultato.incomplete.find((r) => r.id === 'color-contrast')
  if (incerti) test.info().annotations.push({ type: 'axe contrasto da verificare a mano', description: `${dove}, ${incerti.nodes.length} elementi` })
}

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
