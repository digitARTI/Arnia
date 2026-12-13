// Servizi finti per la Shell e le pagine Progetti e Benvenuto: una cartella dei progetti in memoria.
import { serializeProject, type Project } from '../../src/shared/project'
import { newProjectId, projectEntry, uniqueFileName, type ProjectsApi } from '../../src/shared/project-files'
import { DEFAULT_SETTINGS, type Settings } from '../../src/shared/settings'
import type { Services } from '../../src/renderer/src/services'

export function fakeShellServices(start: Partial<Settings> = {}, files: Record<string, string> = {}, extra: Partial<Services> = {}) {
  const saved: Partial<Settings>[] = []
  const calls: string[] = []
  let stamp = 1000
  const modified: Record<string, number> = Object.fromEntries(Object.keys(files).map((f) => [f, stamp++]))
  const add = (project: Project) => {
    const file = uniqueFileName(project.name, Object.keys(files))
    files[file] = serializeProject(project)
    modified[file] = stamp++
    return file
  }
  const projects: ProjectsApi = {
    list: async () => ({
      ok: true,
      entries: Object.keys(files)
        .map((file) => {
          let p: Project | null = null
          try {
            p = JSON.parse(files[file]) as Project
          } catch {
            p = null
          }
          return projectEntry(file, p, modified[file])
        })
        .sort((a, b) => b.modified - a.modified),
    }),
    create: async (project) => {
      calls.push(`create ${project.name}`)
      const file = add(project)
      return { file, path: `/Arnia/${file}` }
    },
    open: async (file) => (files[file] ? { file, path: `/Arnia/${file}`, text: files[file], origin: 'this-computer' } : null),
    rename: async (file, name) => {
      calls.push(`rename ${file} ${name}`)
      const project = JSON.parse(files[file]) as Project
      delete files[file]
      return { file: add({ ...project, name }) }
    },
    duplicate: async (file) => {
      calls.push(`duplicate ${file}`)
      const project = JSON.parse(files[file]) as Project
      return { file: add({ ...project, id: newProjectId(), name: `${project.name} (copia)` }) }
    },
    trash: async (file) => {
      calls.push(`trash ${file}`)
      delete files[file]
      return { ok: true }
    },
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
    ...extra,
  }
  const services = new Proxy(known, {
    get: (target, key: string) => (key in target ? target[key as keyof Services] : async () => null),
  }) as Services
  return { services, saved, files, calls, projects, settings: { ...DEFAULT_SETTINGS, ...start } }
}
