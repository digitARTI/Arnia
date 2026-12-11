// I campi dell'innesco "Su cartella" (docs/tappa-3.md, 5.2 e 7.1): etichette visibili, errori legati al campo,
// nessuna sintassi tranne le estensioni, italiano e inglese, axe senza violazioni nelle due esperienze.
// Il valore che i campi mandano è quello che il motore accetta (parseFileConfig).
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { useState } from 'react'
import { parseFileConfig, type FileConfig } from '../src/engine/triggers/file'
import { FileFields } from '../src/renderer/src/automations/FileFields'
import { translator } from '../src/renderer/src/i18n'
import type { Lang } from '../src/shared/modules'

const FOLDER = '/Users/prova/Arnia/In arrivo'

function Harness(props: { lang?: Lang; initial?: FileConfig | null; seen: unknown[]; choose?: () => Promise<string | null> }) {
  const lang = props.lang ?? 'it'
  const [value, setValue] = useState<unknown>(props.initial ?? null)
  return (
    <form onSubmit={(e) => e.preventDefault()}>
      <FileFields
        value={value}
        onChange={(next) => {
          props.seen.push(next)
          setValue(next)
        }}
        t={translator(lang)}
        lang={lang}
        chooseFolder={props.choose ?? (() => Promise.resolve(FOLDER))}
      />
      <button type="submit">Salva</button>
    </form>
  )
}

const last = (seen: unknown[]) => seen[seen.length - 1]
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

const saved: FileConfig = { folder: FOLDER, recursive: true, when: 'new-or-changed', types: 'extensions', extensions: ['pdf', 'txt'], existing: 'include' }

