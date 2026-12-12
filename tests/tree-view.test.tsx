// La Struttura a vista: icona della famiglia, nome, il seguito in piccolo e le strade come pastiglie.
// Allo screen reader resta la frase di sempre.
import { render, screen } from '@testing-library/react'
import { App } from '../src/renderer/src/App'
import { emptyProject } from '../src/renderer/src/util'
import { DEFAULT_SETTINGS } from '../src/shared/settings'
import type { Project } from '../src/shared/project'

const link = (from: string, fromPort: string, to: string, toPort: string) => ({ from: { module: from, port: fromPort }, to: { module: to, port: toPort } })
const project: Project = {
  ...emptyProject('Strade'),
  modules: [
    { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Che cosa?' } },
    { id: 'condizione', type: 'condition', name: 'È urgente?', config: { mode: 'contains', value: 'urgente' } },
    { id: 'bozza', type: 'output', name: 'Bozza', config: { format: 'plain' } },
    { id: 'riepilogo', type: 'output', name: 'Riepilogo', config: { format: 'plain' } },
  ],
  connections: [link('domanda', 'text', 'condizione', 'text'), link('condizione', 'yes', 'bozza', 'text'), link('condizione', 'no', 'riepilogo', 'text')],
}
const item = (name: string) => screen.getAllByRole('treeitem').find((i) => i.querySelector(':scope > .tree-label .tree-name')?.textContent === name)!
const row = (name: string) => item(name).querySelector(':scope > .tree-label')!

describe('la Struttura a vista', () => {
  it('ogni riga ha l’icona della famiglia, il nome e il seguito in piccolo', () => {
    render(<App lang="it" initial={project} />)
    expect(row('Domanda').getAttribute('aria-hidden')).toBe('true')
    expect(row('Domanda').querySelector('[data-family]')?.getAttribute('data-family')).toBe('starts')
    expect(row('Domanda').querySelector('.tree-next')?.textContent).toBe('consegna a È urgente?')
    expect(row('È urgente?').querySelector('.tree-next')?.textContent).toBe('2 strade')
    expect(row('Bozza').querySelector('.tree-next')?.textContent).toBe('qui finisce')
  })
  it('i problemi di un modulo si vedono anche a vista', () => {
    render(<App lang="it" initial={project} />)
    expect(row('È urgente?').querySelector('.tree-trouble')?.textContent ?? '').toMatch(/problem/)
    expect(row('Domanda').querySelector('.tree-trouble')).toBeNull()
  })
  it('il tipo compare solo se è diverso dal nome', () => {
    render(<App lang="it" initial={project} />)
    expect(row('Domanda').querySelector('.tree-type')).toBeNull()
    expect(row('Bozza').querySelector('.tree-type')?.textContent).toBe('Risposta')
  })
  it('le strade di una Condizione sono pastiglie davanti al modulo a cui portano', () => {
    render(<App lang="it" initial={project} />)
    const pills = [...screen.getAllByRole('treeitem')].map((i) => i.querySelector(':scope > .tree-label .tree-path')?.textContent).filter(Boolean)
    expect(pills).toEqual(['Sì', 'No'])
    expect(row('Bozza').querySelector('.tree-path')?.textContent).toBe('Sì')
    expect(row('Riepilogo').querySelector('.tree-path')?.textContent).toBe('No')
  })
  it('il nome accessibile resta la frase della Struttura', () => {
    render(<App lang="it" initial={project} />)
    expect(item('È urgente?').getAttribute('aria-label')).toMatch(/^È urgente\?\. Condizione\. strada Sì: consegna a Bozza; strada No: consegna a Riepilogo/)
  })
  it('con il dettaglio massimo la frase comincia con la famiglia, con il normale no', () => {
    const { unmount } = render(<App lang="it" initial={project} settings={{ ...DEFAULT_SETTINGS, verbosity: 'detailed' }} />)
    expect(item('È urgente?').getAttribute('aria-label')).toMatch(/^È urgente\?, decide la strada\. /)
    unmount()
    render(<App lang="it" initial={project} />)
    expect(item('È urgente?').getAttribute('aria-label')).not.toContain('decide la strada')
  })
})
