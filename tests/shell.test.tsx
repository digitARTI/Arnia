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

  it('Progetti richiesto quando si è già sulla pagina Progetti: il fuoco torna sul titolo, non si perde', async () => {
    const user = userEvent.setup()
    const fake = fakeShellServices({ onboarded: true }, { 'prova.arnia.json': serializeProject(withModules('Prova')) })
    render(<Shell lang="it" services={fake.services} settings={fake.settings} />)
    await screen.findByRole('button', { name: 'Prova' })
    screen.getByRole('button', { name: 'Prova' }).focus()
    await user.keyboard('{Control>}{Shift>}k{/Shift}{/Control}')
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'Progetti' })))
  })

  it('sulla pagina Progetti, Ctrl+N e poi Esc: il fuoco torna sulla pagina, non si perde', async () => {
    const user = userEvent.setup()
    const fake = fakeShellServices({ onboarded: true }, { 'prova.arnia.json': serializeProject(withModules('Prova')) })
    render(<Shell lang="it" services={fake.services} settings={fake.settings} />)
    await screen.findByRole('button', { name: 'Prova' })
    screen.getByRole('button', { name: 'Prova' }).focus()
    await user.keyboard('{Control>}n{/Control}')
    await screen.findByRole('dialog', { name: 'Nuovo progetto' })
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(document.activeElement).not.toBe(document.body))
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'Progetti' }))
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
    // Nella pagina Progetti non ci sono i servizi AI: il gruppo c'è per la cartella.
    await user.click(within(dialog).getByRole('tab', { name: 'Progetti e servizi' }))
    expect(within(dialog).queryByRole('button', { name: 'Servizi AI…' })).toBeNull()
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
    for (let i = 0; i < 5; i++) await user.click(screen.getByRole('button', { name: 'Avanti' }))
    await user.click(screen.getByRole('button', { name: 'Torna ai progetti' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Progetti' })).toBeTruthy()
    expect(Object.keys(fake.files)).toEqual(['prova.arnia.json'])
  })

  it('Salva una copia… scrive una copia con un id nuovo: non condivide i permessi del progetto aperto', async () => {
    let menu: ((id: string) => void) | null = null
    const saved: { text: string; id: string }[] = []
    const project = { ...withModules('Prova'), id: 'p-originale001' }
    const files = { 'prova.arnia.json': serializeProject(project) }
    const fake = fakeShellServices({ onboarded: true, lastProject: 'prova.arnia.json' }, files, {
      onMenuCommand: (fn: (id: string) => void) => ((menu = fn), () => {}),
      saveProject: async (_path: string | null, text: string, id: string) => (saved.push({ text, id }), '/altrove/copia.arnia.json'),
    } as Partial<Services>)
    render(<Shell lang="it" services={fake.services} settings={fake.settings} />)
    await screen.findByRole('tree')
    menu!('saveAs')
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(JSON.parse(saved[0].text).id).not.toBe('p-originale001')
    expect(saved[0].id).toBe(JSON.parse(saved[0].text).id)
    expect(document.querySelector('.project-name')?.textContent).toBe('Prova')
  })

  it('cambiare la cartella dalle Impostazioni, sulla pagina Progetti, rilegge l’elenco', async () => {
    const user = userEvent.setup()
    const files: Record<string, string> = { 'vecchio.arnia.json': serializeProject(withModules('Vecchio')) }
    const fake = fakeShellServices({ onboarded: true }, files)
    const projects = {
      ...fake.projects,
      chooseDir: async () => {
        delete files['vecchio.arnia.json']
        files['nuovo.arnia.json'] = serializeProject(withModules('Nuovo'))
        return '/Nuova'
      },
    }
    render(<Shell lang="it" services={{ ...fake.services, projects } as Services} settings={fake.settings} />)
    const table = await screen.findByRole('table', { name: 'Progetti' })
    expect(within(table).getByRole('button', { name: 'Vecchio' })).toBeTruthy()
    await user.click(within(screen.getByRole('group', { name: 'Barra di stato' })).getByRole('button', { name: 'Impostazioni' }))
    await user.click(await screen.findByRole('tab', { name: 'Progetti e servizi' }))
    await user.click(await screen.findByRole('button', { name: 'Cambia cartella…' }))
    await user.keyboard('{Escape}')
    expect(await within(await screen.findByRole('table', { name: 'Progetti' })).findByRole('button', { name: 'Nuovo' })).toBeTruthy()
  })
})