describe('campi dell’innesco su cartella', () => {
  it('per un’automazione nuova non c’è ancora una cartella: niente da salvare', () => {
    const seen: unknown[] = []
    render(<Harness seen={seen} />)
    const group = screen.getByRole('group', { name: 'Quale cartella guardare' })
    expect((within(group).getByRole('textbox', { name: 'Cartella' }) as HTMLInputElement).value).toBe('Nessuna cartella scelta')
    expect(within(group).getByRole('button', { name: 'Scegli la cartella' })).toBeTruthy()
    expect((within(group).getByRole('checkbox', { name: 'Anche nelle sottocartelle' }) as HTMLInputElement).checked).toBe(false)
    expect((within(group).getByRole('combobox', { name: 'Parte quando' }) as HTMLSelectElement).value).toBe('new')
    expect((within(group).getByRole('combobox', { name: 'Quali file' }) as HTMLSelectElement).value).toBe('all')
    expect(within(group).getByRole('radio', { name: 'Ignora i file che sono già nella cartella' })).toHaveProperty('checked', true)
    expect(screen.queryByRole('textbox', { name: 'Tipi di file' })).toBeNull()
    expect(seen.every((v) => v === null)).toBe(true)
  })

  it('scelta la cartella manda una configurazione che il motore accetta', async () => {
    const user = userEvent.setup()
    const seen: unknown[] = []
    render(<Harness seen={seen} />)
    await user.click(screen.getByRole('button', { name: 'Scegli la cartella' }))
    expect((screen.getByRole('textbox', { name: 'Cartella' }) as HTMLInputElement).value).toBe(FOLDER)
    expect(screen.getByRole('button', { name: 'Cambia cartella' })).toBeTruthy()
    const value = last(seen)
    expect(value).toEqual({ folder: FOLDER, recursive: false, when: 'new', types: 'all', extensions: [], existing: 'ignore' })
    expect(parseFileConfig(value)).toEqual(value)
  })

  it('se la persona annulla la scelta, resta com’era', async () => {
    const user = userEvent.setup()
    const seen: unknown[] = []
    render(<Harness seen={seen} choose={() => Promise.resolve(null)} />)
    await user.click(screen.getByRole('button', { name: 'Scegli la cartella' }))
    expect((screen.getByRole('textbox', { name: 'Cartella' }) as HTMLInputElement).value).toBe('Nessuna cartella scelta')
    expect(seen.every((v) => v === null)).toBe(true)
  })

  it('salvare senza cartella: l’errore legato al campo, e il fuoco lì', async () => {
    const user = userEvent.setup()
    render(<Harness seen={[]} />)
    await user.click(screen.getByRole('button', { name: 'Salva' }))
    const field = screen.getByRole('textbox', { name: 'Cartella' })
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(focused).toBe(field)
    const help = 'Arnia guarda solo questa cartella, e la autorizza per il progetto.'
    expect(screen.getByRole('textbox', { name: 'Cartella', description: `Scegli la cartella da guardare. ${help}` })).toBe(field)
    await user.click(screen.getByRole('button', { name: 'Scegli la cartella' }))
    expect(field.getAttribute('aria-invalid')).toBeNull()
  })

  it('una configurazione salvata si riapre com’era', () => {
    const seen: unknown[] = []
    render(<Harness seen={seen} initial={saved} />)
    expect((screen.getByRole('textbox', { name: 'Cartella' }) as HTMLInputElement).value).toBe(FOLDER)
    expect((screen.getByRole('checkbox', { name: 'Anche nelle sottocartelle' }) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByRole('combobox', { name: 'Parte quando' }) as HTMLSelectElement).value).toBe('new-or-changed')
    expect((screen.getByRole('combobox', { name: 'Quali file' }) as HTMLSelectElement).value).toBe('extensions')
    expect((screen.getByRole('textbox', { name: 'Tipi di file' }) as HTMLInputElement).value).toBe('pdf, txt')
    expect(screen.getByRole('radio', { name: 'Considera anche quelli' })).toHaveProperty('checked', true)
  })

  it('ogni campo cambia la configurazione', async () => {
    const user = userEvent.setup()
    const seen: unknown[] = []
    render(<Harness seen={seen} initial={{ ...saved, types: 'all', extensions: [] }} />)
    await user.click(screen.getByRole('checkbox', { name: 'Anche nelle sottocartelle' }))
    expect(last(seen)).toMatchObject({ recursive: false })
    await user.selectOptions(screen.getByRole('combobox', { name: 'Parte quando' }), 'Arriva un file nuovo')
    expect(last(seen)).toMatchObject({ when: 'new' })
    await user.selectOptions(screen.getByRole('combobox', { name: 'Quali file' }), 'Immagini')
    expect(last(seen)).toMatchObject({ types: 'images' })
    await user.click(screen.getByRole('radio', { name: 'Ignora i file che sono già nella cartella' }))
    expect(last(seen)).toMatchObject({ existing: 'ignore' })
    expect(parseFileConfig(last(seen))).toEqual(last(seen))
  })

  it('le estensioni: scritte come vengono, errori uscendo dal campo', async () => {
    const user = userEvent.setup()
    const seen: unknown[] = []
    render(<Harness seen={seen} initial={{ ...saved, types: 'all', extensions: [] }} />)
    await user.selectOptions(screen.getByRole('combobox', { name: 'Quali file' }), 'Solo i tipi che scrivo io')
    const field = screen.getByRole('textbox', { name: 'Tipi di file' })
    expect(last(seen)).toBeNull()
    // Nessun errore finché non si esce dal campo.
    expect(field.getAttribute('aria-invalid')).toBeNull()
    await user.click(field)
    await user.tab()
    expect(field.getAttribute('aria-invalid')).toBe('true')
    const help = 'Le estensioni, separate da una virgola. Per esempio: pdf, txt.'
    const described = (error: string) => screen.getByRole('textbox', { name: 'Tipi di file', description: `${error} ${help}` })
    expect(described('Scrivi almeno un tipo, per esempio pdf.')).toBe(field)
    await user.type(field, '.PDF, p/df')
    await user.tab()
    expect(described('Non riconosco “p/df”. Scrivi solo lettere e numeri, per esempio pdf.')).toBe(field)
    expect(last(seen)).toBeNull()
    await user.clear(field)
    await user.type(field, '.PDF; txt  md')
    await user.tab()
    expect(field.getAttribute('aria-invalid')).toBeNull()
    expect(last(seen)).toMatchObject({ types: 'extensions', extensions: ['pdf', 'txt', 'md'] })
    expect(parseFileConfig(last(seen))).toEqual(last(seen))
  })

  it('in inglese', () => {
    render(<Harness seen={[]} lang="en" initial={saved} />)
    expect(screen.getByRole('group', { name: 'Which folder to watch' })).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Folder' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Change folder' })).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: 'Include subfolders' })).toBeTruthy()
    expect(screen.getByRole('combobox', { name: 'Runs when' })).toBeTruthy()
    expect(screen.getByRole('combobox', { name: 'Which files' })).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'File types' })).toBeTruthy()
    expect(screen.getByRole('group', { name: 'The first time it runs' })).toBeTruthy()
  })

  for (const ui of ['visual', 'essential'] as const)
    it(`axe senza violazioni, esperienza ${ui}, vuoto, con errori e con ogni scelta`, async () => {
      document.documentElement.dataset.ui = ui
      const user = userEvent.setup()
      render(<Harness seen={[]} />)
      await noViolations()
      await user.click(screen.getByRole('button', { name: 'Salva' }))
      await noViolations()
      await user.click(screen.getByRole('button', { name: 'Scegli la cartella' }))
      for (const option of ['Tutti i file', 'Documenti: PDF, Word, fogli di calcolo, presentazioni', 'Immagini', 'File di testo', 'Solo i tipi che scrivo io']) {
        await user.selectOptions(screen.getByRole('combobox', { name: 'Quali file' }), option)
        await noViolations()
      }
      await user.click(screen.getByRole('button', { name: 'Salva' }))
      await noViolations()
      delete document.documentElement.dataset.ui
    })
})
