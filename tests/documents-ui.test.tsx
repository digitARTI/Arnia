// La sezione Documenti dell'editor: riepilogo, fonti, non letti con il motivo in parole, conferme e annunci
// misurati (inizio, fine, uno al minuto), mai uno per file.
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { App } from '../src/renderer/src/App'
import { Documents, SAME_MOMENT_MS, SKIP_REASONS, type Clock } from '../src/renderer/src/zones/Documents'
import { translator } from '../src/renderer/src/i18n'
import { documentsStatusOf, type DocumentFolderInfo, type DocumentsApi, type DocumentsIndexStatus } from '../src/renderer/src/services'
import { emptyProject } from '../src/renderer/src/util'
import { serializeProject, type Project } from '../src/shared/project'
import { fakeShellServices } from './fixtures/shell-services'

const t = translator('it')
const FILE = 'pulito.arnia.json'

const idle = (patch: Partial<DocumentsIndexStatus> = {}): DocumentsIndexStatus => ({
  ready: 0,
  reading: 0,
  skipped: 0,
  total: 0,
  paused: false,
  needsVectors: false,
  current: null,
  truncated: false,
  ocrUnavailable: false,
  ...patch,
})

/** Un'API dei Documenti finta: lo stato si cambia da fuori, gli eventi si mandano con `emit`. */
function fakeDocs(
  start: {
    status?: DocumentsIndexStatus
    folders?: DocumentFolderInfo[]
    uploads?: string[]
    message?: string
    refuseAuthorize?: boolean
    skipped?: { name: string; reason: string; folder?: string | null; partial?: true }[]
  } = {},
) {
  const calls: string[] = []
  let handler: ((file: string, status: DocumentsIndexStatus) => void) | null = null
  const state = { status: start.status ?? idle(), folders: start.folders ?? [], uploads: start.uploads ?? [] }
  const api: DocumentsApi = {
    status: async (file) => {
      calls.push(`status ${file}`)
      return start.message
        ? { ok: false, message: start.message, folders: state.folders, uploads: state.uploads }
        : { ok: true, status: state.status, folders: state.folders, uploads: state.uploads }
    },
    skipped: async () => {
      calls.push('skipped')
      return {
        ok: true,
        skipped: start.skipped ?? [
          { name: 'contratto.pdf', reason: 'protected' },
          { name: 'scansione.pdf', reason: 'ocr-language' },
        ],
      }
    },
    addFolder: async () => {
      calls.push('addFolder')
      state.folders = [...state.folders, { path: '/Documenti/Nuovi', recursive: true, authorized: true }]
      return { ok: true, added: '/Documenti/Nuovi' }
    },
    authorize: async (_file, path) => {
      calls.push(`authorize ${path}`)
      if (start.refuseAuthorize) return { ok: false, message: 'Hai scelto un’altra cartella.' }
      state.folders = state.folders.map((f) => (f.path === path ? { ...f, authorized: true } : f))
      return { ok: true, authorized: true }
    },
    removeFolder: async (_file, path) => {
      calls.push(`removeFolder ${path}`)
      state.folders = state.folders.filter((f) => f.path !== path)
      return { ok: true }
    },
    upload: async () => {
      calls.push('upload')
      return { ok: true, added: ['nota.txt'], refused: [] }
    },
    removeUpload: async (_file, name) => {
      calls.push(`removeUpload ${name}`)
      state.uploads = state.uploads.filter((u) => u !== name)
      return { ok: true }
    },
    pause: async () => (calls.push('pause'), { ok: true }),
    resume: async () => (calls.push('resume'), { ok: true }),
    rebuild: async () => (calls.push('rebuild'), { ok: true }),
    onStatus: (h) => {
      handler = h
      return () => {
        handler = null
      }
    },
  }
  const emit = (status: DocumentsIndexStatus, file = FILE) => {
    state.status = status
    act(() => handler?.(file, status))
  }
  return { api, calls, emit, state }
}

/** Un orologio finto: il tempo avanza solo con `advance`, che fa scattare i promemoria scaduti. */
function fakeClock() {
  let now = 0
  const timers = new Set<{ ms: number; next: number; fn: () => void }>()
  const clock: Clock & { advance(ms: number): void; pending(): number } = {
    pending: () => timers.size,
    now: () => now,
    every(ms, fn) {
      const timer = { ms, next: now + ms, fn }
      timers.add(timer)
      return () => timers.delete(timer)
    },
    advance(ms) {
      const end = now + ms
      for (;;) {
        const due = [...timers].filter((x) => x.next <= end).sort((a, b) => a.next - b.next)[0]
        if (!due) break
        now = due.next
        due.next += due.ms
        act(() => due.fn())
      }
      now = end
    },
  }
  return clock
}

/** Ogni testo scritto nella regione degli annunci della sezione, nell'ordine. */
function spoken() {
  const region = document.querySelector('[data-documents-live]')!
  const said: string[] = []
  // Ogni annuncio è un elemento nuovo nella regione: si contano quelli aggiunti, anche se arrivano tutti insieme.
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

/** Lascia arrivare gli osservatori della pagina, che lavorano dopo il codice in corso. */
/** Si aspetta che gli annunci raccolti siano detti (con l'orologio vero: SAME_MOMENT_MS). */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, SAME_MOMENT_MS + 50))

const show = async (docs: ReturnType<typeof fakeDocs>, clock?: Clock) => {
  const view = render(<Documents t={t} api={docs.api} projectFile={FILE} clock={clock} />)
  await waitFor(() => expect(docs.calls).toContain(`status ${FILE}`))
  await screen.findByText(/document[oi] pront/)
  return view
}

