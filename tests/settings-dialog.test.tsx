// Le Impostazioni a gruppi: un elenco verticale di schede a sinistra, le scelte del gruppo a destra.
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { resetSettingsGroup, SettingsDialog } from '../src/renderer/src/dialogs/SettingsDialog'
import { translator } from '../src/renderer/src/i18n'
import type { ProjectsApi } from '../src/shared/project-files'
import { DEFAULT_SETTINGS } from '../src/shared/settings'
import { fakeAutomations } from './fixtures/automazioni-finte'

const t = translator('it')
const projects = { dir: async () => '/Documenti/Arnia', chooseDir: async () => null } as unknown as ProjectsApi

function open(extra: Partial<Parameters<typeof SettingsDialog>[0]> = {}) {
  const user = userEvent.setup()
  const onClose = vi.fn()
  const view = render(<SettingsDialog t={t} settings={DEFAULT_SETTINGS} onChange={() => {}} onClose={onClose} {...extra} />)
  return { user, onClose, view }
}
const tabs = () => within(screen.getByRole('tablist', { name: 'Impostazioni' })).getAllByRole('tab').map((tab) => tab.textContent)
const clean = async () =>
  expect((await axe.run(screen.getByRole('dialog'), { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } })).violations).toEqual([])

beforeEach(() => resetSettingsGroup())

describe('Impostazioni a gruppi', () => {
  it('un elenco verticale di gruppi; quello dei progetti solo dove ci sono cartella o servizi', async () => {
    open()
    expect(screen.getByRole('tablist', { name: 'Impostazioni' }).getAttribute('aria-orientation')).toBe('vertical')
    expect(tabs()).toEqual(['Generale', 'Aspetto', 'Lettura e annunci'])
    await clean()
  })

  it('con cartella, servizi e automazioni ci sono tutti e cinque', async () => {
    open({ projects, onServices: () => {}, automations: { services: fakeAutomations().services, announce: () => {} } })
    expect(tabs()).toEqual(['Generale', 'Aspetto', 'Lettura e annunci', 'Progetti e servizi', 'Automazioni'])
    await clean()
  })

  it('il fuoco parte da Generale; la freccia giù apre Aspetto con le sue scelte', async () => {
    const { user } = open()
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Generale' }))
    expect(screen.getByRole('combobox', { name: 'Lingua' })).toBeTruthy()
    await user.keyboard('{ArrowDown}')
    const look = screen.getByRole('tab', { name: 'Aspetto' })
    expect(document.activeElement).toBe(look)
    expect(look.getAttribute('aria-selected')).toBe('true')
    const panel = screen.getByRole('tabpanel', { name: 'Aspetto' })
    for (const name of ['Esperienza', 'Tema', 'Dimensione del testo']) expect(within(panel).getByRole('combobox', { name })).toBeTruthy()
    expect(within(panel).getByRole('checkbox', { name: 'Mostra il diagramma' })).toBeTruthy()
    expect(screen.queryByRole('combobox', { name: 'Lingua' })).toBeNull()
    await user.keyboard('{End}')
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Lettura e annunci' }))
    await user.keyboard('{Home}')
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Generale' }))
  })

  it('"Servizi AI…" apre i servizi; "Fatto" è il pulsante principale e chiude', async () => {
    const onServices = vi.fn()
    const { user, onClose } = open({ projects, onServices })
    await user.click(screen.getByRole('tab', { name: 'Progetti e servizi' }))
    await user.click(screen.getByRole('button', { name: 'Servizi AI…' }))
    expect(onServices).toHaveBeenCalled()
    const done = screen.getByRole('button', { name: 'Fatto' })
    expect(done.className).toContain('is-primary')
    await user.click(done)
    expect(onClose).toHaveBeenCalled()
  })

  it('riaperta, riparte dall’ultimo gruppo usato', async () => {
    const first = open()
    await first.user.click(screen.getByRole('tab', { name: 'Lettura e annunci' }))
    first.view.unmount()
    open()
    expect(screen.getByRole('tab', { name: 'Lettura e annunci' }).getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Lettura e annunci' }))
  })

  it('con la finestra stretta le schede vanno in fila e si dicono orizzontali', () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes('max-width'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia
    try {
      open()
      expect(screen.getByRole('tablist', { name: 'Impostazioni' }).getAttribute('aria-orientation')).toBe('horizontal')
    } finally {
      delete (window as Partial<Window>).matchMedia
    }
  })

  it('un gruppo che qui non c’è non si ricorda: si riparte da Generale', () => {
    const first = open({ projects })
    first.view.unmount()
    resetSettingsGroup('projects')
    open()
    expect(screen.getByRole('tab', { name: 'Generale' }).getAttribute('aria-selected')).toBe('true')
  })
})
