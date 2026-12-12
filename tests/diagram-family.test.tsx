// Il diagramma con le famiglie: icona in ogni cella, il tipo solo se diverso dal nome,
// le spiegazioni a parole per lo screen reader e non a vista.
import { render, screen } from '@testing-library/react'
import { App } from '../src/renderer/src/App'
import { diagramDescription } from '../src/renderer/src/zones/Diagram'
import { translator } from '../src/renderer/src/i18n'
import { emptyProject } from '../src/renderer/src/util'
import { DEFAULT_SETTINGS } from '../src/shared/settings'
import type { Project } from '../src/shared/project'

const link = (from: string, fromPort: string, to: string, toPort: string) => ({ from: { module: from, port: fromPort }, to: { module: to, port: toPort } })
const project: Project = {
  ...emptyProject('Classifica'),
  modules: [
    { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Che cosa?' } },
    { id: 'classifica', type: 'model', name: 'Classifica', config: { profile: 'ollama', model: 'llama3.2' } },
    { id: 'risposta', type: 'output', name: 'Risposta', config: { format: 'plain' } },
  ],
  connections: [link('domanda', 'text', 'classifica', 'prompt'), link('classifica', 'text', 'risposta', 'text')],
}
const diagram = () => screen.getByRole('region', { name: 'Diagramma' })
const cell = (id: string) => diagram().querySelector(`figure.telaino [data-module="${id}"]`)!

describe('il telaino con le famiglie', () => {
  beforeEach(() => {
    window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia
  })
  afterEach(() => {
    delete (window as Partial<Window>).matchMedia
  })
  it('ogni cella ha l’icona della sua famiglia', () => {
    render(<App lang="it" initial={project} />)
    expect(cell('domanda').getAttribute('data-family')).toBe('starts')
    expect(cell('classifica').getAttribute('data-family')).toBe('thinks')
    expect(cell('classifica').querySelector('.cell-icon')).toBeTruthy()
  })
  it('la riga del tipo c’è solo se il tipo è diverso dal nome', () => {
    render(<App lang="it" initial={project} />)
    expect(cell('domanda').querySelector('.cell-type')).toBeNull()
    expect(cell('classifica').querySelector('.cell-type')?.textContent).toBe('Modello')
  })
  it('la narrazione e la didascalia restano per lo screen reader, nascoste a vista', () => {
    render(<App lang="it" initial={project} />)
    const figure = diagram().querySelector('figure.telaino')!
    const narration = figure.querySelector('.telaino-narration')!
    expect(narration.classList.contains('visually-hidden')).toBe(true)
    expect(narration.closest('[aria-hidden="true"]')).toBeNull()
    expect(figure.querySelector('figcaption')?.classList.contains('visually-hidden')).toBe(true)
  })
})

describe('la didascalia del diagramma', () => {
  const t = translator('it')
  it('dice chi consegna a chi', () => {
    expect(diagramDescription(project, t)).toContain('Domanda consegna a Classifica.')
  })
  it('con il dettaglio massimo aggiunge la famiglia dopo il nome', () => {
    expect(diagramDescription(project, t, undefined, { lang: 'it', detailed: true })).toContain('Classifica, pensa, consegna a Risposta.')
  })
  it('nel diagramma piatto dice le stesse parole, e con il dettaglio massimo la famiglia', () => {
    render(<App lang="it" initial={project} settings={{ ...DEFAULT_SETTINGS, ui: 'essential', verbosity: 'detailed' }} />)
    expect(diagram().querySelector('figcaption')?.textContent).toContain('Classifica, pensa, consegna a Risposta.')
  })
})
