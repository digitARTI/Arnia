// Le impostazioni delle automazioni (docs/tappa-3.md, 7.1 e decisione 11.6): valori predefiniti e solo valori validi.
import { DEFAULT_SETTINGS, mergeSettings } from '../src/shared/settings'

describe('impostazioni delle automazioni', () => {
  it('hanno i valori predefiniti della decisione 11.6', () => {
    expect(DEFAULT_SETTINGS.keepRunningWhenClosed).toBe(true)
    expect(DEFAULT_SETTINGS.maxAutomationRuns).toBe(2)
    expect(DEFAULT_SETTINGS.historyDays).toBe(30)
    expect(DEFAULT_SETTINGS.notify).toEqual({ success: false, error: true, approval: true })
  })

  it('tengono "continua a lavorare a finestra chiusa", che prima si scartava', () => {
    expect(mergeSettings(DEFAULT_SETTINGS, { keepRunningWhenClosed: false }).keepRunningWhenClosed).toBe(false)
    expect(mergeSettings(DEFAULT_SETTINGS, { keepRunningWhenClosed: 'no' }).keepRunningWhenClosed).toBe(true)
  })

  it('accettano da 1 a 5 esecuzioni automatiche insieme, solo numeri interi', () => {
    expect(mergeSettings(DEFAULT_SETTINGS, { maxAutomationRuns: 5 }).maxAutomationRuns).toBe(5)
    expect(mergeSettings(DEFAULT_SETTINGS, { maxAutomationRuns: 1 }).maxAutomationRuns).toBe(1)
    for (const bad of [0, 6, 2.5, '3', null]) expect(mergeSettings(DEFAULT_SETTINGS, { maxAutomationRuns: bad }).maxAutomationRuns).toBe(2)
  })

  it('conservano la cronologia per 7, 30, 90, 365 giorni o per sempre', () => {
    for (const ok of [7, 30, 90, 365, 'always'] as const) expect(mergeSettings(DEFAULT_SETTINGS, { historyDays: ok }).historyDays).toBe(ok)
    for (const bad of [0, 31, 'never', -7]) expect(mergeSettings(DEFAULT_SETTINGS, { historyDays: bad }).historyDays).toBe(30)
  })

  it('cambiano le notifiche una alla volta, solo con valori veri o falsi', () => {
    const next = mergeSettings(DEFAULT_SETTINGS, { notify: { success: true, error: 'sì', other: true } })
    expect(next.notify).toEqual({ success: true, error: true, approval: true })
    expect(mergeSettings(DEFAULT_SETTINGS, { notify: null }).notify).toEqual(DEFAULT_SETTINGS.notify)
  })

  it('non cambiano l’oggetto delle notifiche predefinite', () => {
    mergeSettings(DEFAULT_SETTINGS, { notify: { success: true } })
    expect(DEFAULT_SETTINGS.notify.success).toBe(false)
  })

  it('tengono la porta del webhook (47321 se manca), solo tra 1024 e 65535', () => {
    expect(DEFAULT_SETTINGS.webhookPort).toBe(47321)
    expect(mergeSettings(DEFAULT_SETTINGS, { webhookPort: 48000 }).webhookPort).toBe(48000)
    for (const bad of [0, 80, 1023, 65536, 48000.5, '48000', null]) expect(mergeSettings(DEFAULT_SETTINGS, { webhookPort: bad }).webhookPort).toBe(47321)
  })
})
