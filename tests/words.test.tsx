// Le parole del linguaggio comune: consegna a, strade, Domanda e Risposta.
import { render, screen } from '@testing-library/react'
import { App } from '../src/renderer/src/App'
import { builtinModules, ERROR_PORT } from '../src/shared/modules'
import { emptyProject } from '../src/renderer/src/util'
import type { Project } from '../src/shared/project'

const labels = () => screen.queryAllByRole('treeitem').map((i) => i.getAttribute('aria-label'))
const link = (from: string, fromPort: string, to: string, toPort: string) => ({ from: { module: from, port: fromPort }, to: { module: to, port: toPort } })

describe('i nomi dei moduli e delle strade', () => {
  it('Domanda e Risposta, in italiano e in inglese', () => {
    expect(builtinModules.get('input')!.label).toEqual({ it: 'Domanda', en: 'Question' })
    expect(builtinModules.get('output')!.label).toEqual({ it: 'Risposta', en: 'Answer' })
  })
  it('le strade si chiamano Sì e No, 1, 2 e Altrimenti, Non riesce', () => {
    expect(builtinModules.get('condition')!.outputs.map((p) => p.label.it)).toEqual(['Sì', 'No'])
    expect(builtinModules.get('router')!.outputs.map((p) => p.label.it)).toEqual(['1', '2', 'Altrimenti'])
    expect(ERROR_PORT.label).toEqual({ it: 'Non riesce', en: 'Fails' })
  })
})

describe('un progetto di prima, con i moduli chiamati Ingresso e Uscita', () => {
  const old: Project = {
    ...emptyProject('Vecchio'),
    modules: [
      { id: 'ingresso', type: 'input', name: 'Ingresso', config: { question: 'Che cosa?' } },
      { id: 'uscita', type: 'output', name: 'Uscita', config: { format: 'plain' } },
    ],
    connections: [link('ingresso', 'text', 'uscita', 'text')],
  }
  it('si apre con i nomi di prima, e la Struttura dice il tipo nuovo accanto', () => {
    render(<App lang="it" initial={old} />)
    expect(labels()).toEqual(['Ingresso. Domanda. consegna a: Uscita', 'Uscita. Risposta. qui finisce'])
  })
})

describe('le strade nella Struttura', () => {
  const branching: Project = {
    ...emptyProject('Strade'),
    modules: [
      { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Che cosa?' } },
      { id: 'condizione', type: 'condition', name: 'È urgente?', config: { mode: 'contains', value: 'urgente' } },
      { id: 'bozza', type: 'output', name: 'Bozza', config: { format: 'plain' } },
      { id: 'riepilogo', type: 'output', name: 'Riepilogo', config: { format: 'plain' } },
    ],
    connections: [link('domanda', 'text', 'condizione', 'text'), link('condizione', 'yes', 'bozza', 'text'), link('condizione', 'no', 'riepilogo', 'text')],
  }
  it('una Condizione dice dove consegna ciascuna strada', () => {
    render(<App lang="it" initial={branching} />)
    expect(labels()[1]).toMatch(/^È urgente\?\. Condizione\. strada Sì: consegna a Bozza; strada No: consegna a Riepilogo/)
  })
})
