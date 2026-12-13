// I campi che le Proprietà nascondono non devono avere effetto: con quelle scelte, il loro valore non conta.
import { describe, expect, it } from 'vitest'
import { callCost } from '../src/shared/engine'
import { backupOf } from '../src/shared/modules'
import { powersOf } from '../src/shared/powers'
import type { Project } from '../src/shared/project'
import { toolsFor } from '../src/shared/tools'

describe('un campo nascosto non ha effetto', () => {
  it('un prezzo scritto con un servizio sul computer non conta spesa', () => {
    const call = { messages: [{ role: 'user' as const, content: 'ciao' }], priceIn: 10, priceOut: 30 }
    expect(callCost(call, { text: 'ecco', usage: { inputTokens: 1000, outputTokens: 1000 } }, true).cost).toBe(0)
  })

  it('modello, prezzi e limite della riserva senza un servizio di riserva non fanno nulla', () => {
    expect(backupOf({ backupModel: 'x', backupPriceIn: 5, backupPriceOut: 9, backupOnCap: true })).toBeNull()
  })

  it('un Agente che non usa file non riceve gli strumenti dei file, anche con una cartella scritta', () => {
    const tools = toolsFor({ readFiles: false, writeFiles: false, folder: '/tmp/x', confirmWrites: 'always' })
    expect(tools.filter((t) => t.enabledBy === 'readFiles' || t.enabledBy === 'writeFiles')).toEqual([])
  })

  it('"Che cosa può fare" non conta la cartella di un Agente che non usa file', () => {
    const project = {
      format: 'arnia.project',
      version: 1,
      id: 'p',
      name: 'P',
      description: '',
      modules: [{ id: 'a', type: 'agent', name: 'Agente', config: { profile: 'x', model: 'm', folder: '/tmp/x', readFiles: false, writeFiles: false } }],
      connections: [],
      permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
    } as unknown as Project
    expect(powersOf(project).filter((p) => p.kind === 'read' || p.kind === 'write')).toEqual([])
  })
})
