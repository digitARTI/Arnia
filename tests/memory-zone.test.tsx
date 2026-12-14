// La sezione Memoria dell'editor: quaderni e ricordi, ricerca, lettura e modifica, conferme che dicono quanti ricordi
// e quali moduli, annunci raggruppati in una sola regione, fuoco che torna in un punto sensato.
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { App } from '../src/renderer/src/App'
import { translator } from '../src/renderer/src/i18n'
import type { MemoryApi, MemoryEntry, NotebookInfo } from '../src/renderer/src/services'
import { Memory } from '../src/renderer/src/zones/Memory'
import { SAME_MOMENT_MS } from '../src/renderer/src/zones/Documents'
import { emptyProject } from '../src/renderer/src/util'
import { normalizeNotebook } from '../src/shared/memory'
import { serializeProject, type Project } from '../src/shared/project'
import { fakeShellServices } from './fixtures/shell-services'

const t = translator('it')
const FILE = 'pulito.arnia.json'
const PROJECT = 'p-pulito000001'

/** Una data fissa a mezzogiorno, perché il giorno sia lo stesso in ogni fuso. */
const day = (d: number) => Date.UTC(2026, 11, d, 12, 0, 0)
const when = (at: number) => new Intl.DateTimeFormat('it-IT', { dateStyle: 'medium', timeStyle: 'short' }).format(at)

let seq = 0
const entry = (notebook: string, text: string, patch: Partial<MemoryEntry> = {}): MemoryEntry => {
  seq++
  return {
    id: `m${String(seq).padStart(4, '0')}`,
    projectId: PROJECT,
    notebook,
    text,
    createdAt: day(1) + seq * 60_000,
    updatedAt: day(1) + seq * 60_000,
    origin: 'manual',
    originName: null,
    runId: null,
    test: false,
    fingerprint: 'a'.repeat(64),
    ...patch,
  }
}

/** Una Memoria finta: i ricordi stanno in un elenco, i quaderni vuoti in un insieme; ogni chiamata si segna. */
function fakeMemory(start: { memories?: MemoryEntry[]; empty?: string[]; counts?: Record<string, number> } = {}) {
  const calls: string[] = []
  const state = { memories: [...(start.memories ?? [])], empty: new Set(start.empty ?? []) }
  const names = () => [...new Set([...state.memories.map((m) => m.notebook), ...state.empty])].sort()
  const newest = (nb: string) => state.memories.filter((m) => m.notebook === nb).sort((a, b) => b.createdAt - a.createdAt)
  const api: MemoryApi = {
    notebooks: async (file) => {
      calls.push(`notebooks ${file}`)
      const items: NotebookInfo[] = names().map((nb) => ({
        notebook: nb,
        count: start.counts?.[nb] ?? state.memories.filter((m) => m.notebook === nb).length,
        tests: state.memories.filter((m) => m.notebook === nb && m.test).length,
      }))
      return { ok: true, items }
    },
    list: async (_file, nb, before) => {
      calls.push(`list ${nb}${before ? ` ${before.id}` : ''}`)
      const all = newest(nb)
      const from = before ? all.findIndex((m) => m.id === before.id) + 1 : 0
      const page = all.slice(from, from + 100)
      const last = page.at(-1)
      return { ok: true, items: page, next: all.length > from + 100 && last ? { at: last.createdAt, id: last.id } : null }
    },
    get: async (_file, id) => {
      const m = state.memories.find((x) => x.id === id)
      return m ? { ok: true, memory: m } : { ok: false, code: 'memory-not-found' }
    },
    add: async (_file, nb, text) => {
      calls.push(`add ${nb} ${text}`)
      const m = entry(nb, text, { createdAt: day(20), updatedAt: day(20) })
      state.memories.push(m)
      return { ok: true, memory: m }
    },
    update: async (_file, id, text) => {
      calls.push(`update ${id} ${text}`)
      const i = state.memories.findIndex((x) => x.id === id)
      if (i < 0) return { ok: false, code: 'memory-not-found' }
      state.memories[i] = { ...state.memories[i], text, updatedAt: day(21) }
      return { ok: true, memory: state.memories[i] }
    },
    delete: async (_file, id) => {
      calls.push(`delete ${id}`)
      state.memories = state.memories.filter((x) => x.id !== id)
      return { ok: true }
    },
    search: async (_file, nb, q) => {
      calls.push(`search ${nb} ${q}`)
      return { ok: true, items: newest(nb).filter((m) => m.text.toLowerCase().includes(q.toLowerCase())) }
    },
    createNotebook: async (_file, nb) => {
      calls.push(`createNotebook ${nb}`)
      const created = !names().includes(nb)
      state.empty.add(nb)
      return { ok: true, created }
    },
    deleteTests: async (_file, nb) => {
      calls.push(`deleteTests ${nb}`)
      const before = state.memories.length
      state.memories = state.memories.filter((m) => !(m.notebook === nb && m.test))
      return { ok: true, removed: before - state.memories.length }
    },
    renameNotebook: async (_file, from, to) => {
      calls.push(`renameNotebook ${from} ${to}`)
      let moved = 0
      state.memories = state.memories.map((m) => (m.notebook === from ? (moved++, { ...m, notebook: to }) : m))
      if (state.empty.delete(from)) state.empty.add(to)
      return { ok: true, moved }
    },
    deleteNotebook: async (_file, nb) => {
      calls.push(`deleteNotebook ${nb}`)
      const before = state.memories.length
      state.memories = state.memories.filter((m) => m.notebook !== nb)
      state.empty.delete(nb)
      return { ok: true, removed: before - state.memories.length }
    },
  }
  return { api, calls, state }
}

