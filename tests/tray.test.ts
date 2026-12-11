// @vitest-environment node
// L'icona e il suo menu nativo (docs/tappa-3.md, 6.1): voci, stato in parole, immagine per tema e sistema.
import { createSystemTray, trayIconFile, trayTemplate, trayTooltip, type TrayActions, type TrayItem, type TrayState } from '../src/main/tray'

const base: TrayState = { active: 0, paused: false, pending: 0, engineDown: false }

function actions() {
  const calls: string[] = []
  const a: TrayActions = {
    open: () => calls.push('open'),
    panel: () => calls.push('panel'),
    pending: () => calls.push('pending'),
    pause: (p) => calls.push(`pause:${p}`),
    stopAll: () => calls.push('stopAll'),
    quit: () => calls.push('quit'),
  }
  return { a, calls }
}

const labels = (items: TrayItem[]) => items.map((i) => (i.type === 'separator' ? '—' : `${i.label}${i.enabled === false ? ' (disattivata)' : ''}`))

describe('menu dell’icona', () => {
  it('ha le voci della sezione 6.1, nell’ordine, senza scorciatoie', () => {
    const items = trayTemplate({ ...base, active: 2, pending: 1 }, 'it', actions().a)
    expect(labels(items)).toEqual([
      'Apri Arnia',
      'Pannello automazioni',
      'Approvazioni in attesa (1)',
      'Metti in pausa le automazioni',
      'Ferma tutto',
      '—',
      'Esci',
    ])
    expect(items.some((i) => 'accelerator' in i)).toBe(false)
  })

  it('le approvazioni con 0 sono disattivate; la pausa senza automazioni pure', () => {
    expect(labels(trayTemplate(base, 'it', actions().a))).toEqual([
      'Apri Arnia',
      'Pannello automazioni',
      'Approvazioni in attesa (0) (disattivata)',
      'Metti in pausa le automazioni (disattivata)',
      'Ferma tutto',
      '—',
      'Esci',
    ])
  })

  it('in pausa la voce diventa Riprendi, e la sceglie', () => {
    const { a, calls } = actions()
    const items = trayTemplate({ ...base, active: 1, paused: true }, 'it', a)
    const pause = items.find((i) => i.id === 'pause')!
    expect(pause.label).toBe('Riprendi le automazioni')
    pause.click!()
    trayTemplate({ ...base, active: 1 }, 'it', a)
      .find((i) => i.id === 'pause')!
      .click!()
    expect(calls).toEqual(['pause:false', 'pause:true'])
  })

  it('ogni voce fa la sua azione', () => {
    const { a, calls } = actions()
    for (const item of trayTemplate({ ...base, pending: 3, active: 1 }, 'it', a)) item.click?.()
    expect(calls).toEqual(['open', 'panel', 'pending', 'pause:true', 'stopAll', 'quit'])
  })

  it('in inglese', () => {
    expect(labels(trayTemplate({ ...base, pending: 2, active: 1 }, 'en', actions().a))).toEqual([
      'Open Arnia',
      'Automations panel',
      'Pending approvals (2)',
      'Pause automations',
      'Stop everything',
      '—',
      'Quit',
    ])
  })
})

describe('suggerimento dell’icona', () => {
  it('dice lo stato in parole', () => {
    expect(trayTooltip({ ...base, active: 2, pending: 1 }, 'it')).toBe('Arnia: 2 automazioni attive, 1 approvazione in attesa')
    expect(trayTooltip(base, 'it')).toBe('Arnia: nessuna automazione attiva')
    expect(trayTooltip({ ...base, active: 1, paused: true, pending: 4 }, 'it')).toBe('Arnia: 1 automazione attiva, automazioni in pausa, 4 approvazioni in attesa')
    expect(trayTooltip({ ...base, engineDown: true }, 'en')).toBe('Arnia: engine stopped, restart Arnia, no active automations')
  })
})

