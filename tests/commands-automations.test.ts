// I comandi delle automazioni (docs/tappa-3.md, 7.2): nella tabella unica, senza conflitti, con il loro menu nativo.
import { vi } from 'vitest'
import { COMMANDS, conflictOf, keysOf, menuOwnsKeys, type CommandId } from '../src/shared/commands'

const built: { template: unknown[] } = { template: [] }
vi.mock('electron', () => ({
  app: { isPackaged: true },
  BrowserWindow: class {},
  Menu: {
    buildFromTemplate: (template: unknown[]) => {
      built.template = template
      return { template }
    },
  },
}))
vi.mock('../src/main/texts', () => {
  const words = new Proxy({}, { get: (_t, key) => String(key) })
  return { texts: { it: words, en: words } }
})

const AUTOMATION_COMMANDS: CommandId[] = ['automations', 'newAutomation', 'history', 'approvals', 'pauseAutomations', 'stopAll']

describe('comandi delle automazioni', () => {
  it('ci sono, con un nome in italiano e in inglese', () => {
    for (const id of AUTOMATION_COMMANDS) {
      expect(COMMANDS[id].label.it.length).toBeGreaterThan(0)
      expect(COMMANDS[id].label.en.length).toBeGreaterThan(0)
    }
    expect(COMMANDS.automations.label.it).toBe('Pannello automazioni')
    expect(COMMANDS.stopAll.label.it).toBe('Ferma tutto')
  })

  it('hanno le scorciatoie proposte, valide anche nei campi', () => {
    expect(keysOf('automations')).toEqual(['Mod+Shift+U'])
    expect(keysOf('history')).toEqual(['Mod+Shift+H'])
    expect(keysOf('approvals')).toEqual(['Mod+Shift+J'])
    expect(keysOf('stopAll')).toEqual(['Mod+Shift+.'])
    expect(keysOf('newAutomation')).toEqual([])
    expect(keysOf('pauseAutomations')).toEqual([])
    for (const id of AUTOMATION_COMMANDS) expect(COMMANDS[id].scope).toBe('global')
    // Su Mac il menu nativo riceve i tasti con Cmd: le prove e2e li trovano da sole.
    expect(menuOwnsKeys('automations')).toBe(true)
    expect(menuOwnsKeys('stopAll')).toBe(true)
  })

  it('nessuna combinazione predefinita è usata due volte, su Mac e altrove', () => {
    for (const mac of [false, true]) {
      for (const id of Object.keys(COMMANDS) as CommandId[]) {
        for (const keys of keysOf(id, undefined, mac)) expect([id, conflictOf(id, keys, undefined, mac)]).toEqual([id, null])
      }
    }
  })

  it('non usano Ins, Blocco maiuscole né Ctrl+Opzione, né tasti singoli', () => {
    for (const id of AUTOMATION_COMMANDS) {
      for (const keys of keysOf(id)) {
        expect(keys).toMatch(/^Mod\+/)
        expect(keys).not.toMatch(/Insert|CapsLock/)
      }
    }
  })
})

describe('menu Automazioni', () => {
  const labelsOf = (menu: unknown) => ((menu as { submenu: { label?: string; type?: string }[] }).submenu ?? []).map((i) => i.label ?? i.type)

  it('sta tra Agente e Vista, con le sei voci', async () => {
    const { buildMenu } = await import('../src/main/menu')
    buildMenu('it', {}, () => undefined)
    const tops = built.template.map((m) => (m as { label?: string }).label)
    const at = tops.indexOf('Automazioni')
    expect(at).toBeGreaterThan(-1)
    expect(tops[at - 1]).toBe('agent')
    expect(tops[at + 1]).toBe('view')
    expect(labelsOf(built.template[at])).toEqual([
      'Pannello automazioni',
      'Cronologia delle esecuzioni',
      'Approvazioni in attesa',
      'separator',
      'Nuova automazione da questo progetto',
      'Metti in pausa o riprendi le automazioni',
      'separator',
      'Ferma tutto',
    ])
  })

  it('in inglese si chiama Automations, e Ferma tutto è anche nel menu Agente', async () => {
    const { buildMenu } = await import('../src/main/menu')
    buildMenu('en', {}, () => undefined)
    const tops = built.template.map((m) => (m as { label?: string }).label)
    expect(tops).toContain('Automations')
    const agent = built.template[tops.indexOf('agent')]
    expect(labelsOf(agent)).toContain('Stop everything')
  })

  it('il comando va alla finestra in primo piano', async () => {
    const { buildMenu } = await import('../src/main/menu')
    const sent: string[] = []
    buildMenu('it', {}, (id) => sent.push(id))
    const menu = built.template.find((m) => (m as { label?: string }).label === 'Automazioni') as { submenu: { label?: string; click?: (i: unknown, w: unknown) => void }[] }
    menu.submenu.find((i) => i.label === 'Ferma tutto')?.click?.({}, null)
    expect(sent).toEqual(['stopAll'])
  })

  it('"Togli automazioni e avvio all’accesso" sta nel menu Aiuto e chiama il processo principale', async () => {
    const { buildMenu } = await import('../src/main/menu')
    let cleaned = 0
    const sent: string[] = []
    buildMenu('it', {}, (id) => sent.push(id), { cleanup: () => cleaned++ })
    const help = built.template.find((m) => (m as { label?: string }).label === 'help') as { submenu: { label?: string; click?: () => void }[] }
    const item = help.submenu.find((i) => i.label === 'Togli automazioni e avvio all’accesso…')
    expect(item).toBeTruthy()
    item?.click?.()
    expect(cleaned).toBe(1)
    expect(sent).toEqual([])
    // Senza l'aggancio la voce non c'è.
    buildMenu('it', {}, () => undefined)
    const plain = built.template.find((m) => (m as { label?: string }).label === 'help') as { submenu: { label?: string }[] }
    expect(plain.submenu.map((i) => i.label)).not.toContain('Togli automazioni e avvio all’accesso…')
  })
})
