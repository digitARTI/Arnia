import { FAMILIES, familyOf } from '../src/shared/families'
import { builtinModules } from '../src/shared/modules'

describe('le famiglie dei moduli', () => {
  it('sono sei, nell’ordine in cui scorre un progetto', () => {
    expect(FAMILIES.map((f) => f.label.it)).toEqual(['Parte', 'Pensa', 'Decide la strada', 'Agisce', 'Risponde', 'Componi e riusa'])
    expect(FAMILIES.map((f) => f.label.en)).toEqual(['Starts', 'Thinks', 'Picks the path', 'Acts', 'Answers', 'Compose & reuse'])
  })
  it('ogni modulo sta nella sua famiglia, come nella tabella del design', () => {
    const expected: Record<string, string> = {
      input: 'starts',
      instructions: 'thinks',
      model: 'thinks',
      agent: 'thinks',
      knowledge: 'thinks',
      memoryRecall: 'thinks',
      memorySave: 'thinks',
      condition: 'paths',
      router: 'paths',
      merge: 'paths',
      approval: 'paths',
      saveFile: 'acts',
      moveFile: 'acts',
      emailDraft: 'acts',
      output: 'answers',
      transform: 'compose',
      subagent: 'compose',
      loop: 'compose',
    }
    expect(Object.fromEntries([...builtinModules.keys()].map((type) => [type, familyOf(type)]))).toEqual(expected)
  })
  it('un tipo sconosciuto finisce in Componi e riusa', () => {
    expect(familyOf('boh')).toBe('compose')
  })
})
