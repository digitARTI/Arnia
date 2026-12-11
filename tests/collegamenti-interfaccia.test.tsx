// I dati nuovi del motore che l'interfaccia mostra (docs/tappa-3-rifiniture-motore.md): il rischio di ciclo di
// un'automazione su cartella, le righe di sistema nella Cronologia, il testo di un file tagliato nel Registro.
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import type { AutomationItem } from '../src/renderer/src/automations/api'
import { automationServices } from '../src/renderer/src/automations/bridge'
import { translator } from '../src/renderer/src/i18n'
import { Panel, type PanelServices } from '../src/renderer/src/panel/Panel'
import { replayEvents } from '../src/renderer/src/panel/replay'
import { followRun } from '../src/renderer/src/run/events'
import type { RunStep } from '../src/renderer/src/run/session'
import { emptyProject } from '../src/renderer/src/util'
import type { RunEvent } from '../src/shared/engine'
import { DEFAULT_SETTINGS } from '../src/shared/settings'
import { automation, fakeAutomations, historyRow, NOW, type FakeState } from './fixtures/automazioni-finte'

const smista = (over: Partial<AutomationItem> = {}) =>
  automation({ id: 'f1', name: 'Smista fatture', triggerKind: 'file', trigger: { folder: '/Utenti/anna/Fatture', recursive: true }, maxRunsDay: 100, ...over })

function panel(init: Partial<FakeState>, view: 'automations' | 'history' = 'automations', lang: 'it' | 'en' = 'it', ui: 'visual' | 'essential' = 'visual') {
  const { services: automations, state } = fakeAutomations(init)
  const services: PanelServices = {
    automations,
    setSettings: async () => DEFAULT_SETTINGS,
    openProject: async () => null,
    openRecent: async () => null,
    onMenuCommand: () => () => undefined,
  }
  render(<Panel lang={lang} settings={{ ...DEFAULT_SETTINGS, ui }} services={services} target={{ view }} now={() => NOW} timeZone="Europe/Rome" />)
  return { state, user: userEvent.setup() }
}

const noViolations = async () => {
  const results = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })
  expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([])
}

describe('rischio di ciclo', () => {
  it('il ponte tiene solo cartelle scritte come testo', async () => {
    const list = await automationServices({ listAutomations: async () => ({ items: [{ id: 'f1', name: 'S', cycleRisk: ['/a', 3, ''] }, { id: 'f2', name: 'T', cycleRisk: 'boh' }], paused: false }) }).list()
    expect(list.items.map((i) => i.cycleRisk)).toEqual([['/a'], undefined])
  })

  it('una sezione "Da controllare" sopra la tabella, con le cartelle per intero, e una frase breve nello Stato', async () => {
    panel({ items: [automation(), smista({ cycleRisk: ['/Utenti/anna/Fatture', '/Utenti/anna/Fatture/Smistate'] })] })
    const section = await screen.findByRole('region', { name: 'Da controllare' })
    expect(within(section).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Smista fatture scrive o sposta file nella cartella che osserva (/Utenti/anna/Fatture e /Utenti/anna/Fatture/Smistate): ogni file nuovo può farla ripartire. Arnia ignora i file che scrive lei e si ferma dopo 100 esecuzioni al giorno. Se vuoi evitarlo, scegli un’altra cartella per i risultati.',
    ])
    const row = screen.getByRole('row', { name: /Smista fatture/ })
    expect(row.textContent).toContain('Attiva. Può ripartire da sola: scrive nella cartella che osserva.')
    const other = screen.getByRole('row', { name: /Riepilogo mattino/ })
    expect(other.textContent).not.toContain('ripartire')
    await noViolations()
  })

  it('in inglese', async () => {
    panel({ items: [smista({ cycleRisk: ['/Users/anna/Invoices'] })] }, 'automations', 'en')
    const section = await screen.findByRole('region', { name: 'To check' })
    expect(section.textContent).toContain(
      'Smista fatture writes or moves files in the folder it watches (/Users/anna/Invoices): every new file can start it again. Arnia ignores the files it writes itself and stops after 100 runs a day. To avoid it, choose another folder for the results.',
    )
  })

  it('senza rischio la sezione non c’è', async () => {
    panel({ items: [smista({ cycleRisk: [] })] })
    await screen.findByRole('table')
    expect(screen.queryByRole('region', { name: 'Da controllare' })).toBeNull()
  })
})

