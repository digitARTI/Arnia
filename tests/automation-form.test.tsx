// Il modulo di un'automazione (docs/tappa-3.md, 7.1): etichette vere, errori legati ai campi, fuoco sul primo
// errore, riepilogo in una frase, conferma di sistema per salvare, axe senza violazioni.
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { AutomationForm, parseCap, type FormMode } from '../src/renderer/src/automations/AutomationForm'
import { translator } from '../src/renderer/src/i18n'
import { emptyProject } from '../src/renderer/src/util'
import type { Project } from '../src/shared/project'
import { DEFAULT_SETTINGS } from '../src/shared/settings'
import { templates } from '../src/shared/templates'
import { automation, fakeAutomations, NOW, type FakeState } from './fixtures/automazioni-finte'
import { fuoco, perSelettore } from './fixtures/pagina'

/** Un progetto che può spendere (servizio sconosciuto), ha un effetto e si ferma a chiedere: ogni scelta serve. */
const project = (): Project => ({
  ...emptyProject('Riepilogo'),
  modules: [
    { id: 'domanda', type: 'input', name: 'Domanda', config: {} },
    { id: 'modello', type: 'model', name: 'Modello', config: { profile: 'remoto', model: 'm' } },
    { id: 'salva', type: 'saveFile', name: 'Salva', config: { folder: '/x', fileName: 'a.txt' } },
    { id: 'controllo', type: 'approval', name: 'Controllo', config: { message: 'Va bene?' } },
  ],
})
/** Un progetto che resta sul computer e non agisce fuori da Arnia. */
const quiet = (): Project => ({
  ...emptyProject('Tranquillo'),
  modules: [
    { id: 'domanda', type: 'input', name: 'Domanda', config: {} },
    { id: 'modello', type: 'model', name: 'Modello', config: { profile: 'ollama', model: 'm' } },
  ],
})
const localProfile = (id: string) => (id === 'ollama' ? true : undefined)

function setup(
  mode: FormMode = { kind: 'new', project: project(), sourcePath: '/p/riepilogo.arnia' },
  init: Partial<FakeState> = {},
  firstActive = false,
  more: { localProfile?: (id: string) => boolean | undefined } = {},
) {
  const { services, state } = fakeAutomations(init)
  const announced: string[] = []
  const done: string[] = []
  let closed = 0
  const user = userEvent.setup()
  render(
    <AutomationForm
      t={translator('it')}
      lang="it"
      now={() => NOW}
      timeZone="Europe/Rome"
      automations={services}
      mode={mode}
      notifyDefaults={DEFAULT_SETTINGS.notify}
      firstActive={firstActive}
      readProject={async () => ({ project: project(), path: '/p/riepilogo.arnia' })}
      {...more}
      announce={(text) => announced.push(text)}
      onDone={(id) => done.push(id)}
      onClose={() => closed++}
    />,
  )
  return { state, user, announced, done, closed: () => closed }
}

const callsOf = (state: FakeState, name: string) => state.calls.filter((c) => c.name === name)

describe('modulo di un’automazione da un template (3.15)', () => {
  it('parte con l’innesco e gli Ingressi del template, e chiede prima di ogni azione', async () => {
    const template = templates('it').find((x) => x.id === 'riepilogo-giornaliero')!
    setup({ kind: 'new', project: template.project, sourcePath: null, preset: template.automation })
    const save = screen.getByRole('button', { name: 'Salva e attiva' })
    const summary = perSelettore(`#${CSS.escape(save.getAttribute('aria-describedby')!)}`)?.textContent
    expect(summary).toContain('ogni giorno feriale alle 8:30')
    expect(summary).toContain('Chiede prima di ogni azione con effetti esterni.')
    expect((screen.getByRole('combobox', { name: 'Giorno' }) as HTMLSelectElement).value).toBe('giorno')
  })

  it('il template su cartella parte dall’innesco su cartella, con la cartella da scegliere', () => {
    const template = templates('it').find((x) => x.id === 'smistamento-cartella')!
    setup({ kind: 'new', project: template.project, sourcePath: null, preset: template.automation })
    expect((screen.getByRole('radio', { name: 'Su file o cartella' }) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByRole('combobox', { name: 'File' }) as HTMLSelectElement).value).toBe('percorso')
    expect((screen.getByRole('combobox', { name: 'Contenuto' }) as HTMLSelectElement).value).toBe('testo')
  })
})

