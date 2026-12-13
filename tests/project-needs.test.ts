// Che cosa il progetto di un'automazione può fare: decide quali campi del suo modulo servono.
import { describe, expect, it } from 'vitest'
import { projectNeeds } from '../src/shared/powers'
import type { Project } from '../src/shared/project'
import { agentProject, archiveFile, FakeClock, Rig, saveAutomation, workFolder, writeThenAnswer, writer } from './fixtures/motore-r'

const make = (modules: Record<string, unknown>[]): Project =>
  ({
    format: 'arnia.project',
    version: 1,
    id: 'p',
    name: 'P',
    description: '',
    modules,
    connections: [],
    permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
  }) as unknown as Project
const local = (id: string) => (id === 'ollama' ? true : id === 'openai' ? false : undefined)
const model = (profile: string, extra: Record<string, unknown> = {}) => ({ id: 'm', type: 'model', name: 'Modello', config: { profile, model: 'x', ...extra } })

describe('che cosa il progetto può fare', () => {
  it('un progetto solo sul computer, senza effetti né approvazioni, non ha bisogno di nulla', () => {
    expect(projectNeeds(make([model('ollama')]), local)).toEqual({ effects: false, review: false, spends: false })
  })

  it('un file salvato è un effetto, un’Approvazione si ferma a chiedere', () => {
    const saving = make([{ id: 's', type: 'saveFile', name: 'Salva', config: { folder: '/x', fileName: 'a.txt' } }])
    expect(projectNeeds(saving, local).effects).toBe(true)
    const asking = make([{ id: 'a', type: 'approval', name: 'Controllo', config: { message: 'Va bene?' } }])
    expect(projectNeeds(asking, local).review).toBe(true)
  })

  it('un modello in rete spende, anche dentro un progetto incluso o come riserva', () => {
    expect(projectNeeds(make([model('openai')]), local).spends).toBe(true)
    expect(projectNeeds(make([model('ollama', { backupProfile: 'openai', backupModel: 'y' })]), local).spends).toBe(true)
    const inner = make([model('openai')])
    const outer = make([{ id: 'sub', type: 'subagent', name: 'Incluso', config: { project: inner } }])
    expect(projectNeeds(outer, local).spends).toBe(true)
  })

  it('un servizio che non si conosce conta come uno che spende: nel dubbio, i limiti si vedono', () => {
    expect(projectNeeds(make([model('sparito')]), local).spends).toBe(true)
  })
})

describe('il motore dice che cosa può fare il progetto di ogni automazione', () => {
  it('dalla copia congelata, con i servizi di questo computer', async () => {
    const folder = workFolder()
    const r = new Rig(archiveFile(), new FakeClock(), writeThenAnswer(), writer(folder, new Map()))
    await r.hello(undefined, { webhookPort: 0 })
    await saveAutomation(r, agentProject(folder))
    const list = (await r.request({ type: 'automations.list' })) as { items: { needs?: unknown }[] }
    expect(list.items[0].needs).toEqual({ effects: true, review: false, spends: false })
  })
})
