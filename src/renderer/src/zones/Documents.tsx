// La sezione Documenti dell'editor: il riepilogo dell'archivio, le fonti (cartelle collegate e file caricati),
// i comandi (collega, carica, pausa, rileggi) e i documenti non letti con il motivo in parole.
//
// Gli annunci hanno una sola regione cortese, fuori dall'editor (così si sentono anche quando l'editor è inert per
// una finestra aperta): uno all'inizio della lettura, uno alla fine e uno ogni minuto se dura di più. Mai uno per
// file: il processo dei documenti manda uno stato al secondo, e lo screen reader non deve sentirli.
//
// Collegare o togliere una cartella cambia il file del progetto su disco: chi usa la sezione (App) salva prima le
// modifiche e rilegge dopo le cartelle (beforeChange/afterChange), così l'editor non riscrive un file vecchio.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Dialog } from '../Dialog'
import type { MessageKey, Translate } from '../i18n'
import type { DocumentFolderInfo, DocumentsApi, DocumentsIndexStatus, DocumentsStatusReply } from '../services'

/** I motivi per cui un documento resta non letto, come li scrive il processo dei documenti. */
export const SKIP_REASONS = ['too-large', 'unsupported', 'protected', 'damaged', 'empty', 'unreadable', 'ocr-language', 'ocr-limit'] as const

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

/** Ogni quanto si dice a che punto è una lettura lunga. */
export const PROGRESS_MS = 60_000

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

