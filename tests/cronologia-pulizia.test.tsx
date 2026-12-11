// La pulizia dell'archivio oltre il tetto di spazio (fonte R): la Cronologia lo dice con una frase calma, e axe non
// trova violazioni nelle due esperienze.
import { render, screen } from '@testing-library/react'
import axe from 'axe-core'
import { automationServices } from '../src/renderer/src/automations/bridge'
import { Panel, type PanelServices } from '../src/renderer/src/panel/Panel'
import { DEFAULT_SETTINGS } from '../src/shared/settings'
import { fakeAutomations, historyRow, NOW } from './fixtures/automazioni-finte'

const PRUNED = Date.parse('2026-12-10T02:15:00Z')

function setup(answer: Record<string, unknown>, lang: 'it' | 'en' = 'it', ui: 'visual' | 'essential' = 'visual') {
  const { services: automations } = fakeAutomations({ rows: [historyRow()], answers: { queryHistory: answer } })
  const services: PanelServices = {
    automations,
    setSettings: async () => DEFAULT_SETTINGS,
    openProject: async () => null,
    openRecent: async () => null,
    onMenuCommand: () => () => undefined,
  }
  render(<Panel lang={lang} settings={{ ...DEFAULT_SETTINGS, ui }} services={services} target={{ view: 'history' }} now={() => NOW} timeZone="Europe/Rome" />)
}

describe('cronologia dopo una pulizia oltre il tetto', () => {
  it('il ponte prende il dato solo se è un numero', async () => {
    const page = (v: unknown) => automationServices({ queryHistory: async () => v }).queryHistory({})
    expect(await page({ rows: [], next: null, prunedOverCap: PRUNED })).toEqual({ rows: [], next: null, prunedOverCap: PRUNED })
    expect(await page({ rows: [], next: null, prunedOverCap: 'ieri' })).toEqual({ rows: [], next: null })
  })

  it('una frase calma sopra la tabella, in italiano e in inglese', async () => {
    setup({ rows: [historyRow()], next: null, prunedOverCap: PRUNED })
    expect(
      await screen.findByText(
        'Giovedì 10 dicembre alle 3:15 Arnia ha tolto dalla cronologia le esecuzioni più vecchie, perché occupavano troppo spazio sul disco. Quanto tenerla lo scegli nelle Impostazioni.',
      ),
    ).toBeTruthy()
  })

  it('in inglese', async () => {
    setup({ rows: [historyRow()], next: null, prunedOverCap: PRUNED }, 'en')
    expect(
      await screen.findByText('On Thursday 10 December at 3:15 Arnia removed the oldest runs from the history, because they took too much disk space. You choose how long to keep it in Settings.'),
    ).toBeTruthy()
  })

  it('senza pulizia non dice niente', async () => {
    setup({ rows: [historyRow()], next: null })
    await screen.findByRole('table')
    expect(screen.queryByText(/esecuzioni più vecchie/)).toBeNull()
  })

  for (const ui of ['visual', 'essential'] as const) {
    it(`axe senza violazioni (${ui})`, async () => {
      setup({ rows: [historyRow()], next: null, prunedOverCap: PRUNED }, 'it', ui)
      await screen.findByText(/esecuzioni più vecchie/)
      const results = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })
      expect(results.violations.map((v) => v.id)).toEqual([])
    })
  }
})
