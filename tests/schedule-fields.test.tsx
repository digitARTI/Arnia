// I campi dell'innesco "A orario" (docs/tappa-3.md, 5.1 e 7.1): etichette visibili, errori legati al campo,
// nessuna sintassi, la prossima esecuzione a parole, italiano e inglese, axe senza violazioni nelle due esperienze.
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { useState } from 'react'
import { MissedField, ScheduleFields } from '../src/renderer/src/automations/ScheduleFields'
import { translator } from '../src/renderer/src/i18n'
import type { Lang } from '../src/shared/modules'
import type { ScheduleRule } from '../src/shared/schedule'

// Venerdì 11 dicembre 2026, 20:00 a Roma.
const NOW = Date.parse('2026-12-11T19:00:00Z')

function Harness(props: { lang?: Lang; initial?: ScheduleRule | null; seen: unknown[] }) {
  const lang = props.lang ?? 'it'
  const [value, setValue] = useState<unknown>(props.initial ?? null)
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
      }}
    >
      <ScheduleFields
        value={value}
        onChange={(next) => {
          props.seen.push(next)
          setValue(next)
        }}
        t={translator(lang)}
        lang={lang}
        now={() => NOW}
        timeZone="Europe/Rome"
      />
      <button type="submit">Salva</button>
    </form>
  )
}

const last = (seen: unknown[]) => seen[seen.length - 1]
const summaryText = () => screen.getByRole('status').textContent
/** L'elemento con il fuoco, letto dal modulo della prova. */
let focused: EventTarget | null = null
const track = (e: FocusEvent) => {
  focused = e.target
}
beforeEach(() => document.addEventListener('focusin', track))
afterEach(() => document.removeEventListener('focusin', track))

const noViolations = async () => {
  const results = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } })
  expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([])
}