describe('la sezione Documenti', () => {
  it('mostra il riepilogo', async () => {
    const docs = fakeDocs({ status: idle({ ready: 312, reading: 4, skipped: 3, total: 319 }) })
    await show(docs)
    expect(screen.getByText('312 documenti pronti, 4 in lettura, 3 non letti')).toBeTruthy()
  })

  it('il riepilogo al singolare e senza lettura in corso', async () => {
    const docs = fakeDocs({ status: idle({ ready: 1, total: 1 }) })
    await show(docs)
    expect(screen.getByText('1 documento pronto')).toBeTruthy()
  })

  it('c’è una sola regione cortese per la sezione', async () => {
    const docs = fakeDocs()
    await show(docs)
    // Fuori dalla sezione, nel corpo della pagina: si sente anche quando l'editor è inert per una finestra aperta.
    expect(document.querySelectorAll('[aria-live]')).toHaveLength(1)
    expect(document.querySelector('[aria-live]')?.getAttribute('aria-live')).toBe('polite')
  })

  it('annuncia l’inizio e la fine, non ogni file', async () => {
    const clock = fakeClock()
    const docs = fakeDocs()
    await show(docs, clock)
    const said = spoken()
    // 50 aggiornamenti in 10 secondi: 40 da leggere, poi uno alla volta pronti, alla fine tutti.
    for (let i = 0; i < 50; i++) {
      clock.advance(200)
      const left = i === 49 ? 0 : Math.max(1, 40 - i)
      docs.emit(idle({ ready: i === 49 ? 37 : 40 - left, reading: left, skipped: i === 49 ? 3 : 0, total: 40 }))
    }
    clock.advance(SAME_MOMENT_MS)
    await waitFor(() => expect(said).toHaveLength(2))
    expect(said).toEqual(['Lettura dei documenti iniziata: 40 da leggere', 'Documenti pronti: 37, non letti: 3'])
  })

  it('alla fine della lettura dice anche quanti sono letti solo in parte', async () => {
    const clock = fakeClock()
    const docs = fakeDocs()
    await show(docs, clock)
    const said = spoken()
    docs.emit(idle({ reading: 2, total: 2 }))
    clock.advance(SAME_MOMENT_MS)
    docs.emit(idle({ ready: 2, partial: 1, total: 2 }))
    clock.advance(SAME_MOMENT_MS)
    await waitFor(() => expect(said).toHaveLength(2))
    expect(said[1]).toBe('Documenti pronti: 2, non letti: 0, letti in parte: 1')
  })

  it('annuncia a che punto è ogni 60 secondi', async () => {
    const clock = fakeClock()
    const docs = fakeDocs()
    await show(docs, clock)
    const said = spoken()
    docs.emit(idle({ reading: 300, total: 300 }))
    clock.advance(30_000)
    docs.emit(idle({ ready: 110, skipped: 10, reading: 180, total: 300 }))
    clock.advance(29_000)
    await settle()
    expect(said).toEqual(['Lettura dei documenti iniziata: 300 da leggere'])
    clock.advance(1_000 + SAME_MOMENT_MS)
    await waitFor(() => expect(said).toHaveLength(2))
    expect(said[1]).toBe('Documenti: 120 di 300')
    docs.emit(idle({ ready: 200, reading: 100, total: 300 }))
    clock.advance(60_000)
    await waitFor(() => expect(said).toHaveLength(3))
    expect(said[2]).toBe('Documenti: 200 di 300')
  })

  it('in pausa non dice a che punto è', async () => {
    const clock = fakeClock()
    const docs = fakeDocs()
    await show(docs, clock)
    const said = spoken()
    docs.emit(idle({ reading: 300, total: 300 }))
    docs.emit(idle({ reading: 300, total: 300, paused: true }))
    clock.advance(120_000)
    await settle()
    expect(said).toEqual(['Lettura dei documenti iniziata: 300 da leggere'])
  })

  it('Non letti elenca nome e motivo in parole', async () => {
    const user = userEvent.setup()
    const docs = fakeDocs({ status: idle({ ready: 5, skipped: 2, total: 7 }) })
    await show(docs)
    const button = screen.getByRole('button', { name: /^Non letti/ })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    await user.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    const list = await screen.findByRole('list', { name: 'Non letti' })
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'contratto.pdf: protetto da password',
      'scansione.pdf: scansione senza lingua italiana per l’OCR',
    ])
  })

  it('un documento letto solo in parte si conta nel riepilogo e sta nell’elenco con il motivo', async () => {
    const user = userEvent.setup()
    const docs = fakeDocs({
      status: idle({ ready: 5, partial: 1, total: 5 }),
      skipped: [{ name: 'scansione.pdf', reason: 'ocr-limit', folder: '/Uno', partial: true }],
    })
    await show(docs)
    expect(screen.getByText('5 documenti pronti, 1 letto in parte')).toBeTruthy()
    // Anche senza non letti, l'elenco si apre.
    await user.click(screen.getByRole('button', { name: 'Non letti o letti in parte: 1' }))
    const list = await screen.findByRole('list', { name: 'Non letti o letti in parte' })
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(1))
    expect(within(list).getByRole('listitem').textContent).toBe('scansione.pdf, in /Uno: letto in parte, troppe pagine scansionate: oltre il limite dell’OCR')
  })

  it('l’elenco dei non letti si percorre con le frecce: una voce alla volta nel giro del Tab', async () => {
    const user = userEvent.setup()
    const docs = fakeDocs({
      status: idle({ ready: 1, skipped: 3, total: 4 }),
      skipped: [
        { name: 'a.pdf', reason: 'damaged', folder: '/Uno' },
        { name: 'b.pdf', reason: 'empty', folder: '/Uno' },
        { name: 'c.pdf', reason: 'protected', folder: null },
      ],
    })
    await show(docs)
    const button = screen.getByRole('button', { name: /^Non letti/ })
    await user.click(button)
    const list = await screen.findByRole('list', { name: 'Non letti' })
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(3))
    const items = within(list).getAllByRole('listitem')
    expect(items.map((li) => li.getAttribute('tabindex'))).toEqual(['0', '-1', '-1'])
    // Tab dal pulsante porta alla prima voce, che si legge con nome e motivo.
    await user.tab()
    expect(document.activeElement).toBe(items[0])
    await user.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(items[1])
    expect(items.map((li) => li.getAttribute('tabindex'))).toEqual(['-1', '0', '-1'])
    await user.keyboard('{End}')
    expect(document.activeElement).toBe(items[2])
    await user.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(items[2])
    await user.keyboard('{Home}')
    expect(document.activeElement).toBe(items[0])
    await user.keyboard('{ArrowUp}')
    expect(document.activeElement).toBe(items[0])
    // Shift+Tab torna al pulsante: la lista è una fermata sola.
    await user.tab({ shift: true })
    expect(document.activeElement).toBe(button)
  })

  it('l’elenco aperto si richiede di nuovo quando cambiano le cartelle', async () => {
    const user = userEvent.setup()
    const docs = fakeDocs({ status: idle({ ready: 1, skipped: 1, total: 2 }), folders: [{ path: '/Uno', recursive: true, authorized: true }] })
    await show(docs)
    await user.click(screen.getByRole('button', { name: /^Non letti/ }))
    await waitFor(() => expect(docs.calls.filter((c) => c === 'skipped')).toHaveLength(1))
    await user.click(screen.getByRole('button', { name: 'Togli la cartella /Uno' }))
    await waitFor(() => expect(docs.calls.filter((c) => c === 'skipped')).toHaveLength(2))
  })

  it('chiusa la sezione con annunci in attesa, il promemoria si ferma e non annuncia più', async () => {
    const clock = fakeClock()
    const docs = fakeDocs()
    const view = await show(docs, clock)
    docs.emit(idle({ reading: 3, total: 3 }))
    expect(clock.pending()).toBeGreaterThan(0)
    const region = document.querySelector('[data-documents-live]')
    const errors: unknown[] = []
    const original = console.error
    console.error = (...args: unknown[]) => void errors.push(args)
    try {
      view.unmount()
      expect(clock.pending()).toBe(0)
      clock.advance(SAME_MOMENT_MS * 2 + 60_000)
    } finally {
      console.error = original
    }
    expect(errors).toEqual([])
    // La regione se ne va con la sezione, e nessun annuncio è arrivato.
    expect(region?.isConnected).toBe(false)
    expect(region?.textContent).toBe('')
  })

  it('i non letti dicono la cartella, e due file con lo stesso nome in cartelle diverse restano due', async () => {
    const user = userEvent.setup()
    const docs = fakeDocs({
      status: idle({ ready: 1, skipped: 3, total: 4 }),
      skipped: [
        { name: 'a.pdf', reason: 'damaged', folder: '/Uno' },
        { name: 'a.pdf', reason: 'empty', folder: '/Due' },
        { name: 'b.pdf', reason: 'too-large', folder: null },
      ],
    })
    await show(docs)
    await user.click(screen.getByRole('button', { name: /^Non letti/ }))
    const list = await screen.findByRole('list', { name: 'Non letti' })
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(3))
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'a.pdf, in /Uno: file rovinato',
      'a.pdf, in /Due: senza testo',
      'b.pdf, tra i file caricati: troppo grande',
    ])
  })

  it('i non letti si mostrano fino a 200, poi «e altri N»', async () => {
    const user = userEvent.setup()
    const many = Array.from({ length: 250 }, (_, i) => ({ name: `f${i}.pdf`, reason: 'empty', folder: '/Uno' }))
    const docs = fakeDocs({ status: idle({ skipped: 250, total: 250 }), skipped: many })
    await show(docs)
    await user.click(screen.getByRole('button', { name: /^Non letti/ }))
    const list = await screen.findByRole('list', { name: 'Non letti' })
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(201))
    expect(within(list).getAllByRole('listitem').at(-1)?.textContent).toBe('e altri 50')
  })

  it('i non letti si richiedono all’apertura e alla fine della lettura, non a ogni stato', async () => {
    const user = userEvent.setup()
    const docs = fakeDocs({ status: idle({ ready: 1, skipped: 1, reading: 30, total: 32 }) })
    await show(docs)
    await user.click(screen.getByRole('button', { name: /^Non letti/ }))
    await waitFor(() => expect(docs.calls.filter((c) => c === 'skipped')).toHaveLength(1))
    for (let i = 2; i < 12; i++) docs.emit(idle({ ready: 1, skipped: i, reading: 30 - i, total: 32 }))
    expect(docs.calls.filter((c) => c === 'skipped')).toHaveLength(1)
    docs.emit(idle({ ready: 20, skipped: 12, reading: 0, total: 32 }))
    await waitFor(() => expect(docs.calls.filter((c) => c === 'skipped')).toHaveLength(2))
  })

  it('se la lettura è già in corso all’apertura dice a che punto è, non che è iniziata', async () => {
    const clock = fakeClock()
    const docs = fakeDocs({ status: idle({ ready: 5, reading: 35, total: 40 }) })
    render(<Documents t={t} api={docs.api} projectFile={FILE} clock={clock} />)
    await screen.findByText(/document[oi] pront/)
    clock.advance(SAME_MOMENT_MS)
    await waitFor(() => expect(document.querySelector('[data-documents-live]')?.textContent).toBe('Documenti: 5 di 40'))
  })

  it('dopo Togli su una cartella il fuoco va alla riga accanto, poi al titolo dell’elenco', async () => {
    const user = userEvent.setup()
    const docs = fakeDocs({
      folders: [
        { path: '/Uno', recursive: true, authorized: true },
        { path: '/Due', recursive: true, authorized: true },
      ],
    })
    await show(docs)
    await user.click(screen.getByRole('button', { name: 'Togli la cartella /Uno' }))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Togli la cartella /Due' })))
    await user.click(screen.getByRole('button', { name: 'Togli la cartella /Due' }))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Cartelle collegate: 0' })))
  })

  it('dopo Togli su un file caricato il fuoco va al file accanto, poi al titolo', async () => {
    const user = userEvent.setup()
    const docs = fakeDocs({ uploads: ['a.txt', 'b.txt'] })
    await show(docs)
    await user.click(screen.getByRole('button', { name: 'Togli il file b.txt' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Togli' }))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Togli il file a.txt' })))
    await user.click(screen.getByRole('button', { name: 'Togli il file a.txt' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Togli' }))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'File caricati: 0' })))
  })

  it('dopo Autorizza il fuoco va al Togli della stessa cartella', async () => {
    const user = userEvent.setup()
    const docs = fakeDocs({ folders: [{ path: '/Altrove', recursive: true, authorized: false }] })
    await show(docs)
    await user.click(screen.getByRole('button', { name: 'Autorizza la cartella /Altrove' }))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Togli la cartella /Altrove' })))
  })

  it('l’errore di un comando si vede, non solo si sente, e sparisce al successo seguente', async () => {
    const user = userEvent.setup()
    const docs = fakeDocs()
    docs.api.upload = async () => ({ ok: false, message: 'I file non si sono potuti copiare nei Documenti.' })
    await show(docs)
    await user.click(screen.getByRole('button', { name: 'Carica file' }))
    const note = await screen.findByText('I file non si sono potuti copiare nei Documenti.', { selector: '.documents-note' })
    expect(note.closest('[data-documents-live]')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Metti in pausa' }))
    await waitFor(() => expect(screen.queryByText('I file non si sono potuti copiare nei Documenti.', { selector: '.documents-note' })).toBeNull())
  })

  it('mentre una richiesta è in corso i comandi non ripartono', async () => {
    const user = userEvent.setup()
    const docs = fakeDocs()
    let finish: (value: { ok: true; added: string | null }) => void = () => {}
    let asked = 0
    docs.api.addFolder = () => {
      asked++
      return new Promise((resolve) => (finish = resolve))
    }
    await show(docs)
    const button = screen.getByRole('button', { name: 'Collega cartella' })
    await user.click(button)
    const other = screen.getByRole('button', { name: 'Carica file' })
    expect(other.getAttribute('aria-disabled')).toBe('true')
    expect(other.hasAttribute('disabled')).toBe(false)
    await user.click(button)
    await user.click(other)
    expect(asked).toBe(1)
    expect(docs.calls).not.toContain('upload')
    await act(async () => finish({ ok: true, added: null }))
    await waitFor(() => expect(other.getAttribute('aria-disabled')).not.toBe('true'))
  })

  it('il riepilogo non si ripete quando il fuoco torna da una finestra di sistema o da una conferma', async () => {
    const user = userEvent.setup()
    const docs = fakeDocs()
    await show(docs)
    const said = spoken()
    const button = screen.getByRole('button', { name: 'Carica file' })
    // La finestra di Arnia torna in primo piano: il fuoco arriva senza un elemento di partenza.
    act(() => button.focus())
    await settle()
    expect(said).toEqual([])
    await user.click(screen.getByRole('button', { name: 'Rileggi tutto' }))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Rileggi tutto' })))
    await settle()
    expect(said).toEqual([])
  })

  it('il riepilogo non si ripete quando il fuoco torna dalla conferma dopo averla confermata con il pulsante', async () => {
    const user = userEvent.setup()
    const docs = fakeDocs()
    await show(docs)
    const said = spoken()
    const opener = screen.getByRole('button', { name: 'Rileggi tutto' })
    await user.click(opener)
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Rileggi tutto' }))
    await waitFor(() => expect(document.activeElement).toBe(opener))
    await waitFor(() => expect(said).toContain('Rilettura di tutti i documenti avviata.'))
    await settle()
    expect(said).not.toContain('0 documenti pronti')
  })

  it('collegando una cartella si sentono tutti e due gli annunci: collegata e lettura iniziata', async () => {
    // Trovato con VoiceOver: i due annunci arrivavano insieme e nella regione restava solo l'ultimo.
    const user = userEvent.setup()
    const docs = fakeDocs()
    const add = docs.api.addFolder
    docs.api.addFolder = async (file) => {
      const reply = await add(file)
      docs.state.status = idle({ reading: 5, total: 5 })
      return reply
    }
    const clock = fakeClock()
    await show(docs, clock)
    const said = spoken()
    await user.click(screen.getByRole('button', { name: 'Collega cartella' }))
    await waitFor(() => expect(docs.calls).toContain('addFolder'))
    await settle()
    clock.advance(SAME_MOMENT_MS)
    await waitFor(() => expect(said).toHaveLength(1))
    // Insieme, in un elemento solo: nessuno dei due si perde e nessuno si ripete.
    expect(said[0]).toContain('Cartella /Documenti/Nuovi collegata')
    expect(said[0]).toContain('Lettura dei documenti iniziata: 5 da leggere')
    // Un annuncio più tardi, da solo: nella regione non restano quelli di prima.
    clock.advance(2000)
    docs.emit(idle({ ready: 5, total: 5 }))
    clock.advance(SAME_MOMENT_MS)
    await settle()
    expect(document.querySelector('[data-documents-live]')?.textContent).toBe('Documenti pronti: 5, non letti: 0')
  })

  it('dopo «Autorizza» nella regione restano «lettura iniziata» e «autorizzata», arrivati a pochi istanti', async () => {
    // Trovato con VoiceOver: l'annuncio arrivato subito dopo sostituiva il primo prima che venisse letto.
    const user = userEvent.setup()
    const docs = fakeDocs({ folders: [{ path: '/Altrove/Archivio', recursive: true, authorized: false }] })
    const authorize = docs.api.authorize
    docs.api.authorize = async (file, path) => {
      const reply = await authorize(file, path)
      docs.state.status = idle({ reading: 21, total: 21 })
      return reply
    }
    await show(docs)
    const region = document.querySelector('[data-documents-live]')!
    await user.click(screen.getByRole('button', { name: 'Autorizza la cartella /Altrove/Archivio' }))
    await waitFor(() => expect(region.textContent).toContain('autorizzata su questo computer'))
    expect(region.textContent).toContain('Lettura dei documenti iniziata: 21 da leggere')
    // Insieme, in un elemento solo: ogni lettore li dice una volta.
    expect(region.querySelectorAll('p')).toHaveLength(1)
  })

  it('gli annunci di uno stesso momento si dicono insieme, in un solo elemento nuovo della regione', async () => {
    // Con la regione non atomica e un elemento per annuncio Grillo diceva «A», poi «A B»: rileggeva tutta la regione.
    // Ora gli annunci si raccolgono per un attimo e si dicono una volta sola, insieme, in un elemento nuovo.
    const docs = fakeDocs()
    await show(docs)
    const region = document.querySelector('[data-documents-live]')!
    const said = spoken()
    docs.emit(idle({ reading: 5, total: 5 }))
    docs.emit(idle({ ready: 5, total: 5 }))
    await waitFor(() => expect(said).toHaveLength(1))
    expect(said[0]).toBe('Lettura dei documenti iniziata: 5 da leggere Documenti pronti: 5, non letti: 0')
    expect(region.querySelectorAll('p')).toHaveLength(1)
    expect(region.getAttribute('aria-atomic')).toBe('true')
    // Uno che arriva dopo si dice da solo: al posto del gruppo di prima, non in coda.
    docs.emit(idle({ ready: 5, reading: 3, total: 8 }))
    await waitFor(() => expect(said).toHaveLength(2))
    expect(said[1]).toBe('Lettura dei documenti iniziata: 3 da leggere')
    expect(region.textContent).toBe('Lettura dei documenti iniziata: 3 da leggere')
  })

  it('un annuncio non aspetta più di un attimo', async () => {
    const docs = fakeDocs()
    await show(docs)
    const said = spoken()
    const start = performance.now()
    docs.emit(idle({ reading: 5, total: 5 }))
    await waitFor(() => expect(said).toHaveLength(1))
    expect(performance.now() - start).toBeLessThan(SAME_MOMENT_MS + 200)
  })

  it('il comando appena premuto non diventa «non disponibile»: lo screen reader lo direbbe subito dopo Invio', async () => {
    // Trovato con NVDA e Grillo: dopo ogni Invio si sentiva «non disponibile», prima dell'annuncio del comando.
    const user = userEvent.setup()
    const docs = fakeDocs()
    let finish: (value: { ok: true; added: string | null }) => void = () => {}
    let asked = 0
    docs.api.addFolder = () => {
      asked++
      return new Promise((resolve) => (finish = resolve))
    }
    await show(docs)
    const button = screen.getByRole('button', { name: 'Collega cartella' })
    await user.click(button)
    expect(button.hasAttribute('aria-disabled')).toBe(false)
    // Gli altri sì: chi ci arriva con Tab sa che adesso non fanno nulla.
    expect(screen.getByRole('button', { name: 'Carica file' }).getAttribute('aria-disabled')).toBe('true')
    // E premuto di nuovo non riparte.
    await user.click(button)
    expect(asked).toBe(1)
    await act(async () => finish({ ok: true, added: null }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Carica file' }).hasAttribute('aria-disabled')).toBe(false))
  })

  it('una cartella non scelta (finestra annullata) non fa rileggere il progetto', async () => {
    const user = userEvent.setup()
    const docs = fakeDocs()
    docs.api.addFolder = async () => ({ ok: true, added: null })
    const after: string[] = []
    render(<Documents t={t} api={docs.api} projectFile={FILE} afterChange={async () => void after.push('dopo')} />)
    await screen.findByText(/document[oi] pront/)
    await user.click(screen.getByRole('button', { name: 'Collega cartella' }))
    await waitFor(() => expect(docs.calls.filter((c) => c.startsWith('status'))).toHaveLength(2))
    expect(after).toEqual([])
  })

  it('ogni motivo ha le sue parole in italiano e in inglese', () => {
    const en = translator('en')
    for (const reason of SKIP_REASONS) {
      expect(t(`documents.reason.${reason}`)).toMatch(/\w/)
      expect(en(`documents.reason.${reason}`)).toMatch(/\w/)
      expect(en(`documents.reason.${reason}`)).not.toBe(t(`documents.reason.${reason}`))
    }
  })

  it('Rileggi tutto chiede conferma', async () => {
    const user = userEvent.setup()
    const docs = fakeDocs({ status: idle({ ready: 3, total: 3 }) })
    const dialogs: boolean[] = []
    render(<Documents t={t} api={docs.api} projectFile={FILE} onDialog={(open) => dialogs.push(open)} />)
    await screen.findByText('3 documenti pronti')
    const button = screen.getByRole('button', { name: 'Rileggi tutto' })
    await user.click(button)
    const dialog = screen.getByRole('dialog', { name: 'Rileggere tutti i documenti?' })
    expect(dialog.contains(document.activeElement)).toBe(true)
    expect(docs.calls).not.toContain('rebuild')
    // Esc rinuncia, e il fuoco torna al pulsante.
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(button)
    expect(docs.calls).not.toContain('rebuild')
    await user.click(button)
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Rileggi tutto' }))
    await waitFor(() => expect(docs.calls).toContain('rebuild'))
    expect(dialogs).toEqual([true, false, true, false])
  })

  it('Togli su una cartella toglie solo il collegamento, e lo dice', async () => {
    const user = userEvent.setup()
    const docs = fakeDocs({ folders: [{ path: '/Documenti/Contratti', recursive: true, authorized: true }] })
    await show(docs)
    const said = spoken()
    await user.click(screen.getByRole('button', { name: 'Togli la cartella /Documenti/Contratti' }))
    await waitFor(() => expect(docs.calls).toContain('removeFolder /Documenti/Contratti'))
    await waitFor(() => expect(said.join(' ')).toContain('i suoi file restano dove sono'))
  })

  it('Togli su un file caricato chiede conferma e dice che l’originale resta', async () => {
    const user = userEvent.setup()
    const docs = fakeDocs({ uploads: ['nota.txt'] })
    await show(docs)
    await user.click(screen.getByRole('button', { name: 'Togli il file nota.txt' }))
    const dialog = screen.getByRole('dialog', { name: 'Togliere nota.txt?' })
    expect(dialog.textContent).toContain('Il file originale, dove l’hai preso, resta com’è.')
    expect(docs.calls).not.toContain('removeUpload nota.txt')
    await user.click(within(dialog).getByRole('button', { name: 'Togli' }))
    await waitFor(() => expect(docs.calls).toContain('removeUpload nota.txt'))
  })

  it('sotto File caricati c’è sempre la frase che restano sul computer dove sono stati caricati', async () => {
    const docs = fakeDocs()
    await show(docs)
    expect(screen.getByRole('heading', { name: 'File caricati: 0' })).toBeTruthy()
    expect(screen.getByText('I file caricati restano sul computer dove sono stati caricati: non viaggiano con il file del progetto. Su un altro computer qui non ci sono.')).toBeTruthy()
  })

  it('una cartella da autorizzare ha «Autorizza», che autorizza proprio quella', async () => {
    const user = userEvent.setup()
    const docs = fakeDocs({ folders: [{ path: '/Altrove/Archivio', recursive: true, authorized: false }] })
    await show(docs)
    const said = spoken()
    expect(screen.getByText(/da autorizzare/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Autorizza la cartella /Altrove/Archivio' }))
    await waitFor(() => expect(docs.calls).toContain('authorize /Altrove/Archivio'))
    expect(docs.calls).not.toContain('addFolder')
    await waitFor(() => expect(said).toContain('Cartella /Altrove/Archivio autorizzata su questo computer.'))
    expect(screen.queryByText(/da autorizzare/)).toBeNull()
  })

  it('dopo «Autorizza», «Togli la cartella» e «Togli» il fuoco si sposta prima dell’annuncio', async () => {
    // Trovato con Grillo: il fuoco che arrivava su «Togli» subito dopo interrompeva «Cartella … autorizzata».
    const user = userEvent.setup()
    const docs = fakeDocs({
      folders: [
        { path: '/Altrove/Archivio', recursive: true, authorized: false },
        { path: '/Casa', recursive: true, authorized: true },
      ],
      uploads: ['a.txt', 'b.txt'],
    })
    await show(docs)
    const region = document.querySelector('[data-documents-live]')!
    /** Che cosa diceva la regione degli annunci quando il fuoco è arrivato sul controllo. */
    const atFocus = (name: string) =>
      new Promise<string>((resolve) => {
        const el = screen.getByRole(name.startsWith('File') ? 'heading' : 'button', { name })
        el.addEventListener('focus', () => resolve(region.textContent ?? ''), { once: true })
      })

    let heard = atFocus('Togli la cartella /Altrove/Archivio')
    await user.click(screen.getByRole('button', { name: 'Autorizza la cartella /Altrove/Archivio' }))
    expect(await heard).not.toContain('autorizzata')
    await waitFor(() => expect(region.textContent).toBe('Cartella /Altrove/Archivio autorizzata su questo computer.'))

    heard = atFocus('Togli la cartella /Casa')
    await user.click(screen.getByRole('button', { name: 'Togli la cartella /Altrove/Archivio' }))
    expect(await heard).not.toContain('scollegata')
    await waitFor(() => expect(region.textContent).toContain('scollegata'))

    heard = atFocus('Togli il file b.txt')
    await user.click(screen.getByRole('button', { name: 'Togli il file a.txt' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Togli' }))
    expect(await heard).not.toContain('tolto')
    await waitFor(() => expect(region.textContent).toContain('File a.txt tolto'))
  })

  it('se nella finestra si sceglie un’altra cartella, Autorizza lo dice e non cambia nulla', async () => {
    const user = userEvent.setup()
    const docs = fakeDocs({ folders: [{ path: '/Altrove/Archivio', recursive: true, authorized: false }], refuseAuthorize: true })
    await show(docs)
    const said = spoken()
    await user.click(screen.getByRole('button', { name: 'Autorizza la cartella /Altrove/Archivio' }))
    await waitFor(() => expect(said).toContain('Hai scelto un’altra cartella.'))
    expect(screen.getByText(/da autorizzare/)).toBeTruthy()
  })

  it('senza sqlite-vec o senza modello, lo stato del processo fa vedere la nota giusta', async () => {
    const docs = fakeDocs({ status: { ...idle({ ready: 3, total: 3 }), vectors: 'assenti' } })
    await show(docs)
    expect(document.body.textContent).toContain(t('documents.vectors.assenti'))
  })

  it('un evento di stato si accetta con il modo di ricerca valido, non con uno sconosciuto', () => {
    const status = idle({ ready: 1, total: 1 })
    expect(documentsStatusOf({ projectFile: FILE, status: { ...status, vectors: 'memoria' } })?.status.vectors).toBe('memoria')
    expect(documentsStatusOf({ projectFile: FILE, status: { ...status, vectors: 'veloce' } })).toBeNull()
    expect(documentsStatusOf({ projectFile: FILE, status })).not.toBeNull()
  })

  it('Metti in pausa diventa Riprendi', async () => {
    const user = userEvent.setup()
    const docs = fakeDocs({ status: idle({ reading: 4, total: 4 }) })
    await show(docs)
    await user.click(screen.getByRole('button', { name: 'Metti in pausa' }))
    await waitFor(() => expect(docs.calls).toContain('pause'))
    docs.emit(idle({ reading: 4, total: 4, paused: true }))
    await user.click(screen.getByRole('button', { name: 'Riprendi' }))
    await waitFor(() => expect(docs.calls).toContain('resume'))
  })

  it('dice lo stato che conta: processo fermo, ricerca solo per parole, OCR assente, limite raggiunto', async () => {
    const stopped = fakeDocs({ message: 'I Documenti non sono disponibili: il loro processo si è fermato troppe volte. Riprova tra qualche minuto.' })
    const { unmount } = render(<Documents t={t} api={stopped.api} projectFile={FILE} />)
    expect(await screen.findByText(/si è fermato troppe volte/)).toBeTruthy()
    unmount()
    const docs = fakeDocs({ status: { ...idle({ ready: 3, total: 3, needsVectors: true, ocrUnavailable: true, truncated: true }) } })
    await show(docs)
    const text = document.body.textContent ?? ''
    expect(text).toContain(t('documents.vectors.assenti'))
    expect(text).toContain(t('documents.ocrUnavailable'))
    expect(text).toContain(t('documents.truncated'))
  })

  it('la ricerca più lenta si dice, senza allarmare', async () => {
    const docs = fakeDocs({ status: { ...idle({ ready: 3, total: 3 }), vectors: 'memoria' } })
    await show(docs)
    expect(document.body.textContent).toContain(t('documents.vectors.memoria'))
  })

  it('senza un file nella cartella dei progetti dice di salvarlo', () => {
    const docs = fakeDocs()
    render(<Documents t={t} api={docs.api} projectFile={null} />)
    expect(screen.getByText(t('documents.noFile'))).toBeTruthy()
    expect(docs.calls).toEqual([])
  })

  it('nessun problema di accessibilità', async () => {
    const user = userEvent.setup()
    const docs = fakeDocs({
      status: idle({ ready: 5, reading: 1, skipped: 2, total: 8, needsVectors: true }),
      folders: [
        { path: '/Documenti/Contratti', recursive: true, authorized: true },
        { path: '/Altrove/Archivio', recursive: true, authorized: false },
      ],
      uploads: ['nota.txt'],
    })
    const { container } = await show(docs)
    await user.click(screen.getByRole('button', { name: /^Non letti/ }))
    await screen.findByRole('list', { name: 'Non letti' })
    const rules = { 'color-contrast': { enabled: false }, region: { enabled: false } }
    expect((await axe.run(container, { rules })).violations).toEqual([])
    await user.click(screen.getByRole('button', { name: 'Rileggi tutto' }))
    expect((await axe.run(screen.getByRole('dialog'), { rules })).violations).toEqual([])
  })
})

/** Un progetto senza problemi: Domanda → Risposta. */
const clean: Project = {
  ...emptyProject('Pulito'),
  id: 'p-pulito000001',
  modules: [
    { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Che cosa?' } },
    { id: 'risposta', type: 'output', name: 'Risposta', config: { format: 'plain' } },
  ],
  connections: [{ from: { module: 'domanda', port: 'text' }, to: { module: 'risposta', port: 'text' } }],
}

/** L'editor con la cartella dei progetti finta: il file su "disco" è `files[FILE]`. */
/** `slow`: le risposte di status aspettano questa promessa (un processo dei documenti appena partito). */
function editor(project: Project = clean, folders: DocumentFolderInfo[] = [], slow?: Promise<void>) {
  const docs = fakeDocs({ folders })
  if (slow) {
    const status = docs.api.status
    docs.api.status = async (file) => {
      await slow
      return status(file)
    }
  }
  const files: Record<string, string> = { [FILE]: serializeProject(project) }
  const order: string[] = []
  // Collegare una cartella scrive nel file del progetto, come fa il principale.
  docs.api.addFolder = async () => {
    order.push('addFolder')
    const onDisk = JSON.parse(files[FILE]) as Project
    files[FILE] = serializeProject({ ...onDisk, documents: { folders: [{ path: '/Documenti/Nuovi', recursive: true }] } })
    docs.state.folders = [{ path: '/Documenti/Nuovi', recursive: true, authorized: true }]
    return { ok: true, added: '/Documenti/Nuovi' }
  }
  const shell = fakeShellServices({}, files, {
    documents: docs.api,
    saveProject: async (path, text) => {
      order.push('save')
      files[FILE] = text
      return path
    },
  })
  render(<App lang="it" services={shell.services} opened={{ path: `/Arnia/${FILE}`, text: files[FILE], origin: 'this-computer' }} />)
  return { docs, files, order }
}

const zoneOf = (el: Element | null) => el?.closest('section')?.querySelector('h2')?.textContent

describe('la sezione Documenti nell’editor', () => {
  it('F6 raggiunge la sezione Documenti', async () => {
    const user = userEvent.setup()
    editor()
    await screen.findByRole('region', { name: 'Documenti' })
    await waitFor(() => expect(zoneOf(document.activeElement)).toBe('Struttura'))
    await user.keyboard('{F6}')
    expect(zoneOf(document.activeElement)).toBe('Documenti')
    await user.keyboard('{F6}')
    expect(zoneOf(document.activeElement)).toBe('Proprietà')
  })

  it('senza i Documenti nei servizi la sezione non c’è', () => {
    render(<App lang="it" initial={clean} />)
    expect(screen.queryByRole('region', { name: 'Documenti' })).toBeNull()
  })

  it('una modifica non salvata e la cartella nuova sopravvivono tutte e due', async () => {
    const user = userEvent.setup()
    const { files, order } = editor()
    const zone = await screen.findByRole('region', { name: 'Documenti' })
    const field = screen.getByLabelText<HTMLInputElement>('Domanda da mostrare (obbligatorio)')
    await user.clear(field)
    await user.type(field, 'Quale contratto?')
    await user.click(within(zone).getByRole('button', { name: 'Collega cartella' }))
    await waitFor(() => expect(order).toEqual(['save', 'addFolder']))
    // Il file ha la modifica, salvata prima, e la cartella, scritta dopo.
    let onDisk = JSON.parse(files[FILE]) as Project
    expect(onDisk.modules[0].config.question).toBe('Quale contratto?')
    expect(onDisk.documents?.folders.map((f) => f.path)).toEqual(['/Documenti/Nuovi'])
    await within(zone).findByText('/Documenti/Nuovi')
    // L'editor ora conosce la cartella: un salvataggio dopo un'altra modifica non la cancella.
    await waitFor(() => expect(document.title).toBe('Pulito — Arnia'))
    await user.type(field, ' Ora.')
    await user.keyboard('{Control>}s{/Control}')
    await waitFor(() => expect(order).toEqual(['save', 'addFolder', 'save']))
    onDisk = JSON.parse(files[FILE]) as Project
    expect(onDisk.modules[0].config.question).toBe('Quale contratto? Ora.')
    expect(onDisk.documents?.folders.map((f) => f.path)).toEqual(['/Documenti/Nuovi'])
  })

  it('con la conferma aperta l’editor dietro è inert, e alla chiusura il fuoco torna al pulsante', async () => {
    const user = userEvent.setup()
    editor()
    const zone = await screen.findByRole('region', { name: 'Documenti' })
    const button = within(zone).getByRole('button', { name: 'Rileggi tutto' })
    await user.click(button)
    expect(screen.getByRole('dialog', { name: 'Rileggere tutti i documenti?' })).toBeTruthy()
    expect(document.querySelector('main')?.hasAttribute('inert')).toBe(true)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(document.activeElement).toBe(button))
    expect(document.querySelector('main')?.hasAttribute('inert')).toBe(false)
  })

  it('chiudendo la conferma il fuoco torna al pulsante subito, a editor già attivo (non passa dal corpo della pagina)', async () => {
    // Trovato con NVDA: chiusa la conferma con Esc o con «Togli», il fuoco tornava quando l'editor era ancora inert,
    // si perdeva per un attimo e NVDA leggeva la barra dei comandi («Aggiungi modulo») prima di tornare nella sezione.
    const user = userEvent.setup()
    editor()
    const zone = await screen.findByRole('region', { name: 'Documenti' })
    const button = within(zone).getByRole('button', { name: 'Rileggi tutto' })
    await user.click(button)
    const main = document.querySelector('main')!
    let inertOnReturn: boolean | null = null
    const seen = () => {
      if (document.activeElement === button && inertOnReturn === null) inertOnReturn = main.hasAttribute('inert')
    }
    button.addEventListener('focus', seen)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(document.activeElement).toBe(button))
    expect(inertOnReturn).toBe(false)
    // Lo stesso confermando.
    inertOnReturn = null
    await user.click(button)
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Rileggi tutto' }))
    await waitFor(() => expect(document.activeElement).toBe(button))
    button.removeEventListener('focus', seen)
    expect(inertOnReturn).toBe(false)
  })

  it('confermando «Togli» il pulsante da cui si è partiti non si annuncia «non disponibile»', async () => {
    const user = userEvent.setup()
    const docs = fakeDocs({ uploads: ['a.txt', 'b.txt'] })
    let finish: (value: { ok: true }) => void = () => {}
    docs.api.removeUpload = () => new Promise((resolve) => (finish = resolve))
    await show(docs)
    const opener = screen.getByRole('button', { name: 'Togli il file a.txt' })
    await user.click(opener)
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Togli' }))
    expect(opener.hasAttribute('aria-disabled')).toBe(false)
    expect(screen.getByRole('button', { name: 'Togli il file b.txt' }).getAttribute('aria-disabled')).toBe('true')
    await act(async () => finish({ ok: true }))
  })

  it('entrando nella sezione con F6 si sente il riepilogo', async () => {
    // Con aria-describedby sul gruppo NVDA lo diceva solo la prima volta, Grillo mai: ora è un annuncio.
    const user = userEvent.setup()
    editor()
    const zone = await screen.findByRole('region', { name: 'Documenti' })
    await within(zone).findByText('0 documenti pronti')
    await waitFor(() => expect(zoneOf(document.activeElement)).toBe('Struttura'))
    const said = spoken()
    await user.keyboard('{F6}')
    await settle()
    expect(said).toEqual(['0 documenti pronti'])
    // Dentro la sezione, da un comando all'altro, non si ripete.
    await user.tab()
    await settle()
    expect(said).toEqual(['0 documenti pronti'])
    // Fuori e di nuovo dentro: si sente di nuovo.
    await user.keyboard('{Shift>}{F6}{/Shift}')
    await user.keyboard('{F6}')
    await settle()
    expect(said).toEqual(['0 documenti pronti', '0 documenti pronti'])
  })

  it('se nel frattempo il file è di un altro progetto, le sue cartelle non entrano in questo', async () => {
    const user = userEvent.setup()
    const { files, docs } = editor()
    docs.api.addFolder = async () => {
      files[FILE] = serializeProject({ ...clean, id: 'p-altro0000001', documents: { folders: [{ path: '/Di/Altri', recursive: true }] } })
      return { ok: true, added: '/Di/Altri' }
    }
    const zone = await screen.findByRole('region', { name: 'Documenti' })
    await user.click(within(zone).getByRole('button', { name: 'Collega cartella' }))
    await waitFor(() => expect(docs.calls.filter((c) => c.startsWith('status'))).toHaveLength(2))
    // Salvare ora riscrive il progetto aperto, senza le cartelle dell'altro.
    const field = screen.getByLabelText<HTMLInputElement>('Domanda da mostrare (obbligatorio)')
    await user.type(field, ' Ora.')
    await user.keyboard('{Control>}s{/Control}')
    await waitFor(() => expect((JSON.parse(files[FILE]) as Project).id).toBe(clean.id))
    expect((JSON.parse(files[FILE]) as Project).documents).toBeUndefined()
  })

  it('aprendo il progetto, il numero dei problemi aspetta le autorizzazioni delle cartelle', async () => {
    editor({ ...clean, documents: { folders: [{ path: '/Altrove/Archivio', recursive: true }] } }, [
      { path: '/Altrove/Archivio', recursive: true, authorized: false },
    ])
    const opened = () => screen.queryAllByRole('status').map((s) => s.textContent?.trim() ?? '').find((x) => x.includes('aperto'))
    await waitFor(() => expect(opened()).toBeTruthy())
    // Il primo annuncio è già quello giusto: non «0 problemi» e poi un numero diverso nella barra.
    expect(opened()).toBe('Progetto Pulito aperto. 2 moduli, 1 problema.')
  })

  it('se le autorizzazioni arrivano dopo l\'attesa, il numero corretto dei problemi si dice una volta', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] })
    try {
      let ready!: () => void
      const slow = new Promise<void>((resolve) => (ready = resolve))
      editor({ ...clean, documents: { folders: [{ path: '/Altrove/Archivio', recursive: true }] } }, [
        { path: '/Altrove/Archivio', recursive: true, authorized: false },
      ], slow)
      const statuses = () => screen.queryAllByRole('status').map((s) => s.textContent?.trim() ?? '')
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000)
      })
      // Passata l'attesa si apre senza sapere delle cartelle.
      await waitFor(() => expect(statuses()).toContain('Progetto Pulito aperto. 2 moduli, 0 problemi.'))
      await act(async () => {
        ready()
        await vi.advanceTimersByTimeAsync(10)
      })
      await waitFor(() => expect(statuses()).toContain('Con le autorizzazioni delle cartelle: 1 problema.'))
    } finally {
      vi.useRealTimers()
    }
  })

  it('una cartella non autorizzata su questo computer è un problema del progetto', async () => {
    editor({ ...clean, documents: { folders: [{ path: '/Altrove/Archivio', recursive: true }] } }, [
      { path: '/Altrove/Archivio', recursive: true, authorized: false },
    ])
    const problems = await screen.findByRole('region', { name: 'Problemi' })
    expect(problems.textContent).toContain('la cartella /Altrove/Archivio non è autorizzata su questo computer')
  })
})
