import { render, screen } from '@testing-library/react'
import axe from 'axe-core'
import { ModuleCard } from '../src/renderer/src/zones/ModuleCard'
import { translator } from '../src/renderer/src/i18n'

const t = translator('it')

describe('la scheda del modulo, a vista', () => {
  it('mostra famiglia e tre righe, e la dice una volta sola allo screen reader', async () => {
    render(<ModuleCard t={t} lang="it" type="condition" signs={[]} conditional={false} />)
    expect(screen.getByText('Condizione', { selector: '.card-name' })).toBeTruthy()
    expect(screen.getByText('Decide la strada', { selector: '.card-kind' })).toBeTruthy()
    expect(document.querySelector('.card-rows')?.getAttribute('aria-hidden')).toBe('true')
    expect(document.querySelector('.module-card .visually-hidden')?.textContent).toBe(
      'Condizione, decide la strada. Riceve un testo. Fa: controlla se è vero ciò che chiedi. Consegna il testo, sulla strada Sì oppure No.',
    )
    expect((await axe.run(document.querySelector<HTMLElement>('.module-card')!)).violations).toEqual([])
  })
  it('i segni al condizionale nella Libreria, certi nelle Proprietà', () => {
    const { rerender } = render(<ModuleCard t={t} lang="it" type="saveFile" signs={['asks']} conditional />)
    expect(screen.getAllByText('Può chiedere il permesso').length).toBeGreaterThan(0)
    rerender(<ModuleCard t={t} lang="it" type="saveFile" signs={['asks']} conditional={false} />)
    expect(screen.getAllByText('Chiede il permesso').length).toBeGreaterThan(0)
  })
  it('l’avvertenza importante resta nella riga Fa, a vista e a voce', () => {
    render(<ModuleCard t={t} lang="it" type="saveFile" signs={[]} conditional={false} />)
    expect(screen.getByText('Se il file c’è già, lo sostituisce.', { selector: '.card-detail' })).toBeTruthy()
    expect(document.querySelector('.module-card .visually-hidden')?.textContent).toContain(
      'Fa: lo scrive in un file della cartella scelta. Se il file c’è già, lo sostituisce. Consegna',
    )
  })
  it('anche per la bozza di email: funziona solo nelle automazioni su nuova email', () => {
    render(<ModuleCard t={t} lang="it" type="emailDraft" signs={[]} conditional />)
    expect(document.querySelector('.card-detail')?.textContent).toBe('Funziona nelle automazioni su nuova email.')
  })
  it('con il nome dato nel progetto, il tipo e la famiglia vanno sotto', () => {
    render(<ModuleCard t={t} lang="it" type="saveFile" name="Salva il riassunto" signs={[]} conditional={false} />)
    expect(screen.getByText('Salva il riassunto', { selector: '.card-name' })).toBeTruthy()
    expect(screen.getByText('Salva in un file · Agisce', { selector: '.card-kind' })).toBeTruthy()
  })
})
