// La sezione Memoria dell'editor: i quaderni del progetto con quanti ricordi hanno, i ricordi del quaderno scelto dal
// più recente, la ricerca (la stessa del modulo Ricordi), la lettura e la modifica, e i comandi sui quaderni.
//
// Come nella sezione Documenti, gli annunci hanno una sola regione cortese e atomica fuori dall'editor, e quelli di
// uno stesso momento si dicono insieme (SAME_MOMENT_MS). Dopo ogni finestra il fuoco torna in un punto sensato: chi
// l'ha aperta se si annulla, altrimenti la voce toccata, o la sua vicina, o il titolo dell'elenco.
//
// Rinominare un quaderno cambia anche i moduli di questo progetto che lo usano: è una modifica del progetto, con
// annullamento, che fa chi usa la sezione (onRename). Eliminare un quaderno i moduli non li tocca.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { MEMORY_MAX_CHARS, NOTEBOOK_MAX, NOTEBOOK_WARN, normalizeNotebook } from '../../../shared/memory'
import type { Lang } from '../../../shared/modules'
import { Dialog } from '../Dialog'
import type { MessageKey, Translate } from '../i18n'
import type { MemoryApi, MemoryCursor, MemoryEntry, MemoryFailure, NotebookInfo } from '../services'
import { SAME_MOMENT_MS, SYSTEM_CLOCK, type Clock } from './Documents'

/** Quanti caratteri della prima riga si mostrano nell'elenco. */
const LINE_MAX = 120

const count = (t: Translate, key: string, n: number, params: Record<string, string> = {}) =>
  t(`${key}.${n === 1 ? 'one' : 'other'}` as MessageKey, { ...params, n: String(n) })

/** La prima riga con del testo, accorciata. */
export function firstLine(text: string): string {
  const line = text.split('\n').find((l) => l.trim() !== '')?.trim() ?? ''
  const chars = [...line]
  return chars.length > LINE_MAX ? `${chars.slice(0, LINE_MAX - 1).join('')}…` : line
}

/** Da dove viene il ricordo, in parole, con il segno «prova». */
export function originText(t: Translate, m: Pick<MemoryEntry, 'origin' | 'originName' | 'test'>): string {
  const base = m.origin === 'automation' ? t('memory.origin.automation', { name: m.originName ?? '' }) : t(`memory.origin.${m.origin}` as MessageKey)
  return m.test ? t('memory.origin.test', { origin: base }) : base
}

/** Un quaderno nell'elenco: `unused` se lo nominano solo i moduli del progetto e non ha ancora ricordi. */
type Listed = NotebookInfo & { unused?: boolean }

/** I quaderni dell'archivio più quelli nominati dai moduli che nell'archivio non ci sono ancora, per nome. */
export function listedNotebooks(stored: NotebookInfo[], used: string[]): Listed[] {
  const known = new Set(stored.map((nb) => nb.notebook))
  const extra = [...new Set(used)].filter((name) => !known.has(name)).map((notebook) => ({ notebook, count: 0, tests: 0, unused: true }))
  return [...stored, ...extra].sort((a, b) => (a.notebook < b.notebook ? -1 : a.notebook > b.notebook ? 1 : 0))
}

/** «clienti, 12 ricordi, 3 di prova», con l'avviso oltre NOTEBOOK_WARN; «clienti, usato dai moduli, ancora vuoto». */
export function notebookText(t: Translate, nb: Listed, max: string): string {
  if (nb.unused) return t('memory.notebook.unused', { name: nb.notebook })
  return [
    count(t, 'memory.notebook', nb.count, { name: nb.notebook }),
    nb.tests > 0 ? count(t, 'memory.notebook.tests', nb.tests) : '',
    nb.count > NOTEBOOK_WARN ? t('memory.notebook.warn', { max }) : '',
  ]
    .filter(Boolean)
    .join(', ')
}

type Open =
  | { kind: 'edit'; memory: MemoryEntry }
  | { kind: 'new'; notebook: string }
  | { kind: 'delete'; memory: MemoryEntry }
  | { kind: 'deleteTests'; notebook: string; tests: number }
  | { kind: 'deleteNotebook'; notebook: string; count: number; users: string[] }
  | { kind: 'newNotebook' }
  | { kind: 'rename'; notebook: string; count: number; users: string[] }