/** «312 documenti pronti, 4 in lettura, 3 non letti»: la lettura e i non letti solo se ci sono. */
export function summaryText(t: Translate, s: DocumentsIndexStatus): string {
  return [
    count(t, 'documents.summary.ready', s.ready),
    s.reading > 0 ? t('documents.summary.reading', { n: String(s.reading) }) : '',
    s.skipped > 0 ? count(t, 'documents.summary.skipped', s.skipped) : '',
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
  const [skipped, setSkipped] = useState<{ name: string; reason: string }[] | null>(null)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [live, setLive] = useState({ n: 0, text: '' })
  /** Se una lettura è in corso: decide gli annunci di inizio e fine e il promemoria di ogni minuto. */
  const [reading, setReading] = useState(false)
  const readingRef = useRef(false)
  const latest = useRef<DocumentsIndexStatus | null>(null)
  const listId = useId()
  const summaryId = useId()
  const confirmTextId = useId()

  // I gestori dell'editor cambiano a ogni disegno: si leggono gli ultimi.
  const outside = useRef(props)
  useLayoutEffect(() => {
    outside.current = props
  })

  /** Un annuncio nuovo: un elemento nuovo nella regione, così si sente anche se il testo è uguale al precedente. */
  const say = useCallback((text: string) => setLive((prev) => ({ n: prev.n + 1, text })), [])

  /** Ogni stato nuovo: si annunciano solo l'inizio e la fine di una lettura. */
  const observe = useCallback(
    (s: DocumentsIndexStatus) => {
      latest.current = s
      setStatus(s)
      const now = s.reading > 0
      if (now === readingRef.current) return
      readingRef.current = now
      setReading(now)
      say(
        now
          ? t('documents.announce.start', { n: String(s.reading) })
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

  // I non letti si chiedono quando l'elenco si apre, e di nuovo se il loro numero cambia.
  const skippedCount = status?.skipped ?? 0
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
  }, [skippedOpen, skippedCount, api, projectFile, say, t])

  if (!projectFile) return <p>{t('documents.noFile')}</p>
  const file = projectFile

  const refresh = async () => {
    try {
      apply(await api.status(file))
    } catch {
      setError(t('documents.error'))
    }
  }

  /** Una richiesta al principale: un errore si annuncia con la frase che arriva da lì. */
  const run = async <R extends { ok: boolean }>(request: () => Promise<R | { ok: false; message: string }>): Promise<R | null> => {
    try {
      const reply = await request()
      if (reply.ok) return reply as R
      say((reply as { message: string }).message)
    } catch {
      say(t('documents.error'))
    }
    return null
  }

  /** Collegare, autorizzare o togliere una cartella cambia il file del progetto: prima si salva, dopo si rilegge. */
  const changeFolders = async <R extends { ok: boolean }>(request: () => Promise<R | { ok: false; message: string }>) => {
    if (outside.current.beforeChange && !(await outside.current.beforeChange())) return null
    const reply = await run(request)
    if (reply) await outside.current.afterChange?.()
    await refresh()
    return reply
  }

  const addFolder = async () => {
    const reply = await changeFolders(() => api.addFolder(file))
    if (reply?.added) say(t('documents.linked', { path: reply.added }))
  }

  /** Autorizza una cartella già collegata: il file del progetto non cambia, quindi niente salvataggio prima. */
  const authorize = async (path: string) => {
    const reply = await run(() => api.authorize(file, path))
    if (!reply) return
    await refresh()
    if (reply.authorized) say(t('documents.authorized', { path }))
  }

  const removeFolder = async (path: string) => {
    if (await changeFolders(() => api.removeFolder(file, path))) say(t('documents.unlinked', { path }))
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
  const closeConfirm = () => {
    setConfirm(null)
    outside.current.onDialog?.(false)
  }
  const confirmed = async () => {
    const what = confirm
    closeConfirm()
    if (what?.kind === 'rebuild') {
      if (await run(() => api.rebuild(file))) {
        say(t('documents.rebuilding'))
        await refresh()
      }
    } else if (what?.kind === 'upload') {
      if (await run(() => api.removeUpload(file, what.name))) {
        say(t('documents.uploadRemoved', { name: what.name }))
        await refresh()
      }
    }
  }

  const vectors = status?.needsVectors || status?.vectors === 'assenti' ? 'assenti' : status?.vectors === 'memoria' ? 'memoria' : null
  const notes = [
    error,
    status?.paused ? t('documents.pausedNote') : null,
    vectors ? t(`documents.vectors.${vectors}`) : null,
    status?.ocrUnavailable ? t('documents.ocrUnavailable') : null,
    status?.truncated ? t('documents.truncated') : null,
  ].filter((n): n is string => !!n)

  return (
    <div className="documents">
      {status && (
        <p className="documents-summary" id={summaryId}>
          {summaryText(t, status)}
        </p>
      )}
      {notes.map((note) => (
        <p key={note} className="documents-note">
          {note}
        </p>
      ))}
      {status && folders.length === 0 && uploads.length === 0 && <p className="documents-note">{t('documents.empty')}</p>}
      {/* F6 porta il fuoco sul primo comando: entrando nel gruppo lo screen reader dice anche il riepilogo. */}
      <div className="documents-actions" role="group" aria-label={t('documents.actions')} aria-describedby={status ? summaryId : undefined}>
        <button type="button" onClick={() => void addFolder()}>
          {t('documents.addFolder')}
        </button>
        <button type="button" onClick={() => void upload()}>
          {t('documents.upload')}
        </button>
        {status && (
          <button type="button" onClick={() => void togglePause()}>
            {t(status.paused ? 'documents.resume' : 'documents.pause')}
          </button>
        )}
        <button type="button" onClick={() => openConfirm({ kind: 'rebuild' })}>
          {t('documents.rebuild')}
        </button>
      </div>
      {skippedCount > 0 && (
        <div className="documents-skipped">
          <button type="button" aria-expanded={skippedOpen} aria-controls={listId} onClick={() => setSkippedOpen((open) => !open)}>
            {t('documents.skipped', { n: String(skippedCount) })}
          </button>
          {skippedOpen && (
            <ul id={listId} aria-label={t('documents.skippedList')} className="documents-list">
              {(skipped ?? []).map((s) => (
                <li key={s.name}>{`${s.name}: ${reasonText(t, s.reason)}`}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      <h3>{t('documents.folders', { n: String(folders.length) })}</h3>
      <p className="documents-note">{t('documents.foldersNote')}</p>
      {folders.length > 0 && (
        <ul className="documents-list">
          {folders.map((f) => (
            <li key={f.path}>
              <span className="documents-path">{f.path}</span>
              {!f.authorized && <span className="documents-flag">{t('documents.toAuthorize')}</span>}
              <span className="documents-row-actions">
                {!f.authorized && (
                  <button type="button" aria-label={t('documents.authorize.label', { path: f.path })} onClick={() => void authorize(f.path)}>
                    {t('documents.authorize')}
                  </button>
                )}
                <button type="button" aria-label={t('documents.removeFolder.label', { path: f.path })} onClick={() => void removeFolder(f.path)}>
                  {t('documents.remove')}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <h3>{t('documents.uploads', { n: String(uploads.length) })}</h3>
      <p className="documents-note">{t('documents.uploadsNote')}</p>
      {uploads.length > 0 && (
        <ul className="documents-list">
          {uploads.map((name) => (
            <li key={name}>
              <span className="documents-path">{name}</span>
              <span className="documents-row-actions">
                <button type="button" aria-label={t('documents.removeUpload.label', { name })} onClick={() => openConfirm({ kind: 'upload', name })}>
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
              <button type="button" className="primary" onClick={() => void confirmed()}>
                {confirm.kind === 'rebuild' ? t('documents.rebuild') : t('documents.remove')}
              </button>
            </div>
          </Dialog>,
          document.body,
        )}
    </div>
  )
}
