// Finestre di dialogo modali: il focus entra all'apertura, non esce con Tab,
// Esc chiude e il focus torna dov'era.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'

const FOCUSABLE = 'button, input, textarea, select, [tabindex="0"]'

export function Dialog(props: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const titleId = useId()

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const box = ref.current
    const first = box?.querySelector<HTMLElement>('[data-autofocus]') ?? box?.querySelector<HTMLElement>(FOCUSABLE)
    first?.focus()
    return () => {
      if (previous?.isConnected) previous.focus()
    }
  }, [])

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      props.onClose()
      return
    }
    if (event.key !== 'Tab' || !ref.current) return
    const items = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)]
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
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref} onKeyDown={onKeyDown}>
        <h2 id={titleId}>{props.title}</h2>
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
  const items = useRef<(HTMLLIElement | null)[]>([])
  const input = useRef<HTMLInputElement>(null)
  const hintId = useId()
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return props.choices
    // Prima le voci che iniziano con il testo cercato, poi quelle che lo contengono.
    const matches = props.choices.filter((c) => c.label.toLowerCase().includes(q))
    const starts = (c: Choice) => c.label.toLowerCase().startsWith(q)
    return [...matches.filter(starts), ...matches.filter((c) => !starts(c))]
  }, [props.choices, query])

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
    <Dialog title={props.title} onClose={props.onClose}>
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
        <p>{props.emptyText}</p>
      ) : (
        <ul role="listbox" aria-label={props.title} aria-describedby={props.hint ? hintId : undefined}>
          {filtered.map((choice, i) => (
            <li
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
            </li>
          ))}
        </ul>
      )}
      {props.filterLabel && (
        <p className="visually-hidden" role="status">
          {props.countText(filtered.length)}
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
  label: string
  initial: string
  okText: string
  cancelText: string
  onSubmit: (value: string) => void
  onClose: () => void
}) {
  const [value, setValue] = useState(props.initial)
  const id = useId()
  return (
    <Dialog title={props.title} onClose={props.onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (value.trim()) props.onSubmit(value.trim())
        }}
      >
        <label htmlFor={id}>{props.label}</label>
        <input
          id={id}
          type="text"
          data-autofocus
          aria-required="true"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onFocus={(e) => e.target.select()}
        />
        <div className="dialog-actions">
          <button type="submit">{props.okText}</button>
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
  const baseId = useId()
  return (
    <Dialog title={props.title} onClose={props.onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (props.fields.every((f) => !f.required || (values[f.id] ?? '').trim())) props.onSubmit(values)
        }}
      >
        {props.fields.map((f, i) => {
          const id = `${baseId}-${f.id}`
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
                  aria-describedby={f.help ? `${id}-help` : undefined}
                  value={values[f.id] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [f.id]: e.target.value }))}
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
                aria-describedby={f.help ? `${id}-help` : undefined}
                value={values[f.id] ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, [f.id]: e.target.value }))}
              />
              {f.help && (
                <p className="help" id={`${id}-help`}>
                  {f.help}
                </p>
              )}
            </div>
          )
        })}
        <div className="dialog-actions">
          <button type="submit">{props.okText}</button>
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
    <Dialog title={props.title} onClose={() => props.onAnswer('stop')}>
      <div id={messageId}>
        <p>{props.message}</p>
        {props.received.length > 0 && (
          <>
            <p>{props.receivedTitle}</p>
            <ul className="step-received">
              {props.received.map((text, i) => (
                <li key={i}>{text}</li>
              ))}
            </ul>
          </>
        )}
      </div>
      <p className="hint">{props.keysText}</p>
      <div className="dialog-actions">
        <button type="button" data-autofocus aria-describedby={messageId} onClick={() => props.onAnswer('go')}>
          {props.goText}
        </button>
        <button type="button" onClick={() => props.onAnswer('all')}>
          {props.allText}
        </button>
        <button type="button" onClick={() => props.onAnswer('stop')}>
          {props.stopText}
        </button>
      </div>
    </Dialog>
  )
}

export function ReviewDialog(props: {
  title: string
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
    <Dialog title={props.title} onClose={() => props.onAnswer({ approved: false, text: props.text })}>
      <p id={messageId}>{props.message}</p>
      <label>
        {props.label}
        <textarea
          className="review"
          data-autofocus
          rows={10}
          value={text}
          readOnly={!props.allowEdit}
          aria-describedby={`${messageId} ${keysId}`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault()
              props.onAnswer({ approved: true, text })
            }
          }}
        />
      </label>
      <p className="hint" id={keysId}>
        {props.keysText}
      </p>
      <div className="dialog-actions">
        <button type="button" onClick={() => props.onAnswer({ approved: true, text })}>
          {props.yesText}
        </button>
        <button type="button" onClick={() => props.onAnswer({ approved: false, text: props.text })}>
          {props.noText}
        </button>
        <button type="button" onClick={() => props.onAnswer(null)}>
          {props.stopText}
        </button>
      </div>
    </Dialog>
  )
}
