import { describe, expect, it } from 'vitest'
import { validate } from '../src/shared/graph'
import {
  builtinModules,
  FIELD_TABS,
  fieldShown,
  tabsOf,
  UNKNOWN_CONTEXT,
  visibleFields,
  type FieldContext,
  type ModuleDefinition,
} from '../src/shared/modules'
import type { Project } from '../src/shared/project'

const def = (type: string): ModuleDefinition => builtinModules.get(type)!
const ollama: FieldContext = { localProfile: (id) => (id === 'ollama' ? true : id === 'openai' ? false : undefined) }
const ids = (type: string, config: Record<string, unknown>, ctx: FieldContext = ollama, advanced = true) =>
  visibleFields(def(type), config, ctx, { advanced }).map((f) => f.id)

describe('i campi che compaiono solo quando servono', () => {
  it('i prezzi non si vedono con un servizio sul computer', () => {
    expect(ids('model', { profile: 'ollama' })).not.toContain('priceIn')
    expect(ids('model', { profile: 'ollama' })).not.toContain('priceOut')
    expect(ids('model', { profile: 'openai' })).toContain('priceIn')
  })

  it('con un servizio sconosciuto i prezzi restano a vista', () => {
    expect(ids('model', { profile: 'sparito' }, UNKNOWN_CONTEXT)).toEqual(expect.arrayContaining(['priceIn', 'priceOut']))
    expect(ids('model', {}, ollama)).toEqual(expect.arrayContaining(['priceIn', 'priceOut']))
  })

  it('la riserva mostra i suoi campi solo quando c’è', () => {
    const none = ids('model', { profile: 'openai' })
    for (const f of ['backupModel', 'backupPriceIn', 'backupPriceOut', 'backupOnCap']) expect(none).not.toContain(f)
    expect(none).toContain('backupProfile')
    const local = ids('model', { profile: 'openai', backupProfile: 'ollama' })
    expect(local).toEqual(expect.arrayContaining(['backupModel', 'backupOnCap']))
    expect(local).not.toContain('backupPriceIn')
    expect(ids('model', { profile: 'openai', backupProfile: 'openai' })).toContain('backupPriceIn')
  })

  it('Condizione: le parole spariscono con "è vuoto" e "non è vuoto"', () => {
    expect(ids('condition', { test: 'empty' })).not.toContain('value')
    expect(ids('condition', { test: 'notEmpty' })).not.toContain('value')
    expect(ids('condition', { test: 'contains' })).toContain('value')
  })

  it('Agente: cartella, conferme e titolo delle fonti seguono le scelte', () => {
    const off = ids('agent', { profile: 'openai' })
    for (const f of ['folder', 'confirmWrites', 'sourcesTitle']) expect(off).not.toContain(f)
    const read = ids('agent', { readFiles: true })
    expect(read).toContain('folder')
    expect(read).not.toContain('confirmWrites')
    expect(ids('agent', { writeFiles: true })).toEqual(expect.arrayContaining(['folder', 'confirmWrites']))
    expect(ids('agent', { web: true })).toContain('sourcesTitle')
  })

  it('la modalità semplice toglie i campi avanzati', () => {
    expect(ids('model', { profile: 'openai' }, ollama, false)).toEqual(['profile', 'model'])
  })

  it('un campo nascosto per la configurazione non è a vista neppure per la regola singola', () => {
    const value = def('condition').fields.find((f) => f.id === 'value')!
    expect(fieldShown(value, { test: 'empty' }, UNKNOWN_CONTEXT)).toBe(false)
    expect(fieldShown(value, { test: 'equals' }, UNKNOWN_CONTEXT)).toBe(true)
  })
})

describe('le schede dei moduli', () => {
  const tabs = (type: string, config: Record<string, unknown> = { profile: 'openai' }, advanced = true) =>
    tabsOf(def(type), visibleFields(def(type), config, ollama, { advanced }))

  it('hanno un ordine e un nome', () => {
    expect(FIELD_TABS.map((t) => t.id)).toEqual(['main', 'tools', 'costs', 'failure'])
    expect(FIELD_TABS.find((t) => t.id === 'costs')!.label.it).toBe('Costi e riserva')
    expect(def('model').mainTab?.it).toBe('Modello')
    expect(def('knowledge').mainTab?.it).toBe('Impostazioni')
  })

  it('compaiono solo sui moduli grandi', () => {
    expect(tabs('model')).toEqual(['main', 'costs', 'failure'])
    expect(tabs('agent')).toEqual(['main', 'tools', 'costs', 'failure'])
    expect(tabs('knowledge')).toEqual(['main', 'failure'])
    expect(tabs('loop')).toEqual(['main', 'failure'])
    expect(tabs('model', { profile: 'openai' }, false)).toEqual(['main'])
    expect(tabs('subagent')).toEqual([])
    expect(tabs('condition')).toEqual([])
  })
})

describe('un campo nascosto non dà problemi', () => {
  const project = (modules: Project['modules']): Project =>
    ({
      format: 'arnia/project',
      formatVersion: 1,
      id: 'p',
      name: 'Prova',
      description: '',
      modules,
      connections: [],
      permissions: { allowNetwork: true, allowFileRead: true, allowFileWrite: true, maxCostUsd: null },
    }) as unknown as Project

  it('la cartella di un Agente che non usa file non è richiesta', () => {
    const p = project([{ id: 'a', type: 'agent', name: 'Agente', config: { profile: 'openai', model: 'gpt' } }] as Project['modules'])
    expect(validate(p, builtinModules, 0, ollama).filter((x) => x.fieldId === 'folder')).toEqual([])
  })

  it('le parole di una Condizione "è vuoto" non sono richieste', () => {
    const p = project([{ id: 'c', type: 'condition', name: 'Condizione', config: { test: 'empty', value: '' } }] as Project['modules'])
    expect(validate(p, builtinModules, 0, ollama).filter((x) => x.fieldId === 'value')).toEqual([])
  })
})
