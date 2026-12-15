import { translator } from '../src/renderer/src/i18n'

describe('il numero dei moduli nelle frasi', () => {
  it('un modulo è al singolare, in italiano e in inglese', () => {
    const it = translator('it')
    const en = translator('en')
    expect(it('file.opened.other', { name: 'C', modules: it('count.modules.one', { n: '1' }), problems: '0' })).toBe(
      'Progetto C aperto. 1 modulo, 0 problemi.',
    )
    expect(it('count.modules.other', { n: '3' })).toBe('3 moduli')
    expect(en('count.modules.one', { n: '1' })).toBe('1 module')
    expect(en('count.modules.other', { n: '3' })).toBe('3 modules')
  })
})
