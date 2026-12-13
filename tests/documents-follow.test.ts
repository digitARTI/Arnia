// @vitest-environment node
// Quali progetti il processo dei documenti tiene aperti (lettura e sorveglianza), e con quali fonti
// (src/main/documents-follow.ts): quelli mostrati nell'editor e quelli delle automazioni accese, all'avvio e a ogni
// cambio. Le fonti di un progetto sono l'unione di quelle chieste da ciascuno.
import { describe, expect, it } from 'vitest'
import { createDocumentsFollow, followAutomations, usesDocuments } from '../src/main/documents-follow'
import type { DocumentSource } from '../src/main/documents-host'
import type { Project } from '../src/shared/project'

const project = (id: string, folders: string[], modules: Project['modules'] = []): Project => ({
  format: 'arnia.project',
  version: 2,
  id,
  name: id,
  description: '',
  modules,
  connections: [],
  permissions: { folders: [], tools: [], maxSteps: 10, maxCostUsd: null, maxMinutes: 10 },
  ...(folders.length ? { documents: { folders: folders.map((path) => ({ path, recursive: true })) } } : {}),
})
const knowledge = { id: 'k', type: 'knowledge', name: 'Documenti', config: { source: 'project' } }

function setup() {
  const opened: { projectId: string; sources: DocumentSource[] }[] = []
  const follow = createDocumentsFollow({
    host: {
      open: async (projectId, sources) => {
        opened.push({ projectId, sources })
      },
    },
  })
  return { follow, opened }
}

/** Come setup, con la chiusura dei progetti. */
function createClosable() {
  const opened: { projectId: string; sources: DocumentSource[] }[] = []
  const closed: string[] = []
  const follow = createDocumentsFollow({
    host: {
      open: async (projectId, sources) => void opened.push({ projectId, sources }),
      close: async (projectId) => void closed.push(projectId),
    },
  })
  return { follow, opened, closed }
}

const folder = (path: string): DocumentSource => ({ kind: 'folder', path, recursive: true })
const uploads: DocumentSource = { kind: 'uploads' }

