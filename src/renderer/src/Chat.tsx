// La finestra di conversazione: i messaggi in un registro da scorrere con le frecce,
// uno per volta, e sotto il campo per scrivere. Enter invia.
// Ogni messaggio è un articolo raggiungibile: niente elenco di opzioni, che fa dire
// "selezionato" a ogni passo. Il registro non parla da solo: le risposte le annuncia l'app.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { Dialog } from './Dialog'

export interface ChatLine {
  /** 'note' è un avviso dell'app: un errore, un'esecuzione fermata. */
  role: 'user' | 'agent' | 'note'
  text: string
}

export interface ChatLabels {
  messages: string
  empty: string
  you: string
  agent: string
  note: string
  message: string
  hint: string
  send: string
  stop: string
  fresh: string
  close: string
}

export function ChatDialog(props: {
  title: string
  lines: ChatLine[]
  running: boolean
  labels: ChatLabels
  onSend: (text: string) => void
  onStop: () => void
  onNew: () => void
  onClose: () => void
}) {
  const { lines, labels } = props
  const [draft, setDraft] = useState('')
  const [index, setIndex] = useState(0)
  const items = useRef<(HTMLElement | null)[]>([])
  const list = useRef<HTMLDivElement>(null)
  const stop = useRef<HTMLButtonElement>(null)
  const fieldId = useId()

  // Il messaggio più recente è quello su cui si arriva entrando nel registro;
  // ma se la persona sta già leggendo, un messaggio nuovo non le sposta il segno.
  useEffect(() => {
    if (list.current?.contains(document.activeElement)) return
    const last = Math.max(0, lines.length - 1)
    setIndex(last)
    items.current[last]?.scrollIntoView?.({ block: 'nearest' })
  }, [lines.length])

  // Quando la risposta finisce, Ferma sparisce: se aveva il focus, passa al campo per scrivere.
  const stopHadFocus = useRef(false)
  useEffect(() => {
    if (props.running || !stopHadFocus.current) return
    stopHadFocus.current = false
    document.getElementById(fieldId)?.focus()
  }, [props.running, fieldId])

  const move = (to: number) => {
    const next = Math.max(0, Math.min(lines.length - 1, to))
    setIndex(next)
    items.current[next]?.focus()
  }
  const onListKey = (event: KeyboardEvent) => {
    const keys: Record<string, () => void> = {
      ArrowDown: () => move(index + 1),
      ArrowUp: () => move(index - 1),
      Home: () => move(0),
      End: () => move(lines.length - 1),
    }
    const action = keys[event.key]
    if (!action) return
    event.preventDefault()
    action()
  }
  const send = () => {
    const text = draft.trim()
    if (!text || props.running) return
    setDraft('')
    props.onSend(text)
  }
  const who = (line: ChatLine) => (line.role === 'user' ? labels.you : line.role === 'agent' ? labels.agent : labels.note)

  return (
    <Dialog title={props.title} onClose={props.onClose}>
      {lines.length === 0 ? (
        <p className="hint">{labels.empty}</p>
      ) : (
        // Le frecce spostano il fuoco tra i messaggi (tabindex mobile): il tasto arriva dal messaggio che ha il fuoco.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- vedi sopra
        <div role="log" aria-live="off" aria-label={labels.messages} className="chat" ref={list} onKeyDown={onListKey}>
          {lines.map((line, i) => (
            // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- il messaggio che riceve il fuoco diventa quello corrente
            <article
              key={i}
              aria-posinset={i + 1}
              aria-setsize={lines.length}
              tabIndex={i === index ? 0 : -1}
              className={`chat-${line.role}`}
              data-chat-line
              ref={(element) => {
                items.current[i] = element
              }}
              onFocus={() => setIndex(i)}
            >
              <strong>{who(line)}:</strong> {line.text}
            </article>
          ))}
        </div>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault()
          send()
        }}
      >
        <label htmlFor={fieldId}>{labels.message}</label>
        <textarea
          id={fieldId}
          data-autofocus
          rows={3}
          value={draft}
          aria-describedby={`${fieldId}-hint`}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              send()
            }
          }}
        />
        <p className="help" id={`${fieldId}-hint`}>
          {labels.hint}
        </p>
        <div className="dialog-actions">
          <button type="submit" className="is-primary" aria-disabled={props.running || undefined}>
            {labels.send}
          </button>
          {props.running && (
            <button
              type="button"
              ref={stop}
              onClick={props.onStop}
              onFocus={() => (stopHadFocus.current = true)}
              // Se il focus va altrove davvero c'è un nuovo destinatario; se Ferma sparisce, no.
              onBlur={(event) => {
                if (event.relatedTarget) stopHadFocus.current = false
              }}
            >
              {labels.stop}
            </button>
          )}
          <button type="button" onClick={props.onNew}>
            {labels.fresh}
          </button>
          <button type="button" onClick={props.onClose}>
            {labels.close}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