export function Memory(props: {
  t: Translate
  lang: Lang
  api: MemoryApi
  /** Il file del progetto nella cartella dei progetti; null se non c'è (allora la sezione dice di salvarlo). */
  projectFile: string | null
  clock?: Clock
  /** I nomi dei moduli di questo progetto che usano il quaderno. */
  users?: (notebook: string) => string[]
  /**
   * I quaderni (normalizzati) nominati dai moduli Ricordi e Salva nella memoria di questo progetto: quelli senza
   * ricordi si mostrano lo stesso, «ancora vuoti», così si vede quando moduli e ricordi non hanno lo stesso nome.
   */
  used?: string[]
  /** Il quaderno ha cambiato nome: l'editor cambia i moduli che lo usano. Dice quanti ne ha cambiati. */
  onRename?: (from: string, to: string) => number
  /** I nomi dei quaderni, per i suggerimenti nelle Proprietà. */
  onNotebooks?: (names: string[]) => void
  /** Una finestra si apre o si chiude: l'editor dietro diventa inert. */
  onDialog?: (open: boolean) => void
  /** Un'esecuzione è in corso: quando finisce la sezione si rilegge, così si vedono i ricordi che ha salvato. */
  running?: boolean
}) {
  const { t, lang, api, projectFile } = props
  const clock = props.clock ?? SYSTEM_CLOCK
  const [notebooks, setNotebooks] = useState<NotebookInfo[] | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const chosenRef = useRef<string | null>(null)
  const [memories, setMemories] = useState<MemoryEntry[] | null>(null)
  const [next, setNext] = useState<MemoryCursor | null>(null)
  /** Cambia per rileggere i ricordi del quaderno scelto anche se il quaderno è lo stesso. */
  const [reload, setReload] = useState(0)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<{ q: string; items: MemoryEntry[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<Open | null>(null)
  const [pending, setPending] = useState<string | null>(null)
  const pendingRef = useRef(false)
  /** La finestra che si chiude non riporta il fuoco a chi l'ha aperta: sparisce, e il fuoco va al vicino. */
  const focusElsewhere = useRef(false)
  const [focusTo, setFocusTo] = useState<{ key: string; then?: string } | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const [live, setLive] = useState({ n: 0, text: '' })
  const gathered = useRef<string[]>([])
  const stopGather = useRef<(() => void) | null>(null)
  const stopRewrite = useRef<(() => void) | null>(null)
  const saidLast = useRef('')
  const notebooksHeading = useId()
  const hintId = useId()
  const searchHelp = useId()

  // I gestori dell'editor cambiano a ogni disegno: si leggono gli ultimi.
  const outside = useRef(props)
  useLayoutEffect(() => {
    outside.current = props
  })

  const locale = lang === 'it' ? 'it-IT' : 'en-US'
  const max = new Intl.NumberFormat(locale).format(NOTEBOOK_WARN)
  const when = useCallback((at: number) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(at), [locale])

  /** Un annuncio: quelli di uno stesso momento si dicono insieme, in un elemento nuovo della regione (vedi Documents). */
  const say = useCallback(
    (text: string) => {
      gathered.current.push(text)
      if (stopGather.current) return
      stopGather.current = clock.every(SAME_MOMENT_MS, () => {
        stopGather.current?.()
        stopGather.current = null
        const all = gathered.current.join(' ')
        gathered.current = []
        stopRewrite.current?.()
        stopRewrite.current = null
        if (all !== saidLast.current) {
          saidLast.current = all
          setLive((prev) => ({ n: prev.n + 1, text: all }))
          return
        }
        // La stessa frase di prima (un altro ricordo eliminato, la stessa ricerca): VoiceOver la taceva, il testo della
        // regione non cambiava. Prima si svuota, poco dopo si riscrive, come fa l'annunciatore dell'app.
        setLive((prev) => ({ n: prev.n + 1, text: '' }))
        stopRewrite.current = clock.every(30, () => {
          stopRewrite.current?.()
          stopRewrite.current = null
          setLive((prev) => ({ n: prev.n + 1, text: all }))
        })
      })
    },
    [clock],
  )
  useEffect(
    () => () => {
      stopGather.current?.()
      stopRewrite.current?.()
    },
    [],
  )

  const choose = useCallback((name: string | null) => {
    chosenRef.current = name
    setChosen(name)
  }, [])

  /** La frase di una risposta sbagliata: quella del principale se c'è, altrimenti quella del codice. */
  const failure = useCallback(
    (reply: MemoryFailure | null) => {
      if (reply?.message) return reply.message
      const key = `memory.error.${reply?.code ?? 'other'}`
      return t((key in KNOWN ? key : 'memory.error.other') as MessageKey, { max: String(NOTEBOOK_MAX) })
    },
    [t],
  )

  /**
   * Rilegge i quaderni; resta scelto `prefer`, o quello di prima, o il primo. `then` è dove va il fuoco dopo, deciso
   * nello stesso disegno che cambia l'elenco: così il fuoco non resta su un pulsante che sparisce (vedi focusTo).
   */
  const refreshNotebooks = useCallback(
    async (file: string, prefer?: string | null, then?: { key: string; then?: string }): Promise<NotebookInfo[] | null> => {
      let reply: Awaited<ReturnType<MemoryApi['notebooks']>> | null
      try {
        reply = await api.notebooks(file)
      } catch {
        reply = null
      }
      // Nel frattempo la sezione è passata a un altro progetto: la risposta non è più sua.
      if (outside.current.projectFile !== file) return null
      if (!reply?.ok) {
        const message = failure(reply)
        setError(message)
        // Dopo un comando il fuoco va comunque in un punto fermo, il titolo dei quaderni: il punto deciso dal comando
        // può non esserci più. Prima l'esito del comando, poi l'errore.
        if (then) setFocusTo({ key: 'notebooks-heading', then: [then.then, message].filter(Boolean).join(' ') })
        else say(message)
        // Senza quaderni letti, nessun suggerimento: non restano quelli di prima.
        outside.current.onNotebooks?.([])
        return null
      }
      const items = reply.items
      setNotebooks(items)
      if (then) setFocusTo(then)
      outside.current.onNotebooks?.(items.map((nb) => nb.notebook))
      const all = listedNotebooks(items, outside.current.used ?? [])
      const has = (name: string | null | undefined) => !!name && all.some((nb) => nb.notebook === name)
      choose(has(prefer) ? prefer! : has(chosenRef.current) ? chosenRef.current : (all[0]?.notebook ?? null))
      return items
    },
    [api, choose, failure, say],
  )

  // Si ricomincia da capo quando cambia il progetto.
  /* eslint-disable react-hooks/set-state-in-effect -- si ricomincia da capo quando cambia il progetto */
  useEffect(() => {
    setNotebooks(null)
    choose(null)
    setMemories(null)
    setResults(null)
    setError(null)
    // I suggerimenti del progetto di prima non valgono per questo.
    outside.current.onNotebooks?.([])
    if (!projectFile) return
    void refreshNotebooks(projectFile)
  }, [projectFile, refreshNotebooks, choose])

  // Alla fine di un'esecuzione (Salva nella memoria, il salvataggio automatico) quaderni e ricordi si rileggono.
  const wasRunning = useRef(false)
  useEffect(() => {
    const ended = wasRunning.current && !props.running
    wasRunning.current = !!props.running
    if (!ended || !projectFile) return
    void refreshNotebooks(projectFile).then((items) => {
      if (items) setReload((n) => n + 1)
    })
  }, [props.running, projectFile, refreshNotebooks])

  // I ricordi del quaderno scelto, la prima pagina.
  useEffect(() => {
    setMemories(null)
    setNext(null)
    setResults(null)
    if (!projectFile || !chosen) return
    let alive = true
    api
      .list(projectFile, chosen)
      .then((reply) => {
        if (!alive) return
        if (reply.ok) {
          setMemories(reply.items)
          setNext(reply.next)
        } else {
          setError(failure(reply))
          say(failure(reply))
        }
      })
      .catch(() => {
        if (!alive) return
        setError(failure(null))
        say(failure(null))
      })
    return () => {
      alive = false
    }
  }, [api, projectFile, chosen, reload, failure, say])
  /* eslint-enable react-hooks/set-state-in-effect */

  // L'elenco mostrato: i quaderni dell'archivio più quelli che i moduli nominano e non hanno ancora ricordi.
  const usedKey = (props.used ?? []).join('\n')
  const listed = useMemo(() => (notebooks ? listedNotebooks(notebooks, usedKey ? usedKey.split('\n') : []) : null), [notebooks, usedKey])

  // Un quaderno scelto che non c'è più (un modulo ha cambiato quaderno, o un annullamento): si sceglie il primo.
  useEffect(() => {
    if (!listed || (chosen !== null && listed.some((nb) => nb.notebook === chosen))) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- l'elenco è cambiato da fuori (i moduli): la scelta lo segue
    choose(listed[0]?.notebook ?? null)
  }, [listed, chosen, choose])

  /**
   * Annullare una Rinomina riporta indietro solo i moduli: i ricordi restano con il nome nuovo. Quando i moduli
   * tornano a un nome che la sezione ha rinominato, e i ricordi stanno ancora sotto il nome nuovo, lo si dice.
   */
  const renames = useRef<{ from: string; to: string }[]>([])
  const usedBefore = useRef<string | null>(null)
  useEffect(() => {
    renames.current = []
    usedBefore.current = null
  }, [projectFile])
  useEffect(() => {
    const before = usedBefore.current
    usedBefore.current = usedKey
    if (before === null || before === usedKey || !notebooks) return
    const was = new Set(before ? before.split('\n') : [])
    const now = new Set(usedKey ? usedKey.split('\n') : [])
    const stored = new Set(notebooks.map((nb) => nb.notebook))
    for (const r of renames.current) {
      if (now.has(r.from) && !was.has(r.from) && !stored.has(r.from) && stored.has(r.to)) say(t('memory.undoMismatch', { from: r.from, to: r.to }))
    }
  }, [usedKey, notebooks, say, t])

  // Il fuoco va dove il comando ha deciso, dopo che gli elenchi si sono ridisegnati (un tentativo solo); poi l'annuncio.
  // Un effetto di layout: nello stesso momento in cui una voce o un pulsante col fuoco spariscono, prima che il lettore
  // veda il fuoco sul corpo della pagina (NVDA diceva «documento, sconosciuto»).
  useLayoutEffect(() => {
    if (!focusTo) return
    const target = [...(rootRef.current?.querySelectorAll<HTMLElement>('[data-focus]') ?? [])].find((el) => el.dataset.focus === focusTo.key)
    target?.focus()
    // eslint-disable-next-line react-hooks/set-state-in-effect -- il passaggio del fuoco è fatto: si dimentica
    setFocusTo(null)
    if (focusTo.then) say(focusTo.then)
  }, [focusTo, notebooks, memories, results, say])

  if (!projectFile) return <p>{t('memory.noFile')}</p>
  const file = projectFile

  /** Una richiesta al principale: un errore si annuncia e resta scritto. */
  const run = async <R extends { ok: true }>(request: () => Promise<R | MemoryFailure>): Promise<R | null> => {
    let reply: R | MemoryFailure | null
    try {
      reply = await request()
    } catch {
      reply = null
    }
    if (reply?.ok) {
      setError(null)
      return reply as R
    }
    const message = failure(reply as MemoryFailure | null)
    setError(message)
    say(message)
    return null
  }

  /** Un comando alla volta: mentre uno aspetta il principale, gli altri si ignorano. */
  const guard = (key: string, action: () => Promise<void> | void) => {
    if (pendingRef.current) return
    pendingRef.current = true
    setPending(key)
    void (async () => {
      try {
        await action()
      } finally {
        pendingRef.current = false
        setPending(null)
      }
    })()
  }
  const busy = (key: string) => (pending !== null && pending !== key) || undefined

  const openDialog = (next: Open) => {
    focusElsewhere.current = false
    setOpen(next)
    outside.current.onDialog?.(true)
  }
  /** Prima l'editor torna attivo, poi la finestra si chiude: il fuoco torna a chi l'ha aperta al primo tentativo. */
  const closeDialog = () => {
    flushSync(() => outside.current.onDialog?.(false))
    setOpen(null)
  }

  const current = listed?.find((nb) => nb.notebook === chosen) ?? null
  const shown = results ? results.items : (memories ?? [])
  const usersOf = (name: string) => outside.current.users?.(name) ?? []

  /** Dopo aver tolto la voce `i`: la seguente, o la precedente, o il titolo. */
  const neighbour = <T,>(list: T[], i: number, key: (x: T) => string, heading: string) =>
    list[i + 1] !== undefined ? key(list[i + 1]) : list[i - 1] !== undefined ? key(list[i - 1]) : heading

  /** Un ricordo cambiato: si aggiorna in tutti e due gli elenchi. */
  const replace = (m: MemoryEntry) => {
    setMemories((list) => list?.map((x) => (x.id === m.id ? m : x)) ?? list)
    setResults((r) => (r ? { ...r, items: r.items.map((x) => (x.id === m.id ? m : x)) } : r))
  }

  const loadMore = async () => {
    if (!chosen || !next) return
    const reply = await run(() => api.list(file, chosen, next))
    if (!reply) return
    setMemories((list) => [...(list ?? []), ...reply.items])
    setNext(reply.next)
    if (reply.items[0]) setFocusTo({ key: `mem:${reply.items[0].id}`, then: count(t, 'memory.moreLoaded', reply.items.length) })
  }

  const search = async () => {
    if (!chosen) return
    const q = query.trim()
    if (q === '') {
      setResults(null)
      return
    }
    const reply = await run(() => api.search(file, chosen, q))
    if (!reply) return
    setResults({ q, items: reply.items })
    say(reply.items.length === 0 ? t('memory.found.none', { q }) : count(t, 'memory.found', reply.items.length, { q }))
  }

  const clearSearch = () => {
    setResults(null)
    setFocusTo({ key: 'search' })
  }

  /** Salva il testo della finestra: null se è andata, altrimenti la frase dell'errore (la finestra resta aperta). */
  const saveText = async (text: string): Promise<string | null> => {
    const what = open
    if (what?.kind !== 'edit' && what?.kind !== 'new') return null
    let reply: Awaited<ReturnType<MemoryApi['add']>> | null
    try {
      reply = what.kind === 'edit' ? await api.update(file, what.memory.id, text) : await api.add(file, what.notebook, text)
    } catch {
      reply = null
    }
    if (!reply?.ok) return fail(reply)
    setError(null)
    closeDialog()
    const m = reply.memory
    if (what.kind === 'edit') {
      replace(m)
      setFocusTo({ key: `mem:${m.id}`, then: t('memory.saved') })
    } else {
      setResults(null)
      setMemories((list) => [m, ...(list ?? [])])
      await refreshNotebooks(file)
      setFocusTo({ key: `mem:${m.id}`, then: t('memory.added', { name: what.notebook }) })
    }
    return null
  }

  /** L'errore di una finestra: resta scritto nella finestra, legato al campo, e si annuncia. */
  const fail = (reply: MemoryFailure | null) => {
    const message = failure(reply)
    say(message)
    return message
  }

  /** Il nome scritto nella finestra di un quaderno: il nome normalizzato o la frase dell'errore. */
  const nameOf = (value: string): { name: string } | { error: string } => {
    if (value.trim() === '') return { error: t('memory.name.empty') }
    const name = normalizeNotebook(value)
    return name === null ? { error: t('memory.name.long', { max: String(NOTEBOOK_MAX) }) } : { name }
  }

  const saveName = async (value: string): Promise<string | null> => {
    const what = open
    const parsed = nameOf(value)
    if ('error' in parsed) return parsed.error
    const name = parsed.name
    if (what?.kind === 'newNotebook') {
      let reply: Awaited<ReturnType<MemoryApi['createNotebook']>> | null
      try {
        reply = await api.createNotebook(file, name)
      } catch {
        reply = null
      }
      if (!reply?.ok) return fail(reply)
      setError(null)
      closeDialog()
      await refreshNotebooks(file, name)
      setFocusTo({ key: `nb:${name}`, then: t(reply.created ? 'memory.created' : 'memory.existed', { name }) })
      return null
    }
    if (what?.kind !== 'rename') return null
    if (name === what.notebook) {
      closeDialog()
      return null
    }
    let reply: Awaited<ReturnType<MemoryApi['renameNotebook']>> | null
    try {
      reply = await api.renameNotebook(file, what.notebook, name)
    } catch {
      reply = null
    }
    if (!reply?.ok) return fail(reply)
    setError(null)
    closeDialog()
    renames.current = [...renames.current.filter((r) => r.from !== what.notebook), { from: what.notebook, to: name }]
    const changed = outside.current.onRename?.(what.notebook, name) ?? 0
    await refreshNotebooks(file, name)
    setFocusTo({
      key: `nb:${name}`,
      then: [t('memory.renamed', { from: what.notebook, to: name }), changed > 0 ? count(t, 'memory.renamed.modules', changed) : ''].filter(Boolean).join(' '),
    })
    return null
  }

  /** Il comando di una conferma. */
  const confirmed = async () => {
    const what = open
    if (!what) return
    if (what.kind === 'delete') {
      const list = shown
      const target = neighbour(list, list.findIndex((m) => m.id === what.memory.id), (m) => `mem:${m.id}`, 'memories-heading')
      // La finestra resta aperta finché il principale risponde, poi si chiude nello stesso disegno che toglie la voce.
      // Chiusa prima, riportava il fuoco alla riga eliminata, e VoiceOver diceva «vuoto» o «pulsante» prima della vicina.
      const done = await run(() => api.delete(file, what.memory.id))
      focusElsewhere.current = done !== null
      closeDialog()
      if (!done) return
      // La voce sparisce e il fuoco va alla vicina nello stesso disegno.
      setMemories((l) => l?.filter((m) => m.id !== what.memory.id) ?? l)
      setResults((r) => (r ? { ...r, items: r.items.filter((m) => m.id !== what.memory.id) } : r))
      setFocusTo({ key: target, then: t('memory.deleted') })
      await refreshNotebooks(file)
      return
    }
    closeDialog()
    if (what.kind === 'deleteTests') {
      const reply = await run(() => api.deleteTests(file, what.notebook))
      if (!reply) return
      // Senza più prove il pulsante da cui si è partiti sparisce: il fuoco va sul quaderno nello stesso disegno.
      await refreshNotebooks(file, undefined, { key: `nb:${what.notebook}`, then: count(t, 'memory.testsDeleted', reply.removed, { name: what.notebook }) })
      setReload((n) => n + 1)
    } else if (what.kind === 'deleteNotebook') {
      const list = listed ?? []
      const target = neighbour(list, list.findIndex((nb) => nb.notebook === what.notebook), (nb) => nb.notebook, '')
      const reply = await run(() => api.deleteNotebook(file, what.notebook))
      if (!reply) return
      // Il pulsante può sparire (il vicino è un quaderno ancora vuoto): il fuoco va dove deve nello stesso disegno.
      await refreshNotebooks(file, target || null, {
        key: target ? `nb:${target}` : 'notebooks-heading',
        then: count(t, 'memory.notebookDeleted', reply.removed, { name: what.notebook }),
      })
    }
  }

  /** Il comando da cui si è aperta la finestra: non si segna «non disponibile». */
  const openerKey =
    open?.kind === 'delete' ? `delete:${open.memory.id}` : open?.kind === 'edit' ? `open:${open.memory.id}` : (open?.kind ?? '')

  const memoryLabel = (m: MemoryEntry) => t('memory.item', { when: when(m.createdAt), origin: originText(t, m), line: firstLine(m.text) || t('memory.item.empty') })

  return (
    <div className="memory" ref={rootRef}>
      {error && <p className="documents-note">{error}</p>}
      <div className="documents-actions" role="group" aria-label={t('memory.actions')}>
        <button type="button" aria-disabled={busy('newNotebook')} onClick={() => guard('newNotebook', () => openDialog({ kind: 'newNotebook' }))}>
          {t('memory.newNotebook')}
        </button>
      </div>
      <h3 id={notebooksHeading} tabIndex={-1} data-focus="notebooks-heading">
        {t('memory.notebooks', { n: String(listed?.length ?? 0) })}
      </h3>
      {listed && listed.length === 0 && <p className="documents-note">{t('memory.notebooks.empty')}</p>}
      {listed && listed.length > 0 && (
        <NotebookList
          labelledBy={notebooksHeading}
          items={listed.map((nb) => ({ name: nb.notebook, text: notebookText(t, nb, max) }))}
          chosen={chosen}
          onChoose={choose}
          onEnter={() => rootRef.current?.querySelector<HTMLElement>('.memory-list [data-memory-cell][tabindex="0"]')?.focus()}
        />
      )}
      {current && (
        <>
          {current.count > NOTEBOOK_WARN && <p className="documents-note memory-warn">{t('memory.warn', { name: current.notebook, max })}</p>}
          <div className="documents-actions" role="group" aria-label={t('memory.notebookActions', { name: current.notebook })}>
            <button type="button" aria-disabled={busy('new')} onClick={() => guard('new', () => openDialog({ kind: 'new', notebook: current.notebook }))}>
              {t('memory.newMemory')}
            </button>
            <button
              type="button"
              aria-disabled={busy('rename')}
              onClick={() => guard('rename', () => openDialog({ kind: 'rename', notebook: current.notebook, count: current.count, users: usersOf(current.notebook) }))}
            >
              {t('memory.rename')}
            </button>
            {current.tests > 0 && (
              <button
                type="button"
                aria-disabled={busy('deleteTests')}
                onClick={() => guard('deleteTests', () => openDialog({ kind: 'deleteTests', notebook: current.notebook, tests: current.tests }))}
              >
                {t('memory.deleteTests')}
              </button>
            )}
            {/* Un quaderno ancora vuoto, nominato solo dai moduli, nell'archivio non c'è: niente da eliminare. */}
            {!current.unused && (
              <button
                type="button"
                aria-disabled={busy('deleteNotebook')}
                onClick={() =>
                  guard('deleteNotebook', () => openDialog({ kind: 'deleteNotebook', notebook: current.notebook, count: current.count, users: usersOf(current.notebook) }))
                }
              >
                {t('memory.deleteNotebook')}
              </button>
            )}
          </div>
          <form
            role="search"
            className="memory-search"
            onSubmit={(e) => {
              e.preventDefault()
              guard('search', search)
            }}
          >
            <label htmlFor={`${searchHelp}-q`}>{t('memory.search.label', { name: current.notebook })}</label>
            <input id={`${searchHelp}-q`} type="search" data-focus="search" aria-describedby={searchHelp} value={query} onChange={(e) => setQuery(e.target.value)} />
            <button type="submit" aria-disabled={busy('search')}>
              {t('memory.search')}
            </button>
            <p className="help" id={searchHelp}>
              {t('memory.search.help')}
            </p>
          </form>
          <h3 tabIndex={-1} data-focus="memories-heading">
            {results
              ? t('memory.results', { q: results.q, n: String(results.items.length) })
              : t('memory.memories', { name: current.notebook, n: String(current.count) })}
          </h3>
          {results && (
            <div className="documents-actions">
              <button type="button" onClick={clearSearch}>
                {t('memory.search.clear')}
              </button>
            </div>
          )}
          {memories !== null && !results && memories.length === 0 && <p className="documents-note">{t('memory.memories.empty')}</p>}
          {shown.length > 0 && (
            <>
              <p className="documents-note" id={hintId}>
                {t('memory.listHelp')}
              </p>
              <MemoryList
                label={results ? t('memory.resultsLabel', { q: results.q }) : t('memory.listLabel', { name: current.notebook })}
                describedBy={hintId}
                items={shown.map((m) => ({
                  id: m.id,
                  text: memoryLabel(m),
                  openLabel: t('memory.open.label', { when: when(m.createdAt) }),
                  deleteLabel: t('memory.delete.label', { when: when(m.createdAt) }),
                }))}
                openText={t('memory.open')}
                deleteText={t('memory.delete')}
                busy={busy}
                onOpen={(id) => {
                  const m = shown.find((x) => x.id === id)
                  if (m) guard(`open:${id}`, () => openDialog({ kind: 'edit', memory: m }))
                }}
                onDelete={(id) => {
                  const m = shown.find((x) => x.id === id)
                  if (m) guard(`delete:${id}`, () => openDialog({ kind: 'delete', memory: m }))
                }}
              />
            </>
          )}
          {!results && next && (
            <div className="documents-actions">
              <button type="button" aria-disabled={busy('more')} onClick={() => guard('more', loadMore)}>
                {t('memory.more')}
              </button>
            </div>
          )}
        </>
      )}
      {createPortal(
        <div className="visually-hidden" aria-live="polite" aria-atomic="true" data-memory-live="">
          {live.text && <p key={live.n}>{live.text}</p>}
        </div>,
        document.body,
      )}
      {open &&
        createPortal(
          open.kind === 'edit' || open.kind === 'new' ? (
            <TextDialog
              t={t}
              onLimit={() => say(t('memory.text.limit', { max: String(MEMORY_MAX_CHARS) }))}
              title={open.kind === 'edit' ? t('memory.edit.title', { when: when(open.memory.createdAt) }) : t('memory.new.title', { name: open.notebook })}
              info={open.kind === 'edit' ? t('memory.edit.info', { origin: originText(t, open.memory), updated: when(open.memory.updatedAt) }) : undefined}
              initial={open.kind === 'edit' ? open.memory.text : ''}
              onSave={(text) => saveText(text)}
              onClose={closeDialog}
            />
          ) : open.kind === 'newNotebook' || open.kind === 'rename' ? (
            <NameDialog
              t={t}
              title={open.kind === 'rename' ? t('memory.rename.title', { name: open.notebook }) : t('memory.newNotebook.title')}
              okText={open.kind === 'rename' ? t('memory.rename.ok') : t('memory.create')}
              initial={open.kind === 'rename' ? open.notebook : ''}
              text={
                open.kind === 'rename'
                  ? [
                      // Un quaderno senza ricordi non ne passa nessuno: la frase non serve.
                      open.count > 0 ? count(t, 'memory.rename.count', open.count) : '',
                      open.users.length > 0 ? t('memory.rename.users', { list: open.users.join(', ') }) : t('memory.rename.noUsers'),
                    ]
                      .filter(Boolean)
                      .join(' ')
                  : undefined
              }
              exists={(value) => {
                const name = normalizeNotebook(value)
                return open.kind === 'rename' && name !== null && name !== open.notebook && !!listed?.some((nb) => nb.notebook === name)
                  ? t('memory.name.exists', { name })
                  : ''
              }}
              onSave={(value) => saveName(value)}
              onClose={closeDialog}
            />
          ) : (
            <ConfirmDialog
              t={t}
              title={
                open.kind === 'delete'
                  ? t('memory.delete.title')
                  : open.kind === 'deleteTests'
                    ? t('memory.deleteTests.title', { name: open.notebook })
                    : t('memory.deleteNotebook.title', { name: open.notebook })
              }
              text={
                open.kind === 'delete'
                  ? t('memory.delete.text', { when: when(open.memory.createdAt), line: firstLine(open.memory.text) })
                  : open.kind === 'deleteTests'
                    ? count(t, 'memory.deleteTests.text', open.tests)
                    : [
                        count(t, 'memory.deleteNotebook.lost', open.count),
                        open.users.length > 0 ? t('memory.deleteNotebook.users', { list: open.users.join(', ') }) : t('memory.deleteNotebook.noUsers'),
                      ].join(' ')
              }
              okText={open.kind === 'delete' ? t('memory.delete') : open.kind === 'deleteTests' ? t('memory.deleteTests') : t('memory.deleteNotebook')}
              onConfirm={() => guard(openerKey, confirmed)}
              onClose={closeDialog}
              returnFocus={() => !focusElsewhere.current}
            />
          ),
          document.body,
        )}
    </div>
  )
}

/** Le chiavi degli errori che l'interfaccia sa dire; le altre diventano un errore generico. */
const KNOWN: Record<string, true> = {
  'memory.error.memory-bad-notebook': true,
  'memory.error.memory-bad-text': true,
  'memory.error.memory-not-found': true,
  'memory.error.engine-unavailable': true,
}

/** Le frecce (su, giù, Inizio, Fine) dentro un elenco: l'indice nuovo, o null se il tasto non è loro. */
function arrowTarget(event: KeyboardEvent, i: number, length: number): number | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null
  const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: length - 1 }[event.key]
  if (to === undefined) return null
  event.preventDefault()
  return Math.max(0, Math.min(length - 1, to))
}

