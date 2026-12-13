// La sezione Documenti dell'editor: il riepilogo dell'archivio, le fonti (cartelle collegate e file caricati),
// i comandi (collega, carica, pausa, rileggi) e i documenti non letti con il motivo in parole.
//
// Gli annunci hanno una sola regione cortese, fuori dall'editor (così si sentono anche quando l'editor è inert per
// una finestra aperta): uno all'inizio della lettura, uno alla fine e uno ogni minuto se dura di più. Mai uno per
// file: il processo dei documenti manda uno stato al secondo, e lo screen reader non deve sentirli.
//
// Collegare o togliere una cartella cambia il file del progetto su disco: chi usa la sezione (App) salva prima le
// modifiche e rilegge dopo le cartelle (beforeChange/afterChange), così l'editor non riscrive un file vecchio.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { Dialog } from '../Dialog'
import type { MessageKey, Translate } from '../i18n'
import type { DocumentFolderInfo, DocumentsApi, DocumentsIndexStatus, DocumentsStatusReply, SkippedDocument } from '../services'

/** I motivi per cui un documento resta non letto, come li scrive il processo dei documenti. */
export const SKIP_REASONS = ['too-large', 'unsupported', 'protected', 'damaged', 'empty', 'unreadable', 'ocr-language', 'ocr-limit', 'no-codec'] as const

/** Il tempo, sostituibile nelle prove: l'ora e un promemoria che si ripete. */
export interface Clock {
  now(): number
  every(ms: number, fn: () => void): () => void
}

export const SYSTEM_CLOCK: Clock = {
  now: () => Date.now(),
  every: (ms, fn) => {
    const id = setInterval(fn, ms)
    return () => clearInterval(id)
  },
}

/** Quanto si aspettano gli annunci di uno stesso momento prima di dirli tutti insieme (say). */
export const SAME_MOMENT_MS = 300

/** Ogni quanto si dice a che punto è una lettura lunga. */
export const PROGRESS_MS = 60_000

/** Quanti non letti si mostrano: oltre, «e altri N». */
export const SKIPPED_SHOWN = 200

/**
 * Il nome del file del progetto nella cartella dei progetti, dal suo percorso: è così che il principale riconosce
 * il progetto. null se il progetto non ha ancora un file o sta in un'altra cartella.
 */
export function projectFileOf(path: string | null, dir: string | null): string | null {
  if (!path || !dir) return null
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  if (cut < 0) return null
  const trim = (p: string) => p.replace(/[\\/]+$/, '')
  const name = path.slice(cut + 1)
  return trim(path.slice(0, cut)) === trim(dir) && name.endsWith('.arnia.json') ? name : null
}

/** Il motivo di un non letto, in parole. Un motivo che l'interfaccia non conosce si dice in generale. */
export function reasonText(t: Translate, reason: string): string {
  return (SKIP_REASONS as readonly string[]).includes(reason) ? t(`documents.reason.${reason}` as MessageKey) : t('documents.reason.other')
}

const count = (t: Translate, key: string, n: number) =>
  t(`${key}.${n === 1 ? 'one' : 'other'}` as MessageKey, { n: String(n) })

/** Un non letto con il posto da cui viene: la cartella collegata, o i file caricati. */
function skippedText(t: Translate, s: SkippedDocument): string {
  const where =
    s.folder === undefined
      ? s.name
      : s.folder === null
        ? t('documents.skipped.uploaded', { name: s.name })
        : t('documents.skipped.in', { name: s.name, folder: s.folder })
  const why = reasonText(t, s.reason)
  return `${where}: ${s.partial ? t('documents.partial', { reason: why }) : why}`
}

/** «312 documenti pronti, 4 in lettura, 3 non letti, 1 letto in parte»: le altre parti solo se ci sono. */
export function summaryText(t: Translate, s: DocumentsIndexStatus): string {
  return [
    count(t, 'documents.summary.ready', s.ready),
    s.reading > 0 ? t('documents.summary.reading', { n: String(s.reading) }) : '',
    s.skipped > 0 ? count(t, 'documents.summary.skipped', s.skipped) : '',
    (s.partial ?? 0) > 0 ? count(t, 'documents.summary.partial', s.partial ?? 0) : '',
  ]
    .filter(Boolean)
    .join(', ')
}

type Confirm = { kind: 'rebuild' } | { kind: 'upload'; name: string }