describe('modulo di un’automazione', () => {
  it('si apre sul nome, con il nome del progetto proposto', () => {
    setup()
    const name = screen.getByRole('textbox', { name: 'Nome' }) as HTMLInputElement
    expect(fuoco()).toBe(name)
    expect(name.value).toBe('Riepilogo')
    expect(screen.getByRole('dialog', { name: 'Nuova automazione da Riepilogo' })).toBeTruthy()
  })

  it('riepiloga in una frase e la lega al pulsante che salva', () => {
    setup()
    const save = screen.getByRole('button', { name: 'Salva e attiva' })
    expect(save.getAttribute('aria-describedby')).toBeTruthy()
    const summary = perSelettore(`#${CSS.escape(save.getAttribute('aria-describedby')!)}`)?.textContent
    expect(summary).toContain('Riepilogo esegue Riepilogo ogni giorno alle 8:30')
    expect(summary).toContain('si mette in fila')
    expect(summary).toContain('Nessun limite di spesa.')
  })

  it('un nome vuoto: errore legato al campo e fuoco lì', async () => {
    const { user, state } = setup()
    const name = screen.getByRole('textbox', { name: 'Nome' })
    await user.clear(name)
    await user.click(screen.getByRole('button', { name: 'Salva e attiva' }))
    expect(name.getAttribute('aria-invalid')).toBe('true')
    expect(fuoco()).toBe(name)
    expect(screen.getByRole('textbox', { name: 'Nome', description: /Nome è obbligatorio/ })).toBeTruthy()
    expect(state.calls).toEqual([])
  })

  it('un limite di spesa che non si legge: errore, e virgola e punto vanno bene', async () => {
    expect(parseCap('0,50')).toBe(0.5)
    expect(parseCap(' 2.5 $')).toBe(2.5)
    expect(parseCap('')).toBeNull()
    expect(parseCap('tanto')).toBe('invalid')
    const { user } = setup()
    await user.click(screen.getByRole('tab', { name: 'Come gira' }))
    const day = screen.getByRole('textbox', { name: 'Al giorno' })
    await user.type(day, 'tanto')
    await user.click(screen.getByRole('button', { name: 'Salva e attiva' }))
    expect(fuoco()).toBe(day)
    expect(day.getAttribute('aria-invalid')).toBe('true')
  })

  it('una nuova: una sola attivazione con la copia del progetto e le scelte; il principale la accende', async () => {
    const { user, state, announced, done } = setup()
    await user.click(screen.getByRole('tab', { name: 'Come gira' }))
    await user.type(screen.getByRole('textbox', { name: 'Al giorno' }), '0,50')
    await user.click(screen.getByRole('radio', { name: 'Saltala' }))
    await user.click(screen.getByRole('tab', { name: 'Quando parte' }))
    await user.selectOptions(screen.getByRole('combobox', { name: 'Domanda' }), 'quando')
    await user.click(screen.getByRole('button', { name: 'Salva e attiva' }))
    await waitFor(() => expect(done).toHaveLength(1))
    const [activate] = callsOf(state, 'activate')
    const request = activate.args[0] as { id: string; project: { name: string }; options: Record<string, unknown> }
    expect(request).toMatchObject({ id: done[0], name: 'Riepilogo', trigger: { kind: 'schedule', config: { repeat: 'daily', times: ['08:30'] } } })
    expect(request.project.name).toBe('Riepilogo')
    expect(request.options).toMatchObject({ concurrency: 'skip', maxParallel: 1, dayCapUsd: 0.5, monthCapUsd: null, inputs: { domanda: 'quando' }, sourcePath: '/p/riepilogo.arnia', pendingHours: 72 })
    expect(callsOf(state, 'saveOptions')).toEqual([])
    expect(callsOf(state, 'setEnabled')).toEqual([])
    expect(callsOf(state, 'setEffects')).toEqual([])
    expect(announced).toContain('Arnia chiede conferma con una finestra di sistema.')
    expect(announced.at(-1)).toBe('Riepilogo attiva.')
  })

  it('rifiutata nella finestra di sistema: il modulo resta aperto e lo dice', async () => {
    const { user, state, announced, done } = setup(undefined, { answers: { activate: { ok: false, code: 'refused' } } })
    await user.click(screen.getByRole('button', { name: 'Salva e attiva' }))
    await waitFor(() => expect(announced.at(-1)).toMatch(/non l’hai consentita/))
    expect(done).toEqual([])
    expect(callsOf(state, 'saveOptions')).toEqual([])
    expect(fuoco()).toBe(screen.getByRole('button', { name: 'Salva e attiva' }))
  })

  it('mentre salva il pulsante tiene il fuoco e una seconda pressione non fa niente', async () => {
    let release: (value: unknown) => void = () => {}
    const { user, state, announced } = setup(undefined, { answers: { activate: new Promise((resolve) => (release = resolve)) } })
    const save = screen.getByRole('button', { name: 'Salva e attiva' })
    await user.click(save)
    await waitFor(() => expect(callsOf(state, 'activate')).toHaveLength(1))
    // Disattivato davvero, il pulsante perderebbe il fuoco: è solo segnato come occupato.
    expect(save.hasAttribute('disabled')).toBe(false)
    expect(save.getAttribute('aria-disabled')).toBe('true')
    expect(fuoco()).toBe(save)
    await user.keyboard('{Enter}')
    expect(callsOf(state, 'activate')).toHaveLength(1)
    release({ ok: false, code: 'refused' })
    await waitFor(() => expect(announced.at(-1)).toMatch(/non l’hai consentita/))
    expect(fuoco()).toBe(save)
    expect(save.getAttribute('aria-disabled')).toBe(null)
  })

  it('la prima automazione propone l’avvio all’accesso', async () => {
    const { user, announced } = setup(undefined, {}, true)
    await user.click(screen.getByRole('button', { name: 'Salva e attiva' }))
    await waitFor(() => expect(announced.at(-1)).toMatch(/parta all’accesso/))
  })

  it('spegnere le domande sugli effetti chiede conferma; se non c’è, lo dice', async () => {
    const { user, state, announced } = setup(undefined, { answers: { setEffects: { ok: false, code: 'refused' } } })
    await user.click(screen.getByRole('tab', { name: 'Come gira' }))
    await user.click(screen.getByRole('checkbox', { name: 'Chiedi prima di ogni azione con effetti esterni' }))
    await user.click(screen.getByRole('button', { name: 'Salva e attiva' }))
    await waitFor(() => expect(announced.at(-1)).toMatch(/restano accese/))
    expect(callsOf(state, 'setEffects')[0].args.slice(1)).toEqual([false])
  })

  it('in modifica: copia congelata; cambiare solo le opzioni non chiede di nuovo la conferma', async () => {
    const item = automation({ id: 'a1', name: 'Riepilogo mattino', projectName: 'Riepilogo', enabled: false })
    const { user, state, done, announced } = setup({ kind: 'edit', item })
    expect(screen.getByRole('dialog', { name: 'Modifica Riepilogo mattino' })).toBeTruthy()
    expect(screen.getByText(/copia congelata: cambiare il file non la cambia/)).toBeTruthy()
    await user.click(screen.getByRole('tab', { name: 'Avvisi' }))
    await user.click(screen.getByRole('checkbox', { name: 'Quando riesce' }))
    await user.click(screen.getByRole('button', { name: 'Salva' }))
    await waitFor(() => expect(done).toEqual(['a1']))
    expect(callsOf(state, 'activate')).toEqual([])
    expect(callsOf(state, 'setEnabled')).toEqual([])
    expect((callsOf(state, 'saveOptions')[0].args[0] as { notify: { success: boolean } }).notify.success).toBe(true)
    expect(announced.at(-1)).toBe('Riepilogo mattino salvata.')
  })

  it('in modifica con "Aggiorna": rilegge il progetto e chiede la conferma, poi la lascia com’era', async () => {
    const item = automation({ id: 'a1', name: 'Riepilogo mattino', enabled: false })
    const { user, state, done } = setup({ kind: 'edit', item })
    await user.click(screen.getByRole('checkbox', { name: 'Aggiorna alla versione attuale del progetto' }))
    await user.click(screen.getByRole('button', { name: 'Salva' }))
    await waitFor(() => expect(done).toEqual(['a1']))
    expect((callsOf(state, 'activate')[0].args[0] as { project: { name: string } }).project.name).toBe('Riepilogo')
    // L'attivazione la accende: era spenta, e spenta resta.
    expect(callsOf(state, 'setEnabled')[0].args).toEqual(['a1', false])
  })

  it('in modifica, se il principale non sa ancora salvare solo le scelte, le manda con un’attivazione che tiene la copia', async () => {
    const item = automation({ id: 'a1', name: 'Riepilogo mattino', enabled: true })
    const { user, state, done } = setup({ kind: 'edit', item }, { answers: { saveOptions: { ok: false, code: 'unavailable' } } })
    await user.click(screen.getByRole('tab', { name: 'Come gira' }))
    await user.click(screen.getByRole('radio', { name: 'Saltala' }))
    await user.click(screen.getByRole('button', { name: 'Salva' }))
    await waitFor(() => expect(done).toEqual(['a1']))
    const request = callsOf(state, 'activate')[0].args[0] as { project: unknown; options: { concurrency: string } }
    expect(request.project).toBeNull()
    expect(request.options.concurrency).toBe('skip')
    expect(callsOf(state, 'setEnabled')).toEqual([])
  })

  it('Annulla chiude', async () => {
    const { user, closed } = setup()
    await user.click(screen.getByRole('button', { name: 'Annulla' }))
    expect(closed()).toBe(1)
  })

  it('axe: nessuna violazione', async () => {
    setup()
    const results = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } })
    expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([])
  })
})

