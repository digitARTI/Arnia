// @vitest-environment node
import { keepable, type Checkpoint } from '../src/shared/resume'
import type { Project } from '../src/shared/project'

const link = (from: string, to: string) => {
  const [a, b] = [from.split('.'), to.split('.')]
  return { from: { module: a[0], port: a[1] }, to: { module: b[0], port: b[1] } }
}
const project = (over: Partial<Project> = {}): Project => ({
  format: 'arnia.project',
  version: 1,
  id: 'p',
  name: 'P',
  description: '',
  modules: [
    { id: 'uno', type: 'instructions', name: 'Uno', config: { text: 'Scrivi a {{nome}}' } },
    { id: 'due', type: 'instructions', name: 'Due', config: { text: 'Altro' } },
    { id: 'unisci', type: 'merge', name: 'Unisci', config: { separator: 'paragraph' } },
    { id: 'fine', type: 'output', name: 'Fine', config: {} },
  ],
  connections: [link('uno.text', 'unisci.texts'), link('due.text', 'unisci.texts'), link('unisci.text', 'fine.text')],
  permissions: { folders: [], tools: [], maxSteps: 10, maxCostUsd: null, maxMinutes: 10 },
  variables: { nome: 'Ada' },
  ...over,
})
const saved = (p: Project, done = ['uno', 'due', 'unisci']): Checkpoint => ({ project: p, done, values: {} })

describe('ripresa', () => {
  it('senza cambiamenti si tiene tutto tranne le Uscite', () => {
    expect(keepable(saved(project()), project())).toEqual(['uno', 'due', 'unisci'])
  })

  it('cambiare una variabile rifà i moduli che la citano e ciò che ne dipende (F3)', () => {
    const changed = project({ variables: { nome: 'Bruno' } })
    expect(keepable(saved(project()), changed)).toEqual(['due'])
  })

  it('una variabile non citata non rifà nulla', () => {
    const changed = project({ variables: { nome: 'Ada', altra: 'x' } })
    expect(keepable(saved(project()), changed)).toEqual(['uno', 'due', 'unisci'])
  })

  it('cambiare l’ordine dei collegamenti di Unisci rifà Unisci (F4)', () => {
    const p = project()
    const swapped = project({ connections: [p.connections[1], p.connections[0], p.connections[2]] })
    expect(keepable(saved(p), swapped)).toEqual(['uno', 'due'])
  })

  it('i moduli che dipendono da uno non riuscito si rifanno (F5)', () => {
    // "uno" era passato sulla strada "Se fallisce": non è tra i riusciti, e chi ne dipende non si tiene.
    expect(keepable(saved(project(), ['due', 'unisci']), project())).toEqual(['due'])
  })
})
