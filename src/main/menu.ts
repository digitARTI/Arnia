// Il menu nativo dell'app. Un menu per tutta l'app: ogni voce manda il comando alla finestra in primo piano.
import { app, BrowserWindow, Menu, type MenuItemConstructorOptions } from 'electron'
import { accelerator, COMMANDS, menuOwnsKeys, type CommandId } from '../shared/commands'
import type { Lang } from '../shared/modules'
import { texts } from './texts'

/** I nomi delle voci del menu che non sono comandi dell'interfaccia. */
const OWN: Record<Lang, { automations: string; cleanup: string }> = {
  it: { automations: 'Automazioni', cleanup: 'Togli automazioni e avvio all’accesso…' },
  en: { automations: 'Automations', cleanup: 'Remove automations and start at login…' },
}

/** Ciò che il menu chiede direttamente al processo principale, senza passare dall'interfaccia. */
export interface MenuHooks {
  /** "Togli automazioni e avvio all'accesso": le conferme sono finestre di sistema del principale. */
  cleanup?: () => void
}

export function buildMenu(
  lang: Lang,
  shortcuts: Record<string, string>,
  send: (id: CommandId, win: BrowserWindow | null) => void,
  hooks: MenuHooks = {},
): Menu {
  const t = texts[lang]
  const own = OWN[lang]
  const mac = process.platform === 'darwin'
  // Su Windows e Linux i tasti li gestisce l'interfaccia e il menu li mostra soltanto.
  // Su Mac il menu risponde da sé ai tasti con Cmd validi ovunque (menuOwnsKeys) e
  // l'interfaccia li lascia a lui; gli altri sono solo mostrati, come altrove.
  const item = (id: CommandId): MenuItemConstructorOptions => ({
    label: COMMANDS[id].label[lang],
    accelerator: accelerator(id, shortcuts, mac),
    registerAccelerator: !mac ? false : menuOwnsKeys(id, shortcuts),
    // Il comando va alla finestra in primo piano: i gestori non sono legati a una finestra sola.
    click: (_item, win) => send(id, win instanceof BrowserWindow ? win : null),
  })
  const separator: MenuItemConstructorOptions = { type: 'separator' }
  const template: MenuItemConstructorOptions[] = [
    ...(mac ? [{ role: 'appMenu' } as MenuItemConstructorOptions] : []),
    {
      label: t.file,
      submenu: [item('projects'), separator, item('new'), item('template'), item('describe'), item('open'), item('recent'), separator, item('save'), item('saveAs'), separator, item('settings'), separator, { role: 'quit', label: t.quit }],
    },
    {
      label: t.edit,
      submenu: [
        item('undo'),
        item('redo'),
        separator,
        { role: 'cut', label: t.cut },
        { role: 'copy', label: t.copy },
        { role: 'paste', label: t.paste },
        { role: 'selectAll', label: t.selectAll },
      ],
    },
    {
      label: t.agent,
      submenu: [
        item('add'),
        item('connect'),
        item('disconnect'),
        item('goto'),
        item('rename'),
        item('duplicate'),
        item('moveUp'),
        item('moveDown'),
        item('delete'),
        separator,
        item('run'),
        item('runStep'),
        item('resume'),
        item('runFrom'),
        item('stop'),
        item('stopAll'),
        item('chat'),
        separator,
        item('testModel'),
        item('services'),
        item('servers'),
        separator,
        item('powers'),
        item('tests'),
        item('runTests'),
        item('limits'),
        item('variables'),
      ],
    },
    {
      label: own.automations,
      submenu: [
        item('automations'),
        item('history'),
        item('approvals'),
        separator,
        item('newAutomation'),
        item('pauseAutomations'),
        separator,
        item('stopAll'),
      ],
    },
    {
      label: t.view,
      submenu: [
        item('palette'),
        item('diagram'),
        item('experience'),
        item('nextZone'),
        item('prevZone'),
        separator,
        { role: 'zoomIn', label: t.zoomIn },
        { role: 'zoomOut', label: t.zoomOut },
        { role: 'resetZoom', label: t.zoomReset },
        ...(app.isPackaged ? [] : [separator, { role: 'toggleDevTools', label: t.devTools } as MenuItemConstructorOptions]),
      ],
    },
    {
      label: t.help,
      submenu: [
        item('help'),
        item('shortcuts'),
        item('welcome'),
        ...(hooks.cleanup ? [separator, { label: own.cleanup, click: () => hooks.cleanup?.() }] : []),
      ],
    },
  ]
  return Menu.buildFromTemplate(template)
}
