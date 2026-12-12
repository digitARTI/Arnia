// Il peso delle zone: Problemi c'è solo quando serve, la barra di stato porta ai problemi,
// i tasti non occupano le barre.
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../src/renderer/src/App'
import { emptyProject } from '../src/renderer/src/util'
import type { Project } from '../src/shared/project'

const zoneOf = (el: Element | null) => el?.closest('section')?.querySelector('h2')?.textContent
const link = (from: string, fromPort: string, to: string, toPort: string) => ({ from: { module: from, port: fromPort }, to: { module: to, port: toPort } })
/** Un progetto senza problemi: Domanda → Trasforma → Risposta. */
const clean: Project = {
  ...emptyProject('Pulito'),
  modules: [
    { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Che cosa?' } },
    { id: 'risposta', type: 'output', name: 'Risposta', config: { format: 'plain' } },
  ],
  connections: [link('domanda', 'text', 'risposta', 'text')],
}
/** Lo stesso, con la domanda da mostrare vuota: un problema. */
const troubled: Project = { ...clean, modules: clean.modules.map((m) => (m.id === 'domanda' ? { ...m, config: { question: '' } } : m)) }
const footer = () => document.querySelector('footer.status-bar')!

describe('la zona Problemi', () => {
  it('senza problemi non c’è, e F6 va da Proprietà a Registro', async () => {
    const user = userEvent.setup()
    render(<App lang="it" initial={clean} />)
    expect(screen.queryByRole('region', { name: 'Problemi' })).toBeNull()
    const visited: (string | null | undefined)[] = []
    for (let i = 0; i < 5; i++) {
      await user.keyboard('{F6}')
      visited.push(zoneOf(document.activeElement))
    }
    expect(visited).toEqual(['Proprietà', 'Registro', 'Diagramma', 'Moduli', 'Struttura'])
  })

  it('con problemi c’è, e F6 la raggiunge', async () => {
    const user = userEvent.setup()
    render(<App lang="it" initial={troubled} />)
    expect(screen.getByRole('region', { name: 'Problemi' })).toBeTruthy()
    await user.keyboard('{F6}{F6}')
    expect(zoneOf(document.activeElement)).toBe('Problemi')
  })

  it('[RF 2] se sparisce con il fuoco dentro, il fuoco va alle Proprietà e non si perde', async () => {
    const user = userEvent.setup()
    render(<App lang="it" initial={clean} />)
    // Si toglie il collegamento: nasce un problema e la zona compare.
    act(() => screen.getAllByRole('treeitem')[0].focus())
    await user.keyboard('{Control>}{Shift>}l{/Shift}{/Control}')
    await user.keyboard('{Enter}')
    const zone = screen.getByRole('region', { name: 'Problemi' })
    act(() => within(zone).getAllByRole('button')[0].focus())
    // Annullare rimette il collegamento: la zona se ne va mentre il fuoco è dentro.
    await user.keyboard('{Control>}z{/Control}')
    expect(screen.queryByRole('region', { name: 'Problemi' })).toBeNull()
    expect(document.activeElement).not.toBe(document.body)
    expect(zoneOf(document.activeElement)).toBe('Proprietà')
  })
})

describe('il fuoco non si perde quando spariscono gli altri pulsanti dei problemi', () => {
  /** Toglie il collegamento della Domanda: nasce un problema sulla Risposta. */
  const breakLink = async (user: ReturnType<typeof userEvent.setup>) => {
    act(() => screen.getAllByRole('treeitem')[0].focus())
    await user.keyboard('{Control>}{Shift>}l{/Shift}{/Control}')
    await user.keyboard('{Enter}')
  }
  it('dal pulsante della barra di stato', async () => {
    const user = userEvent.setup()
    render(<App lang="it" initial={clean} />)
    await breakLink(user)
    act(() => within(footer() as HTMLElement).getByRole('button', { name: /problem/ }).focus())
    await user.keyboard('{Control>}z{/Control}')
    expect(within(footer() as HTMLElement).queryByRole('button', { name: /problem/ })).toBeNull()
    expect(document.activeElement).not.toBe(document.body)
    expect(zoneOf(document.activeElement)).toBe('Proprietà')
  })
  it('dal problema in cima alle Proprietà', async () => {
    const user = userEvent.setup()
    render(<App lang="it" initial={clean} />)
    await breakLink(user)
    // Si va sulla Risposta, che ha il problema, e sul suo pulsante nelle Proprietà.
    act(() => screen.getByRole('treeitem', { name: /^Risposta\./ }).focus())
    const button = document.querySelector<HTMLElement>('.module-problems button')
    expect(button).toBeTruthy()
    act(() => button!.focus())
    await user.keyboard('{Control>}z{/Control}')
    expect(document.querySelector('.module-problems button')).toBeNull()
    expect(document.activeElement).not.toBe(document.body)
    expect(zoneOf(document.activeElement)).toBe('Proprietà')
  })
})

describe('la barra di stato', () => {
  it('con problemi il conteggio è un pulsante che porta al primo', async () => {
    const user = userEvent.setup()
    render(<App lang="it" initial={troubled} />)
    const count = within(footer() as HTMLElement).getByRole('button', { name: /problem/ })
    await user.click(count)
    expect(zoneOf(document.activeElement)).toBe('Proprietà')
    expect(document.activeElement?.getAttribute('data-field')).toBe('question')
  })
  it('senza problemi è solo un testo', () => {
    render(<App lang="it" initial={clean} />)
    expect(within(footer() as HTMLElement).queryByRole('button', { name: /problem/ })).toBeNull()
    expect(footer().textContent).toContain('Nessun problema')
  })
  it('il suggerimento su F6 non si vede più: resta per lo screen reader sopra le zone', () => {
    render(<App lang="it" />)
    expect(footer().querySelector('.status-hint')).toBeNull()
    expect(document.querySelector('.zones-hint')?.classList.contains('visually-hidden')).toBe(true)
  })
})

describe('la barra in alto', () => {
  it('le scorciatoie non si scrivono sui pulsanti: stanno nel suggerimento', () => {
    render(<App lang="it" />)
    const bar = screen.getByRole('group', { name: 'Comandi principali' })
    expect(bar.querySelector('kbd')).toBeNull()
    expect(within(bar).getByRole('button', { name: /Tutti i comandi/ }).getAttribute('title')).toMatch(/Maiusc|Shift/)
  })
})