describe('righe di sistema nella Cronologia', () => {
  const runs = [historyRow({ id: 'r1', queued_at: Date.parse('2026-12-11T07:30:00Z') }), historyRow({ id: 'r2', queued_at: Date.parse('2026-12-10T07:30:00Z') })]
  const events = [
    { at: Date.parse('2026-12-11T06:00:00Z'), event: 'resume', detail: null },
    { at: Date.parse('2026-12-10T22:00:00Z'), event: 'suspend', detail: null },
    { at: Date.parse('2026-12-10T20:00:00Z'), event: 'timezone', detail: 'Asia/Tokyo' },
    { at: Date.parse('2026-12-10T08:00:00Z'), event: 'start', detail: null },
    { at: Date.parse('2026-12-09T08:00:00Z'), event: 'stop', detail: 'quit' },
  ]

  it('il ponte legge history:system e scarta le righe storte', async () => {
    const calls: unknown[] = []
    const services = automationServices({
      systemEvents: async (filter: unknown) => (calls.push(filter), { ok: true, items: [...events.slice(0, 1), { at: 'ieri', event: 'resume' }, { at: 1, event: 'boh' }] }),
    })
    expect(await services.systemEvents({ from: 5, limit: 200 })).toEqual([events[0]])
    expect(calls).toEqual([{ from: 5, limit: 200 }])
    expect(await automationServices({ systemEvents: async () => ({ ok: false, code: 'engine-stopped' }) }).systemEvents({})).toEqual([])
    expect(await automationServices({}).systemEvents({})).toEqual([])
  })

  it('stanno tra le esecuzioni, in ordine, in parole, senza pulsanti; se ci sono altre pagine, quelle più vecchie aspettano', async () => {
    panel({ rows: runs, answers: { systemEvents: events, queryHistory: { rows: runs, next: 'altre' } } }, 'history')
    const table = await screen.findByRole('table')
    await within(table).findByText('Computer di nuovo attivo')
    const body = within(table).getAllByRole('row').slice(1)
    expect(body.map((r) => r.textContent)).toEqual([
      expect.stringContaining('venerdì 11 dicembre alle 8:30'),
      'venerdì 11 dicembre alle 7:00Computer di nuovo attivo',
      'giovedì 10 dicembre alle 23:00Computer in sospensione',
      'giovedì 10 dicembre alle 21:00Fuso orario cambiato in Asia/Tokyo',
      'giovedì 10 dicembre alle 9:00Arnia avviata',
      expect.stringContaining('giovedì 10 dicembre alle 8:30'),
    ])
    expect(within(body[1]).queryByRole('button')).toBeNull()
    await noViolations()
  })

  it('un filtro per automazione le nasconde', async () => {
    const { user } = panel({ rows: runs, answers: { systemEvents: events } }, 'history')
    await screen.findByText('Computer di nuovo attivo')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Automazione' }), 'a1')
    await screen.findByRole('table')
    expect(screen.queryByText('Computer di nuovo attivo')).toBeNull()
  })

  it('in inglese, ed essenziale senza violazioni', async () => {
    panel({ rows: runs, answers: { systemEvents: events } }, 'history', 'en', 'essential')
    expect(await screen.findByText('Computer awake again')).toBeTruthy()
    expect(screen.getByText('Time zone changed to Asia/Tokyo')).toBeTruthy()
    expect(screen.getByText('Computer went to sleep')).toBeTruthy()
    expect(screen.getByText('Arnia started')).toBeTruthy()
    await noViolations()
  })

  it('all’ultima pagina ci sono anche le più vecchie, come “Arnia chiusa”', async () => {
    panel({ rows: runs, answers: { systemEvents: events } }, 'history')
    await screen.findByText('Arnia chiusa')
    expect(within(screen.getByRole('table')).getAllByRole('row').at(-1)!.textContent).toBe('mercoledì 9 dicembre alle 9:00Arnia chiusa')
  })
})

describe('testo di un file tagliato', () => {
  const project = { ...emptyProject('Smista'), modules: [{ id: 'domanda', type: 'input', name: 'Documento', config: {} }] } as ReturnType<typeof emptyProject>

  it('una riga del Registro dell’editor, e le stesse parole nel pannello', () => {
    let steps: RunStep[] = []
    const run = followRun({
      t: translator('it'),
      lang: 'it',
      project,
      profiles: [],
      chat: false,
      speakStream: false,
      portLabel: (_m, p) => p,
      announce: () => undefined,
      conclude: () => undefined,
      say: () => undefined,
      signal: () => undefined,
      setSteps: (next) => {
        steps = typeof next === 'function' ? next(steps) : next
      },
      setResult: () => undefined,
      hint: () => undefined,
    })
    run.handle({ type: 'trimmed', moduleId: 'domanda', field: 'testo', kept: 30000, total: 84210 } as RunEvent)
    const said = 'Il testo del file era lungo 84.210 caratteri: al modello ne sono arrivati 30.000.'
    expect(steps).toEqual([{ name: 'Documento', state: 'note', received: [], produced: '', note: said }])
    const replayed = replayEvents([{ seq: 1, type: 'trimmed', moduleId: 'domanda', field: 'testo', kept: 30000, total: 84210 }], project, translator('it'), 'it')
    expect(replayed.steps.map((s) => s.note)).toEqual([said])
    const en = replayEvents([{ seq: 1, type: 'trimmed', moduleId: 'domanda', field: 'testo', kept: 30000, total: 84210 }], project, translator('en'), 'en')
    expect(en.steps.map((s) => s.note)).toEqual(['The file text was 84,210 characters long: 30,000 of them reached the model.'])
  })
})
