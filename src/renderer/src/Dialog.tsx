// Finestre di dialogo modali: il focus entra all'apertura, non esce con Tab,
// Esc chiude e il focus torna dov'era.
import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'

const FOCUSABLE = 'button, input, textarea, select, [tabindex="0"]'

/** Solo i controlli che si possono davvero raggiungere: niente disattivati né nascosti. */
const reachable = (box: HTMLElement) =>
  [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => !(el as HTMLInputElement).disabled && !el.closest('[hidden]') && !el.hidden,
  )

/** I testi che le finestre usano da sole, forniti dall'app nella lingua scelta. */
export const DialogTexts = createContext({
  /** Il messaggio di un campo obbligatorio rimasto vuoto. */
  required: (field: string) => `${field}: ?`,
  /** Il valore in uso di un campo che di solito non si mostra. */
  current: (value: string) => value,
})

/** Il messaggio d'errore di un campo, legato al campo con aria-describedby. */
function FieldError(props: { id: string; text?: string }) {
  if (!props.text) return null
  return (
    <p className="field-error" id={props.id}>
      {props.text}
    </p>
  )
}



/** Dove riportare il fuoco quando la pagina sotto non lo poteva ancora ricevere (vedi Dialog). */
const handoff: { to: HTMLElement | null } = { to: null }

/**
 * L'app ha già deciso dove va il fuoco dopo la finestra (per esempio sul modulo appena aggiunto): la finestra
 * chiusa non lo riporta più a chi l'aveva aperta. Senza, il ritorno ritardato arrivava dopo e lo rubava.
 */
export function cancelFocusReturn() {
  handoff.to = null
}

export function Dialog(props: {
  title: string
  onClose: () => void
  children: ReactNode
  /** Sopra il titolo: per esempio l'intestazione del modulo che chiede. */
  header?: ReactNode
  /** Una frase che lo screen reader sente dopo il titolo, come descrizione della finestra. */
  description?: string
  /** Come description, ma la frase è già scritta nella finestra: l'identificativo del suo elemento. */
  describedBy?: string
  /** Ctrl+Invio, da qualunque punto della finestra: come Esc per onClose. */
  onConfirm?: () => void
  /**
   * Chiesto alla chiusura (si usa quella data all'apertura): false se il fuoco non deve tornare a chi ha aperto la
   * finestra, perché sparisce nello stesso momento e il fuoco va altrove (un ricordo eliminato: va al vicino).
   */
  returnFocus?: () => boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  // Quella data all'apertura: si chiede alla chiusura, quindi deve leggere uno stato che non passa dal disegno.
  const returnFocus = useRef(props.returnFocus)
  const titleId = useId()
  const descriptionId = useId()

  // Il fuoco entra nella finestra nello stesso momento in cui compare (effetto di layout, prima che si veda):
  // un tasto premuto subito va già nel campo giusto, e non resta un istante sull'editor dietro.
  // Alla chiusura torna subito a chi l'aveva aperta: così una finestra che ne sostituisce un'altra sa dove tornare.
  // Se la pagina sotto è ancora inert in quel momento (pagina Progetti, pannello), il fuoco non ci arriva: allora
  // il posto passa alla finestra che si apre subito dopo, oppure si riprova appena la pagina è di nuovo attiva.
  useLayoutEffect(() => {
    const lost = document.activeElement === null || document.activeElement === document.body
    // Senza un posto da cui si è partiti (la pagina sotto si è appena ridisegnata), si torna al titolo della pagina.
    const opener = !lost
      ? (document.activeElement as HTMLElement | null)
      : handoff.to?.isConnected
        ? handoff.to
        : document.querySelector<HTMLElement>('[data-page-title]')
    handoff.to = null
    const shouldReturn = returnFocus.current
    const box = ref.current
    const first = box?.querySelector<HTMLElement>('[data-autofocus]') ?? (box ? reachable(box)[0] : undefined)
    first?.focus()
    return () => {
      if (!opener?.isConnected || shouldReturn?.() === false) return
      opener.focus()
      if (document.activeElement === opener) return
      handoff.to = opener
      setTimeout(() => {
        // Nessuna finestra l'ha preso nel frattempo, e il fuoco non è altrove: torna a chi aveva aperto.
        if (handoff.to !== opener) return
        handoff.to = null
        const where = document.activeElement
        if (opener.isConnected && (where === null || where === document.body)) opener.focus()
      }, 0)
    }
  }, [])

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      props.onClose()
      return
    }
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && props.onConfirm) {
      event.preventDefault()
      props.onConfirm()
      return
    }
    if (event.key !== 'Tab' || !ref.current) return
    const items = reachable(ref.current)
    if (items.length === 0) return
    const first = items[0]
    const last = items[items.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <div className="backdrop">
      {/* Niente aria-modal: lo sfondo è già inert, e così gli annunci restano udibili anche a finestra aperta. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Esc chiude e Tab resta dentro la finestra, come vuole lo schema ARIA del dialogo. */}
      <div role="dialog" aria-labelledby={titleId} aria-describedby={props.description ? descriptionId : props.describedBy} ref={ref} onKeyDown={onKeyDown}>
        {props.header}
        <h2 id={titleId}>{props.title}</h2>
        {props.description && (
          <p className="visually-hidden" id={descriptionId}>
            {props.description}
          </p>
        )}
        {props.children}
      </div>
    </div>
  )
}