describe('i progetti seguiti dal processo dei documenti', () => {
  it('apre con l’unione delle fonti di editor e automazioni, senza doppioni', async () => {
    const { follow, opened } = setup()
    await follow.open('p1', 'editor', [folder('/a'), folder('/b'), uploads])
    await follow.ensure('p1', 'automation:x', [folder('/a'), uploads])
    // Le fonti dell'automazione stanno già nell'unione: niente da riaprire.
    expect(opened).toHaveLength(1)
    await follow.ensure('p1', 'automation:y', [folder('/c'), uploads])
    expect(opened.at(-1)).toEqual({ projectId: 'p1', sources: [folder('/a'), folder('/b'), folder('/c'), uploads] })
    expect(follow.ids()).toEqual(['p1'])
  })

  it('l’editor riapre sempre (un nuovo confronto con le cartelle); ensure solo se l’unione cambia', async () => {
    const { follow, opened } = setup()
    await follow.ensure('p1', 'run', [uploads])
    await follow.ensure('p1', 'run', [uploads])
    expect(opened).toHaveLength(1)
    await follow.open('p1', 'editor', [uploads])
    await follow.open('p1', 'editor', [uploads])
    expect(opened).toHaveLength(3)
  })

  it('finita un\'esecuzione, il progetto non si segue più per lei: una cartella scollegata non si legge più', async () => {
    const { follow, opened } = createClosable()
    await follow.open('p1', 'editor', [folder('/a'), uploads])
    await follow.ensure('p1', 'run:r1', [folder('/a'), uploads])
    // La persona scollega /a nell'editor mentre l'esecuzione cerca ancora.
    await follow.open('p1', 'editor', [uploads])
    expect(opened.at(-1)).toEqual({ projectId: 'p1', sources: [folder('/a'), uploads] })
    await follow.dropKey('run:r1')
    expect(opened.at(-1)).toEqual({ projectId: 'p1', sources: [uploads] })
    expect(follow.keys('p1')).toEqual(['editor'])
    // Un progetto chiesto solo da un'esecuzione si chiude alla sua fine; uno di un'automazione accesa resta.
    await follow.ensure('p2', 'run:r2', [uploads])
    await follow.ensure('p3', 'automation:x', [uploads])
    await follow.ensure('p3', 'run:r3', [uploads])
    await follow.dropKey('run:r2')
    await follow.dropKey('run:r3')
    await follow.dropKey('run:sconosciuta')
    expect(follow.ids().sort()).toEqual(['p1', 'p3'])
    expect(follow.keys('p3')).toEqual(['automation:x'])
  })

  it('un errore del processo non resta come «già aperto»', async () => {
    const opened: string[] = []
    let fail = true
    const follow = createDocumentsFollow({
      host: {
        open: async (projectId) => {
          opened.push(projectId)
          if (fail) throw { code: 'documents-unavailable' }
        },
      },
    })
    await expect(follow.ensure('p1', 'run', [uploads])).rejects.toMatchObject({ code: 'documents-unavailable' })
    fail = false
    await follow.ensure('p1', 'run', [uploads])
    expect(opened).toEqual(['p1', 'p1'])
  })

  it('usesDocuments: Conoscenza sui Documenti (anche in un progetto incluso) o cartelle collegate', () => {
    expect(usesDocuments(project('p', []))).toBe(false)
    expect(usesDocuments(project('p', ['/a']))).toBe(true)
    expect(usesDocuments(project('p', [], [knowledge]))).toBe(true)
    const inner = project('interno', [], [knowledge])
    expect(usesDocuments(project('p', [], [{ id: 's', type: 'subagent', name: 'Sotto', config: { project: inner } }]))).toBe(true)
    expect(usesDocuments(project('p', [], [{ id: 'k', type: 'knowledge', name: 'K', config: { folder: '/x' } }]))).toBe(false)
  })

  it('all’avvio e a ogni cambio apre i progetti delle automazioni accese che usano i Documenti', async () => {
    const { follow, opened } = setup()
    const snapshots: Record<string, Project | null> = {
      fatture: project('p1', ['/fatture'], [knowledge]),
      senza: project('p2', []),
      rotta: null,
    }
    const deps = {
      active: () => Object.keys(snapshots),
      snapshot: async (id: string) => snapshots[id],
      sources: (p: Project) => [...(p.documents?.folders ?? []).map((f) => folder(f.path)), uploads],
    }
    await followAutomations(deps, follow)
    expect(opened).toEqual([{ projectId: 'p1', sources: [folder('/fatture'), uploads] }])
    // Di nuovo, senza cambi: nulla da riaprire.
    await followAutomations(deps, follow)
    expect(opened).toHaveLength(1)
    // L'automazione tolta: il progetto si riapre senza le sue fonti (restano i caricati di chi lo segue ancora).
    await follow.open('p1', 'editor', [uploads])
    delete snapshots.fatture
    await followAutomations(deps, follow)
    expect(opened.at(-1)).toEqual({ projectId: 'p1', sources: [uploads] })
  })

  it('un progetto che nessuno segue più si chiude nel processo', async () => {
    const closed: string[] = []
    const follow = createDocumentsFollow({ host: { open: async () => {}, close: async (id) => void closed.push(id) } })
    await follow.ensure('p1', 'automation:x', [uploads])
    await follow.drop('p1', 'automation:x')
    expect(closed).toEqual(['p1'])
    expect(follow.ids()).toEqual([])
  })

  it('un motore che non risponde non ferma gli altri progetti', async () => {
    const { follow, opened } = setup()
    await followAutomations(
      {
        active: () => ['a', 'b'],
        snapshot: async (id) => {
          if (id === 'a') throw { code: 'engine-stopped' }
          return project('p2', [], [knowledge])
        },
        sources: () => [uploads],
      },
      follow,
    )
    expect(opened).toEqual([{ projectId: 'p2', sources: [uploads] }])
  })
})