export function Documents(props: {
  t: Translate
  api: DocumentsApi
  /** Il file del progetto nella cartella dei progetti; null se non c'è (allora la sezione dice di salvarlo). */
  projectFile: string | null
  clock?: Clock
  /** Prima di collegare o togliere una cartella: salva le modifiche. false se il salvataggio non è riuscito. */
  beforeChange?: () => Promise<boolean>
  /** Dopo: l'editor rilegge le cartelle dal file del progetto. */
  afterChange?: () => Promise<void>
  /** Le cartelle con la loro autorizzazione su questo computer, per i problemi del progetto. */
  onFolders?: (folders: DocumentFolderInfo[]) => void
  /** Una finestra di conferma si apre o si chiude: l'editor dietro diventa inert. */
  onDialog?: (open: boolean) => void
}) {
  const { t, api, projectFile } = props
  const clock = props.clock ?? SYSTEM_CLOCK
  const [status, setStatus] = useState<DocumentsIndexStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [folders, setFolders] = useState<DocumentFolderInfo[]>([])
  const [uploads, setUploads] = useState<string[]>([])
  const [skippedOpen, setSkippedOpen] = useState(false)
  const [skipped, setSkipped] = useState<SkippedDocument[] | null>(null)
  /** L'errore dell'ultimo comando: si annuncia e resta scritto finché un comando seguente riesce. */
  const [actionError, setActionError] = useState<string | null>(null)
  /**
   * Il comando con una richiesta in corso: i comandi non ripartono. Gli altri si segnano aria-disabled (non disabled,
   * così il fuoco non si perde); quello premuto no, perché ha il fuoco e lo screen reader direbbe «non disponibile»
   * subito dopo Invio (sentito con NVDA e Grillo). Premuto di nuovo non fa nulla lo stesso.
   */
  const [pending, setPending] = useState<string | null>(null)
  const pendingRef = useRef(false)
  /**
   * Dove portare il fuoco dopo che il comando ha tolto il controllo su cui stava (data-focus), e che cosa annunciare
   * dopo: l'annuncio va dopo il fuoco, perché Grillo interrompe ciò che sta dicendo quando il fuoco si sposta.
   */
  const [focusTo, setFocusTo] = useState<{ key: string; then: string } | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  /** Il primo stato di un progetto: se legge già, si dice a che punto è, non che è iniziata. */
  const firstRef = useRef(true)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [live, setLive] = useState({ n: 0, text: '' })
  /** Gli annunci in attesa di essere detti insieme, e il timer che li dirà. */
  const gathered = useRef<string[]>([])
  const stopGather = useRef<(() => void) | null>(null)
  /** Se una lettura è in corso: decide gli annunci di inizio e fine e il promemoria di ogni minuto. */
  const [reading, setReading] = useState(false)
  const readingRef = useRef(false)
  const latest = useRef<DocumentsIndexStatus | null>(null)
  const listId = useId()
  const confirmTextId = useId()

  // I gestori dell'editor cambiano a ogni disegno: si leggono gli ultimi.
  const outside = useRef(props)
  useLayoutEffect(() => {
    outside.current = props
  })

  /** Un annuncio nuovo: un elemento nuovo nella regione, così si sente anche se il testo è uguale al precedente. */
  const say = useCallback((text: string) => {
    // Due annunci a pochi istanti (per esempio «lettura iniziata» e «collegata») si dicono insieme, in un elemento
    // nuovo della regione. Uno dopo l'altro, VoiceOver sentiva solo l'ultimo; un elemento per annuncio in una regione
    // non atomica, Grillo diceva il primo due volte. Il primo annuncio aspetta al più SAME_MOMENT_MS.
    gathered.current.push(text)
    if (stopGather.current) return
    stopGather.current = clock.every(SAME_MOMENT_MS, () => {
      stopGather.current?.()
      stopGather.current = null
      const all = gathered.current.join(' ')
      gathered.current = []
      setLive((prev) => ({ n: prev.n + 1, text: all }))
    })
  }, [clock])
  useEffect(() => () => stopGather.current?.(), [])

  /** Ogni stato nuovo: si annunciano solo l'inizio e la fine di una lettura. */
  const observe = useCallback(
    (s: DocumentsIndexStatus) => {
      latest.current = s
      setStatus(s)
      const now = s.reading > 0
      if (firstRef.current) {
        firstRef.current = false
        if (now) {
          readingRef.current = true
          setReading(true)
          say(t('documents.announce.progress', { done: String(s.ready + s.skipped), total: String(s.total) }))
        }
        return
      }
      if (now === readingRef.current) return
      readingRef.current = now
      setReading(now)
      say(
        now
          ? t('documents.announce.start', { n: String(s.reading) })
          : (s.partial ?? 0) > 0
            ? t('documents.announce.endPartial', { ready: String(s.ready), skipped: String(s.skipped), partial: String(s.partial) })
            : t('documents.announce.end', { ready: String(s.ready), skipped: String(s.skipped) }),
      )
    },
    [say, t],
  )

  const apply = useCallback(
    (reply: DocumentsStatusReply) => {
      setFolders(reply.folders ?? [])
      setUploads(reply.uploads ?? [])
      if (reply.ok) {
        setError(null)
        observe(reply.status)
      } else setError(reply.message)
    },
    [observe],
  )

  // Il primo stato si chiede; i seguenti arrivano con l'evento documents:status.
  /* eslint-disable react-hooks/set-state-in-effect -- si ricomincia da capo quando cambia il progetto */
  useEffect(() => {
    setStatus(null)
    setError(null)
    setFolders([])
    setUploads([])
    setSkipped(null)
    setSkippedOpen(false)
    setActionError(null)
    firstRef.current = true
    readingRef.current = false
    setReading(false)
    latest.current = null
    if (!projectFile) return
    let alive = true
    const stop = api.onStatus((file, s) => {
      if (!alive || file !== projectFile) return
      setError(null)
      observe(s)
    })
    api
      .status(projectFile)
      .then((reply) => alive && apply(reply))
      .catch(() => alive && setError(t('documents.error')))
    return () => {
      alive = false
      stop()
    }
  }, [api, projectFile, apply, observe, t])
  /* eslint-enable react-hooks/set-state-in-effect */

  // Durante una lettura, ogni minuto: a che punto è. In pausa no.
  useEffect(() => {
    if (!reading) return
    return clock.every(PROGRESS_MS, () => {
      const s = latest.current
      if (!s || s.reading === 0 || s.paused) return
      say(t('documents.announce.progress', { done: String(s.ready + s.skipped), total: String(s.total) }))
    })
  }, [reading, clock, say, t])

  useEffect(() => {
    outside.current.onFolders?.(folders)
  }, [folders])

  // I non letti si chiedono quando l'elenco si apre, quando una lettura comincia o finisce e quando cambiano le fonti
  // (una cartella tolta porta via i suoi): non a ogni stato. I letti solo in parte stanno nello stesso elenco.
  const partialCount = status?.partial ?? 0
  const skippedCount = (status?.skipped ?? 0) + partialCount
  useEffect(() => {
    if (!skippedOpen || !projectFile) return
    let alive = true
    api
      .skipped(projectFile)
      .then((reply) => {
        if (!alive) return
        if (reply.ok) setSkipped(reply.skipped)
        else say(reply.message)
      })
      .catch(() => alive && say(t('documents.error')))
    return () => {
      alive = false
    }
  }, [skippedOpen, reading, folders, uploads, api, projectFile, say, t])

  /**
   * Il fuoco entra nella sezione da un altro punto dell'editor (F6, Tab): si dice il riepilogo. Con aria-describedby
   * sul gruppo dei comandi NVDA lo diceva solo la prima volta e Grillo mai. Non quando il fuoco torna dalla finestra
   * di sistema (nessun elemento di partenza) o da una conferma: lì si sente già l'esito del comando.
   */
  const hasStatus = status !== null
  useEffect(() => {
    const root = rootRef.current
    if (!root || !hasStatus) return
    const entered = (e: FocusEvent) => {
      const from = e.relatedTarget
      const s = latest.current
      if (!s || !(from instanceof Element) || root.contains(from) || from.closest('[role=dialog]')) return
      say(summaryText(t, s))
    }
    root.addEventListener('focusin', entered)
    return () => root.removeEventListener('focusin', entered)
  }, [hasStatus, say, t])

  // Il fuoco va dove il comando ha deciso, dopo che l'elenco si è ridisegnato (un tentativo solo); poi l'annuncio.
  useEffect(() => {
    if (!focusTo) return
    const target = [...(rootRef.current?.querySelectorAll<HTMLElement>('[data-focus]') ?? [])].find((el) => el.dataset.focus === focusTo.key)
    target?.focus()
    // eslint-disable-next-line react-hooks/set-state-in-effect -- il passaggio del fuoco è fatto: si dimentica
    setFocusTo(null)
    say(focusTo.then)
  }, [focusTo, folders, uploads, say])

  if (!projectFile) return <p>{t('documents.noFile')}</p>
  const file = projectFile

  const refresh = async () => {
    try {
      apply(await api.status(file))
    } catch {
      setError(t('documents.error'))
    }
  }

  /** Una richiesta al principale: un errore si annuncia e resta scritto, con la frase che arriva da lì. */
  const run = async <R extends { ok: boolean }>(request: () => Promise<R | { ok: false; message: string }>): Promise<R | null> => {
    let message: string
    try {
      const reply = await request()
      if (reply.ok) {
        setActionError(null)
        return reply as R
      }
      message = (reply as { message: string }).message
    } catch {
      message = t('documents.error')
    }
    setActionError(message)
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

  /**
   * Collegare o togliere una cartella cambia il file del progetto: prima si salva, dopo si rilegge (solo se è
   * cambiato davvero: una finestra annullata non cambia nulla).
   */
  const changeFolders = async <R extends { ok: boolean }>(request: () => Promise<R | { ok: false; message: string }>, changed: (reply: R) => boolean) => {
    if (outside.current.beforeChange && !(await outside.current.beforeChange())) return null
    const reply = await run(request)
    if (reply && changed(reply)) await outside.current.afterChange?.()
    await refresh()
    return reply
  }

  const addFolder = async () => {
    const reply = await changeFolders(() => api.addFolder(file), (r) => r.added !== null)
    if (reply?.added) say(t('documents.linked', { path: reply.added }))
  }

  /** Autorizza una cartella già collegata: il file del progetto non cambia, quindi niente salvataggio prima. */
  const authorize = async (path: string) => {
    const reply = await run(() => api.authorize(file, path))
    if (!reply) return
    await refresh()
    if (!reply.authorized) return
    // «Autorizza» sparisce: il fuoco va al «Togli» della stessa riga.
    setFocusTo({ key: `folder:${path}`, then: t('documents.authorized', { path }) })
  }

  /** Dopo aver tolto la voce `i` di un elenco: la voce seguente, o la precedente, o il titolo dell'elenco. */
  const neighbour = (list: string[], i: number, prefix: string, heading: string) =>
    list[i + 1] !== undefined ? `${prefix}${list[i + 1]}` : list[i - 1] !== undefined ? `${prefix}${list[i - 1]}` : heading

  const removeFolder = async (path: string) => {
    const next = neighbour(
      folders.map((f) => f.path),
      folders.findIndex((f) => f.path === path),
      'folder:',
      'folders-heading',
    )
    if (await changeFolders(() => api.removeFolder(file, path), () => true)) {
      setFocusTo({ key: next, then: t('documents.unlinked', { path }) })
    }
  }

  const upload = async () => {
    const reply = await run(() => api.upload(file))
    if (!reply) return
    await refresh()
    const parts = [
      reply.added.length > 0 ? count(t, 'documents.uploaded', reply.added.length) : '',
      reply.refused.length > 0 ? t('documents.refused', { list: reply.refused.map((r) => `${r.name}: ${r.reason}`).join('; ') }) : '',
    ].filter(Boolean)
    if (parts.length > 0) say(parts.join(' '))
  }

  const togglePause = async () => {
    const paused = status?.paused === true
    if (await run(() => (paused ? api.resume(file) : api.pause(file)))) {
      say(t(paused ? 'documents.resumed' : 'documents.paused'))
      await refresh()
    }
  }

  const openConfirm = (next: Confirm) => {
    setConfirm(next)
    outside.current.onDialog?.(true)
  }
  /**
   * Prima l'editor torna attivo (non più inert), poi la finestra si chiude: così il fuoco torna al pulsante al primo
   * tentativo, invece di passare un attimo dal corpo della pagina. Sistema solo il percorso del fuoco: NVDA, chiusa
   * la conferma, legge ancora la barra dei comandi («Aggiungi modulo») prima della sezione, e la causa resta aperta
   * (docs/prove-lettori.md). flushSync va chiamato solo da un gestore di eventi (Esc, clic), mai da un effetto.
   */
  const closeConfirm = () => {
    flushSync(() => outside.current.onDialog?.(false))
    setConfirm(null)
  }
  /** Il comando da cui si è aperta la conferma: è lì che torna il fuoco, e non si segna «non disponibile». */
  const confirmKey = confirm?.kind === 'upload' ? `upload:${confirm.name}` : 'rebuild'
  const confirmed = async () => {
    const what = confirm
    closeConfirm()
    if (what?.kind === 'rebuild') {
      if (await run(() => api.rebuild(file))) {
        say(t('documents.rebuilding'))
        await refresh()
      }
    } else if (what?.kind === 'upload') {
      const next = neighbour(uploads, uploads.indexOf(what.name), 'upload:', 'uploads-heading')
      if (await run(() => api.removeUpload(file, what.name))) {
        await refresh()
        setFocusTo({ key: next, then: t('documents.uploadRemoved', { name: what.name }) })
      }
    }
  }

  const vectors = status?.needsVectors || status?.vectors === 'assenti' ? 'assenti' : status?.vectors === 'memoria' ? 'memoria' : null
  const notes = [
    actionError,
    error,
    status?.paused ? t('documents.pausedNote') : null,
    vectors ? t(`documents.vectors.${vectors}`) : null,
    status?.ocrUnavailable ? t('documents.ocrUnavailable') : null,
    status?.truncated ? t('documents.truncated') : null,
  ].filter((n, i, all): n is string => !!n && all.indexOf(n) === i)
  /** I comandi mentre una richiesta è in corso: si possono ancora raggiungere, ma non fanno nulla (tranne quello premuto). */
  const busy = (key: string) => (pending !== null && pending !== key) || undefined

  return (
    <div className="documents" ref={rootRef}>
      {status && (
        <p className="documents-summary">
          {summaryText(t, status)}
        </p>
      )}
      {notes.map((note) => (
        <p key={note} className="documents-note">
          {note}
        </p>
      ))}
      {status && folders.length === 0 && uploads.length === 0 && <p className="documents-note">{t('documents.empty')}</p>}
      {/* F6 porta il fuoco sul primo comando; il riepilogo lo dice l'annuncio di entrata (entered). */}
      <div className="documents-actions" role="group" aria-label={t('documents.actions')}>
        <button type="button" aria-disabled={busy('add-folder')} data-focus="add-folder" onClick={() => guard('add-folder', addFolder)}>
          {t('documents.addFolder')}
        </button>
        <button type="button" aria-disabled={busy('upload')} onClick={() => guard('upload', upload)}>
          {t('documents.upload')}
        </button>
        {status && (
          <button type="button" aria-disabled={busy('pause')} onClick={() => guard('pause', togglePause)}>
            {t(status.paused ? 'documents.resume' : 'documents.pause')}
          </button>
        )}
        <button type="button" aria-disabled={busy('rebuild')} onClick={() => guard('rebuild', () => openConfirm({ kind: 'rebuild' }))}>
          {t('documents.rebuild')}
        </button>
      </div>
      {skippedCount > 0 && (
        <div className="documents-skipped">
          <button type="button" aria-expanded={skippedOpen} aria-controls={listId} onClick={() => setSkippedOpen((open) => !open)}>
            {t(partialCount > 0 ? 'documents.skippedPartial' : 'documents.skipped', { n: String(skippedCount) })}
          </button>
          {skippedOpen && (
            <SkippedList
              id={listId}
              label={t(partialCount > 0 ? 'documents.skippedPartialList' : 'documents.skippedList')}
              items={[
                ...(skipped ?? []).slice(0, SKIPPED_SHOWN).map((s) => ({ key: `${s.folder ?? ''}\u0000${s.name}`, text: skippedText(t, s) })),
                ...((skipped?.length ?? 0) > SKIPPED_SHOWN
                  ? [{ key: '\u0000more', text: t('documents.skipped.more', { n: String((skipped?.length ?? 0) - SKIPPED_SHOWN) }) }]
                  : []),
              ]}
            />
          )}
        </div>
      )}
      <h3 tabIndex={-1} data-focus="folders-heading">
        {t('documents.folders', { n: String(folders.length) })}
      </h3>
      <p className="documents-note">{t('documents.foldersNote')}</p>
      {folders.length > 0 && (
        <ul className="documents-list">
          {folders.map((f) => (
            <li key={f.path}>
              <span className="documents-path">{f.path}</span>
              {!f.authorized && <span className="documents-flag">{t('documents.toAuthorize')}</span>}
              <span className="documents-row-actions">
                {!f.authorized && (
                  <button
                    type="button"
                    aria-label={t('documents.authorize.label', { path: f.path })}
                    aria-disabled={busy(`authorize:${f.path}`)}
                    onClick={() => guard(`authorize:${f.path}`, () => authorize(f.path))}
                  >
                    {t('documents.authorize')}
                  </button>
                )}
                <button
                  type="button"
                  aria-label={t('documents.removeFolder.label', { path: f.path })}
                  aria-disabled={busy(`folder:${f.path}`)}
                  data-focus={`folder:${f.path}`}
                  onClick={() => guard(`folder:${f.path}`, () => removeFolder(f.path))}
                >
                  {t('documents.remove')}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <h3 tabIndex={-1} data-focus="uploads-heading">
        {t('documents.uploads', { n: String(uploads.length) })}
      </h3>
      <p className="documents-note">{t('documents.uploadsNote')}</p>
      {uploads.length > 0 && (
        <ul className="documents-list">
          {uploads.map((name) => (
            <li key={name}>
              <span className="documents-path">{name}</span>
              <span className="documents-row-actions">
                <button
                  type="button"
                  aria-label={t('documents.removeUpload.label', { name })}
                  aria-disabled={busy(`upload:${name}`)}
                  data-focus={`upload:${name}`}
                  onClick={() => guard(`upload:${name}`, () => openConfirm({ kind: 'upload', name }))}
                >
                  {t('documents.remove')}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {createPortal(
        <div className="visually-hidden" aria-live="polite" aria-atomic="true" data-documents-live="">
          {live.text && <p key={live.n}>{live.text}</p>}
        </div>,
        document.body,
      )}
      {confirm &&
        createPortal(
          <Dialog
            title={confirm.kind === 'rebuild' ? t('documents.rebuild.title') : t('documents.removeUpload.title', { name: confirm.name })}
            describedBy={confirmTextId}
            onClose={closeConfirm}
          >
            <p id={confirmTextId}>
              {confirm.kind === 'rebuild' ? t('documents.rebuild.text') : t('documents.removeUpload.text', { name: confirm.name })}
            </p>
            <div className="dialog-actions">
              <button type="button" data-autofocus onClick={closeConfirm}>
                {t('documents.cancel')}
              </button>
              <button type="button" className="primary" onClick={() => guard(confirmKey, confirmed)}>
                {confirm.kind === 'rebuild' ? t('documents.rebuild') : t('documents.remove')}
              </button>
            </div>
          </Dialog>,
          document.body,
        )}
    </div>
  )
}

/**
 * L'elenco dei non letti: una fermata sola nel giro del Tab, e le frecce (su, giù, Inizio, Fine) passano da una voce
 * all'altra, come nella Struttura. Ogni voce ha il fuoco con il suo testo: nome, posto e motivo.
 */
function SkippedList(props: { id: string; label: string; items: { key: string; text: string }[] }) {
  const { items } = props
  const [active, setActive] = useState(0)
  const root = useRef<HTMLUListElement>(null)
  // L'elenco si accorcia (una cartella tolta): la voce attiva resta dentro.
  const current = Math.min(active, Math.max(0, items.length - 1))
  const go = (i: number) => {
    if (i < 0 || i >= items.length) return
    setActive(i)
    root.current?.querySelectorAll<HTMLElement>('li')[i]?.focus()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const keys: Record<string, () => void> = {
      ArrowDown: () => go(current + 1),
      ArrowUp: () => go(current - 1),
      Home: () => go(0),
      End: () => go(items.length - 1),
    }
    const action = keys[event.key]
    if (!action) return
    event.preventDefault()
    action()
  }
  return (
    // I tasti li gestisce l'elenco: le voci sono testo da leggere, non comandi.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- vedi sopra
    <ul id={props.id} aria-label={props.label} className="documents-list" ref={root} onKeyDown={onKeyDown}>
      {items.map((item, i) => (
        // Il fuoco sulla voce, con il tabindex mobile: lo screen reader la legge intera.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- vedi sopra
        <li key={item.key} tabIndex={i === current ? 0 : -1} onFocus={() => setActive(i)}>
          {item.text}
        </li>
      ))}
    </ul>
  )
}
