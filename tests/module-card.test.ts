import { cardOf, projectSigns, signsOf, signsOfType } from '../src/shared/module-card'
import type { Project } from '../src/shared/project'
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
  it('Salva in un file, Sposta file e Salva bozza email con "senza chiedere" non promettono di chiedere', () => {
    for (const type of ['saveFile', 'moveFile', 'emailDraft']) {
      expect(signsOf({ type, config: { confirmWrites: 'always' } }, { localProfile: local })).not.toContain('asks')
      expect(signsOf({ type, config: {} }, { localProfile: local })).toContain('asks')
    }
  })
  it('un Sotto-agente mostra i segni del progetto incluso', () => {
    const inner = addModule(emptyProject('Dentro'), builtinModules.get('saveFile')!, 'Salva').project
    const signs = signsOf({ type: 'subagent', config: { project: inner } }, { localProfile: local })
    expect(signs).toContain('asks')
    expect(signsOf({ type: 'subagent', config: {} }, { localProfile: local })).toEqual([])
  })
})

/** Un progetto con questi moduli, ognuno con la sua configurazione. */
const made = (...mods: { type: string; config?: Record<string, unknown> }[]): Project => {
  let p = emptyProject('Prova')
  for (const m of mods) {
    const added = addModule(p, builtinModules.get(m.type)!, m.type)
    p = { ...added.project, modules: added.project.modules.map((x) => (x.id === added.id ? { ...x, config: { ...x.config, ...m.config } } : x)) }
  }
  return p
}
const ctx = { localProfile: local, freeServer: () => false }

describe('i segni del progetto, per "Che cosa può fare"', () => {
  it('l’Approvazione umana si ferma per farti approvare', () => {
    expect(signsOfType('approval')).toContain('review')
    expect(projectSigns(made({ type: 'approval' }), ctx)).toContain('review')
  })
  it('solo modelli sul computer: resta sul computer', () => {
    expect(projectSigns(made({ type: 'model', config: { profile: 'ollama', model: 'x' } }), ctx)).toEqual(['local'])
  })
  it('una bozza email o un modello senza servizio usano la rete', () => {
    const draft = projectSigns(made({ type: 'emailDraft' }), ctx)
    expect(draft).toContain('network')
    expect(draft).not.toContain('local')
    expect(projectSigns(made({ type: 'model', config: { profile: '' } }), ctx)).toEqual(['network'])
  })
  it('un modello in rete dentro un Sotto-agente conta', () => {
    const inner = made({ type: 'model', config: { profile: 'openai', model: 'x' } })
    expect(projectSigns(made({ type: 'subagent', config: { project: inner } }), ctx)).toContain('network')
  })
  it('chiede il permesso solo se ogni azione chiede', () => {
    expect(projectSigns(made({ type: 'saveFile' }), ctx)).toContain('asks')
    const mixed = made({ type: 'saveFile' }, { type: 'agent', config: { profile: 'ollama', writeFiles: true, confirmWrites: 'always' } })
    expect(projectSigns(mixed, ctx)).not.toContain('asks')
    const free = made({ type: 'saveFile' }, { type: 'agent', config: { profile: 'ollama', servers: ['conti'] } })
    expect(projectSigns(free, { localProfile: local, freeServer: () => true })).not.toContain('asks')
  })
})
