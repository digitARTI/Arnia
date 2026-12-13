// La frase di una riga della Struttura dice se i dati escono dal computer con la stessa regola della scheda del modulo:
// conta anche il servizio di riserva, e nel dubbio (servizio non scelto o sconosciuto) dice che escono.
import { builtinModules, definitionOf } from '../src/shared/modules'
import type { Project } from '../src/shared/project'
import { translator } from '../src/renderer/src/i18n'
import type { ProfileInfo } from '../src/renderer/src/services'
import { describeNode, nodeView } from '../src/renderer/src/zones/Tree'

const t = translator('it')
const profile = (id: string, local: boolean): ProfileInfo => ({ id, name: id, baseUrl: '', local, hasKey: false, builtin: true })
const profiles = [profile('ollama', true), profile('openai', false)]

function label(config: Record<string, unknown>, type = 'model'): string {
  const project: Project = {
    format: 'arnia.project',
    version: 1,
    id: 'p',
    name: 'P',
    description: '',
    permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
    modules: [{ id: 'modello', type, name: 'Modello', config }],
    connections: [],
  } as unknown as Project
  return describeNode(
    { moduleId: 'modello', reference: false, children: [] },
    {
      t,
      lang: 'it',
      project,
      problems: [],
      profiles,
      verbosity: 'normal',
      nameOf: () => 'Modello',
      defOf: () => builtinModules.get(type),
    },
  )
}

describe('la Struttura dice se i dati escono dal computer', () => {
  it('un modello sul computer non lo dice', () => {
    expect(label({ profile: 'ollama', model: 'llama' })).not.toContain('I dati escono dal computer')
  })
  it('un modello in rete lo dice', () => {
    expect(label({ profile: 'openai', model: 'gpt' })).toContain('I dati escono dal computer')
  })
  it('un modello sul computer con una riserva in rete lo dice', () => {
    expect(label({ profile: 'ollama', model: 'llama', backupProfile: 'openai', backupModel: 'gpt' })).toContain('I dati escono dal computer')
  })
})

describe('la Struttura segue la stessa regola della scheda anche fuori dai modelli', () => {
  const inner = (profile: string) => ({
    format: 'arnia.project',
    version: 1,
    id: 'dentro',
    name: 'Dentro',
    description: '',
    permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
    modules: [{ id: 'm', type: 'model', name: 'M', config: { profile, model: 'x' } }],
    connections: [],
  })
  it('un Sotto-agente con dentro un modello in rete lo dice', () => {
    expect(label({ project: inner('openai') }, 'subagent')).toContain('I dati escono dal computer')
  })
  it('un Sotto-agente con dentro solo un modello sul computer non lo dice', () => {
    expect(label({ project: inner('ollama') }, 'subagent')).not.toContain('I dati escono dal computer')
  })
  it('Trasforma, che lavora sul computer, non lo dice', () => {
    expect(label({}, 'transform')).not.toContain('I dati escono dal computer')
  })
})

describe('le strade di una riga della Struttura', () => {
  const project = {
    format: 'arnia.project',
    version: 1,
    id: 'p',
    name: 'P',
    description: '',
    permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
    modules: [
      { id: 'modello', type: 'model', name: 'Modello', config: { profile: 'ollama', model: 'l', onError: 'fallback' } },
      { id: 'risposta', type: 'output', name: 'Risposta', config: {} },
      { id: 'scuse', type: 'output', name: 'Scuse', config: {} },
    ],
    connections: [
      { from: { module: 'modello', port: 'text' }, to: { module: 'risposta', port: 'text' } },
      { from: { module: 'modello', port: 'error' }, to: { module: 'scuse', port: 'text' } },
    ],
  } as unknown as Project
  const defOf = (id: string) => {
    const m = project.modules.find((x) => x.id === id)
    return m ? definitionOf(builtinModules, m) : undefined
  }
  const nameOf = (id: string) => project.modules.find((m) => m.id === id)?.name ?? id

  it('"Non riesce" conta una volta sola', () => {
    const row = nodeView({ moduleId: 'modello', reference: false, children: [] }, { t, lang: 'it', project, problems: [], nameOf, defOf })
    expect(row.paths).toEqual([{ label: 'Non riesce', toId: 'scuse' }])
  })
})
