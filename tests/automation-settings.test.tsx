// La sezione Automazioni delle impostazioni (decisione 6): ogni scelta si salva subito e si dice in breve;
// l'avvio all'accesso dice lo stato vero del sistema; la pulizia passa dal principale.
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { useState } from 'react'
import { resetSettingsGroup, SettingsDialog } from '../src/renderer/src/dialogs/SettingsDialog'
import { translator } from '../src/renderer/src/i18n'
import { DEFAULT_SETTINGS, mergeSettings, type Settings } from '../src/shared/settings'
import { fakeAutomations, type FakeState } from './fixtures/automazioni-finte'

function setup(init: Partial<FakeState> = {}) {
  const { services, state } = fakeAutomations(init)
  const announced: string[] = []
  const patches: Partial<Settings>[] = []
  function Harness() {
    const [settings, setSettings] = useState(DEFAULT_SETTINGS)
    return (
      <SettingsDialog
        t={translator('it')}
        settings={settings}
        onClose={() => undefined}
        onChange={(patch) => {
          patches.push(patch)
          setSettings((s) => mergeSettings(s, patch))
        }}
        automations={{ services, announce: (text) => announced.push(text) }}
      />
    )
  }
  // Le scelte delle automazioni stanno nel loro gruppo delle Impostazioni.
  resetSettingsGroup('automations')
  render(<Harness />)
  return { state, announced, patches, user: userEvent.setup() }
}

describe('impostazioni delle automazioni', () => {
  it('c’è una sezione con titolo, e i valori di partenza', async () => {
    setup()
    expect(screen.getByRole('region', { name: 'Automazioni' })).toBeTruthy()
    expect((screen.getByRole('checkbox', { name: 'Alla chiusura della finestra continua a lavorare' }) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByRole('combobox', { name: 'Esecuzioni automatiche insieme al massimo' }) as HTMLSelectElement).value).toBe('2')
    expect((screen.getByRole('combobox', { name: 'Conserva la cronologia per' }) as HTMLSelectElement).value).toBe('30')
    expect((screen.getByRole('checkbox', { name: 'Quando non riesce' }) as HTMLInputElement).checked).toBe(true)
    await waitFor(() => expect((screen.getByRole('checkbox', { name: 'Avvia Arnia all’accesso al computer' }) as HTMLInputElement).disabled).toBe(false))
  })

  it('la porta dei webhook si salva all’uscita dal campo, solo se valida; l’errore si legge e il valore resta', async () => {
    const { user, patches, announced } = setup()
    const porta = screen.getByRole('textbox', { name: 'Porta dei webhook' }) as HTMLInputElement
    expect(porta.value).toBe('47321')
    await user.clear(porta)
    await user.type(porta, '80')
    await user.tab()
    expect(patches).toEqual([])
    expect(porta.getAttribute('aria-invalid')).toBe('true')
    expect(porta.getAttribute('aria-describedby')).toContain(screen.getByText(/da 1024 a 65535/).id)
    await user.clear(porta)
    await user.type(porta, '48000{Enter}')
    expect(patches).toEqual([{ webhookPort: 48000 }])
    expect(porta.getAttribute('aria-invalid')).toBe('false')
    expect(announced).toEqual(['Impostazione salvata.'])
  })

  it('ogni scelta si salva subito e si dice', async () => {
    const { user, patches, announced } = setup()
    await user.click(screen.getByRole('checkbox', { name: 'Alla chiusura della finestra continua a lavorare' }))
    await user.selectOptions(screen.getByRole('combobox', { name: 'Esecuzioni automatiche insieme al massimo' }), '4')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Conserva la cronologia per' }), 'always')
    await user.click(screen.getByRole('checkbox', { name: 'Quando riesce' }))
    expect(patches).toEqual([
      { keepRunningWhenClosed: false },
      { maxAutomationRuns: 4 },
      { historyDays: 'always' },
      { notify: { success: true, error: true, approval: true } },
    ])
    expect(announced).toEqual(Array(4).fill('Impostazione salvata.'))
  })

  it('l’avvio all’accesso passa dal principale e dice lo stato vero', async () => {
    const { user, state, announced } = setup()
    const login = screen.getByRole('checkbox', { name: 'Avvia Arnia all’accesso al computer' })
    await waitFor(() => expect((login as HTMLInputElement).disabled).toBe(false))
    state.answers.getLogin = { on: false, status: 'requires-approval' }
    await user.click(login)
    await waitFor(() => expect(announced.at(-1)).toBe('Da consentire: Impostazioni di Sistema, Generali, Elementi login.'))
    expect(screen.getByRole('checkbox', { name: 'Avvia Arnia all’accesso al computer', description: /Da consentire/ })).toBeTruthy()
  })

  it('dove non c’è, l’avvio all’accesso è spento e lo spiega', async () => {
    setup({ answers: { getLogin: { on: false, status: 'unavailable' } } })
    expect(await screen.findByRole('checkbox', { name: 'Avvia Arnia all’accesso al computer', description: /Non disponibile in questa versione/ })).toBeTruthy()
    expect((screen.getByRole('checkbox', { name: 'Avvia Arnia all’accesso al computer' }) as HTMLInputElement).disabled).toBe(true)
  })

  it('la pulizia annullata non cambia niente', async () => {
    const { user, announced } = setup({ answers: { cleanup: { ok: false, code: 'refused' } } })
    await user.click(screen.getByRole('button', { name: 'Togli automazioni e avvio all’accesso…' }))
    await waitFor(() => expect(announced.at(-1)).toBe('Niente è cambiato.'))
  })

  it('axe: nessuna violazione', async () => {
    setup()
    await screen.findByRole('region', { name: 'Automazioni' })
    const results = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } })
    expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([])
  })
})
