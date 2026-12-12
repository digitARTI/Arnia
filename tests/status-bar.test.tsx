// La barra di stato in fondo alla finestra (restyle sul modello di Tassello): dice lo stato e i problemi,
// porta Esperienza, Automazioni e Impostazioni con i nomi di prima, non parla da sola e F6 la salta.
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../src/renderer/src/App'
import { initialProject } from '../src/renderer/src/util'

const statusBar = () => screen.getByRole('group', { name: 'Barra di stato' })

afterEach(() => {
  delete document.documentElement.dataset.ui
})

describe('barra di stato', () => {
  it('ha Esperienza, Automazioni e Impostazioni con i nomi di prima', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    const bar = statusBar()
    const names = within(bar)
      .getAllByRole('button')
      .map((b) => b.textContent?.trim())
    expect(names).toEqual(['Passa all’esperienza essenziale', 'Automazioni', 'Impostazioni'])
    await user.click(within(bar).getByRole('button', { name: 'Passa all’esperienza essenziale' }))
    await waitFor(() => expect(document.documentElement.dataset.ui).toBe('essential'))
    expect(within(bar).getByRole('button', { name: 'Passa all’esperienza visiva' })).toBeTruthy()
    await user.click(within(bar).getByRole('button', { name: 'Impostazioni' }))
    expect(screen.getByRole('dialog', { name: 'Impostazioni' })).toBeTruthy()
  })

  it('dice lo stato e i problemi senza essere una regione live', () => {
    render(<App lang="it" />)
    const bar = statusBar()
    const footer = bar.closest('footer')!
    expect(footer.textContent).toContain('Pronto')
    const zone = screen.queryByRole('region', { name: 'Problemi' })
    const problems = zone ? within(zone).queryAllByRole('button').length : 0
    expect(footer.textContent).toContain(problems === 0 ? 'Nessun problema' : problems === 1 ? '1 problema' : `${problems} problemi`)
    expect(footer.closest('[aria-live], [role="status"]')).toBeNull()
    expect(footer.querySelector('[aria-live], [role="status"]')).toBeNull()
  })

  it('F6 la salta', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    const footer = statusBar().closest('footer')!
    for (let i = 0; i < 6; i++) {
      await user.keyboard('{F6}')
      expect(footer.contains(document.activeElement)).toBe(false)
    }
  })

  it('un nome di progetto lunghissimo resta intero nel titolo', () => {
    const name = 'Progetto '.repeat(25).trim()
    render(<App lang="it" initial={{ ...initialProject(), name }} />)
    const shown = document.querySelector('.project-name')!
    expect(shown.getAttribute('title')).toBe(name)
  })
})

describe('azione principale', () => {
  it('nelle finestre l’azione principale è piena in miele, Annulla no', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    screen.getAllByRole('treeitem')[1].focus()
    await user.keyboard('{F2}')
    const dialog = screen.getByRole('dialog')
    const [ok, cancel] = within(dialog).getAllByRole('button').slice(-2)
    expect(ok.classList.contains('is-primary')).toBe(true)
    expect(cancel.classList.contains('is-primary')).toBe(false)
  })

  it('Esegui tiene il posto anche per Ferma: l’altra etichetta c’è, invisibile e muta', () => {
    render(<App lang="it" />)
    const run = screen.getByRole('button', { name: /^Esegui/ })
    const ghost = run.querySelector('.bar-ghost')!
    expect(ghost.getAttribute('aria-hidden')).toBe('true')
    expect(ghost.textContent).toContain('Ferma')
    expect(run.textContent).not.toMatch(/^Ferma/)
  })
})