/**
 * I quaderni: una fermata sola nel giro del Tab, le frecce passano da uno all'altro e la scelta segue il fuoco. Invio
 * porta ai ricordi del quaderno.
 */
function NotebookList(props: {
  labelledBy: string
  items: { name: string; text: string }[]
  chosen: string | null
  onChoose: (name: string) => void
  onEnter: () => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const active = Math.max(0, props.items.findIndex((nb) => nb.name === props.chosen))
  const go = (i: number) => {
    props.onChoose(props.items[i].name)
    root.current?.querySelectorAll<HTMLElement>('[role=option]')[i]?.focus()
  }
  return (
    <div role="listbox" aria-labelledby={props.labelledBy} className="documents-list memory-notebooks" ref={root}>
      {props.items.map((nb, i) => (
        <div
          key={nb.name}
          role="option"
          aria-selected={i === active}
          tabIndex={i === active ? 0 : -1}
          data-focus={`nb:${nb.name}`}
          onClick={() => go(i)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              props.onEnter()
              return
            }
            const to = arrowTarget(event, i, props.items.length)
            if (to !== null) go(to)
          }}
        >
          {nb.text}
        </div>
      ))}
    </div>
  )
}

/**
 * I ricordi: una griglia con una riga per ricordo, la cella del testo e quella dei due pulsanti. Una fermata sola nel
 * giro del Tab per la griglia, più i due pulsanti della riga attiva. Le frecce passano da una riga all'altra; sulla
 * cella del testo, Invio apre «Leggi e modifica» e Canc chiede di eliminarla.
 *
 * Una griglia e non un elenco: in un elenco NVDA resta in modalità navigazione, le frecce muovono il suo cursore e non
 * arrivano qui. E la cella del testo ha per nome solo il testo, senza i nomi dei pulsanti.
 */
