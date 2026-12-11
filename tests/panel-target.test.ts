// L'indirizzo con cui il principale apre il pannello (docs/tappa-3-U.md, "Per i collegamenti").
import { panelTargetOf } from '../src/renderer/src/panel/target'

describe('indirizzo del pannello', () => {
  it('senza view=panel è la finestra del progetto', () => {
    expect(panelTargetOf('')).toBeNull()
    expect(panelTargetOf('?view=editor')).toBeNull()
  })
  it('legge la scheda e la voce', () => {
    expect(panelTargetOf('?view=panel')).toEqual({ view: 'automations' })
    expect(panelTargetOf('?view=panel&tab=pending')).toEqual({ view: 'pending' })
    expect(panelTargetOf('?view=panel&tab=history&automation=a1&run=r1')).toEqual({ view: 'history', automationId: 'a1', runId: 'r1' })
    expect(panelTargetOf('?view=panel&tab=history')).toEqual({ view: 'history' })
    expect(panelTargetOf('?view=panel&tab=boh')).toEqual({ view: 'automations' })
  })
})
