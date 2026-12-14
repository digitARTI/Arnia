// Le regole pure della memoria: nomi dei quaderni, salvataggio automatico, testo dei ricordi.
import { describe, expect, it } from 'vitest'
import {
  MEMORY_MAX_CHARS,
  NOTEBOOK_DEFAULT,
  autoMemoryText,
  autoSaveNotebooks,
  clampMemory,
  formatRecalled,
  includedProjectIds,
  memoryProjectIds,
  normalizeNotebook,
  notebookOf,
  type RecalledMemory,
} from '../src/shared/memory'
import type { Project } from '../src/shared/project'

const mod = (id: string, type: string, config: Record<string, unknown>) => ({ id, type, name: id, config })
const project = (modules: ReturnType<typeof mod>[]): Project =>
  ({
    format: 'arnia.project',
    version: 2,
    id: 'p',
    name: 'p',
    description: '',
    modules,
    connections: [],
    permissions: { folders: [], tools: [], maxSteps: 10, maxCostUsd: null, maxMinutes: 5 },
  }) as Project

describe('regole della memoria', () => {
  it('normalizza i nomi dei quaderni', () => {
    expect(normalizeNotebook('  Clienti  Nord ')).toBe('clienti nord')
    expect(normalizeNotebook('')).toBe(NOTEBOOK_DEFAULT)
    expect(normalizeNotebook('   ')).toBe('principale')
    expect(normalizeNotebook(undefined)).toBe('principale')
    expect(normalizeNotebook('a'.repeat(65))).toBeNull()
    expect(normalizeNotebook('a'.repeat(64))).toBe('a'.repeat(64))
    expect(normalizeNotebook('a\u0007')).toBeNull()
    expect(normalizeNotebook('📒/clienti')).toBe('📒/clienti')
    expect(notebookOf({ notebook: ' Foo ' })).toBe('foo')
    expect(notebookOf({})).toBe('principale')
  })

  it('autoSaveNotebooks salta i quaderni scritti', () => {
    const p = project([
      mod('r1', 'memoryRecall', { notebook: 'principale' }),
      mod('r2', 'memoryRecall', { notebook: 'clienti' }),
      mod('r3', 'memoryRecall', { notebook: 'principale' }),
      mod('s1', 'memorySave', { notebook: 'Clienti' }),
    ])
    expect(autoSaveNotebooks(p)).toEqual(['principale'])
  })

  it('autoSaveNotebooks ignora i progetti inclusi', () => {
    const inner = project([mod('r', 'memoryRecall', { notebook: 'altro' })])
    const p = project([mod('sub', 'subagent', { project: inner }), mod('l', 'loop', { project: inner })])
    expect(autoSaveNotebooks(p)).toEqual([])
  })

  it('i progetti inclusi a ogni livello, e quelli che hanno i moduli della memoria', () => {
    const withId = (id: string, modules: ReturnType<typeof mod>[]): Project => ({ ...project(modules), id, name: id })
    const deep = withId('profondo', [mod('s', 'memorySave', {})])
    const middle = withId('mezzo', [mod('sub', 'subagent', { project: deep }), mod('q', 'input', {})])
    const looped = withId('ciclo', [mod('r', 'memoryRecall', { notebook: 'x' })])
    const outer = withId('fuori', [mod('a', 'subagent', { project: middle }), mod('b', 'loop', { project: looped }), mod('c', 'subagent', { project: 'rotto' })])
    expect(includedProjectIds(outer).sort()).toEqual(['ciclo', 'mezzo', 'profondo'])
    expect(memoryProjectIds(outer).sort()).toEqual(['ciclo', 'profondo'])
    expect(memoryProjectIds(withId('solo', [mod('r', 'memoryRecall', {})]))).toEqual(['solo'])
    expect(memoryProjectIds(withId('niente', [mod('q', 'input', {})]))).toEqual([])
    expect(includedProjectIds(withId('niente', []))).toEqual([])
  })

  it('taglia a 8000 con …', () => {
    expect(clampMemory('ciao')).toEqual({ text: 'ciao', cut: false })
    const r = clampMemory('x'.repeat(MEMORY_MAX_CHARS + 50))
    expect(r.cut).toBe(true)
    expect(r.text.length).toBe(MEMORY_MAX_CHARS)
    expect(r.text.endsWith('…')).toBe(true)
  })

  it('testo automatico con e senza nomi', () => {
    expect(autoMemoryText([{ name: 'A', text: 'domanda' }], [{ name: 'B', text: 'risposta' }], 'it')).toBe(
      'Richiesta:\ndomanda\n\nRisposta:\nrisposta',
    )
    expect(
      autoMemoryText(
        [
          { name: 'Mail', text: 'uno' },
          { name: 'Nota', text: 'due' },
        ],
        [{ name: 'B', text: 'ok' }],
        'it',
      ),
    ).toBe('Richiesta:\nMail: uno\nNota: due\n\nRisposta:\nok')
    expect(autoMemoryText([{ name: 'A', text: 'solo' }], [], 'it')).toBe('Richiesta:\nsolo')
    expect(autoMemoryText([{ name: 'A', text: 'q' }], [{ name: 'B', text: 'a' }], 'en')).toBe('Request:\nq\n\nAnswer:\na')
    expect(autoMemoryText([], [], 'it')).toBe('')
    expect(autoMemoryText([{ name: 'A', text: '  ' }], [{ name: 'B', text: '' }], 'it')).toBe('')
  })

  it('formatRecalled mette data e origine', () => {
    const at = Date.UTC(2026, 11, 13, 10, 0, 0)
    const m = (o: Partial<RecalledMemory>): RecalledMemory => ({
      id: '1',
      text: 'testo',
      createdAt: at,
      origin: 'automation',
      originName: 'Smista email',
      test: false,
      ...o,
    })
    expect(formatRecalled([], 'it', 'Europe/Rome')).toBe('')
    const one = formatRecalled([m({})], 'it', 'Europe/Rome')
    expect(one).toBe('[13 dicembre 2026, automazione «Smista email»]\ntesto')
    expect(formatRecalled([m({ origin: 'manual', originName: null })], 'it', 'Europe/Rome')).toContain('scritto a mano')
    expect(formatRecalled([m({ test: true })], 'it', 'Europe/Rome')).toContain('prova')
    expect(formatRecalled([m({}), m({ id: '2', text: 'altro' })], 'it', 'Europe/Rome')).toContain('testo\n\n[')
    expect(formatRecalled([m({})], 'en', 'Europe/Rome')).toContain('December 13, 2026, automation «Smista email»')
  })
})