/** Ogni testo scritto nella regione degli annunci della sezione, nell'ordine. */
function spoken() {
  const region = document.querySelector('[data-memory-live]')!
  const said: string[] = []
  const observer = new MutationObserver((records) => {
    for (const record of records)
      for (const node of record.addedNodes) {
        const text = node.textContent?.trim()
        if (text) said.push(text)
      }
  })
  observer.observe(region, { childList: true })
  return said
}
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, SAME_MOMENT_MS + 50))

const sample = () => {
  seq = 0
  return [
    entry('clienti', 'Il cliente Rossi vuole le fatture in PDF.\nSeconda riga.'),
    entry('clienti', 'Bianchi preferisce il telefono.', { origin: 'chat', test: true }),
    entry('clienti', 'Verdi paga a 60 giorni.', { origin: 'automation', originName: 'Posta' }),
    entry('principale', 'Una nota qualunque.'),
  ]
}

const show = async (mem: ReturnType<typeof fakeMemory>, extra: Partial<Parameters<typeof Memory>[0]> = {}) => {
  const view = render(<Memory t={t} lang="it" api={mem.api} projectFile={FILE} {...extra} />)
  await screen.findByRole('listbox', { name: /^Quaderni/ })
  // Il primo quaderno è scelto: i suoi ricordi arrivano.
  await waitFor(() => expect(mem.calls.some((c) => c.startsWith('list '))).toBe(true))
  return view
}

/** Le righe della griglia dei ricordi, e di ognuna la cella del testo: quella che prende il fuoco. */
const rowsOf = (name: RegExp | string) => within(screen.getByRole('grid', { name })).getAllByRole('row')
const items = (name: RegExp | string) => rowsOf(name).map((row) => row.querySelector<HTMLElement>('[role=gridcell][tabindex]')!)