describe('immagine dell’icona', () => {
  const theme = (hc: boolean, inverted: boolean, darkBar: boolean) => ({
    shouldUseHighContrastColors: hc,
    shouldUseInvertedColorScheme: inverted,
    shouldUseDarkColorsForSystemIntegratedUI: darkBar,
  })

  it('sul Mac un’immagine modello, sempre', () => {
    expect(trayIconFile('darwin', theme(true, true, true))).toBe('trayTemplate.png')
    expect(trayIconFile('darwin', theme(false, false, false))).toBe('trayTemplate.png')
  })

  it('su Windows bianca su fondo scuro e nera su fondo chiaro, anche col contrasto elevato', () => {
    expect(trayIconFile('win32', theme(false, false, true))).toBe('tray-bianca.ico')
    expect(trayIconFile('win32', theme(false, false, false))).toBe('tray-nera.ico')
    // Contrasto elevato: conta il fondo del tema di contrasto, non quello della barra.
    expect(trayIconFile('win32', theme(true, true, false))).toBe('tray-bianca.ico')
    expect(trayIconFile('win32', theme(true, false, true))).toBe('tray-nera.ico')
  })
})

describe('icona viva', () => {
  function setup(platform: NodeJS.Platform) {
    const log: string[] = []
    let clickHandler: (() => void) | null = null
    let themeHandler: (() => void) | null = null
    const theme = {
      shouldUseHighContrastColors: false,
      shouldUseInvertedColorScheme: false,
      shouldUseDarkColorsForSystemIntegratedUI: true,
      on: (_e: 'updated', h: () => void) => void (themeHandler = h),
    }
    let lang: 'it' | 'en' = 'it'
    const { a, calls } = actions()
    const tray = createSystemTray({
      create: (image) => {
        log.push(`create ${image}`)
        return {
          setContextMenu: (m) => log.push(`menu ${labels(m as TrayItem[]).join('|')}`),
          setToolTip: (t) => log.push(`tip ${t}`),
          setImage: (i) => log.push(`image ${i}`),
          on: (_e, h) => void (clickHandler = h),
          destroy: () => log.push('destroy'),
        }
      },
      buildMenu: (template) => template,
      imagePath: (file) => `/res/tray/${file}`,
      theme,
      platform,
      lang: () => lang,
      actions: a,
    })
    return { tray, log, calls, theme, click: () => clickHandler?.(), themeChanged: () => themeHandler?.(), setLang: (l: 'it' | 'en') => (lang = l) }
  }

  it('si crea con immagine, menu e suggerimento, e si aggiorna con lo stato', () => {
    const { tray, log } = setup('win32')
    expect(log[0]).toBe('create /res/tray/tray-bianca.ico')
    expect(log.at(-1)).toBe('tip Arnia: nessuna automazione attiva')
    tray.update({ pending: 2 })
    expect(log.at(-2)).toContain('Approvazioni in attesa (2)')
    expect(log.at(-1)).toBe('tip Arnia: nessuna automazione attiva, 2 approvazioni in attesa')
    expect(tray.state()).toEqual({ ...base, pending: 2 })
  })

  it('su Windows il clic apre Arnia; sul Mac il clic apre solo il menu', () => {
    const win = setup('win32')
    win.click()
    expect(win.calls).toEqual(['open'])
    const mac = setup('darwin')
    mac.click()
    expect(mac.calls).toEqual([])
  })

  it('cambia immagine quando cambia il tema, e testi quando cambia la lingua', () => {
    const { tray, log, theme, themeChanged, setLang } = setup('win32')
    theme.shouldUseDarkColorsForSystemIntegratedUI = false
    themeChanged()
    expect(log.at(-1)).toBe('image /res/tray/tray-nera.ico')
    setLang('en')
    tray.refresh()
    expect(log.at(-1)).toBe('tip Arnia: no active automations')
    expect(tray.items()[0].label).toBe('Open Arnia')
  })
})