describe('campi dell’innesco a orario', () => {
  it('per un’automazione nuova propone ogni giorno alle 8:30 e dice la prossima esecuzione', () => {
    const seen: unknown[] = []
    render(<Harness seen={seen} />)
    expect(screen.getByRole('group', { name: 'Quando parte' })).toBeTruthy()
    expect((screen.getByRole('combobox', { name: 'Ripeti' }) as HTMLSelectElement).value).toBe('daily')
    expect((screen.getByRole('textbox', { name: 'Alle ore' }) as HTMLInputElement).value).toBe('8:30')
    expect(last(seen)).toEqual({ repeat: 'daily', times: ['08:30'] })
    expect(summaryText()).toBe('Ogni giorno alle 8:30. Prossima: sabato 12 dicembre alle 8:30.')
  })

  it('l’ora si scrive come viene, e il riepilogo si aggiorna quando il campo perde il fuoco', async () => {
    const user = userEvent.setup()
    const seen: unknown[] = []
    render(<Harness seen={seen} initial={{ repeat: 'weekdays', times: ['08:30'] }} />)
    const time = screen.getByRole('textbox', { name: 'Alle ore', description: 'Per esempio 8, 8:30 oppure 20.15.' })
    await user.clear(time)
    await user.type(time, '7.15')
    expect(last(seen)).toEqual({ repeat: 'weekdays', times: ['07:15'] })
    expect(summaryText()).toBe('Ogni giorno feriale alle 8:30. Prossima: lunedì 14 dicembre alle 8:30.')
    await user.tab()
    expect(summaryText()).toBe('Ogni giorno feriale alle 7:15. Prossima: lunedì 14 dicembre alle 7:15.')
  })

  it('un’ora che non si legge: errore legato al campo dopo l’uscita, e nessuna regola valida', async () => {
    const user = userEvent.setup()
    const seen: unknown[] = []
    render(<Harness seen={seen} />)
    const time = screen.getByRole('textbox', { name: 'Alle ore' })
    await user.clear(time)
    await user.type(time, '25')
    expect(last(seen)).toBeNull()
    expect(time.getAttribute('aria-invalid')).toBeNull()
    await user.tab()
    expect(time.getAttribute('aria-invalid')).toBe('true')
    expect(
      screen.getByRole('textbox', {
        name: 'Alle ore',
        description: 'Non riesco a leggere quest’ora. Scrivi ore e minuti, per esempio 8:30. Per esempio 8, 8:30 oppure 20.15.',
      }),
    ).toBe(time)
    expect(summaryText()).toBe('Completa i campi e ti dico quando parte.')
    await noViolations()
  })

  it('al salvataggio gli errori compaiono e il fuoco va al primo', async () => {
    const user = userEvent.setup()
    const seen: unknown[] = []
    render(<Harness seen={seen} />)
    const time = screen.getByRole('textbox', { name: 'Alle ore' })
    await user.clear(time)
    await user.keyboard('{Enter}')
    expect(focused).toBe(time)
    expect(time.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText('Manca l’ora. Scrivila, per esempio 8:30.')).toBeTruthy()
  })

  it('più ore: aggiungere sposta il fuoco sul campo nuovo, togliere lo riporta sul precedente', async () => {
    const user = userEvent.setup()
    const seen: unknown[] = []
    render(<Harness seen={seen} />)
    await user.click(screen.getByRole('button', { name: 'Aggiungi un’altra ora' }))
    const second = screen.getByRole('textbox', { name: 'Ora 2' })
    expect(focused).toBe(second)
    expect(screen.getByRole('textbox', { name: 'Ora 1' })).toBeTruthy()
    expect(last(seen)).toBeNull() // la seconda ora è ancora vuota
    await user.type(second, '18')
    expect(last(seen)).toEqual({ repeat: 'daily', times: ['08:30', '18:00'] })
    await user.click(screen.getByRole('button', { name: 'Togli l’ora 2' }))
    expect(focused).toBe(screen.getByRole('textbox', { name: 'Alle ore' }))
    expect(last(seen)).toEqual({ repeat: 'daily', times: ['08:30'] })
  })

  it('giorni scelti: caselle con il nome intero, almeno uno', async () => {
    const user = userEvent.setup()
    const seen: unknown[] = []
    render(<Harness seen={seen} />)
    await user.selectOptions(screen.getByRole('combobox', { name: 'Ripeti' }), 'Nei giorni che scegli')
    const days = screen.getByRole('group', { name: 'Nei giorni' })
    const boxes = within(days).getAllByRole('checkbox')
    expect(boxes).toEqual(['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato', 'Domenica'].map((name) => within(days).getByRole('checkbox', { name })))
    expect(last(seen)).toEqual({ repeat: 'days', days: [1, 2, 3, 4, 5], times: ['08:30'] })
    for (const name of ['Martedì', 'Mercoledì', 'Giovedì', 'Venerdì']) await user.click(within(days).getByRole('checkbox', { name }))
    expect(last(seen)).toEqual({ repeat: 'days', days: [1], times: ['08:30'] })
    await user.click(within(days).getByRole('checkbox', { name: 'Lunedì' }))
    expect(last(seen)).toBeNull()
    await user.tab()
    const monday = within(days).getByRole('checkbox', { name: 'Lunedì', description: 'Scegli almeno un giorno.' })
    expect(monday.getAttribute('aria-invalid')).toBe('true')
    await user.click(within(days).getByRole('checkbox', { name: 'Sabato' }))
    expect(last(seen)).toEqual({ repeat: 'days', days: [6], times: ['08:30'] })
    await noViolations()
  })

  it('ogni mese: giorno del mese da un elenco, anche l’ultimo', async () => {
    const user = userEvent.setup()
    const seen: unknown[] = []
    render(<Harness seen={seen} />)
    await user.selectOptions(screen.getByRole('combobox', { name: 'Ripeti' }), 'Ogni mese')
    const day = screen.getByRole('combobox', { name: 'Giorno del mese' })
    await user.selectOptions(day, 'L’ultimo giorno del mese')
    expect(last(seen)).toEqual({ repeat: 'monthly', day: 'last', time: '08:30' })
    await user.selectOptions(day, '31')
    await user.tab()
    expect(summaryText()).toBe('Ogni mese il giorno 31 alle 8:30, o l’ultimo giorno nei mesi più corti. Prossima: giovedì 31 dicembre alle 8:30.')
  })

  it('ogni tot ore e ogni tot minuti: scelte da un elenco, e l’avvertenza sull’ora legale', async () => {
    const user = userEvent.setup()
    const seen: unknown[] = []
    render(<Harness seen={seen} />)
    await user.selectOptions(screen.getByRole('combobox', { name: 'Ripeti' }), 'Ogni tot ore')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Ogni quante ore' }), 'Ogni 3 ore')
    const from = screen.getByRole('textbox', { name: 'A partire dalle' })
    await user.clear(from)
    await user.type(from, '9')
    expect(last(seen)).toEqual({ repeat: 'hours', every: 3, from: '09:00', anchor: Date.parse('2026-12-11T08:00:00Z') })
    await user.tab()
    expect(summaryText()).toBe(
      'Ogni 3 ore a partire dalle 9:00. Prossima: venerdì 11 dicembre alle 21:00. Conta le ore reali: con il cambio dell’ora legale l’orario si sposta di un’ora.',
    )
    await user.selectOptions(screen.getByRole('combobox', { name: 'Ripeti' }), 'Ogni tot minuti')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Ogni quanti minuti' }), 'Ogni 15 minuti')
    expect(last(seen)).toEqual({ repeat: 'minutes', every: 15, anchor: Date.parse('2026-12-10T23:00:00Z') })
  })

  it('riapre una regola salvata così com’è', () => {
    const seen: unknown[] = []
    render(<Harness seen={seen} initial={{ repeat: 'days', days: [0, 6], times: ['10:00', '18:30'] }} />)
    expect(screen.getByRole('textbox', { name: 'Ora 1' })).toHaveProperty('value', '10:00')
    expect(screen.getByRole('textbox', { name: 'Ora 2' })).toHaveProperty('value', '18:30')
    expect(screen.getByRole('checkbox', { name: 'Sabato' })).toHaveProperty('checked', true)
    expect(screen.getByRole('checkbox', { name: 'Lunedì' })).toHaveProperty('checked', false)
    expect(seen).toEqual([])
  })

  it('in inglese', () => {
    const seen: unknown[] = []
    render(<Harness seen={seen} lang="en" />)
    expect(screen.getByRole('group', { name: 'When it runs' })).toBeTruthy()
    expect(screen.getByRole('combobox', { name: 'Repeat' })).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'At' })).toBeTruthy()
    expect(summaryText()).toBe('Every day at 8:30. Next: Saturday 12 December at 8:30.')
  })

  for (const ui of ['visual', 'essential'] as const)
    it(`axe senza violazioni, esperienza ${ui}, con tutti i tipi di regola`, async () => {
      document.documentElement.dataset.ui = ui
      const user = userEvent.setup()
      render(<Harness seen={[]} />)
      for (const option of ['Ogni giorno', 'Nei giorni feriali, da lunedì a venerdì', 'Nei giorni che scegli', 'Ogni mese', 'Ogni tot ore', 'Ogni tot minuti']) {
        await user.selectOptions(screen.getByRole('combobox', { name: 'Ripeti' }), option)
        await noViolations()
      }
      delete document.documentElement.dataset.ui
    })
})

describe('esecuzioni saltate', () => {
  it('due scelte con il nome intero, "recupera una volta" di partenza', async () => {
    const user = userEvent.setup()
    const seen: string[] = []
    function Box() {
      const [value, setValue] = useState<'catch-up' | 'skip'>('catch-up')
      return (
        <MissedField
          value={value}
          onChange={(v) => {
            seen.push(v)
            setValue(v)
          }}
          t={translator('it')}
        />
      )
    }
    render(<Box />)
    const group = screen.getByRole('group', { name: 'Se il computer era spento o in sospensione' })
    expect(within(group).getByRole('radio', { name: 'Recupera una volta appena possibile' })).toHaveProperty('checked', true)
    await user.click(within(group).getByRole('radio', { name: 'Salta, e lo scrivo nella cronologia' }))
    expect(seen).toEqual(['skip'])
    await noViolations()
  })
})
