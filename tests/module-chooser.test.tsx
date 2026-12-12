import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { ModuleChooser } from '../src/renderer/src/zones/ModuleChooser'
import { translator } from '../src/renderer/src/i18n'
import type { ModuleDefinition } from '../src/shared/modules'

const t = translator('it')
const setup = () => {
  const added: string[] = []
  const view = render(<ModuleChooser lang="it" t={t} label="Moduli" searchLabel="Cerca un modulo" onAdd={(d: ModuleDefinition) => added.push(d.type)} />)
  return { added, ...view }
}
const groups = () => screen.getAllByRole('group').map((g) => g.getAttribute('aria-label'))
const card = () => document.querySelector('.module-card .card-name')?.textContent

describe('i moduli divisi per famiglia', () => {
  it('l’elenco ha un gruppo per famiglia, nell’ordine in cui scorre un progetto', async () => {
    const { container } = setup()
    expect(groups()).toEqual(['Parte', 'Pensa', 'Decide la strada', 'Agisce', 'Risponde', 'Componi e riusa'])
    const paths = within(screen.getByRole('group', { name: 'Decide la strada' })).getAllByRole('option')
    expect(paths.map((o) => o.getAttribute('aria-label'))).toEqual([
      'Condizione. manda il testo su una di due strade',
      'Smista. manda il testo su una di tre strade',
      'Unisci. unisce più testi o più strade',
      'Approvazione umana. si ferma e chiede a una persona',
    ])
    expect((await axe.run(container)).violations).toEqual([])
  })

  it('sotto l’elenco c’è la scheda del modulo scelto, che segue le frecce', async () => {
    const user = userEvent.setup()
    setup()
    act(() => screen.getAllByRole('option')[0].focus())
    expect(card()).toBe('Ingresso')
    await user.keyboard('{ArrowDown}')
    expect(card()).toBe('Istruzioni')
    await user.keyboard('{End}')
    expect(card()).toBe('Per ogni elemento')
  })

  it('nella Libreria i segni si dicono al condizionale', async () => {
    const user = userEvent.setup()
    setup()
    await user.type(screen.getByLabelText('Cerca un modulo'), 'salva in')
    await user.keyboard('{ArrowDown}')
    expect(card()).toBe('Salva in un file')
    expect(screen.getAllByText('Può chiedere il permesso').length).toBeGreaterThan(0)
  })

  it('la ricerca filtra dentro le famiglie e i gruppi vuoti spariscono', async () => {
    const user = userEvent.setup()
    const { added } = setup()
    await user.type(screen.getByLabelText('Cerca un modulo'), 'salva')
    expect(groups()).toEqual(['Agisce'])
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('2 risultati'))
    await user.keyboard('{Enter}')
    expect(added).toEqual(['saveFile'])
  })

  it('i tasti sono spiegati allo screen reader, non a vista', () => {
    setup()
    const hint = document.getElementById(screen.getByRole('listbox').getAttribute('aria-describedby')!)
    expect(hint?.className).toContain('visually-hidden')
  })
})