describe('la sezione Memoria', () => {
  it('elenca quaderni e ricordi', async () => {
    const mem = fakeMemory({ memories: sample() })
    await show(mem)
    const options = within(screen.getByRole('listbox', { name: /^Quaderni/ })).getAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual(['clienti, 3 ricordi, 1 di prova', 'principale, 1 ricordo'])
    expect(options[0].getAttribute('aria-selected')).toBe('true')
    // Dal più recente: data, origine, segno «prova», prima riga.
    await screen.findByRole('grid', { name: 'Ricordi di clienti' })
    const texts = items('Ricordi di clienti').map((cell) => cell.textContent)
    expect(texts).toEqual([
      `${when(sample()[2].createdAt)}, automazione «Posta»: Verdi paga a 60 giorni.`,
      `${when(sample()[1].createdAt)}, Conversazione, prova: Bianchi preferisce il telefono.`,
      `${when(sample()[0].createdAt)}, scritto a mano: Il cliente Rossi vuole le fatture in PDF.`,
    ])
    expect(screen.getByRole('heading', { name: 'Ricordi di clienti: 3' })).toBeTruthy()
  })

  it('carica altri 100 ricordi a richiesta', async () => {
    const user = userEvent.setup()
    seq = 0
    const many = Array.from({ length: 130 }, (_, i) => entry('lungo', `Ricordo ${i + 1}`))
    const mem = fakeMemory({ memories: many })
    await show(mem)
    await waitFor(() => expect(items(/^Ricordi di lungo/)).toHaveLength(100))
    const said = spoken()
    await user.click(screen.getByRole('button', { name: 'Mostra altri ricordi' }))
    await waitFor(() => expect(items(/^Ricordi di lungo/)).toHaveLength(130))
    expect(mem.calls).toContain(`list lungo ${many[30].id}`)
    // Il fuoco va al primo dei nuovi; il pulsante sparisce.
    expect(document.activeElement?.textContent).toContain('Ricordo 30')
    expect(screen.queryByRole('button', { name: 'Mostra altri ricordi' })).toBeNull()
    await settle()
    expect(said).toEqual(['Mostrati 30 ricordi in più.'])
  })

  it('cerca e mostra i risultati', async () => {
    const user = userEvent.setup()
    const mem = fakeMemory({ memories: sample() })
    await show(mem)
    const said = spoken()
    await user.type(screen.getByRole('searchbox', { name: 'Cerca nel quaderno clienti' }), 'telefono{Enter}')
    const list = await screen.findByRole('grid', { name: 'Risultati per «telefono»' })
    expect(within(list).getAllByRole('row')).toHaveLength(1)
    expect(mem.calls).toContain('search clienti telefono')
    await settle()
    expect(said).toEqual(['1 ricordo trovato per «telefono».'])
    await user.click(screen.getByRole('button', { name: 'Mostra tutti i ricordi' }))
    expect(await screen.findByRole('grid', { name: 'Ricordi di clienti' })).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('searchbox'))
  })

  it('modifica un ricordo e annuncia', async () => {
    const user = userEvent.setup()
    const mem = fakeMemory({ memories: sample() })
    await show(mem)
    await screen.findByRole('grid', { name: 'Ricordi di clienti' })
    const said = spoken()
    const first = items('Ricordi di clienti')[0]
    first.focus()
    await user.keyboard('{Enter}')
    const dialog = screen.getByRole('dialog', { name: `Ricordo del ${when(sample()[2].createdAt)}` })
    const area = within(dialog).getByRole<HTMLTextAreaElement>('textbox', { name: 'Testo del ricordo' })
    expect(area.value).toBe('Verdi paga a 60 giorni.')
    expect(document.activeElement).toBe(area)
    // Il limite si dice.
    expect(dialog.textContent).toContain('Al massimo 8000 caratteri')
    await user.clear(area)
    await user.type(area, 'Verdi paga a 30 giorni.')
    await user.click(within(dialog).getByRole('button', { name: 'Salva' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(mem.calls).toContain(`update ${sample()[2].id} Verdi paga a 30 giorni.`)
    await waitFor(() => expect(document.activeElement?.textContent).toContain('Verdi paga a 30 giorni.'))
    await settle()
    expect(said).toEqual(['Ricordo salvato.'])
  })

  it('il conteggio dei caratteri non è nella descrizione del campo: NVDA la ridiceva a ogni lettera', async () => {
    const user = userEvent.setup()
    const mem = fakeMemory({ memories: sample() })
    await show(mem)
    await screen.findByRole('grid', { name: 'Ricordi di clienti' })
    items('Ricordi di clienti')[0].focus()
    await user.keyboard('{Enter}')
    const dialog = screen.getByRole('dialog')
    const area = within(dialog).getByRole('textbox', { name: 'Testo del ricordo' })
    const description = () =>
      (area.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ')
    expect(description()).toContain('Al massimo 8000 caratteri')
    expect(description()).toContain('Ctrl più Invio salva')
    expect(description()).not.toContain('Adesso')
    // Il conteggio si vede lo stesso, e cambia scrivendo.
    expect(dialog.textContent).toContain('Adesso: 23 caratteri.')
    await user.type(area, '!')
    expect(dialog.textContent).toContain('Adesso: 24 caratteri.')
    expect(description()).not.toContain('Adesso')
  })

  it('nuovo ricordo scritto a mano', async () => {
    const user = userEvent.setup()
    const mem = fakeMemory({ memories: sample() })
    await show(mem)
    await screen.findByRole('grid', { name: 'Ricordi di clienti' })
    await user.click(screen.getByRole('button', { name: 'Nuovo ricordo' }))
    const dialog = screen.getByRole('dialog', { name: 'Nuovo ricordo in clienti' })
    // Vuoto: un errore, e la finestra resta.
    await user.click(within(dialog).getByRole('button', { name: 'Salva' }))
    expect(within(dialog).getByText('Scrivi il testo del ricordo.')).toBeTruthy()
    await user.type(within(dialog).getByRole('textbox'), 'Gialli chiude ad agosto.')
    await user.keyboard('{Control>}{Enter}{/Control}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(mem.calls).toContain('add clienti Gialli chiude ad agosto.')
    await waitFor(() => expect(document.activeElement?.textContent).toContain('Gialli chiude ad agosto.'))
    await screen.findByRole('option', { name: 'clienti, 4 ricordi, 1 di prova' })
  })

  it('elimina con conferma e riporta il fuoco', async () => {
    const user = userEvent.setup()
    const mem = fakeMemory({ memories: sample() })
    await show(mem)
    await screen.findByRole('grid', { name: 'Ricordi di clienti' })
    const said = spoken()
    // Annullare riporta il fuoco al pulsante.
    const button = screen.getByRole('button', { name: `Elimina il ricordo del ${when(sample()[1].createdAt)}` })
    await user.click(button)
    expect(screen.getByRole('dialog', { name: 'Eliminare questo ricordo?' }).textContent).toContain('Bianchi preferisce il telefono.')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(document.activeElement).toBe(button))
    expect(mem.calls.some((c) => c.startsWith('delete'))).toBe(false)
    // Con Canc sulla voce, e confermando: il fuoco va alla voce seguente.
    items('Ricordi di clienti')[1].focus()
    await user.keyboard('{Delete}')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Elimina' }))
    await waitFor(() => expect(items('Ricordi di clienti')).toHaveLength(2))
    expect(mem.calls).toContain(`delete ${sample()[1].id}`)
    await waitFor(() => expect(document.activeElement?.textContent).toContain('Il cliente Rossi'))
    await settle()
    expect(said).toEqual(['Ricordo eliminato.'])
  })

  it('eliminando, il fuoco passa alla voce vicina prima che la voce sparisca: mai sul corpo della pagina', async () => {
    // Con NVDA si sentiva «Prova memoria — Arnia, documento, sconosciuto» tra la conferma e la voce vicina.
    const user = userEvent.setup()
    const memories = [...sample(), entry('clienti', 'Prova due', { origin: 'editor', test: true })]
    const mem = fakeMemory({ memories: [...memories, entry('clienti', 'Neri chiude il lunedì.', { createdAt: day(1) })] })
    await show(mem)
    await screen.findByRole('grid', { name: 'Ricordi di clienti' })
    const onBody: string[] = []
    const watch = new MutationObserver(() => {
      if (document.activeElement === document.body) onBody.push(document.body.textContent?.slice(0, 40) ?? '')
    })
    watch.observe(document.body, { childList: true, subtree: true })
    items('Ricordi di clienti')[1].focus()
    await user.keyboard('{Delete}')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Elimina' }))
    await waitFor(() => expect(items('Ricordi di clienti')).toHaveLength(4))
    await waitFor(() => expect(document.activeElement?.textContent).toContain('Bianchi'))
    // L'ultima voce: il fuoco va alla precedente.
    items('Ricordi di clienti')[3].focus()
    await user.keyboard('{Delete}')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Elimina' }))
    await waitFor(() => expect(items('Ricordi di clienti')).toHaveLength(3))
    await waitFor(() => expect(document.activeElement?.textContent).toContain('Rossi'))
    // «Cancella i ricordi delle prove» sparisce con le prove: il fuoco va prima al quaderno.
    await user.click(screen.getByRole('button', { name: 'Cancella i ricordi delle prove' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancella i ricordi delle prove' }))
    await screen.findByRole('option', { name: 'clienti, 1 ricordo' })
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('option', { name: 'clienti, 1 ricordo' })))
    await new Promise((resolve) => setTimeout(resolve, 0))
    watch.disconnect()
    expect(onBody).toEqual([])
  })

  it('confermata l’eliminazione, il fuoco non torna sulla riga che sparisce: va dritto alla vicina', async () => {
    // VoiceOver diceva «vuoto» (dal tasto Canc) o «pulsante» (dal pulsante Elimina) prima della voce vicina: la finestra
    // si chiudeva subito, riportava il fuoco alla riga eliminata e la riga spariva un attimo dopo.
    const user = userEvent.setup()
    const mem = fakeMemory({ memories: sample() })
    await show(mem)
    await screen.findByRole('grid', { name: 'Ricordi di clienti' })
    // Dove va il fuoco dopo la conferma, fuori dalla finestra: ogni posto deve esserci ancora alla fine.
    let landed: HTMLElement[] = []
    const record = (event: FocusEvent) => {
      const el = event.target as HTMLElement
      if (!el.closest('[role=dialog]')) landed.push(el)
    }
    document.addEventListener('focusin', record)
    const confirm = async (rows: number, neighbour: string) => {
      landed = []
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Elimina' }))
      await waitFor(() => expect(items('Ricordi di clienti')).toHaveLength(rows))
      await waitFor(() => expect(document.activeElement?.textContent).toContain(neighbour))
      expect(landed.filter((el) => !el.isConnected).map((el) => el.getAttribute('aria-label') ?? el.textContent)).toEqual([])
    }
    // Dal tasto Canc sulla cella del testo (la riga in mezzo: il fuoco va alla seguente).
    let next = items('Ricordi di clienti')[2].textContent!
    items('Ricordi di clienti')[1].focus()
    await user.keyboard('{Delete}')
    await confirm(2, next)
    // Dal pulsante Elimina dell'ultima riga (il fuoco va alla precedente).
    next = items('Ricordi di clienti')[0].textContent!
    rowsOf('Ricordi di clienti')[1].querySelectorAll('button')[1].focus()
    await user.keyboard('{Enter}')
    await confirm(1, next)
    document.removeEventListener('focusin', record)
    expect(mem.calls.filter((c) => c.startsWith('delete '))).toHaveLength(2)
  })

  it('lo stesso annuncio di seguito cambia comunque il testo della regione (uno spazio indivisibile sì e no)', async () => {
    // VoiceOver taceva il secondo «Ricordo eliminato.» (e la stessa ricerca rifatta): il testo della regione non cambiava,
    // e svuotarla per 30 ms prima di riscriverla non bastava.
    const user = userEvent.setup()
    const mem = fakeMemory({ memories: [...sample(), entry('clienti', 'Neri chiude il lunedì.', { createdAt: day(1) })] })
    await show(mem)
    await screen.findByRole('grid', { name: 'Ricordi di clienti' })
    const region = document.querySelector('[data-memory-live]')!
    const seen: string[] = []
    const watch = new MutationObserver(() => {
      const text = region.textContent ?? ''
      if (seen.at(-1) !== text) seen.push(text)
    })
    watch.observe(region, { childList: true, subtree: true, characterData: true })
    for (const rows of [3, 2, 1]) {
      items('Ricordi di clienti')[0].focus()
      await user.keyboard('{Delete}')
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Elimina' }))
      await waitFor(() => expect(items('Ricordi di clienti')).toHaveLength(rows))
      await settle()
    }
    await settle()
    watch.disconnect()
    expect(seen).toEqual(['Ricordo eliminato.', 'Ricordo eliminato.\u00a0', 'Ricordo eliminato.'])
  })

  it('cancella le prove dice quante sono', async () => {
    const user = userEvent.setup()
    const mem = fakeMemory({ memories: [...sample(), entry('clienti', 'Prova due', { origin: 'editor', test: true })] })
    await show(mem)
    const said = spoken()
    await user.click(screen.getByRole('button', { name: 'Cancella i ricordi delle prove' }))
    const dialog = screen.getByRole('dialog', { name: 'Cancellare i ricordi delle prove di clienti?' })
    expect(dialog.textContent).toContain('Si cancellano per sempre 2 ricordi di prova.')
    await user.click(within(dialog).getByRole('button', { name: 'Cancella i ricordi delle prove' }))
    await waitFor(() => expect(mem.calls).toContain('deleteTests clienti'))
    await screen.findByRole('option', { name: 'clienti, 2 ricordi' })
    await waitFor(() => expect(items('Ricordi di clienti')).toHaveLength(2))
    expect(document.activeElement).toBe(screen.getByRole('option', { name: 'clienti, 2 ricordi' }))
    await settle()
    expect(said).toEqual(['2 ricordi di prova cancellati da clienti.'])
  })

  it('nuovo quaderno: si crea, si sceglie e prende il fuoco', async () => {
    const user = userEvent.setup()
    const mem = fakeMemory({ memories: sample() })
    await show(mem)
    const said = spoken()
    await user.click(screen.getByRole('button', { name: 'Nuovo quaderno' }))
    const dialog = screen.getByRole('dialog', { name: 'Nuovo quaderno' })
    await user.type(within(dialog).getByRole('textbox', { name: 'Nome del quaderno' }), '  Fornitori ')
    await user.click(within(dialog).getByRole('button', { name: 'Crea' }))
    await waitFor(() => expect(mem.calls).toContain('createNotebook fornitori'))
    const option = await screen.findByRole('option', { name: 'fornitori, 0 ricordi' })
    await waitFor(() => expect(document.activeElement).toBe(option))
    expect(option.getAttribute('aria-selected')).toBe('true')
    await settle()
    expect(said).toEqual(['Quaderno fornitori creato.'])
  })

  it('elimina quaderno elenca i moduli che lo usano', async () => {
    const user = userEvent.setup()
    const mem = fakeMemory({ memories: sample() })
    await show(mem, { users: (nb: string) => (nb === 'clienti' ? ['Ricordi', 'Salva nella memoria'] : []) })
    const said = spoken()
    await user.click(screen.getByRole('button', { name: 'Elimina quaderno' }))
    const dialog = screen.getByRole('dialog', { name: 'Eliminare il quaderno clienti?' })
    expect(dialog.textContent).toContain('Si perdono per sempre 3 ricordi.')
    expect(dialog.textContent).toContain('Lo usano ancora questi moduli del progetto: Ricordi, Salva nella memoria.')
    await user.click(within(dialog).getByRole('button', { name: 'Elimina quaderno' }))
    await waitFor(() => expect(mem.calls).toContain('deleteNotebook clienti'))
    const left = await screen.findByRole('option', { name: 'principale, 1 ricordo' })
    await waitFor(() => expect(document.activeElement).toBe(left))
    expect(left.getAttribute('aria-selected')).toBe('true')
    await settle()
    expect(said).toEqual(['Quaderno clienti eliminato, con 3 ricordi.'])
  })

  it('mostra i quaderni nominati dai moduli e ancora vuoti', async () => {
    const user = userEvent.setup()
    const mem = fakeMemory({ memories: sample() })
    await show(mem, { used: ['clienti', 'fornitori'] })
    const options = within(screen.getByRole('listbox', { name: /^Quaderni/ })).getAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual([
      'clienti, 3 ricordi, 1 di prova',
      'fornitori, usato dai moduli, ancora vuoto',
      'principale, 1 ricordo',
    ])
    expect(screen.getByRole('heading', { name: 'Quaderni: 3' })).toBeTruthy()
    // Scelto, non ha ricordi e non c'è niente da eliminare; si può rinominare o scriverci.
    options[0].focus()
    await user.keyboard('{ArrowDown}')
    expect(options[1].getAttribute('aria-selected')).toBe('true')
    await waitFor(() => expect(mem.calls).toContain('list fornitori'))
    expect(screen.getByText('Nessun ricordo in questo quaderno.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Elimina quaderno' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Rinomina' })).toBeTruthy()
    // Rinominare un quaderno vero con il nome di quello vuoto dice che i ricordi si uniscono.
    await user.keyboard('{Home}')
    await user.click(screen.getByRole('button', { name: 'Rinomina' }))
    const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Nome del quaderno' })
    await user.clear(field)
    await user.type(field, 'Fornitori')
    expect(screen.getByRole('dialog').textContent).toContain('Il quaderno fornitori c’è già: i ricordi si uniscono ai suoi.')
  })

  it('avviso oltre 10.000', async () => {
    const mem = fakeMemory({ memories: sample(), counts: { clienti: 10_001 } })
    await show(mem)
    expect(screen.getByRole('option', { name: /^clienti, 10001 ricordi, 1 di prova, più di 10\.000 ricordi$/ })).toBeTruthy()
    expect(screen.getByText(/Il quaderno clienti ha più di 10\.000 ricordi/)).toBeTruthy()
    expect(screen.queryByRole('option', { name: /principale.*più di/ })).toBeNull()
  })

  it('frecce negli elenchi', async () => {
    const user = userEvent.setup()
    const mem = fakeMemory({ memories: sample() })
    await show(mem)
    await screen.findByRole('grid', { name: 'Ricordi di clienti' })
    // Quaderni: una fermata sola, la scelta segue il fuoco.
    const options = () => within(screen.getByRole('listbox')).getAllByRole('option')
    expect(options().map((o) => o.tabIndex)).toEqual([0, -1])
    options()[0].focus()
    await user.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(options()[1])
    expect(options()[1].getAttribute('aria-selected')).toBe('true')
    await screen.findByRole('grid', { name: 'Ricordi di principale' })
    await user.keyboard('{Home}')
    expect(document.activeElement).toBe(options()[0])
    await screen.findByRole('grid', { name: 'Ricordi di clienti' })
    // Ricordi: su, giù, Inizio, Fine; i pulsanti della voce attiva sono le sole altre fermate.
    const rows = () => items('Ricordi di clienti')
    rows()[0].focus()
    await user.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(rows()[1])
    await user.keyboard('{End}')
    expect(document.activeElement).toBe(rows()[2])
    await user.keyboard('{ArrowUp}')
    expect(document.activeElement).toBe(rows()[1])
    expect(rows().map((r) => r.tabIndex)).toEqual([-1, 0, -1])
    const reachable = rowsOf('Ricordi di clienti').map((r) => within(r).getAllByRole('button').filter((b) => b.tabIndex === 0).length)
    expect(reachable).toEqual([0, 2, 0])
  })

  it('nella griglia, destra e sinistra passano dal testo ai pulsanti della riga e indietro', async () => {
    const user = userEvent.setup()
    const mem = fakeMemory({ memories: sample() })
    await show(mem)
    await screen.findByRole('grid', { name: 'Ricordi di clienti' })
    const row = () => rowsOf('Ricordi di clienti')[1]
    items('Ricordi di clienti')[1].focus()
    const buttons = () => within(row()).getAllByRole('button')
    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(buttons()[0])
    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(buttons()[1])
    // All'ultima cella si resta.
    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(buttons()[1])
    await user.keyboard('{ArrowLeft}')
    expect(document.activeElement).toBe(buttons()[0])
    await user.keyboard('{ArrowLeft}')
    expect(document.activeElement).toBe(items('Ricordi di clienti')[1])
    await user.keyboard('{ArrowLeft}')
    expect(document.activeElement).toBe(items('Ricordi di clienti')[1])
    // Da un pulsante, giù porta al testo della riga dopo.
    await user.keyboard('{ArrowRight}{ArrowDown}')
    expect(document.activeElement).toBe(items('Ricordi di clienti')[2])
  })

  it('eliminando l’unico ricordo del quaderno il fuoco va al titolo dei ricordi', async () => {
    const user = userEvent.setup()
    // Come nell'archivio vero, il quaderno resta anche senza ricordi.
    const mem = fakeMemory({ memories: sample(), empty: ['principale'] })
    await show(mem)
    await screen.findByRole('grid', { name: 'Ricordi di clienti' })
    const options = () => within(screen.getByRole('listbox')).getAllByRole('option')
    options()[0].focus()
    await user.keyboard('{ArrowDown}')
    await screen.findByRole('grid', { name: 'Ricordi di principale' })
    items('Ricordi di principale')[0].focus()
    await user.keyboard('{Delete}')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Elimina' }))
    await waitFor(() => expect(screen.queryByRole('grid', { name: 'Ricordi di principale' })).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: /^Ricordi di principale/ })))
  })

  it('se i quaderni non si rileggono dopo una cancellazione, il fuoco va comunque al titolo dei quaderni', async () => {
    const user = userEvent.setup()
    const mem = fakeMemory({ memories: [...sample(), entry('clienti', 'Prova due', { origin: 'editor', test: true })] })
    await show(mem)
    await screen.findByRole('grid', { name: 'Ricordi di clienti' })
    const said = spoken()
    const notebooks = mem.api.notebooks
    mem.api.notebooks = async () => ({ ok: false, code: 'engine-unavailable' })
    await user.click(screen.getByRole('button', { name: 'Cancella i ricordi delle prove' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancella i ricordi delle prove' }))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: /^Quaderni/ })))
    await settle()
    expect(said).toEqual(['2 ricordi di prova cancellati da clienti. La Memoria non ha risposto. Riprova tra poco.'])
    // Lo stesso con «Elimina quaderno».
    mem.api.notebooks = notebooks
    await user.click(screen.getByRole('option', { name: /^principale/ }))
    mem.api.notebooks = async () => ({ ok: false, code: 'engine-unavailable' })
    await user.click(screen.getByRole('button', { name: 'Elimina quaderno' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Elimina quaderno' }))
    await waitFor(() => expect(mem.calls).toContain('deleteNotebook principale'))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: /^Quaderni/ })))
  })

  it('il testo che arriva al limite di caratteri lo si annuncia, una volta', async () => {
    const user = userEvent.setup()
    const mem = fakeMemory({ memories: sample() })
    await show(mem)
    await screen.findByRole('grid', { name: 'Ricordi di clienti' })
    const said = spoken()
    await user.click(screen.getByRole('button', { name: 'Nuovo ricordo' }))
    const area = within(screen.getByRole('dialog')).getByRole('textbox', { name: 'Testo del ricordo' })
    await user.click(area)
    await user.paste('a'.repeat(7998))
    await user.keyboard('bb')
    await user.keyboard('cc')
    await settle()
    expect(said).toEqual(['Raggiunto il limite di 8000 caratteri: il testo oltre si taglia.'])
    // Sotto il limite e di nuovo sopra: si ridice.
    await user.keyboard('{Backspace}{Backspace}{Backspace}d')
    await settle()
    expect(said).toHaveLength(2)
  })

  it('i ricordi sono una griglia: la cella col fuoco dice solo il testo, le frecce restano alla pagina', async () => {
    // In un elenco semplice NVDA restava in modalità navigazione: le frecce muovevano il suo cursore e non il fuoco,
    // e la voce col fuoco diceva anche «Leggi e modifica il ricordo del … Elimina il ricordo del …» (anche Grillo).
    const mem = fakeMemory({ memories: sample() })
    await show(mem)
    const grid = await screen.findByRole('grid', { name: 'Ricordi di clienti' })
    expect(grid.getAttribute('aria-describedby')).toBeTruthy()
    const line = `${when(sample()[2].createdAt)}, automazione «Posta»: Verdi paga a 60 giorni.`
    const cell = screen.getByRole('gridcell', { name: line })
    expect(cell).toBe(items('Ricordi di clienti')[0])
    expect(cell.tabIndex).toBe(0)
    // La scelta segue il fuoco: Grillo diceva «non selezionato» su ogni riga.
    expect(items('Ricordi di clienti').map((c) => c.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false'])
    // I due pulsanti stanno nella seconda cella della riga.
    const row = rowsOf('Ricordi di clienti')[0]
    expect(within(row).getAllByRole('gridcell')).toHaveLength(2)
    expect(within(within(row).getAllByRole('gridcell')[1]).getAllByRole('button')).toHaveLength(2)
  })

  it('gli annunci di uno stesso momento si dicono insieme, in una sola regione', async () => {
    const user = userEvent.setup()
    const mem = fakeMemory({ memories: sample() })
    await show(mem)
    expect(document.querySelectorAll('[aria-live]')).toHaveLength(1)
    expect(document.querySelector('[data-memory-live]')?.getAttribute('aria-atomic')).toBe('true')
    const said = spoken()
    await user.click(screen.getByRole('button', { name: 'Nuovo quaderno' }))
    await user.type(screen.getByRole('textbox', { name: 'Nome del quaderno' }), 'clienti{Enter}')
    await settle()
    expect(said).toEqual(['Il quaderno clienti c’era già.'])
  })

  it('i suggerimenti dei quaderni non passano da un progetto all’altro', async () => {
    const mem = fakeMemory({ memories: sample() })
    const seen: string[][] = []
    const { rerender } = await show(mem, { onNotebooks: (names: string[]) => seen.push(names) })
    await waitFor(() => expect(seen.at(-1)).toEqual(['clienti', 'principale']))
    // Un progetto senza file: nessun suggerimento.
    rerender(<Memory t={t} lang="it" api={mem.api} projectFile={null} onNotebooks={(names) => seen.push(names)} />)
    await waitFor(() => expect(seen.at(-1)).toEqual([]))
  })

  it('una risposta in ritardo del progetto di prima non entra in quello nuovo', async () => {
    const a = fakeMemory({ memories: sample() })
    const b = fakeMemory({ memories: [entry('fornitori', 'Consegna il martedì.')] })
    let release!: () => void
    const late = new Promise<void>((resolve) => (release = resolve))
    const api: MemoryApi = {
      ...b.api,
      notebooks: async (file) => {
        if (file === 'a.arnia.json') {
          await late
          return a.api.notebooks(file)
        }
        return b.api.notebooks(file)
      },
    }
    const seen: string[][] = []
    const onNotebooks = (names: string[]) => seen.push(names)
    const { rerender } = render(<Memory t={t} lang="it" api={api} projectFile="a.arnia.json" onNotebooks={onNotebooks} />)
    rerender(<Memory t={t} lang="it" api={api} projectFile="b.arnia.json" onNotebooks={onNotebooks} />)
    await screen.findByRole('option', { name: 'fornitori, 1 ricordo' })
    release()
    await settle()
    expect(within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.textContent)).toEqual(['fornitori, 1 ricordo'])
    expect(seen.at(-1)).toEqual(['fornitori'])
  })

  it('un errore di un canale si mostra e si annuncia con la sua frase', async () => {
    const broken = fakeMemory()
    broken.api.notebooks = async () => ({ ok: false, code: 'engine-unavailable' })
    render(<Memory t={t} lang="it" api={broken.api} projectFile={FILE} />)
    const said = spoken()
    expect(await screen.findByText('La Memoria non ha risposto. Riprova tra poco.')).toBeTruthy()
    await settle()
    expect(said).toEqual(['La Memoria non ha risposto. Riprova tra poco.'])
  })

  it('un ricordo sparito nel frattempo: la finestra lo dice e lo annuncia', async () => {
    const user = userEvent.setup()
    const mem = fakeMemory({ memories: sample() })
    mem.api.update = async () => ({ ok: false, code: 'memory-not-found' })
    await show(mem)
    await screen.findByRole('grid', { name: 'Ricordi di clienti' })
    const said = spoken()
    items('Ricordi di clienti')[0].focus()
    await user.keyboard('{Enter}')
    const dialog = screen.getByRole('dialog')
    await user.type(within(dialog).getByRole('textbox'), ' Altro.')
    await user.click(within(dialog).getByRole('button', { name: 'Salva' }))
    const sentence = 'Il ricordo non c’è più: forse è stato cancellato.'
    expect(await within(dialog).findByText(sentence)).toBeTruthy()
    expect(within(dialog).getByRole('textbox').getAttribute('aria-invalid')).toBe('true')
    await settle()
    expect(said).toEqual([sentence])
  })

  it('rinominare un quaderno vuoto non parla di ricordi che passano', async () => {
    const user = userEvent.setup()
    const mem = fakeMemory({ memories: sample(), empty: ['aaa'] })
    await show(mem)
    await user.click(screen.getByRole('button', { name: 'Rinomina' }))
    const dialog = screen.getByRole('dialog', { name: 'Rinominare il quaderno aaa?' })
    expect(dialog.textContent).not.toContain('ricord')
    expect(dialog.textContent).toContain('Nessun modulo di questo progetto lo usa.')
  })

  it('alla fine di un’esecuzione rilegge quaderni e ricordi: quelli salvati dall’esecuzione si vedono', async () => {
    const mem = fakeMemory({ memories: sample() })
    const view = await show(mem, { running: false })
    view.rerender(<Memory t={t} lang="it" api={mem.api} projectFile={FILE} running />)
    mem.state.memories.push(entry('clienti', 'Salvato dall’esecuzione.', { origin: 'editor', test: true }))
    const before = mem.calls.length
    view.rerender(<Memory t={t} lang="it" api={mem.api} projectFile={FILE} running={false} />)
    await waitFor(() => expect(items(/^Ricordi di clienti/).map((li) => li.textContent).join('\n')).toContain('Salvato dall’esecuzione.'))
    expect(mem.calls.slice(before)).toEqual([`notebooks ${FILE}`, 'list clienti'])
  })

  it('senza il file del progetto lo dice', () => {
    const mem = fakeMemory()
    render(<Memory t={t} lang="it" api={mem.api} projectFile={null} />)
    expect(screen.getByText(t('memory.noFile'))).toBeTruthy()
    expect(mem.calls).toEqual([])
  })

  it('nessuna violazione axe', async () => {
    const user = userEvent.setup()
    const mem = fakeMemory({ memories: sample(), counts: { clienti: 10_001 } })
    const { container } = await show(mem)
    await screen.findByRole('grid', { name: 'Ricordi di clienti' })
    const rules = { 'color-contrast': { enabled: false }, region: { enabled: false } }
    expect((await axe.run(container, { rules })).violations).toEqual([])
    await user.click(screen.getByRole('button', { name: 'Rinomina' }))
    expect((await axe.run(screen.getByRole('dialog'), { rules })).violations).toEqual([])
    await user.keyboard('{Escape}')
    items('Ricordi di clienti')[0].focus()
    await user.keyboard('{Enter}')
    expect((await axe.run(screen.getByRole('dialog'), { rules })).violations).toEqual([])
  })
})

/** Un progetto con due moduli che usano il quaderno «clienti» e uno che usa «principale». */
const withMemory: Project = {
  ...emptyProject('Pulito'),
  id: PROJECT,
  modules: [
    { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Che cosa?' } },
    { id: 'ricordi', type: 'memoryRecall', name: 'Ricordi', config: { notebook: 'Clienti', count: 5, includeTests: false } },
    { id: 'salva', type: 'memorySave', name: 'Salva nella memoria', config: { notebook: 'clienti ' } },
    { id: 'altro', type: 'memorySave', name: 'Altro', config: { notebook: 'principale' } },
  ],
  connections: [{ from: { module: 'domanda', port: 'text' }, to: { module: 'salva', port: 'text' } }],
}

function editor(mem = fakeMemory({ memories: sample() })) {
  const files: Record<string, string> = { [FILE]: serializeProject(withMemory) }
  const shell = fakeShellServices({}, files, { memory: mem.api })
  render(<App lang="it" services={shell.services} opened={{ path: `/Arnia/${FILE}`, text: files[FILE], origin: 'this-computer' }} />)
  return mem
}

const zoneOf = (el: Element | null) => el?.closest('section')?.querySelector('h2')?.textContent

describe('la sezione Memoria nell’editor', () => {
  it('F6 raggiunge la sezione Memoria, sul quaderno scelto', async () => {
    const user = userEvent.setup()
    editor()
    await screen.findByRole('region', { name: 'Memoria' })
    await screen.findByRole('option', { name: /^clienti/ })
    await waitFor(() => expect(zoneOf(document.activeElement)).toBe('Struttura'))
    await user.keyboard('{F6}')
    expect(zoneOf(document.activeElement)).toBe('Memoria')
    expect(document.activeElement?.getAttribute('role')).toBe('option')
    await user.keyboard('{F6}')
    expect(zoneOf(document.activeElement)).toBe('Proprietà')
  })

  it('senza la Memoria nei servizi la sezione non c’è', () => {
    render(<App lang="it" initial={withMemory} />)
    expect(screen.queryByRole('region', { name: 'Memoria' })).toBeNull()
  })

  it('rinomina cambia anche i moduli e si annulla', async () => {
    const user = userEvent.setup()
    const mem = editor()
    const zone = await screen.findByRole('region', { name: 'Memoria' })
    await within(zone).findByRole('option', { name: /^clienti/ })
    await user.click(within(zone).getByRole('button', { name: 'Rinomina' }))
    const dialog = screen.getByRole('dialog', { name: 'Rinominare il quaderno clienti?' })
    // La conferma dice quanti ricordi, quali moduli, e la nuova approvazione delle automazioni.
    expect(dialog.textContent).toContain('Il quaderno ha 3 ricordi')
    expect(dialog.textContent).toContain('Ricordi, Salva nella memoria')
    expect(dialog.textContent).toContain('le automazioni che lo usano chiedono una nuova approvazione')
    const field = within(dialog).getByRole<HTMLInputElement>('textbox', { name: 'Nome del quaderno' })
    expect(field.value).toBe('clienti')
    await user.clear(field)
    await user.type(field, 'Clienti 2026{Enter}')
    await waitFor(() => expect(mem.calls).toContain('renameNotebook clienti clienti 2026'))
    const option = await within(zone).findByRole('option', { name: /^clienti 2026, 3 ricordi/ })
    await waitFor(() => expect(document.activeElement).toBe(option))
    // I moduli che usavano il vecchio nome hanno il nuovo; l'altro no.
    const notebookOf = async (name: string) => {
      await user.click(screen.getByRole('treeitem', { name: new RegExp(`^${name}`) }))
      return screen.getByRole<HTMLInputElement>('combobox', { name: 'Quaderno' }).value
    }
    expect(await notebookOf('Ricordi')).toBe('clienti 2026')
    expect(await notebookOf('Salva nella memoria')).toBe('clienti 2026')
    expect(await notebookOf('Altro')).toBe('principale')
    // Il campo propone i quaderni della Memoria.
    const suggestions = [...document.querySelectorAll('datalist option')].map((o) => (o as HTMLOptionElement).value)
    expect(suggestions).toEqual(['clienti 2026', 'principale'])
    // Annulla riporta i moduli al nome di prima, in un passo solo; i ricordi restano sotto il nome nuovo, e lo si dice.
    await settle()
    const said = spoken()
    await user.keyboard('{Control>}z{/Control}')
    expect(await notebookOf('Ricordi')).toBe('Clienti')
    expect(await notebookOf('Salva nella memoria')).toBe('clienti ')
    expect(normalizeNotebook('clienti ')).toBe('clienti')
    expect(within(zone).getByRole('option', { name: 'clienti, usato dai moduli, ancora vuoto' })).toBeTruthy()
    expect(within(zone).getByRole('option', { name: /^clienti 2026, 3 ricordi/ })).toBeTruthy()
    await settle()
    expect(said).toEqual(['I moduli usano di nuovo il quaderno clienti; i ricordi restano in clienti 2026. Per riportarli, rinomina clienti 2026 in clienti.'])
    // Ripristina: i moduli tornano al nome nuovo, niente da dire; il quaderno vuoto sparisce.
    await user.keyboard('{Control>}y{/Control}')
    await waitFor(() => expect(within(zone).queryByRole('option', { name: /usato dai moduli/ })).toBeNull())
    await settle()
    expect(said).toHaveLength(1)
  })

  it('con una finestra della Memoria aperta l’editor dietro è inert', async () => {
    const user = userEvent.setup()
    editor()
    const zone = await screen.findByRole('region', { name: 'Memoria' })
    await within(zone).findByRole('option', { name: /^clienti/ })
    const button = within(zone).getByRole('button', { name: 'Elimina quaderno' })
    await user.click(button)
    expect(document.querySelector('main')?.hasAttribute('inert')).toBe(true)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(document.activeElement).toBe(button))
    expect(document.querySelector('main')?.hasAttribute('inert')).toBe(false)
  })
})