function MemoryList(props: {
  label: string
  describedBy: string
  items: { id: string; text: string; openLabel: string; deleteLabel: string }[]
  openText: string
  deleteText: string
  busy: (key: string) => true | undefined
  onOpen: (id: string) => void
  onDelete: (id: string) => void
}) {
  const { items } = props
  const [active, setActive] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  // L'elenco si accorcia (un ricordo eliminato): la riga attiva resta dentro.
  const current = Math.min(active, Math.max(0, items.length - 1))
  const go = (i: number) => {
    setActive(i)
    root.current?.querySelectorAll<HTMLElement>('[data-memory-cell]')[i]?.focus()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLElement>, i: number) => {
    const onText = (event.target as HTMLElement).hasAttribute('data-memory-cell')
    if (onText && event.key === 'Enter') {
      event.preventDefault()
      props.onOpen(items[i].id)
      return
    }
    if (onText && event.key === 'Delete') {
      event.preventDefault()
      props.onDelete(items[i].id)
      return
    }
    // Destra e sinistra passano tra le celle della riga: il testo, «Leggi e modifica», «Elimina» (come in una griglia).
    if ((event.key === 'ArrowRight' || event.key === 'ArrowLeft') && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault()
      const row = event.currentTarget as HTMLElement
      const stops = [row.querySelector<HTMLElement>('[data-memory-cell]'), ...row.querySelectorAll<HTMLElement>('button')].filter((el) => el !== null)
      const at = stops.indexOf(event.target as HTMLElement)
      stops[Math.max(0, Math.min(stops.length - 1, at + (event.key === 'ArrowRight' ? 1 : -1)))]?.focus()
      return
    }
    const to = arrowTarget(event, i, items.length)
    if (to !== null) go(to)
  }
  return (
    <div role="grid" aria-label={props.label} aria-describedby={props.describedBy} className="documents-list memory-list" ref={root}>
      {items.map((item, i) => (
        // La riga raccoglie i tasti della cella del testo e dei suoi pulsanti (le frecce valgono anche da lì): il fuoco
        // l'hanno loro, non la riga.
        // eslint-disable-next-line jsx-a11y/interactive-supports-focus -- vedi sopra
        <div role="row" key={item.id} onKeyDown={(event) => onKeyDown(event, i)}>
          <span
            role="gridcell"
            className="documents-path memory-line"
            // La scelta segue il fuoco, come nei quaderni. Senza, Grillo diceva «non selezionato» a ogni riga.
            aria-selected={i === current}
            tabIndex={i === current ? 0 : -1}
            data-memory-cell=""
            data-focus={`mem:${item.id}`}
            onFocus={() => setActive(i)}
          >
            {item.text}
          </span>
          <span role="gridcell" className="documents-row-actions">
            <button
              type="button"
              tabIndex={i === current ? 0 : -1}
              aria-label={item.openLabel}
              aria-disabled={props.busy(`open:${item.id}`)}
              onClick={() => props.onOpen(item.id)}
            >
              {props.openText}
            </button>
            <button
              type="button"
              tabIndex={i === current ? 0 : -1}
              aria-label={item.deleteLabel}
              aria-disabled={props.busy(`delete:${item.id}`)}
              onClick={() => props.onDelete(item.id)}
            >
              {props.deleteText}
            </button>
          </span>
        </div>
      ))}
    </div>
  )
}

