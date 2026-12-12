import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { serializeProject } from '../src/shared/project'
import type { Services } from '../src/renderer/src/services'
import { Shell } from '../src/renderer/src/Shell'
import { fakeShellServices } from './fixtures/shell-services'
import { templates } from '../src/shared/templates'

const withModules = (name: string) => ({ ...templates('it')[0].project, name })

describe('le tre pagine', () => {
  it('la prima volta si apre il benvenuto, con il focus sul titolo', async () => {
    const { services, settings } = fakeShellServices({ onboarded: false })
    render(<Shell lang="it" services={services} settings={settings} />)
    const title = await screen.findByRole('heading', { level: 1, name: /Benvenuto in Arnia/ })
    await waitFor(() => expect(document.activeElement).toBe(title))
  })

  it('riapre l’ultimo progetto nell’editor', async () => {
    const files = { 'prova.arnia.json': serializeProject(withModules('Prova')) }
    const { services, settings } = fakeShellServices({ onboarded: true, lastProject: 'prova.arnia.json' }, files)
    render(<Shell lang="it" services={services} settings={settings} />)
    await waitFor(() => expect(document.querySelector('.project-name')?.textContent).toBe('Prova'))
    expect(screen.getByRole('tree')).toBeTruthy()
  })

  it('con una bozza da recuperare apre l’editor con la bozza', async () => {
    const { services, settings } = fakeShellServices({ onboarded: true })
    const draft = { path: '/Arnia/bozza.arnia.json', text: serializeProject(withModules('Recuperato')) }
    render(<Shell lang="it" services={services} settings={settings} draft={draft} />)
    await waitFor(() => expect(document.querySelector('.project-name')?.textContent).toBe('Recuperato'))
  })

  it('senza un progetto da riaprire mostra i progetti; dall’editor il pulsante Progetti ci riporta', async () => {
    const user = userEvent.setup()
    const files = { 'prova.arnia.json': serializeProject(withModules('Prova')) }
    const { services, settings } = fakeShellServices({ onboarded: true, lastProject: 'prova.arnia.json' }, files)
    render(<Shell lang="it" services={services} settings={settings} />)
    await screen.findByRole('tree')
    const bar = screen.getByRole('group', { name: 'Comandi principali' })
    await user.click(within(bar).getByRole('button', { name: /^Progetti/ }))
    const title = await screen.findByRole('heading', { level: 1, name: 'Progetti' })
    await waitFor(() => expect(document.activeElement).toBe(title))
  })

  it('nelle prove si parte dall’editor anche la prima volta', async () => {
    const { services, settings } = fakeShellServices({ onboarded: false })
    render(<Shell lang="it" services={{ ...services, forcedStart: async () => 'editor' } as Services} settings={settings} />)
    expect(await screen.findByRole('tree')).toBeTruthy()
  })

  it('sulla pagina Progetti: Nuovo chiede il nome, Apri cerca altrove, Impostazioni mostra la cartella', async () => {
    const user = userEvent.setup()
    const files = { 'prova.arnia.json': serializeProject(withModules('Prova')) }
    const fake = fakeShellServices({ onboarded: true }, files)
    const imported: string[] = []
    const services = { ...fake.services, projects: { ...fake.projects, importFrom: async () => (imported.push('x'), null) } } as Services
    render(<Shell lang="it" services={services} settings={fake.settings} />)
    await screen.findByRole('table', { name: 'Progetti' })
    const mod = navigator.platform.startsWith('Mac') ? 'Meta' : 'Control'
    await user.keyboard(`{${mod}>}n{/${mod}}`)
    expect(await screen.findByRole('textbox', { name: 'Nome del progetto' })).toBeTruthy()
    await user.keyboard('{Escape}')
    await user.keyboard(`{${mod}>}o{/${mod}}`)
    await waitFor(() => expect(imported).toEqual(['x']))
    const status = screen.getByRole('group', { name: 'Barra di stato' })
    await user.click(within(status).getByRole('button', { name: 'Impostazioni' }))
    const dialog = screen.getByRole('dialog', { name: 'Impostazioni' })
    await waitFor(() => expect(dialog.textContent).toContain('Cartella dei progetti: /Arnia'))
    expect(within(dialog).getByRole('button', { name: 'Cambia cartella…' })).toBeTruthy()
  })

  it('dal menu Aiuto la configurazione guidata si riapre e alla fine torna ai progetti', async () => {
    const user = userEvent.setup()
    let menu: ((id: string) => void) | null = null
    const files = { 'prova.arnia.json': serializeProject(withModules('Prova')) }
    const fake = fakeShellServices({ onboarded: true, lastProject: 'prova.arnia.json' }, files, {
      onMenuCommand: (fn: (id: string) => void) => ((menu = fn), () => {}),
    } as Partial<Services>)
    render(<Shell lang="it" services={fake.services} settings={fake.settings} />)
    await screen.findByRole('tree')
    menu!('welcome')
    const title = await screen.findByRole('heading', { level: 1, name: /^Benvenuto in Arnia/ })
    await waitFor(() => expect(document.activeElement).toBe(title))
    for (let i = 0; i < 4; i++) await user.click(screen.getByRole('button', { name: 'Avanti' }))
    await user.click(screen.getByRole('button', { name: 'Torna ai progetti' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Progetti' })).toBeTruthy()
    expect(Object.keys(fake.files)).toEqual(['prova.arnia.json'])
  })
})

