import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { addModule, outline, validate } from '../src/shared/graph'
import { builtinModules } from '../src/shared/modules'
import { loadProject, serializeProject, type Project } from '../src/shared/project'

const dir = join(__dirname, '..', 'examples')
const files = readdirSync(dir).filter((f) => f.endsWith('.arnia.json'))
const read = (file: string): unknown => JSON.parse(readFileSync(join(dir, file), 'utf8'))
const example = (): Project => {
  const loaded = loadProject(read('assistente.arnia.json'))
  if (!loaded.ok) throw new Error('esempio non valido')
  return loaded.project
}

describe('formato del progetto', () => {
  it('ci sono sei esempi', () => expect(files).toHaveLength(6))

  it.each(files)('%s si carica, è valido e si riscrive identico', (file) => {
    const loaded = loadProject(read(file))
    expect(loaded.ok).toBe(true)
    if (!loaded.ok) return
    // L'esempio con l'agente arriva senza cartella di lavoro: va scelta su ogni computer.
    expect(validate(loaded.project, builtinModules)).toEqual(
      file === 'agente-documenti.arnia.json' ? [{ code: 'missing-field', moduleId: 'agente', fieldId: 'folder' }] : [],
    )
    expect(serializeProject(loaded.project)).toBe(readFileSync(join(dir, file), 'utf8'))
  })

  it('rifiuta ciò che non è un progetto', () => {
    expect(loadProject({ foo: 1 })).toMatchObject({ ok: false, code: 'not-a-project' })
    expect(loadProject(null)).toMatchObject({ ok: false, code: 'not-a-project' })
  })

  it('rifiuta una versione più recente', () => {
    expect(loadProject({ ...(read(files[0]) as object), version: 99 })).toMatchObject({
      ok: false,
      code: 'newer-version',
    })
  })

  it('rifiuta campi sconosciuti, comprese le posizioni sul diagramma', () => {
    const raw = read(files[0]) as { modules: Record<string, unknown>[] }
    raw.modules[0].x = 10
    expect(loadProject(raw)).toMatchObject({ ok: false, code: 'invalid' })
  })
})

describe('validazione', () => {
  it('segnala campo obbligatorio vuoto e ingresso non collegato', () => {
    const p = example()
    p.modules.find((m) => m.id === 'modello')!.config.model = ''
    p.connections = p.connections.filter((c) => c.to.module !== 'risposta')
    expect(validate(p, builtinModules)).toEqual([
      { code: 'missing-field', moduleId: 'modello', fieldId: 'model' },
      { code: 'missing-input', moduleId: 'risposta', portId: 'text' },
    ])
  })

  it('segnala collegamenti rotti e ingressi doppi', () => {
    const p = example()
    p.connections.push({ from: { module: 'istruzioni', port: 'text' }, to: { module: 'modello', port: 'prompt' } })
    p.connections.push({ from: { module: 'modello', port: 'nope' }, to: { module: 'risposta', port: 'text' } })
    const codes = validate(p, builtinModules).map((x) => x.code)
    expect(codes).toContain('too-many-inputs')
    expect(codes).toContain('broken-connection')
    expect(codes).not.toContain('cycle')
  })

  it('segnala un tipo di modulo sconosciuto', () => {
    const p = example()
    p.modules[0].type = 'boh'
    expect(validate(p, builtinModules).map((x) => x.code)).toContain('unknown-type')
  })
})

describe('struttura', () => {
  it('segue il flusso e usa un rimando per il modulo con due ingressi', () => {
    expect(outline(example())).toEqual([
      {
        moduleId: 'domanda',
        reference: false,
        children: [
          {
            moduleId: 'modello',
            reference: false,
            children: [{ moduleId: 'risposta', reference: false, children: [] }],
          },
        ],
      },
      { moduleId: 'istruzioni', reference: false, children: [{ moduleId: 'modello', reference: true, children: [] }] },
    ])
  })

  it('un modulo aggiunto ha un identificativo nuovo e i valori predefiniti', () => {
    const { project, id } = addModule(example(), builtinModules.get('model')!, 'Modello')
    expect(id).toBe('model-1')
    expect(project.modules.at(-1)?.config).toEqual({ temperature: 0.7, instructionsAs: 'auto', retries: 0, onError: 'stop' })
  })
})
