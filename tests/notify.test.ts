// @vitest-environment node
// Consegna delle notifiche (docs/tappa-3.md, 6.4): testi senza contenuti dell'esecuzione, notifiche unite
// entro un minuto, clic che porta al posto giusto.
vi.mock('electron', () => ({ Notification: class {}, app: { isPackaged: true } }))
import { createNotifier, MERGE_WINDOW, type NoticeTarget } from '../src/main/notify'

function setup(lang: 'it' | 'en' = 'it', platform: NodeJS.Platform = 'darwin') {
  let now = 1_000_000
  const shown: { title: string; body: string; closed: boolean; click: () => void }[] = []
  const opened: NoticeTarget[] = []
  const log: string[] = []
  const notifier = createNotifier({
    show: (n) => {
      const entry = { title: n.title, body: n.body, closed: false, click: n.onClick }
      shown.push(entry)
      return { close: () => (entry.closed = true) }
    },
    open: (target) => opened.push(target),
    lang: () => lang,
    now: () => now,
    platform,
    log: (line) => log.push(line),
  })
  return { notifier, shown, opened, log, advance: (ms: number) => (now += ms) }
}

describe('notifiche delle automazioni', () => {
  it('un errore dice il nome e che cosa fare, mai il contenuto mandato dal motore', () => {
    const { notifier, shown } = setup()
    notifier.engine({ kind: 'error', automationId: 'a1', runId: 'r1', title: 'Riepilogo mattino', body: 'Il conto di Mario è 1234' })
    expect(shown).toEqual([expect.objectContaining({ title: 'Riepilogo mattino: non riuscita', body: 'Apri la cronologia per il motivo.' })])
    expect(JSON.stringify(shown)).not.toContain('1234')
  })

  it('il clic porta alla cronologia dell’esecuzione, o alla coda per un’approvazione', () => {
    const { notifier, shown, opened } = setup()
    notifier.engine({ kind: 'error', automationId: 'a1', runId: 'r1', title: 'A', body: '' })
    notifier.engine({ kind: 'approval', automationId: 'a2', runId: 'r2', title: 'B', body: '' })
    shown[0].click()
    shown[1].click()
    expect(opened).toEqual([{ view: 'history', automationId: 'a1', runId: 'r1' }, { view: 'pending' }])
  })

  it('più approvazioni entro un minuto diventano una sola notifica', () => {
    const { notifier, shown, opened, advance } = setup()
    notifier.engine({ kind: 'approval', title: 'A', body: '' })
    advance(10_000)
    notifier.engine({ kind: 'approval', title: 'B', body: '' })
    advance(50_000)
    notifier.engine({ kind: 'approval', title: 'C', body: '' })
    expect(shown.map((s) => [s.title, s.closed])).toEqual([
      ['A: approvazione in attesa', true],
      ['2 approvazioni in attesa', true],
      ['3 approvazioni in attesa', false],
    ])
    shown[2].click()
    expect(opened).toEqual([{ view: 'pending' }])
    // Dopo un minuto di silenzio si riparte da una.
    advance(MERGE_WINDOW)
    notifier.engine({ kind: 'approval', title: 'D', body: '' })
    expect(shown.at(-1)?.title).toBe('D: approvazione in attesa')
  })

  it('tipi diversi non si uniscono', () => {
    const { notifier, shown } = setup()
    notifier.engine({ kind: 'approval', title: 'A', body: '' })
    notifier.engine({ kind: 'error', title: 'A', body: '' })
    notifier.engine({ kind: 'error', title: 'B', body: '' })
    expect(shown.map((s) => s.title)).toEqual(['A: approvazione in attesa', 'A: non riuscita', '2 automazioni non riuscite'])
  })

  it('un nome con a capo o caratteri invisibili resta una riga corta', () => {
    const { notifier, shown } = setup()
    notifier.engine({ kind: 'success', title: 'Ciao\n‮evil\u0007' + 'x'.repeat(100), body: '' })
    for (const bad of ['\n', '\u202e', '\u0007']) expect(shown[0].title).not.toContain(bad)
    expect(shown[0].title.length).toBeLessThan(80)
    notifier.engine({ kind: 'error', title: '   ', body: '' })
    expect(shown[1].title).toBe('Un’automazione: non riuscita')
  })

  it('in inglese', () => {
    const { notifier, shown } = setup('en')
    notifier.engine({ kind: 'approval', title: 'Morning', body: '' })
    expect(shown[0]).toMatchObject({ title: 'Morning: approval waiting', body: 'Open the approval queue to answer.' })
  })

  it('il motore fermo lo dice sempre, e porta al pannello', () => {
    const { notifier, shown, opened } = setup()
    notifier.gaveUp()
    notifier.engine({ kind: 'engine', title: 'x', body: 'y' })
    expect(shown.map((s) => s.title)).toEqual(['Il motore di Arnia si è fermato più volte', 'Il motore di Arnia si è fermato più volte'])
    shown[0].click()
    expect(opened).toEqual([{ view: 'panel' }])
  })

  it('la prima chiusura della finestra dice dove trovare Arnia, sul Mac e su Windows', () => {
    const mac = setup('it', 'darwin')
    mac.notifier.closedToTray()
    expect(mac.shown[0].body).toContain('barra dei menu')
    const win = setup('it', 'win32')
    win.notifier.closedToTray()
    expect(win.shown[0].body).toContain('Windows+B')
  })

  it('Ferma tutto dice quante esecuzioni ha fermato', () => {
    const { notifier, shown } = setup()
    notifier.stoppedAll(1)
    notifier.stoppedAll(3)
    expect(shown.map((s) => s.title)).toEqual(['Fermata 1 esecuzione', 'Fermate 3 esecuzioni'])
  })

  it('ogni notifica finisce nel registro di sviluppo, anche se il sistema non la mostra', () => {
    const log: string[] = []
    const notifier = createNotifier({ show: () => null, open: () => {}, lang: () => 'it', now: () => 0, platform: 'win32', log: (l) => log.push(l) })
    notifier.engine({ kind: 'error', title: 'A', body: '' })
    expect(log).toEqual(['[prova] notifica: A: non riuscita — Apri la cronologia per il motivo.'])
  })
})
