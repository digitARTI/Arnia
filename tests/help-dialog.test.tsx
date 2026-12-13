// La guida dell'editor: cinque parti, una per scheda.
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { helpDialog } from '../src/renderer/src/dialogs/HelpDialog'
import { translator } from '../src/renderer/src/i18n'

describe('la guida a schede', () => {
  it('ha una scheda per parte, il fuoco parte dalla prima e le frecce cambiano parte', async () => {
    const user = userEvent.setup()
    const t = translator('it')
    render(<>{helpDialog({ t, close: () => {} })}</>)
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((x) => x.textContent)).toEqual([1, 2, 3, 4, 5].map((n) => t(`help.${n}.h` as never)))
    expect(document.activeElement).toBe(tabs[0])
    expect(screen.getByRole('tabpanel').textContent).toContain(t('help.1.p' as never))
    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(tabs[1])
    expect(screen.getByRole('tabpanel').textContent).toContain(t('help.2.p' as never))
    expect(screen.getByRole('heading', { name: t('help.2.h' as never) })).toBeTruthy()
    // Il testo è un documento che prende il fuoco con Tab: lo screen reader passa da solo in modalità lettura.
    await user.keyboard('{Tab}')
    const text = screen.getByRole('document', { name: t('help.2.h' as never) })
    expect(document.activeElement).toBe(text)
    const panel = screen.getByRole('tabpanel')
    expect(panel.hasAttribute('tabindex')).toBe(false)
    const result = await axe.run(screen.getByRole('dialog'), { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } })
    expect(result.violations).toEqual([])
  })
})
