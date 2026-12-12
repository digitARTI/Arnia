// Il controllo con axe-core in Chromium vero, condiviso dalle prove della finestra principale.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { finiteLeAnimazioni } from './arnia'

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']

// Violazioni già note, che riguardano il renderer (lo sta ridisegnando un'altra sessione).
// Restano visibili come annotazioni nel rapporto; una violazione nuova fa fallire la prova.
// Da togliere appena corrette: vedi docs/rapporto-qualita.md.
const NOTE: Record<string, string> = {
  'label-content-name-mismatch':
    'Opzioni e nodi della Struttura hanno un nome accessibile ("Ingresso. Chiede…") diverso dal testo visibile ("Ingresso Chiede…"): WCAG 2.5.3.',
}

export async function controlla(page: Page, dove: string) {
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