export interface Choice {
  id: string
  label: string
}

export function ChoiceDialog(props: {
  title: string
  hint?: string
  choices: Choice[]
  /** Se presente, sopra l'elenco c'è un campo per filtrare le voci. */
  filterLabel?: string
  emptyText: string
  countText: (n: number) => string
  cancelText: string
  onChoose: (id: string) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const items = useRef<(HTMLDivElement | null)[]>([])
  const input = useRef<HTMLInputElement>(null)
  const hintId = useId()
  const emptyId = useId()
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return props.choices
    // Prima le voci che iniziano con il testo cercato, poi quelle che lo contengono.
    const matches = props.choices.filter((c) => c.label.toLowerCase().includes(q))
    const starts = (c: Choice) => c.label.toLowerCase().startsWith(q)
    return [...matches.filter(starts), ...matches.filter((c) => !starts(c))]
  }, [props.choices, query])

  // Il numero dei risultati si dice quando si smette di scrivere, non a ogni lettera: uno screen reader che
  // legge ogni cambiamento della regione di stato direbbe altrimenti «33 risultati, 6 risultati, 2 risultati».
  const counted = props.filterLabel && query.trim() ? props.countText(filtered.length) : ''
  const [spokenCount, setSpokenCount] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setSpokenCount(counted), counted ? 450 : 0)
    return () => clearTimeout(timer)
  }, [counted])

  const move = (to: number) => {
    if (to < 0 && input.current) {
      input.current.focus()
      return
    }
    const next = Math.max(0, Math.min(filtered.length - 1, to))
    setIndex(next)
    items.current[next]?.focus()
  }
  const onItemKey = (event: KeyboardEvent, i: number) => {
    const keys: Record<string, () => void> = {
      ArrowDown: () => move(i + 1),
      ArrowUp: () => move(i - 1),
      Home: () => move(0),
      End: () => move(filtered.length - 1),
      Enter: () => props.onChoose(filtered[i].id),
      ' ': () => props.onChoose(filtered[i].id),
    }
    const action = keys[event.key]
    if (!action) return
    event.preventDefault()
    action()
  }
  const onInputKey = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' && filtered.length > 0) {
      event.preventDefault()
      move(0)
    } else if (event.key === 'Enter' && filtered.length > 0) {
      event.preventDefault()
      props.onChoose(filtered[0].id)
    }
  }

  return (
    // Senza scelte e senza ricerca il fuoco va su Annulla: la frase che spiega perché è la descrizione della finestra,
    // così lo screen reader la dice entrando, e non solo «Annulla, pulsante».
    <Dialog
      title={props.title}
      onClose={props.onClose}
      describedBy={!props.filterLabel && props.choices.length === 0 ? emptyId : undefined}
    >
      {props.hint && (
        <p className="hint" id={hintId}>
          {props.hint}
        </p>
      )}
      {props.filterLabel && (
        <label>
          {props.filterLabel}
          <input
            ref={input}
            type="text"
            data-autofocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setIndex(0)
            }}
            onKeyDown={onInputKey}
          />
        </label>
      )}
      {filtered.length === 0 ? (
        <p id={emptyId}>{props.emptyText}</p>
      ) : (
        <div role="listbox" aria-label={props.title} aria-describedby={props.hint ? hintId : undefined}>
          {filtered.map((choice, i) => (
            <div
              key={choice.id}
              role="option"
              aria-selected={i === index}
              tabIndex={i === index ? 0 : -1}
              data-autofocus={!props.filterLabel && i === 0 ? true : undefined}
              ref={(el) => {
                items.current[i] = el
              }}
              onFocus={() => setIndex(i)}
              onClick={() => props.onChoose(choice.id)}
              onKeyDown={(event) => onItemKey(event, i)}
            >
              {choice.label}
            </div>
          ))}
        </div>
      )}
      {props.filterLabel && (
        <p className="visually-hidden" role="status">
          {spokenCount}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" onClick={props.onClose}>
          {props.cancelText}
        </button>
      </div>
    </Dialog>
  )
}

