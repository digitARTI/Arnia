import { isProjectFile, newProjectId, slugOf, uniqueFileName, uniqueName } from '../src/shared/project-files'
import { loadProject } from '../src/shared/project'
import { DEFAULT_SETTINGS, mergeSettings } from '../src/shared/settings'
import { templates } from '../src/shared/templates'
import { emptyProject, initialProject } from '../src/renderer/src/util'

describe('nomi dei file dei progetti', () => {
  it('ricava il nome del file dal nome del progetto', () => {
    expect(slugOf('Riassunto email')).toBe('riassunto-email')
    expect(slugOf('Perché è così?')).toBe('perche-e-cosi')
    expect(slugOf('🐝/..')).toBe('progetto')
    expect(slugOf('a'.repeat(200)).length).toBeLessThanOrEqual(60)
  })

  it('il nome del file è sempre unico, senza badare alle maiuscole', () => {
    expect(uniqueFileName('Prova', [])).toBe('prova.arnia.json')
    expect(uniqueFileName('Prova', ['prova.arnia.json', 'PROVA-2.arnia.json'])).toBe('prova-3.arnia.json')
  })

  it('accetta solo nomi di file della cartella, mai percorsi', () => {
    expect(isProjectFile('a.arnia.json')).toBe(true)
    for (const bad of ['../a.arnia.json', 'a/b.arnia.json', 'a\\b.arnia.json', 'a.json', 'a..b.arnia.json', '\u0001.arnia.json', `${'a'.repeat(80)}.arnia.json`, 42, null]) {
      expect(isProjectFile(bad)).toBe(false)
    }
  })

  it('propone un nome mostrato libero', () => {
    expect(uniqueName('Nuovo progetto', [])).toBe('Nuovo progetto')
    expect(uniqueName('Nuovo progetto', ['Nuovo progetto', 'Nuovo progetto 2'])).toBe('Nuovo progetto 3')
  })

  it('ogni progetto nuovo ha un id suo', () => {
    const a = newProjectId()
    expect(a).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/)
    expect(newProjectId()).not.toBe(a)
    expect(emptyProject('x').id).not.toBe(emptyProject('y').id)
  })
})

describe('il campo template', () => {
  it('si accetta se è un identificativo valido', () => {
    const p = { ...emptyProject('x'), template: 'riassunto' }
    expect(loadProject(p).ok).toBe(true)
    expect(loadProject({ ...p, template: 'A B' }).ok).toBe(false)
  })

  it('ogni modello e l’esempio dicono da dove vengono', () => {
    for (const x of templates('it')) expect(x.project.template).toBe(x.id)
    expect(initialProject().template).toBe('assistente')
  })
})

describe('impostazioni dei progetti', () => {
  it('accetta i valori nuovi solo se validi', () => {
    const s = mergeSettings(DEFAULT_SETTINGS, { onboarded: true, projectsDir: '/x', lastProject: '../a.arnia.json', migrated: true })
    expect(s).toMatchObject({ onboarded: true, projectsDir: '/x', lastProject: null, migrated: true })
    expect(mergeSettings(DEFAULT_SETTINGS, { projectsDir: 'relativo', lastProject: 'a.arnia.json' })).toMatchObject({ projectsDir: null, lastProject: 'a.arnia.json' })
    expect(DEFAULT_SETTINGS).toMatchObject({ onboarded: false, projectsDir: null, lastProject: null, migrated: false })
  })
})

describe('dove eliminare un file a mano', () => {
  it('nomina lo strumento del sistema: Finder, Esplora file, oppure il gestore dei file', async () => {
    const { fileManagerKey } = await import('../src/renderer/src/util')
    expect(fileManagerKey('MacIntel')).toBe('files.manager.mac')
    expect(fileManagerKey('Win32')).toBe('files.manager.win')
    expect(fileManagerKey('Linux x86_64')).toBe('files.manager.other')
  })
})

describe('l’ultimo progetto aperto dopo una rinomina o il cestino', () => {
  it('rinominato, si segue il file nuovo; un altro file non cambia niente', async () => {
    const { lastAfter } = await import('../src/shared/project-files')
    expect(lastAfter('a.arnia.json', { renamed: 'a.arnia.json', to: 'b.arnia.json' })).toBe('b.arnia.json')
    expect(lastAfter('c.arnia.json', { renamed: 'a.arnia.json', to: 'b.arnia.json' })).toBe('c.arnia.json')
  })
  it('nel cestino, non c’è più un ultimo progetto da riaprire', async () => {
    const { lastAfter } = await import('../src/shared/project-files')
    expect(lastAfter('a.arnia.json', { trashed: 'a.arnia.json' })).toBeNull()
    expect(lastAfter('c.arnia.json', { trashed: 'a.arnia.json' })).toBe('c.arnia.json')
    expect(lastAfter(null, { trashed: 'a.arnia.json' })).toBeNull()
  })
})
