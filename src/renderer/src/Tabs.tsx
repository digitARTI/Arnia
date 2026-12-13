// Le schede: un solo componente per Impostazioni, pannello Automazioni, Proprietà, modulo dell'automazione e guida,
// così tasti, annunci e aspetto sono gli stessi ovunque. Si mostra una scheda alla volta.
import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react'

export interface TabItem<T extends string> {
  id: T
  /** Il nome che si vede e si sente; può dire anche quanti problemi ci sono nella scheda. */
  label: string
}

export function Tabs<T extends string>(props: {
  /** Il nome del gruppo di schede, per lo screen reader. */
  label: string
  tabs: TabItem<T>[]
  selected: T
  onSelect: (id: T) => void
  orientation: 'horizontal' | 'vertical'
  /** Le classi dell'elenco delle schede e del pannello, per lo stile di ciascun posto. */
  listClassName?: string
  panelClassName?: string
  /** Mette data-autofocus sulla scheda scelta: la finestra che si apre ci porta il fuoco. */
  autofocus?: boolean
  /** Per chi deve portare il fuoco su una scheda da fuori (il pannello, da una notifica). */
  tabRef?: (id: T, el: HTMLButtonElement | null) => void
  /** Il pannello prende il fuoco con Tab: serve quando dentro c'è solo testo da scorrere (la guida). */
  focusablePanel?: boolean
  /** Attributi in più dell'elenco (il pannello lo usa come regione). */
  listProps?: Record<string, string>
  children: ReactNode
}): ReactNode {
  const { tabs, selected, onSelect } = props
  const base = useId()
  const refs = useRef(new Map<T, HTMLButtonElement | null>())
  const shown = tabs.some((tab) => tab.id === selected) ? selected : tabs[0]?.id
  const tabId = (id: T) => `${base}-tab-${id}`
  const onKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const at = tabs.findIndex((tab) => tab.id === shown)
    const moves: Record<string, number> = {
      ArrowRight: at + 1,
      ArrowDown: at + 1,
      ArrowLeft: at - 1,
      ArrowUp: at - 1,
      Home: 0,
      End: tabs.length - 1,
    }
    if (!(event.key in moves)) return
    event.preventDefault()
    const next = tabs[(moves[event.key] + tabs.length) % tabs.length].id
    onSelect(next)
    refs.current.get(next)?.focus()
  }
  return (
    <>
      <div
        className={props.listClassName}
        role="tablist"
        aria-label={props.label}
        aria-orientation={props.orientation}
        {...props.listProps}
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={tabId(tab.id)}
            ref={(el) => {
              refs.current.set(tab.id, el)
              props.tabRef?.(tab.id, el)
            }}
            aria-selected={tab.id === shown}
            aria-controls={tab.id === shown ? `${base}-panel` : undefined}
            tabIndex={tab.id === shown ? 0 : -1}
            data-tab={tab.id}
            data-autofocus={props.autofocus && tab.id === shown ? true : undefined}
            onClick={() => onSelect(tab.id)}
            onKeyDown={onKey}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {shown !== undefined && (
        <div
          className={props.panelClassName}
          role="tabpanel"
          id={`${base}-panel`}
          aria-labelledby={tabId(shown)}
          tabIndex={props.focusablePanel ? 0 : undefined}
        >
          {props.children}
        </div>
      )}
    </>
  )
}