describe('il modulo dell’automazione a schede', () => {
  const tabs = () => screen.getAllByRole('tab').map((t) => t.textContent)
  const tab = async (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(screen.getByRole('tab', { name: new RegExp(`^${name}`) }))

  it('tre schede; nome, progetto, riepilogo e pulsanti sempre a vista', async () => {
    const { user } = setup()
    expect(tabs()).toEqual(['Quando parte', 'Come gira', 'Avvisi'])
    expect(screen.getByRole('tab', { name: 'Quando parte' }).getAttribute('aria-selected')).toBe('true')
    await tab(user, 'Avvisi')
    expect(screen.getByRole('textbox', { name: 'Nome' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Salva e attiva' })).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: 'Quando riesce' })).toBeTruthy()
  })

  it('un progetto solo sul computer non mostra i limiti di spesa, e dice perché', async () => {
    const { user } = setup({ kind: 'new', project: quiet(), sourcePath: null }, {}, false, { localProfile })
    await tab(user, 'Come gira')
    expect(screen.queryByRole('textbox', { name: 'Al giorno' })).toBeNull()
    expect(screen.getByText('Questo progetto non usa modelli in rete: non spende.')).toBeTruthy()
    const save = screen.getByRole('button', { name: 'Salva e attiva' })
    const summary = perSelettore(`#${CSS.escape(save.getAttribute('aria-describedby')!)}`)?.textContent ?? ''
    expect(summary).toContain('Non spende.')
    expect(summary).not.toContain('limite di spesa')
  })

  it('senza effetti né approvazioni: niente domanda sugli effetti, né ore di attesa, né avviso di approvazione', async () => {
    const { user } = setup({ kind: 'new', project: quiet(), sourcePath: null }, {}, false, { localProfile })
    await tab(user, 'Come gira')
    expect(screen.queryByRole('checkbox', { name: 'Chiedi prima di ogni azione con effetti esterni' })).toBeNull()
    await tab(user, 'Avvisi')
    expect(screen.queryByRole('checkbox', { name: 'Quando chiede un’approvazione' })).toBeNull()
    expect(screen.queryByRole('textbox', { name: /Se nessuno risponde/ })).toBeNull()
    expect(screen.getByRole('checkbox', { name: 'Quando riesce' })).toBeTruthy()
  })

  it('un progetto che chiede per i siti web: ore di attesa e avviso restano, anche senza effetti', async () => {
    const web = (): Project => ({
      ...quiet(),
      modules: [{ id: 'agente', type: 'agent', name: 'Agente', config: { profile: 'ollama', model: 'm', web: true } }],
    })
    const { user } = setup({ kind: 'new', project: web(), sourcePath: null }, {}, false, { localProfile })
    await tab(user, 'Avvisi')
    expect(screen.getByRole('textbox', { name: /Se nessuno risponde/ })).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: 'Quando chiede un’approvazione' })).toBeTruthy()
  })

  it('in modifica decide la copia congelata; con "Aggiorna" si vede tutto', async () => {
    const item = automation({ id: 'a1', needs: { effects: false, review: false, spends: false, asks: false } })
    const { user } = setup({ kind: 'edit', item })
    await tab(user, 'Come gira')
    expect(screen.queryByRole('textbox', { name: 'Al giorno' })).toBeNull()
    await user.click(screen.getByRole('checkbox', { name: 'Aggiorna alla versione attuale del progetto' }))
    expect(screen.getByRole('textbox', { name: 'Al giorno' })).toBeTruthy()
  })

  it('le scelte che compaiono o spariscono in altre schede si dicono; un errore su un campo nascosto non resta sulla scheda', async () => {
    const item = automation({ id: 'a1', needs: { effects: false, review: false, spends: false, asks: false } })
    const { user, announced } = setup({ kind: 'edit', item })
    await user.click(screen.getByRole('checkbox', { name: 'Aggiorna alla versione attuale del progetto' }))
    await waitFor(() => expect(announced.at(-1)).toMatch(/^Compaiono: .*Al giorno/))
    await tab(user, 'Avvisi')
    const hours = screen.getByRole('textbox', { name: /Se nessuno risponde/ })
    await user.clear(hours)
    await user.type(hours, '0')
    await user.click(screen.getByRole('button', { name: 'Salva' }))
    expect(screen.getByRole('tab', { name: 'Avvisi, 1 problema' })).toBeTruthy()
    await tab(user, 'Quando parte')
    await user.click(screen.getByRole('checkbox', { name: 'Aggiorna alla versione attuale del progetto' }))
    await waitFor(() => expect(announced.at(-1)).toMatch(/^Non servono più: .*Al giorno/))
    expect(screen.getByRole('tab', { name: 'Avvisi' })).toBeTruthy()
  })

  it('un limite nascosto si salva com’era', async () => {
    const item = automation({ id: 'a1', dayCapUsd: 2, needs: { effects: false, review: false, spends: false, asks: false } })
    const { user, state, done } = setup({ kind: 'edit', item })
    await tab(user, 'Avvisi')
    await user.click(screen.getByRole('checkbox', { name: 'Quando riesce' }))
    await user.click(screen.getByRole('button', { name: 'Salva' }))
    await waitFor(() => expect(done).toEqual(['a1']))
    expect((callsOf(state, 'saveOptions')[0].args[0] as { dayCapUsd: number | null }).dayCapUsd).toBe(2)
  })

  it('un errore in un’altra scheda: si apre quella, il fuoco va al campo, il nome della scheda lo dice', async () => {
    const { user } = setup()
    await tab(user, 'Come gira')
    await user.type(screen.getByRole('textbox', { name: 'Al giorno' }), 'tanto')
    await tab(user, 'Quando parte')
    await user.click(screen.getByRole('button', { name: 'Salva e attiva' }))
    expect(screen.getByRole('tab', { name: 'Come gira, 1 problema' }).getAttribute('aria-selected')).toBe('true')
    expect(fuoco()).toBe(screen.getByRole('textbox', { name: 'Al giorno' }))
  })

  it('errori in due schede: lo dice, una volta', async () => {
    const { user, announced } = setup()
    await tab(user, 'Come gira')
    await user.type(screen.getByRole('textbox', { name: 'Al giorno' }), 'tanto')
    await tab(user, 'Avvisi')
    const hours = screen.getByRole('textbox', { name: /Se nessuno risponde/ })
    await user.clear(hours)
    await user.type(hours, '0')
    await user.click(screen.getByRole('button', { name: 'Salva e attiva' }))
    expect(screen.getByRole('tab', { name: 'Come gira, 1 problema' }).getAttribute('aria-selected')).toBe('true')
    expect(announced).toContain('Da correggere anche in: Avvisi.')
  })
})
