// @vitest-environment node
import { createHistory, record, redo, undo } from '../src/shared/history'
import { parseStructured, parseVariables, pick } from '../src/shared/variables'

describe('campi ereditati (F8)', () => {
  it('una risposta a campi non trova campi che non ha scritto', () => {
    expect(parseStructured('{"constructor": "x"}', ['toString'])).toBeNull()
    expect(parseStructured('{}', ['constructor'])).toBeNull()
    expect(parseStructured('{"constructor": "c"}', ['constructor'])).toEqual({ constructor: 'c' })
  })

  it('un campo di un testo di dati è solo uno dei suoi', () => {
    expect(pick('{"a": {}}', ['a', 'toString'])).toBeUndefined()
    expect(pick('{"a": 1}', ['constructor'])).toBeUndefined()
    expect(pick('{"a": {"b": "x"}}', ['a', 'b'])).toBe('x')
  })

  it('una variabile può chiamarsi come una proprietà degli oggetti', () => {
    expect(parseVariables('constructor = uno\nvalueOf = due')).toEqual({ ok: true, variables: { constructor: 'uno', valueOf: 'due' } })
  })
})

describe('Annulla e Ripeti (F9)', () => {
  it('dopo Annulla una nuova modifica non si unisce a una modifica precedente', () => {
    let h = createHistory('')
    h = record(h, 'a', 'Scrivi nel nome', 'nome')
    h = record(h, 'ab', 'Scrivi nel nome', 'nome')
    h = record(h, 'ab!', 'Aggiungi modulo')
    h = undo(h)!.history
    expect(h.present).toBe('ab')
    // Si torna a scrivere nel nome: è una modifica nuova, che si annulla da sola.
    h = record(h, 'abc', 'Scrivi nel nome', 'nome')
    h = undo(h)!.history
    expect(h.present).toBe('ab')
  })

  it('dopo Ripeti una nuova modifica non si unisce a quella ripetuta', () => {
    let h = createHistory('')
    h = record(h, 'a', 'Scrivi nel nome', 'nome')
    h = undo(h)!.history
    h = redo(h)!.history
    h = record(h, 'ab', 'Scrivi nel nome', 'nome')
    h = undo(h)!.history
    expect(h.present).toBe('a')
  })

  it('le modifiche consecutive allo stesso campo restano unite', () => {
    let h = createHistory('')
    h = record(h, 'a', 'Scrivi', 'nome')
    h = record(h, 'ab', 'Scrivi', 'nome')
    expect(undo(h)!.history.present).toBe('')
  })
})