/** Una conferma: il fuoco parte da Annulla, la frase dice che cosa si perde. */
function ConfirmDialog(props: {
  t: Translate
  title: string
  text: string
  okText: string
  onConfirm: () => void
  onClose: () => void
  returnFocus?: () => boolean
}) {
  const textId = useId()
  return (
    <Dialog title={props.title} describedBy={textId} onClose={props.onClose} returnFocus={props.returnFocus}>
      <p id={textId}>{props.text}</p>
      <div className="dialog-actions">
        <button type="button" data-autofocus onClick={props.onClose}>
          {props.t('memory.cancel')}
        </button>
        <button type="button" className="primary" onClick={props.onConfirm}>
          {props.okText}
        </button>
      </div>
    </Dialog>
  )
}

/** Un campo che salva con una richiesta: l'errore resta nella finestra, legato al campo. */
function useSaving(onSave: (value: string) => Promise<string | null>) {
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const submit = async (value: string, field: HTMLElement | null) => {
    if (saving) return
    setSaving(true)
    const problem = await onSave(value)
    if (problem === null) return
    setSaving(false)
    setError(problem)
    field?.focus()
  }
  return { error, setError, saving, submit }
}

/** Leggi e modifica, o Nuovo ricordo: un'area di testo con il limite detto. Ctrl+Invio salva. */
function TextDialog(props: {
  t: Translate
  title: string
  info?: string
  initial: string
  onSave: (text: string) => Promise<string | null>
  onClose: () => void
  /** Il testo è arrivato al limite di caratteri (ogni volta che ci arriva da sotto): la sezione lo annuncia. */
  onLimit?: () => void
}) {
  const { t } = props
  const [text, setText] = useState(props.initial)
  const { error, setError, saving, submit } = useSaving(props.onSave)
  const area = useRef<HTMLTextAreaElement>(null)
  const id = useId()
  const save = () => {
    if (text.trim() === '') {
      setError(t('memory.text.empty'))
      area.current?.focus()
      return
    }
    void submit(text, area.current)
  }
  const described = [error ? `${id}-error` : '', props.info ? `${id}-info` : '', `${id}-help`].filter(Boolean).join(' ')
  return (
    <Dialog title={props.title} onClose={props.onClose} onConfirm={save}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        {props.info && (
          <p className="help" id={`${id}-info`}>
            {props.info}
          </p>
        )}
        <label htmlFor={id}>{t('memory.text')}</label>
        <textarea
          id={id}
          ref={area}
          className="review"
          rows={10}
          data-autofocus
          aria-invalid={error ? true : undefined}
          aria-describedby={described}
          value={text}
          onChange={(e) => {
            const value = e.target.value
            // Il conteggio non si legge (vedi sotto): arrivare al limite sì, una volta, nella regione della sezione.
            if ([...text].length < MEMORY_MAX_CHARS && [...value].length >= MEMORY_MAX_CHARS) props.onLimit?.()
            setText(value)
            setError('')
          }}
        />
        <FieldNote id={`${id}-error`} error>
          {error}
        </FieldNote>
        <p className="help" id={`${id}-help`}>
          {t('memory.text.help', { max: String(MEMORY_MAX_CHARS) })}
        </p>
        {/* Il conteggio fuori dalla descrizione del campo: NVDA rileggeva tutta la descrizione a ogni lettera. */}
        <p className="help">{t('memory.text.count', { n: String([...text].length) })}</p>
        <div className="dialog-actions">
          <button type="submit" className="is-primary" aria-disabled={saving || undefined}>
            {t('memory.save')}
          </button>
          <button type="button" onClick={props.onClose}>
            {t('memory.cancel')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

/** Nuovo quaderno o Rinomina: il nome, con quello che succede ai ricordi e ai moduli. */
function NameDialog(props: {
  t: Translate
  title: string
  okText: string
  initial: string
  text?: string
  exists: (value: string) => string
  onSave: (value: string) => Promise<string | null>
  onClose: () => void
}) {
  const { t } = props
  const [value, setValue] = useState(props.initial)
  const { error, setError, saving, submit } = useSaving(props.onSave)
  const input = useRef<HTMLInputElement>(null)
  const id = useId()
  const exists = props.exists(value)
  const described = [error ? `${id}-error` : '', exists ? `${id}-exists` : '', `${id}-help`].filter(Boolean).join(' ')
  return (
    <Dialog title={props.title} describedBy={props.text ? `${id}-text` : undefined} onClose={props.onClose}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void submit(value, input.current)
        }}
      >
        {props.text && <p id={`${id}-text`}>{props.text}</p>}
        <label htmlFor={id}>{t('memory.name')}</label>
        <input
          id={id}
          ref={input}
          type="text"
          data-autofocus
          autoComplete="off"
          aria-required="true"
          aria-invalid={error ? true : undefined}
          aria-describedby={described}
          value={value}
          onChange={(e) => {
            setValue(e.target.value)
            setError('')
          }}
          onFocus={(e) => e.target.select()}
        />
        <FieldNote id={`${id}-error`} error>
          {error}
        </FieldNote>
        <FieldNote id={`${id}-exists`}>{exists}</FieldNote>
        <p className="help" id={`${id}-help`}>
          {t('memory.name.help')}
        </p>
        <div className="dialog-actions">
          <button type="submit" className="is-primary" aria-disabled={saving || undefined}>
            {props.okText}
          </button>
          <button type="button" onClick={props.onClose}>
            {t('memory.cancel')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

function FieldNote(props: { id: string; error?: boolean; children: ReactNode }) {
  if (!props.children) return null
  return (
    <p className={props.error ? 'field-error' : 'help'} id={props.id}>
      {props.children}
    </p>
  )
}
