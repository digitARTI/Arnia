import { cardOf, signsOf, signsOfType } from '../src/shared/module-card'
import { builtinModules } from '../src/shared/modules'
import { addModule } from '../src/shared/graph'
import { emptyProject } from '../src/renderer/src/util'

const local = (id: string) => id === 'ollama'

describe('la scheda del modulo', () => {
  it('ogni tipo ha riceve, fa, consegna e la riga breve, in italiano e in inglese', () => {
    for (const type of builtinModules.keys()) {
      const card = cardOf(type)
      for (const part of [card.receives, card.does, card.delivers, card.short]) {
        expect(part.it, type).not.toBe('')
        expect(part.en, type).not.toBe('')
      }
    }
  })
  it('la Condizione consegna su due strade', () => {
    expect(cardOf('condition').delivers.it).toContain('strada Sì')
    expect(cardOf('condition').delivers.it).toContain('No')
  })
})

describe('i segni del tipo, per la Libreria', () => {
  it('si calcolano dai dati del modulo, nel caso peggiore', () => {
    expect(signsOfType('saveFile')).toEqual(['asks', 'local'])
    expect(signsOfType('model')).toContain('network')
    expect(signsOfType('emailDraft')).toEqual(['asks', 'network'])
    expect(signsOfType('knowledge')).toEqual(['local'])
    expect(signsOfType('condition')).toEqual([])
  })
})

describe('i segni del modulo configurato, per le Proprietà', () => {
  it('un Modello con un servizio sul computer resta sul computer, con un servizio in rete no', () => {
    expect(signsOf({ type: 'model', config: { profile: 'ollama' } }, { localProfile: local })).toEqual(['local'])
    expect(signsOf({ type: 'model', config: { profile: 'openai' } }, { localProfile: local })).toEqual(['network'])
  })
  it('un Agente chiede il permesso solo se può scrivere file', () => {
    expect(signsOf({ type: 'agent', config: { profile: 'ollama', writeFiles: false } }, { localProfile: local })).not.toContain('asks')
    expect(signsOf({ type: 'agent', config: { profile: 'ollama', writeFiles: true } }, { localProfile: local })).toContain('asks')
    expect(signsOf({ type: 'agent', config: { profile: 'ollama', web: true } }, { localProfile: local })).toContain('network')
  })
  it('un servizio di riserva in rete toglie "Resta sul computer"', () => {
    const signs = signsOf({ type: 'model', config: { profile: 'ollama', backupProfile: 'openai', backupModel: 'gpt' } }, { localProfile: local })
    expect(signs).toEqual(['network'])
    // Una riserva sul computer non cambia niente.
    expect(signsOf({ type: 'agent', config: { profile: 'ollama', backupProfile: 'ollama', backupModel: 'altro' } }, { localProfile: local })).toEqual(['local'])
  })
  it('un Agente che scrive senza chiedere non promette di chiedere', () => {
    expect(signsOf({ type: 'agent', config: { profile: 'ollama', writeFiles: true, confirmWrites: 'always' } }, { localProfile: local })).not.toContain('asks')
    expect(signsOf({ type: 'agent', config: { profile: 'ollama', writeFiles: true, confirmWrites: 'ask' } }, { localProfile: local })).toContain('asks')
  })
  it('un Sotto-agente mostra i segni del progetto incluso', () => {
    const inner = addModule(emptyProject('Dentro'), builtinModules.get('saveFile')!, 'Salva').project
    const signs = signsOf({ type: 'subagent', config: { project: inner } }, { localProfile: local })
    expect(signs).toContain('asks')
    expect(signsOf({ type: 'subagent', config: {} }, { localProfile: local })).toEqual([])
  })
})