export function PromptDialog(props: {
  title: string
  header?: ReactNode
  description?: string
  label: string
  initial: string
  okText: string
  cancelText: string
  onSubmit: (value: string) => void
  onClose: () => void
}) {
  const [value, setValue] = useState(props.initial)
  const [error, setError] = useState('')
  const texts = useContext(DialogTexts)
  const id = useId()
  return (
    <Dialog title={props.title} header={props.header} description={props.description} onClose={props.onClose}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          if (value.trim()) return props.onSubmit(value.trim())
          setError(texts.required(props.label))
          document.getElementById(id)?.focus()
        }}
      >
        <label htmlFor={id}>{props.label}</label>
        <input
          id={id}
          type="text"
          data-autofocus
          aria-required="true"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          value={value}
          onChange={(e) => {
            setValue(e.target.value)
            setError('')
          }}
          onFocus={(e) => e.target.select()}
        />
        <FieldError id={`${id}-error`} text={error} />
        <div className="dialog-actions">
          <button type="submit" className="is-primary">{props.okText}</button>
          <button type="button" onClick={props.onClose}>
            {props.cancelText}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

export interface FormField {
  id: string
  label: string
  help?: string
  type: 'text' | 'password'
  required?: boolean
  /** Un campo a più righe: Invio va a capo, Ctrl+Invio conferma. */
  multiline?: boolean
  /** Un campo che di solito non serve: al suo posto un pulsante con questo testo, che lo mostra e ci porta il fuoco. */
  askFirst?: string
}

export function FormDialog(props: {
  title: string
  fields: FormField[]
  initial: Record<string, string>
  okText: string
  cancelText: string
  onSubmit: (values: Record<string, string>) => void
  onClose: () => void
}) {
  const [values, setValues] = useState(props.initial)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [asked, setAsked] = useState<string[]>([])
  const texts = useContext(DialogTexts)
  const baseId = useId()
  const reveal = (field: string) => {
    setAsked((now) => [...now, field])
    setTimeout(() => document.getElementById(`${baseId}-${field}`)?.focus(), 0)
  }
  const change = (field: string, value: string) => {
    setValues((v) => ({ ...v, [field]: value }))
    setErrors(({ [field]: _gone, ...rest }) => rest)
  }
  return (
    <Dialog title={props.title} onClose={props.onClose}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          const missing = props.fields.filter((f) => f.required && !(values[f.id] ?? '').trim())
          if (missing.length === 0) return props.onSubmit(values)
          // Ogni campo vuoto dice il suo errore, e il focus va sul primo.
          setErrors(Object.fromEntries(missing.map((f) => [f.id, texts.required(f.label)])))
          document.getElementById(`${baseId}-${missing[0].id}`)?.focus()
        }}
      >
        {props.fields.map((f, i) => {
          const id = `${baseId}-${f.id}`
          const error = errors[f.id]
          // Un campo con un errore si mostra sempre: l'errore si deve poter vedere e correggere.
          if (f.askFirst && !asked.includes(f.id) && !error) {
            return (
              <p key={f.id}>
                <button type="button" aria-describedby={`${id}-now`} onClick={() => reveal(f.id)}>
                  {f.askFirst}
                </button>{' '}
                <span className="help" id={`${id}-now`}>
                  {texts.current(values[f.id] ?? '')}
                </span>
              </p>
            )
          }
          const described = [error ? `${id}-error` : '', f.help ? `${id}-help` : ''].filter(Boolean).join(' ') || undefined
          return (
            <div key={f.id}>
              <label htmlFor={id}>{f.label}</label>
              {f.multiline && (
                <textarea
                  id={id}
                  className="review"
                  rows={8}
                  data-autofocus={i === 0 ? true : undefined}
                  spellCheck={false}
                  aria-required={f.required || undefined}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={described}
                  value={values[f.id] ?? ''}
                  onChange={(e) => change(f.id, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault()
                      e.currentTarget.form?.requestSubmit()
                    }
                  }}
                />
              )}
              <input
                hidden={f.multiline}
                disabled={f.multiline}
                id={f.multiline ? undefined : id}
                type={f.type}
                data-autofocus={i === 0 ? true : undefined}
                autoComplete="off"
                spellCheck={false}
                aria-required={f.required || undefined}
                aria-invalid={error ? true : undefined}
                aria-describedby={described}
                value={values[f.id] ?? ''}
                onChange={(e) => change(f.id, e.target.value)}
              />
              <FieldError id={`${id}-error`} text={error} />
              {f.help && (
                <p className="help" id={`${id}-help`}>
                  {f.help}
                </p>
              )}
            </div>
          )
        })}
        <div className="dialog-actions">
          <button type="submit" className="is-primary">{props.okText}</button>
          <button type="button" onClick={props.onClose}>
            {props.cancelText}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

