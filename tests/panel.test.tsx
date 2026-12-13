// Il pannello Automazioni (docs/tappa-3.md, 7.1, voci 3.8-3.11): tre schede, tabelle vere, fuoco prevedibile,
// annunci con un solo annunciatore, tutto da tastiera, axe senza violazioni nelle due esperienze.
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import type { PanelTarget } from '../src/renderer/src/automations/api'
import { Panel, type PanelServices } from '../src/renderer/src/panel/Panel'
import { DEFAULT_SETTINGS, type Settings } from '../src/shared/settings'
import { automation, fakeAutomations, historyRow, NOW, type FakeState } from './fixtures/automazioni-finte'
import { cortese, fuoco, urgente } from './fixtures/pagina'

function setup(init: Partial<FakeState> = {}, extra: { target?: PanelTarget; settings?: Partial<Settings>; lang?: 'it' | 'en' } = {}) {
  const { services: automations, state } = fakeAutomations(init)
  const commands: ((id: string) => void)[] = []
  const saved: Partial<Settings>[] = []
  const services: PanelServices = {
    automations,
    setSettings: async (patch) => {
      saved.push(patch)
      return { ...DEFAULT_SETTINGS, ...patch }
    },
    openProject: async () => null,
    openRecent: async () => null,
    onMenuCommand: (handler) => {
      commands.push(handler)
      return () => undefined
    },
  }
  const user = userEvent.setup()
  const view = render(
    <Panel lang={extra.lang ?? 'it'} settings={{ ...DEFAULT_SETTINGS, ...extra.settings }} services={services} target={extra.target} now={() => NOW} timeZone="Europe/Rome" />,
  )
  return { state, user, view, commands, saved }
}

const polite = cortese
const urgent = urgente
const noViolations = async () => {
  const results = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })
  expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([])
}

