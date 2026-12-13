import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { addModule, duplicateModule, hasDocumentFolders, outline, validate } from '../src/shared/graph'
import { builtinModules, UNKNOWN_CONTEXT } from '../src/shared/modules'
import { loadProject, serializeProject, type Project } from '../src/shared/project'
import { emptyProject } from '../src/renderer/src/util'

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

  it('un progetto della versione 1 si apre come versione 2 senza cambiare altro', () => {
    const v2 = read('assistente.arnia.json') as Record<string, unknown>
    const loaded = loadProject({ ...v2, version: 1 })
    expect(loaded.ok).toBe(true)
    if (!loaded.ok) return
    expect(loaded.project.version).toBe(2)
    expect(loaded.project.documents).toBeUndefined()
    expect(loaded.project).toEqual(v2)
  })

  it('accetta le cartelle dei documenti', () => {
    const raw = { ...(read(files[0]) as object), documents: { folders: [{ path: '/a', recursive: true }] } }
    expect(loadProject(raw).ok).toBe(true)
  })

  it('rifiuta un campo sconosciuto nei documenti', () => {
    const raw = { ...(read(files[0]) as object), documents: { folders: [], uploads: [] } }
    expect(loadProject(raw)).toMatchObject({ ok: false, code: 'invalid' })
  })

  it('un file della versione 3 chiede di aggiornare', () => {
    expect(loadProject({ ...(read(files[0]) as object), version: 3 })).toMatchObject({ ok: false, code: 'newer-version' })
  })

  it('serializeProject senza documenti non scrive la chiave documents', () => {
    expect(serializeProject(example())).not.toContain('"documents"')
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

  it('una cartella fuori dai limiti del progetto è un problema', () => {
    const p = example()
    p.documents = { folders: [{ path: '/lavoro/documenti', recursive: true }, { path: '/lavoro-bis', recursive: true }, { path: '/altrove', recursive: false }] }
    // Senza limiti sulle cartelle nessun problema.
    expect(validate(p, builtinModules)).toEqual([])
    p.permissions = { ...p.permissions, folders: ['/lavoro'] }
    // «/lavoro-bis» comincia come «/lavoro» ma non ci sta dentro.
    expect(validate(p, builtinModules)).toEqual([
      { code: 'documents-outside-limits', detail: '/lavoro-bis' },
      { code: 'documents-outside-limits', detail: '/altrove' },
    ])
    p.permissions = { ...p.permissions, folders: ['/lavoro', '/altrove', '/LAVORO-BIS'] }
    expect(validate(p, builtinModules).map((x) => x.detail)).toEqual(['/lavoro-bis'])
    // Dove i nomi non badano a maiuscole e minuscole (Mac), sì.
    expect(validate(p, builtinModules, 0, { ...UNKNOWN_CONTEXT, ignoreCase: true })).toEqual([])
  })

  it('le cartelle dei Documenti di un progetto incluso non si usano, e lo dice un problema sul modulo che lo include', () => {
    const inner = example()
    inner.documents = { folders: [{ path: '/lavoro', recursive: true }] }
    const outer = example()
    outer.modules.push({ id: 'incluso', type: 'subagent', name: 'Incluso', config: { project: inner } })
    const found = validate(outer, builtinModules).filter((p) => p.code === 'documents-in-included' || p.code === 'sub-invalid')
    // Il progetto incluso resta usabile: il problema dice solo che le sue cartelle non contano.
    expect(found).toEqual([{ code: 'documents-in-included', moduleId: 'incluso', fieldId: 'project' }])
    // Anche più in fondo: un incluso dentro l'incluso.
    const middle = example()
    middle.modules.push({ id: 'dentro', type: 'subagent', name: 'Dentro', config: { project: inner } })
    expect(hasDocumentFolders(middle)).toBe(true)
    expect(hasDocumentFolders(example())).toBe(false)
    // Senza cartelle, nessun problema.
    inner.documents = { folders: [] }
    expect(validate(outer, builtinModules).filter((p) => p.code === 'documents-in-included')).toEqual([])
  })

  it('una cartella collegata non autorizzata su questo computer è un problema; se non si sa, no', () => {
    const p = example()
    p.documents = { folders: [{ path: '/mia', recursive: true }, { path: '/ricevuta', recursive: true }] }
    expect(validate(p, builtinModules)).toEqual([])
    const ctx = { ...UNKNOWN_CONTEXT, folderAuthorized: (path: string) => path === '/mia' }
    expect(validate(p, builtinModules, 0, ctx)).toEqual([{ code: 'documents-not-authorized', detail: '/ricevuta' }])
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

describe('moduli aggiunti dall’interfaccia', () => {
  it('ogni tipo di modulo aggiunto dà un progetto che si salva e si riapre', () => {
    let project: Project = emptyProject('Tutti')
    for (const def of builtinModules.values()) project = addModule(project, def, def.label.it).project
    const reopened = loadProject(JSON.parse(JSON.stringify(project)))
    expect(reopened.ok ? 'ok' : reopened).toBe('ok')
    if (reopened.ok) expect(() => serializeProject(reopened.project)).not.toThrow()
  })
})

describe('moduli duplicati', () => {
  it('anche la copia di un modulo con il tipo in maiuscole ha un codice valido', () => {
    const { project, id } = addModule(emptyProject('Copia'), builtinModules.get('emailDraft')!, 'Bozza')
    const copy = duplicateModule(project, id, 'Bozza (copia)')
    expect(copy?.id).toBe('emaildraft-2')
    const reopened = loadProject(JSON.parse(JSON.stringify(copy!.project)))
    expect(reopened.ok ? 'ok' : reopened).toBe('ok')
  })
})