/** La finestra di un modulo Approvazione umana: il testo da controllare, da approvare, correggere o rifiutare. */
/** Passo per passo: dice quale modulo sta per partire e che cosa riceverà. Esc ferma l'esecuzione. */
export function StepDialog(props: {
  title: string
  header?: ReactNode
  description?: string
  message: string
  received: string[]
  receivedTitle: string
  keysText: string
  goText: string
  allText: string
  stopText: string
  onAnswer: (answer: 'go' | 'all' | 'stop') => void
}) {
  const messageId = useId()
  return (
    <Dialog title={props.title} header={props.header} description={props.description} onClose={() => props.onAnswer('stop')}>
      <div id={messageId}>
        <p>{props.message}</p>
        {props.received.length > 0 && (
          <>
            <p id={`${messageId}-received`}>{props.receivedTitle}</p>
            {/* Si scorre da tastiera: raggiungibile con Tab, con il suo nome. */}
            {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- un elenco che scorre deve essere raggiungibile da tastiera (WCAG 2.1.1). */}
            <ul className="step-received" tabIndex={0} aria-labelledby={`${messageId}-received`}>
              {props.received.map((text, i) => (
                <li key={i}>{text}</li>
              ))}
            </ul>
          </>
        )}
      </div>
      <p className="hint">{props.keysText}</p>
      <div className="dialog-actions">
        <button type="button" className="is-primary" data-autofocus aria-describedby={messageId} onClick={() => props.onAnswer('go')}>
          {props.goText}
        </button>
        <button type="button" onClick={() => props.onAnswer('all')}>
          {props.allText}
        </button>
        <button type="button" className="is-danger" onClick={() => props.onAnswer('stop')}>
          {props.stopText}
        </button>
      </div>
    </Dialog>
  )
}

export function ReviewDialog(props: {
  title: string
  header?: ReactNode
  description?: string
  /** Il messaggio sotto il titolo; vuoto quando il messaggio è già il titolo. */
  message: string
  label: string
  text: string
  allowEdit: boolean
  keysText: string
  yesText: string
  noText: string
  stopText: string
  onAnswer: (verdict: { approved: boolean; text: string } | null) => void
}) {
  const [text, setText] = useState(props.text)
  const messageId = useId()
  const keysId = useId()
  return (
    <Dialog
      title={props.title}
      header={props.header}
      description={props.description}
      onClose={() => props.onAnswer({ approved: false, text: props.text })}
      onConfirm={() => props.onAnswer({ approved: true, text })}
    >
      {props.message && <p id={messageId}>{props.message}</p>}
      <label className="review-label">
        <span>{props.label}</span>
        <textarea
          className="review"
          data-autofocus
          rows={10}
          value={text}
          readOnly={!props.allowEdit}
          aria-describedby={props.message ? `${messageId} ${keysId}` : keysId}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <p className="hint" id={keysId}>
        {props.keysText}
      </p>
      <div className="dialog-actions">
        <button type="button" className="is-primary" onClick={() => props.onAnswer({ approved: true, text })}>
          {props.yesText}
        </button>
        <button type="button" onClick={() => props.onAnswer({ approved: false, text: props.text })}>
          {props.noText}
        </button>
        <button type="button" className="is-danger" onClick={() => props.onAnswer(null)}>
          {props.stopText}
        </button>
      </div>
    </Dialog>
  )
}