describe('pannello Automazioni', () => {
  it('ha il titolo della finestra, un titolo di primo livello e tre schede; il fuoco va sulla scheda scelta', async () => {
    setup()
    expect(document.title).toBe('Arnia: Automazioni')
    expect(screen.getByRole('heading', { level: 1, name: 'Automazioni' })).toBeTruthy()
    const tabs = within(screen.getByRole('tablist', { name: 'Sezioni del pannello' })).getAllByRole('tab')
    expect(tabs.map((t) => t.textContent)).toEqual(['Automazioni', 'Cronologia', 'Approvazioni'])
    await waitFor(() => expect(fuoco()).toBe(tabs[0]))
    expect(tabs[0].getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('tabpanel', { name: 'Automazioni' })).toBeTruthy()
  })

  it('le frecce cambiano scheda, Home ed End vanno agli estremi', async () => {
    const { user } = setup()
    const first = await screen.findByRole('tab', { name: 'Automazioni' })
    await waitFor(() => expect(fuoco()).toBe(first))
    await user.keyboard('{ArrowRight}')
    expect(fuoco()).toBe(screen.getByRole('tab', { name: 'Cronologia' }))
    expect(screen.getByRole('tabpanel', { name: 'Cronologia' })).toBeTruthy()
    await user.keyboard('{End}')
    expect(fuoco()?.textContent).toBe('Approvazioni')
    await user.keyboard('{ArrowRight}')
    expect(fuoco()?.textContent).toBe('Automazioni')
    await user.keyboard('{ArrowLeft}')
    expect(fuoco()?.textContent).toBe('Approvazioni')
  })

  it('la tabella ha didascalia, intestazioni di colonna e il nome come intestazione di riga', async () => {
    setup()
    const table = await screen.findByRole('table', { name: '2 automazioni, 1 attiva' })
    const headers = within(table).getAllByRole('columnheader').map((h) => h.textContent)
    expect(headers).toEqual(['Nome', 'Innesco', 'Stato', 'Prossima esecuzione', 'Ultima esecuzione', 'Azioni'])
    // Il progetto sta sotto il nome, nella stessa cella.
    expect(within(table).getByRole('rowheader', { name: 'Riepilogo mattino, progetto Riepilogo giornaliero' })).toBeTruthy()
    expect(within(table).getAllByRole('rowheader')).toHaveLength(2)
    const first = within(table).getAllByRole('row')[1]
    expect(within(first).getByText('Ogni giorno feriale alle 8:30')).toBeTruthy()
    expect(within(first).getByRole('cell', { name: 'Attiva' })).toBeTruthy()
    expect(within(first).getByText('lunedì 14 dicembre alle 8:30')).toBeTruthy()
    expect(within(first).getByText('Mai')).toBeTruthy()
  })

  it('ogni innesco ha la sua icona, nascosta allo screen reader', async () => {
    setup()
    const table = await screen.findByRole('table')
    const first = within(table).getAllByRole('row')[1]
    const cell = within(first).getByRole('cell', { name: 'Ogni giorno feriale alle 8:30' })
    const icon = cell.querySelector('svg.trigger-icon')
    expect(icon?.getAttribute('aria-hidden')).toBe('true')
    expect(icon?.getAttribute('data-kind')).toBe('schedule')
  })

  it('le istruzioni da tastiera sono solo per lo screen reader; Scorciatoie le mostra', async () => {
    const { user } = setup()
    await screen.findByRole('table')
    const hint = screen.getByText('Frecce per cambiare sezione. F6 passa tra sezioni, comandi e contenuto.')
    expect(hint.closest('.visually-hidden')).toBeTruthy()
    expect(screen.getByText(/^Ferma tutto: /).closest('.visually-hidden')).toBeTruthy()
    // Come nell'editor, le istruzioni stanno sopra il contenuto: prima delle schede, non in fondo alla pagina.
    const keys = screen.getByText(/^Ferma tutto: /)
    expect(keys.compareDocumentPosition(screen.getByRole('tablist')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await user.keyboard('{F1}')
    const dialog = await screen.findByRole('dialog', { name: 'Scorciatoie del pannello' })
    expect(within(dialog).getByText(/F6/)).toBeTruthy()
    expect(within(dialog).getByText(/^Ferma tutto/)).toBeTruthy()
    const ok = within(dialog).getByRole('button', { name: 'Ho capito' })
    expect(ok.className).toContain('is-primary')
    // Il fuoco va su «Ho capito»: le scorciatoie sono la descrizione della finestra, così lo screen reader le dice entrando.
    const described = (dialog.getAttribute('aria-describedby') ?? '').split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ')
    expect(described).toMatch(/^Frecce per cambiare sezione\. F6 passa tra sezioni, comandi e contenuto\..*Ferma tutto/)
    await user.click(ok)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('pesa solo l’interruttore: le altre azioni sono piatte, Ferma tutto è in rosso', async () => {
    setup()
    await screen.findByRole('table')
    expect(screen.getByRole('button', { name: 'Ferma tutto' }).classList.contains('is-danger')).toBe(true)
    expect(document.querySelectorAll('.row-actions .is-primary')).toHaveLength(0)
  })

  it('i pulsanti dicono il nome dell’automazione; l’interruttore usa aria-pressed', async () => {
    setup()
    const toggle = await screen.findByRole('button', { name: 'Attiva Riepilogo mattino' })
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Attiva Smista fatture' }).getAttribute('aria-pressed')).toBe('false')
    for (const name of ['Modifica… Riepilogo mattino', 'Esegui ora Riepilogo mattino', 'Cronologia Riepilogo mattino', 'Elimina… Riepilogo mattino']) {
      expect(screen.getByRole('button', { name })).toBeTruthy()
    }
  })

  it('spegnere tiene il fuoco sull’interruttore e annuncia il nuovo stato', async () => {
    const { user, state } = setup()
    const toggle = await screen.findByRole('button', { name: 'Attiva Riepilogo mattino' })
    await user.click(toggle)
    await waitFor(() => expect(polite()).toBe('Riepilogo mattino spenta.'))
    expect(state.calls.find((c) => c.name === 'setEnabled')?.args).toEqual(['a1', false])
    const again = screen.getByRole('button', { name: 'Attiva Riepilogo mattino' })
    expect(again.getAttribute('aria-pressed')).toBe('false')
    expect(fuoco()).toBe(again)
  })

  it('le frecce su e giù passano allo stesso pulsante della riga vicina', async () => {
    const { user } = setup()
    const run = await screen.findByRole('button', { name: 'Esegui ora Riepilogo mattino' })
    run.focus()
    await user.keyboard('{ArrowDown}')
    expect(fuoco()).toBe(screen.getByRole('button', { name: 'Esegui ora Smista fatture' }))
    await user.keyboard('{ArrowUp}')
    expect(fuoco()).toBe(run)
  })

  it('Esegui ora annuncia la partenza', async () => {
    const { user, state } = setup()
    await user.click(await screen.findByRole('button', { name: 'Esegui ora Riepilogo mattino' }))
    await waitFor(() => expect(polite()).toBe('Riepilogo mattino partita. La segui nella Cronologia.'))
    expect(state.calls.some((c) => c.name === 'runNow' && c.args[0] === 'a1')).toBe(true)
  })

  it('Elimina chiede conferma; dopo, il fuoco va al primo pulsante della riga vicina', async () => {
    const { user, state } = setup()
    await user.click(await screen.findByRole('button', { name: 'Elimina… Riepilogo mattino' }))
    const dialog = screen.getByRole('dialog', { name: 'Eliminare Riepilogo mattino?' })
    expect(within(dialog).getByText('L’automazione non partirà più. La cronologia delle sue esecuzioni resta.')).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Elimina' }))
    await waitFor(() => expect(polite()).toBe('Riepilogo mattino eliminata.'))
    expect(state.calls.some((c) => c.name === 'remove' && c.args[0] === 'a1')).toBe(true)
    await waitFor(() => expect(fuoco()).toBe(screen.getByRole('button', { name: 'Attiva Smista fatture' })))
  })

  it('Annulla nell’eliminazione non cambia niente e il fuoco torna sul pulsante', async () => {
    const { user, state } = setup()
    const remove = await screen.findByRole('button', { name: 'Elimina… Riepilogo mattino' })
    await user.click(remove)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(state.calls.some((c) => c.name === 'remove')).toBe(false)
    expect(fuoco()).toBe(remove)
  })

  it('senza automazioni dice che cosa fare', async () => {
    setup({ items: [] })
    expect(await screen.findByText(/Nessuna automazione\. Apri un progetto/)).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('Ferma tutto non chiede conferma e lo dice nella regione urgente; la barra propone di riprendere', async () => {
    const { user, state } = setup()
    await user.click(await screen.findByRole('button', { name: 'Ferma tutto' }))
    await waitFor(() => expect(urgent()).toBe('Fermate 2 esecuzioni. Automazioni in pausa: le riattivi dal pannello o dal menu dell’icona.'))
    expect(state.calls.some((c) => c.name === 'stopAll')).toBe(true)
    expect(await screen.findByRole('button', { name: 'Riprendi tutte' })).toBeTruthy()
    expect(screen.getByText('Automazioni in pausa: nessuna parte da sola finché non le riprendi.')).toBeTruthy()
  })

  it('Metti in pausa e Riprendi si danno il cambio, con l’annuncio', async () => {
    const { user, state } = setup()
    await user.click(await screen.findByRole('button', { name: 'Metti in pausa tutte' }))
    await waitFor(() => expect(polite()).toBe('Automazioni in pausa.'))
    const resume = await screen.findByRole('button', { name: 'Riprendi tutte' })
    expect(fuoco()).toBe(resume)
    await user.click(resume)
    await waitFor(() => expect(polite()).toBe('Automazioni riprese.'))
    expect(state.calls.filter((c) => c.name === 'pause').map((c) => c.args[0])).toEqual([true, false])
  })

  it('i comandi del menu arrivano anche al pannello', async () => {
    const { commands, state } = setup()
    await screen.findByRole('table')
    await act(async () => commands[0]('history'))
    expect(screen.getByRole('tab', { name: 'Cronologia' }).getAttribute('aria-selected')).toBe('true')
    await act(async () => commands[0]('stopAll'))
    await waitFor(() => expect(state.calls.some((c) => c.name === 'stopAll')).toBe(true))
  })

  it('un errore che arriva dal motore si dice una volta, in modo cortese', async () => {
    const { state } = setup()
    await screen.findByRole('table')
    state.items = state.items.map((i) => (i.id === 'a1' ? { ...i, state: 'error', stateDetail: 'trigger-failed' } : i))
    await act(async () => state.emit.changed?.())
    await waitFor(() => expect(polite()).toBe('Riepilogo mattino: Errore: l’innesco non funziona'))
    await act(async () => state.emit.changed?.())
    expect(screen.getByText('Errore: l’innesco non funziona')).toBeTruthy()
  })

  it('axe senza violazioni nella scheda Automazioni, in tutte e due le esperienze', async () => {
    for (const ui of ['visual', 'essential'] as const) {
      const { view } = setup({}, { settings: { ui } })
      await screen.findByRole('table')
      await noViolations()
      view.unmount()
    }
  })
})

describe('cronologia', () => {
  it('filtri come campi normali; ogni filtro chiede di nuovo e annuncia il numero', async () => {
    const { user, state } = setup({}, { target: { view: 'history' } })
    await screen.findByRole('table', { name: 'Esecuzioni, dalla più recente' })
    await waitFor(() => expect(polite()).toBe('2 esecuzioni.'))
    await user.selectOptions(screen.getByRole('combobox', { name: 'Esito' }), 'error')
    await waitFor(() => expect(state.calls.at(-1)?.args[0]).toMatchObject({ status: 'error' }))
    await user.selectOptions(screen.getByRole('combobox', { name: 'Automazione' }), 'manual')
    await waitFor(() => expect(state.calls.at(-1)?.args[0]).toMatchObject({ manual: true, status: 'error' }))
    await user.selectOptions(screen.getByRole('combobox', { name: 'Periodo' }), '7')
    await waitFor(() => expect(state.calls.at(-1)?.args[0]).toMatchObject({ from: NOW - 7 * 86_400_000 }))
    expect(screen.getByRole('searchbox', { name: 'Cerca nel nome' })).toBeTruthy()
  })

  it('la tabella ha le colonne della specifica e le righe dicono l’esito a parole', async () => {
    setup({}, { target: { view: 'history' } })
    const table = await screen.findByRole('table', { name: 'Esecuzioni, dalla più recente' })
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Quando', 'Automazione', 'Innesco', 'Esito', 'Durata', 'Spesa', 'Dettagli'])
    const rows = within(table).getAllByRole('row').slice(1)
    expect(within(rows[0]).getByText('Riuscita')).toBeTruthy()
    expect(within(rows[0]).getByText('12 s')).toBeTruthy()
    expect(within(rows[0]).getByText('ore 8:30')).toBeTruthy()
    expect(within(rows[1]).getByText('Non riuscita: limite di spesa del giorno raggiunto')).toBeTruthy()
  })

  it('"Mostra altre 50" aggiunge righe senza spostare il fuoco', async () => {
    const { user, state } = setup({ answers: { queryHistory: { rows: [historyRow()], next: 'c1' } } }, { target: { view: 'history' } })
    const more = await screen.findByRole('button', { name: 'Mostra altre 50' })
    state.answers.queryHistory = { rows: [historyRow({ id: 'r3' })], next: null }
    await user.click(more)
    await waitFor(() => expect(polite()).toBe('Altre 1 esecuzioni.'))
    expect(state.calls.at(-1)?.args[1]).toBe('c1')
    expect(screen.getAllByRole('row')).toHaveLength(3)
  })

  it('il dettaglio sostituisce la tabella, con il fuoco sul titolo; Torna riporta il fuoco su Dettagli', async () => {
    const { user, state } = setup(
      {
        details: {
          r1: {
            ok: true,
            run: { ...historyRow(), trigger_json: JSON.stringify({ kind: 'schedule', fields: { quando: 'oggi alle 8:30' } }) },
            events: [
              { seq: 1, at: 1, type: 'module-start', moduleId: 'scrivi' },
              { seq: 2, at: 2, type: 'module-end', moduleId: 'scrivi', output: 'Fatto' },
              { seq: 3, at: 3, type: 'done', outputs: { risposta: 'Tre note lette.' } },
            ],
          },
        },
      },
      { target: { view: 'history' } },
    )
    const details = await screen.findAllByRole('button', { name: /^Dettagli/ })
    await user.click(details[0])
    const title = await screen.findByRole('heading', { level: 2, name: /^Riepilogo mattino, / })
    await waitFor(() => expect(fuoco()).toBe(title))
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.getByText('Riuscita')).toBeTruthy()
    expect(screen.getByText('quando: oggi alle 8:30')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Registro' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Esegui di nuovo' }))
    await waitFor(() => expect(polite()).toBe('Esecuzione ripartita con gli stessi dati. La trovi in cima alla cronologia.'))
    expect(state.calls.some((c) => c.name === 'rerun' && c.args[0] === 'r1')).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Torna alla cronologia' }))
    await waitFor(() => expect(fuoco()?.textContent).toMatch(/^Dettagli/))
  })

  it('un’esecuzione che non si legge più lo dice', async () => {
    const { user } = setup({}, { target: { view: 'history' } })
    await user.click((await screen.findAllByRole('button', { name: /^Dettagli/ }))[0])
    await waitFor(() => expect(polite()).toBe('Questa esecuzione non si legge più: forse la cronologia è stata pulita.'))
  })

  it('"Cronologia" di un’automazione apre la scheda filtrata', async () => {
    const { user, state } = setup()
    await user.click(await screen.findByRole('button', { name: 'Cronologia Smista fatture' }))
    expect(screen.getByRole('tab', { name: 'Cronologia' }).getAttribute('aria-selected')).toBe('true')
    await waitFor(() => expect(state.calls.filter((c) => c.name === 'queryHistory').at(-1)?.args[0]).toMatchObject({ automationId: 'a2' }))
    expect((screen.getByRole('combobox', { name: 'Automazione' }) as HTMLSelectElement).value).toBe('a2')
  })

  it('axe senza violazioni nella cronologia e nel dettaglio', async () => {
    const { user } = setup(
      { details: { r1: { ok: true, run: historyRow(), events: [] } } },
      { target: { view: 'history' }, settings: { ui: 'essential' } },
    )
    await screen.findByRole('table')
    await noViolations()
    await user.click((await screen.findAllByRole('button', { name: /^Dettagli/ }))[0])
    await screen.findByRole('button', { name: 'Torna alla cronologia' })
    await noViolations()
  })
})

describe('coda delle approvazioni', () => {
  const review = {
    id: 'p1',
    runId: 'r1',
    automationId: 'a1',
    site: 'controllo',
    kind: 'review' as const,
    question: { moduleId: 'controllo', request: { message: 'Controlla il riepilogo', text: 'Testo intero del riepilogo.', allowEdit: true, notify: true } },
    createdAt: NOW - 3_600_000,
    expiresAt: NOW + 71 * 3_600_000,
  }
  const unknown = {
    id: 'p2',
    runId: 'r2',
    automationId: 'a2',
    site: 'agente/1',
    kind: 'unknown-effect' as const,
    question: { moduleId: 'agente', tool: 'write_file', server: null, args: { path: 'a.md' } },
    createdAt: NOW - 60_000,
    expiresAt: null,
  }
  const confirm = { id: 'c1', runId: 'r3', automationId: 'a1', kind: 'write', module: 'Agente', target: 'riepilogo.md', at: NOW - 120_000 }

  it('il numero è nel nome della scheda; aperta dall’icona, il fuoco va sulla prima voce', async () => {
    setup({ pending: [review], confirms: [confirm] }, { target: { view: 'pending' } })
    expect(await screen.findByRole('tab', { name: 'Approvazioni (2)' })).toBeTruthy()
    const table = await screen.findByRole('table', { name: '2 approvazioni in attesa' })
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Automazione', 'Che cosa chiede', 'Da quando', 'Scade', 'Rispondi'])
    await waitFor(() => expect(fuoco()?.textContent).toMatch(/^Rispondi/))
    expect(within(table).getByRole('rowheader', { name: 'Approvare il testo di controllo' })).toBeTruthy()
    expect(within(table).getByRole('rowheader', { name: 'Scrivere il file riepilogo.md' })).toBeTruthy()
  })

  it('un’Approvazione umana si legge intera e si corregge; "Approvato" può essere rifiutato dal sistema', async () => {
    const { user, state } = setup({ pending: [review], answers: { answerPending: { ok: false, code: 'refused' } } }, { target: { view: 'pending' } })
    await user.click(await screen.findByRole('button', { name: /^Rispondi.*controllo/ }))
    const dialog = screen.getByRole('dialog', { name: /controllo/ })
    const text = within(dialog).getByRole('textbox') as HTMLTextAreaElement
    expect(text.value).toBe('Testo intero del riepilogo.')
    await user.clear(text)
    await user.type(text, 'Corretto.')
    await user.click(within(dialog).getByRole('button', { name: 'Approva' }))
    await waitFor(() => expect(polite()).toBe('Verdetto non dato: non hai confermato nella finestra di sistema. La domanda resta in coda.'))
    expect(state.calls.find((c) => c.name === 'answerPending')?.args).toEqual(['p1', { approved: true, text: 'Corretto.' }])
    expect(screen.getByRole('button', { name: /^Rispondi.*controllo/ })).toBeTruthy()
  })

  it('una conferma di sicurezza apre la finestra di sistema dal principale', async () => {
    const { user, state } = setup({ confirms: [confirm] }, { target: { view: 'pending' } })
    await user.click(await screen.findByRole('button', { name: /^Rispondi.*riepilogo\.md/ }))
    await waitFor(() => expect(state.calls.some((c) => c.name === 'askConfirm' && c.args[0] === 'c1')).toBe(true))
    await waitFor(() => expect(polite()).toBe('Consentito. Nessuna approvazione in attesa.'))
    await waitFor(() => expect(fuoco()).toBe(screen.getByRole('heading', { level: 2, name: 'Nessuna approvazione in attesa' })))
  })

  it('un effetto dall’esito sconosciuto offre Rifalla, Considerala fatta e Ferma; dopo, il fuoco va alla voce seguente', async () => {
    const { user, state } = setup({ pending: [unknown, review] }, { target: { view: 'pending' } })
    await user.click(await screen.findByRole('button', { name: /^Rispondi.*write_file/ }))
    const dialog = screen.getByRole('dialog', { name: 'Non so se è stata fatta' })
    expect(within(dialog).getByText('Arnia si è fermata mentre agente stava usando write_file. Non sa se l’azione è avvenuta.')).toBeTruthy()
    expect(within(dialog).getAllByRole('button').map((b) => b.textContent)).toEqual(['Rifalla', 'Considerala fatta', 'Ferma l’esecuzione'])
    await user.click(within(dialog).getByRole('button', { name: 'Considerala fatta' }))
    await waitFor(() => expect(state.calls.find((c) => c.name === 'answerPending')?.args).toEqual(['p2', 'done']))
    await waitFor(() => expect(fuoco()?.textContent).toMatch(/^Rispondi.*controllo/))
  })

  it('una domanda all’Ingresso si risponde con il campo di testo', async () => {
    const input = { ...review, id: 'p3', kind: 'input' as const, question: { moduleId: 'domanda', question: 'Quale cartella?' } }
    const { user, state } = setup({ pending: [input] }, { target: { view: 'pending' } })
    await user.click(await screen.findByRole('button', { name: /^Rispondi.*domanda/ }))
    await user.type(screen.getByRole('textbox', { name: 'Quale cartella?' }), 'Note{Enter}')
    await waitFor(() => expect(state.calls.find((c) => c.name === 'answerPending')?.args).toEqual(['p3', 'Note']))
  })

  it('con nome e tipo del modulo la finestra ha la sua intestazione, come nell’editor', async () => {
    const named = { ...review, question: { ...review.question, name: 'Controllo', type: 'approval' } }
    const { user } = setup({ pending: [named] }, { target: { view: 'pending' } })
    await user.click(await screen.findByRole('button', { name: /^Rispondi.*controllo/i }))
    expect(screen.getByRole('dialog', { name: 'Controlla il riepilogo', description: 'Da Controllo, Approvazione umana.' })).toBeTruthy()
  })

  it('un’approvazione da un progetto incluso è del modulo interno, "in" quello esterno', async () => {
    const inner = {
      ...review,
      question: { moduleId: 'esperto', name: 'Esperto', type: 'subagent', request: { ...review.question.request, via: 'Controllo', viaType: 'approval' } },
    }
    const { user } = setup({ pending: [inner] }, { target: { view: 'pending' } })
    await user.click(await screen.findByRole('button', { name: /^Rispondi/ }))
    expect(screen.getByRole('dialog', { description: 'Da Controllo, Approvazione umana, in Esperto.' })).toBeTruthy()
  })

  it('Passo per passo dice il nome e il tipo del modulo, non il suo identificativo', async () => {
    const step = { ...review, id: 'p5', kind: 'step' as const, question: { moduleId: 'modello', name: 'Scrittore', type: 'model', received: ['Ciao'] } }
    const { user } = setup({ pending: [step] }, { target: { view: 'pending' } })
    await user.click(await screen.findByRole('button', { name: /^Rispondi/ }))
    const dialog = screen.getByRole('dialog', { name: 'Passo per passo: Scrittore' })
    expect(dialog.textContent).toContain('Sta per partire Scrittore, Modello.')
    expect(dialog.textContent).not.toContain('modello,')
  })

  it('una domanda con nome e tipo ha la domanda come titolo e "La tua risposta" come campo', async () => {
    const input = { ...review, id: 'p4', kind: 'input' as const, question: { moduleId: 'domanda', name: 'Domanda', type: 'input', question: 'Quale cartella?' } }
    const { user, state } = setup({ pending: [input] }, { target: { view: 'pending' } })
    await user.click(await screen.findByRole('button', { name: /^Rispondi/ }))
    const dialog = screen.getByRole('dialog', { name: 'Quale cartella?', description: 'Da Domanda, Parte.' })
    await user.type(within(dialog).getByRole('textbox', { name: 'La tua risposta' }), 'Note{Enter}')
    await waitFor(() => expect(state.calls.find((c) => c.name === 'answerPending')?.args).toEqual(['p4', 'Note']))
  })

  it('un’approvazione dentro un ciclo dice anche il giro, e un nome con “›” resta intero', async () => {
    const inner = {
      ...review,
      question: {
        moduleId: 'ciclo',
        name: 'Per ogni frutto',
        type: 'loop',
        request: { ...review.question.request, via: '3 › Prima › poi', viaName: 'Prima › poi', viaPath: '3', viaType: 'approval' },
      },
    }
    const { user } = setup({ pending: [inner] }, { target: { view: 'pending' } })
    await user.click(await screen.findByRole('button', { name: /^Rispondi/ }))
    expect(screen.getByRole('dialog', { description: 'Da Prima › poi, Approvazione umana, in Per ogni frutto › 3.' })).toBeTruthy()
  })

  it('senza domande dice che non c’è niente, e axe è contento', async () => {
    setup({}, { target: { view: 'pending' } })
    expect(await screen.findByRole('heading', { name: 'Nessuna approvazione in attesa' })).toBeTruthy()
    await noViolations()
  })

  it('un nuovo conteggio dal principale rilegge la coda senza annunci', async () => {
    const { state } = setup({}, { target: { view: 'pending' } })
    await screen.findByRole('heading', { name: 'Nessuna approvazione in attesa' })
    state.pending = [review]
    await act(async () => state.emit.count?.(1))
    expect(await screen.findByRole('tab', { name: 'Approvazioni (1)' })).toBeTruthy()
  })

  it('in inglese', async () => {
    setup({ pending: [review] }, { target: { view: 'pending' }, lang: 'en' })
    expect(await screen.findByRole('tab', { name: 'Approvals (1)' })).toBeTruthy()
    expect(document.title).toBe('Arnia: Automations')
    expect(screen.getByRole('rowheader', { name: 'Approve the text of controllo' })).toBeTruthy()
  })
})

describe('obiettivo da fuori', () => {
  it('l’icona o una notifica portano il pannello già aperto alla voce giusta', async () => {
    const { state } = setup({ pending: [] })
    await screen.findByRole('table')
    await act(async () => state.emit.target?.({ view: 'history', automationId: 'a1' }))
    expect(screen.getByRole('tab', { name: 'Cronologia' }).getAttribute('aria-selected')).toBe('true')
    await waitFor(() => expect(state.calls.filter((c) => c.name === 'queryHistory').at(-1)?.args[0]).toMatchObject({ automationId: 'a1' }))
  })

  it('con un’esecuzione indicata apre direttamente il suo dettaglio', async () => {
    const { state } = setup({ details: { r1: { ok: true, run: historyRow(), events: [] } } }, { target: { view: 'history', runId: 'r1' } })
    expect(await screen.findByRole('button', { name: 'Torna alla cronologia' })).toBeTruthy()
    expect(state.calls.some((c) => c.name === 'getRun' && c.args[0] === 'r1')).toBe(true)
  })
})

void automation
