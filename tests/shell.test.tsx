import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ProjectsApi } from '../src/shared/project-files'
import { serializeProject } from '../src/shared/project'
import { DEFAULT_SETTINGS, type Settings } from '../src/shared/settings'
import type { Services } from '../src/renderer/src/services'
import { Shell } from '../src/renderer/src/Shell'
import { templates } from '../src/shared/templates'

const withModules = (name: string) => ({ ...templates('it')[0].project, name })

/** Servizi finti con una cartella dei progetti in memoria. */
export function fakeShellServices(start: Partial<Settings> = {}, files: Record<string, string> = {}) {
  const saved: Partial<Settings>[] = []
  const projects: ProjectsApi = {
    list: async () => ({ ok: true, entries: Object.entries(files).map(([file, text]) => ({ file, name: JSON.parse(text).name, modified: 0, modules: 0 })) }),
    create: async (project) => {
      const file = `${project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.arnia.json`
      files[file] = serializeProject(project)
      return { file, path: `/Arnia/${file}` }
    },
    open: async (file) => (files[file] ? { file, path: `/Arnia/${file}`, text: files[file], origin: 'this-computer' } : null),
    rename: async () => null,
    duplicate: async () => null,
    trash: async () => ({ ok: true }),
    importFrom: async () => null,
    dir: async () => '/Arnia',
    chooseDir: async () => null,
  }
  const known: Partial<Services> = {
    projects,
    screenReader: async () => null,
    forcedStart: async () => null,
    recentProjects: async () => [],
    listProfiles: async () => [],
    listServers: async () => [],
    getDraft: async () => null,
    listModels: async () => ({ ok: true, models: [] }),
    onMenuCommand: () => () => {},
    setDirty: () => {},
    setDraft: () => {},
    getSettings: async () => ({ ...DEFAULT_SETTINGS, ...start }),
    setSettings: async (patch) => {
      saved.push(patch as Partial<Settings>)
      return { ...DEFAULT_SETTINGS, ...start, ...(patch as Partial<Settings>) }
    },
  }
  const services = new Proxy(known, {
    get: (target, key: string) => (key in target ? target[key as keyof Services] : async () => null),
  }) as Services
  return { services, saved, files, settings: { ...DEFAULT_SETTINGS, ...start } }
}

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
})
