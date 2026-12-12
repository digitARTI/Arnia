// Il Registro: il risultato in evidenza, i passi con l'icona della famiglia e lo stato scritto a parole.
import { render, screen } from '@testing-library/react'
import { LogZone } from '../src/renderer/src/zones/LogZone'
import { translator } from '../src/renderer/src/i18n'
import type { RunStep } from '../src/renderer/src/run/session'

const t = translator('it')
const steps: RunStep[] = [
  { name: 'Domanda', type: 'input', state: 'done', received: [], produced: 'Ciao' },
  { name: 'Classifica', type: 'model', state: 'failed', received: ['Ciao'], produced: '', note: 'Non riuscito: rete' },
  { name: 'Bozza', type: 'output', state: 'skipped', received: [], produced: '', note: 'Non eseguito: era su una strada non scelta.' },
  { name: 'Ripresa', state: 'note', received: [], produced: '', note: 'Ripreso da dove si era fermato.' },
]
const show = (verbosity: 'normal' | 'detailed' = 'normal') =>
  render(<LogZone t={t} lang="it" verbosity={verbosity} result="Buongiorno a te" steps={steps} log={['Esecuzione terminata.']} />)
const items = () => [...document.querySelectorAll('.steps li')]

describe('il Registro', () => {
  it('il risultato sta in cima, con il suo titolo', () => {
    const { container } = show()
    const first = container.firstElementChild!
    expect(first.classList.contains('result-box')).toBe(true)
    expect(first.querySelector('h3')?.textContent).toBe('Risultato')
    expect(first.querySelector('.result')?.textContent).toBe('Buongiorno a te')
  })
  it('ogni passo di un modulo ha l’icona della sua famiglia; una nota no', () => {
    show()
    expect(items().map((li) => li.querySelector('[data-family]')?.getAttribute('data-family') ?? null)).toEqual(['starts', 'thinks', 'answers', null])
  })
  it('lo stato è scritto a parole accanto al nome, con un pallino', () => {
    show()
    expect(items().map((li) => li.querySelector('.step-state')?.getAttribute('data-label'))).toEqual(['fatto', 'non riuscito', 'saltato', 'nota'])
    // Allo screen reader no: il testo del passo lo dice già.
    expect(items()[0].querySelector('.step-state')?.getAttribute('aria-hidden')).toBe('true')
    expect(items()[0].querySelector('.step-dot')).toBeTruthy()
    expect(document.querySelector('[data-stamp]')).toBeNull()
  })
  it('con il dettaglio massimo il passo dice anche la famiglia', () => {
    show('detailed')
    expect(items()[1].textContent).toContain('Classifica, pensa.')
    expect(screen.queryByText(/Domanda, parte\./)).toBeTruthy()
  })
  it('con il dettaglio normale no', () => {
    show()
    expect(items()[1].textContent).not.toContain('pensa')
  })
})
