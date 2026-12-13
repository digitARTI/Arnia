import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { Tabs } from '../src/renderer/src/Tabs'

function Prova(props: { orientation?: 'horizontal' | 'vertical' }) {
  const [tab, setTab] = useState<'a' | 'b' | 'c'>('a')
  return (
    <Tabs
      label="Parti"
      orientation={props.orientation ?? 'horizontal'}
      tabs={[
        { id: 'a', label: 'Prima' },
        { id: 'b', label: 'Seconda, 1 problema' },
        { id: 'c', label: 'Terza' },
      ]}
      selected={tab}
      onSelect={setTab}
    >
      <p>Contenuto {tab}</p>
    </Tabs>
  )
}

describe('le schede', () => {
  it('hanno i ruoli giusti e mostrano una scheda alla volta', () => {
    render(<Prova />)
    const list = screen.getByRole('tablist', { name: 'Parti' })
    expect(list.getAttribute('aria-orientation')).toBe('horizontal')
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Prima', 'Seconda, 1 problema', 'Terza'])
    expect(screen.getByRole('tabpanel', { name: 'Prima' }).textContent).toBe('Contenuto a')
    expect(screen.getAllByRole('tab').map((t) => t.tabIndex)).toEqual([0, -1, -1])
  })

  it('le frecce girano in tondo e portano il fuoco, Home e Fine vanno agli estremi', async () => {
    const user = userEvent.setup()
    render(<Prova />)
    await user.click(screen.getByRole('tab', { name: 'Prima' }))
    await user.keyboard('{ArrowLeft}')
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Terza' }))
    expect(screen.getByRole('tabpanel').textContent).toBe('Contenuto c')
    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Prima' }))
    await user.keyboard('{End}')
    expect(screen.getByRole('tab', { name: 'Terza' }).getAttribute('aria-selected')).toBe('true')
    await user.keyboard('{Home}')
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Prima' }))
    // In fila contano solo sinistra e destra: su e giù restano allo screen reader e alla pagina.
    await user.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Prima' }))
  })

  it('in colonna contano su e giù, non sinistra e destra', async () => {
    const user = userEvent.setup()
    render(<Prova orientation="vertical" />)
    await user.click(screen.getByRole('tab', { name: 'Prima' }))
    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Prima' }))
    await user.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Seconda, 1 problema' }))
  })

  it('l’orientamento segue la proprietà, e non ci sono violazioni', async () => {
    const { container } = render(<Prova orientation="vertical" />)
    expect(screen.getByRole('tablist').getAttribute('aria-orientation')).toBe('vertical')
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } })
    expect(result.violations).toEqual([])
  })

  it('una scheda scelta che non c’è più lascia il posto alla prima', () => {
    render(
      <Tabs label="X" orientation="horizontal" tabs={[{ id: 'a', label: 'A' }]} selected={'z' as 'a'} onSelect={() => {}}>
        <p>dentro</p>
      </Tabs>,
    )
    expect(screen.getByRole('tab', { name: 'A' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('tabpanel', { name: 'A' })).toBeTruthy()
  })
})
