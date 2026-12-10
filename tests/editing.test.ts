import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { connect, connectionOptions, disconnect, removeModule, renameModule, validate } from '../src/shared/graph'
import { createHistory, record, redo, undo } from '../src/shared/history'
import { builtinModules } from '../src/shared/modules'
import { loadProject, type Project } from '../src/shared/project'

const example = (): Project => {
  const raw = JSON.parse(readFileSync(join(__dirname, '..', 'examples', 'assistente.arnia.json'), 'utf8'))
  const loaded = loadProject(raw)
  if (!loaded.ok) throw new Error('esempio non valido')
  return loaded.project
}
const link = { from: { module: 'domanda', port: 'text' }, to: { module: 'modello', port: 'prompt' } }

describe('modifiche al grafo', () => {
  it('scollegare e ricollegare riporta al progetto di partenza', () => {
    const p = example()
    const cut = disconnect(p, link)
    expect(cut.connections).toHaveLength(2)
    expect(validate(cut, builtinModules).map((x) => x.code)).toEqual(['missing-input'])
    expect(connect(cut, link).connections).toContainEqual(link)
    expect(connect(p, link)).toBe(p)
  })

  it('"Collega a" propone solo ingressi liberi e compatibili, senza cicli', () => {
    const p = example()
    // Le Istruzioni di un modello accettano più testi: quell'ingresso resta sempre libero.
    const extra = { from: { module: 'domanda', port: 'text' }, to: { module: 'modello', port: 'instructions' } }
    expect(connectionOptions(p, builtinModules, 'modello')).toEqual([extra])
    const cut = disconnect(p, link)
    expect(connectionOptions(cut, builtinModules, 'modello')).toEqual([
      link,
      extra,
      { from: { module: 'istruzioni', port: 'text' }, to: { module: 'modello', port: 'prompt' } },
    ])
    expect(connectionOptions(cut, builtinModules, 'risposta')).toEqual([])
  })

  it('eliminare un modulo toglie anche i suoi collegamenti', () => {
    const p = removeModule(example(), 'modello')
    expect(p.modules.map((m) => m.id)).toEqual(['domanda', 'istruzioni', 'risposta'])
    expect(p.connections).toEqual([])
  })

  it('rinominare cambia solo il nome', () => {
    const p = renameModule(example(), 'modello', 'Cervello')
    expect(p.modules.find((m) => m.id === 'modello')).toMatchObject({ name: 'Cervello', type: 'model' })
  })
})

describe('annulla e ripeti', () => {
  it('ricorda il nome dell’azione e torna avanti e indietro', () => {
    let h = createHistory('a')
    h = record(h, 'b', 'prima')
    h = record(h, 'c', 'seconda')
    const back = undo(h)!
    expect(back.label).toBe('seconda')
    expect(back.history.present).toBe('b')
    const forward = redo(back.history)!
    expect(forward.label).toBe('seconda')
    expect(forward.history.present).toBe('c')
    expect(undo(createHistory('a'))).toBeNull()
    expect(redo(h)).toBeNull()
  })

  it('unisce la scrittura nello stesso campo in un solo passo', () => {
    let h = createHistory('')
    for (const text of ['c', 'ci', 'cia', 'ciao']) h = record(h, text, 'scrittura', 'campo')
    h = record(h, 'ciao!', 'altro')
    expect(h.past).toHaveLength(2)
    expect(undo(undo(h)!.history)!.history.present).toBe('')
  })

  it('una nuova azione cancella ciò che si poteva ripetere', () => {
    let h = record(createHistory('a'), 'b', 'uno')
    h = undo(h)!.history
    h = record(h, 'z', 'due')
    expect(redo(h)).toBeNull()
  })
})
