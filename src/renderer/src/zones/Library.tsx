// La Biblioteca: i moduli da aggiungere, con una ricerca e un elenco da tastiera.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { builtinModules, type Lang, type ModuleDefinition } from '../../../shared/modules'
import { pollenOf } from '../experience/pollen'
import type { Translate } from '../i18n'

export function Library({ lang, t, onAdd }: { lang: Lang; t: Translate; onAdd: (def: ModuleDefinition) => void }) {
  const all = useMemo(() => [...builtinModules.values()], [])
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const items = useRef<(HTMLDivElement | null)[]>([])
  const hintId = useId()
  const searchId = useId()
  const wanted = query.trim().toLowerCase()
  // Come nella finestra "Aggiungi modulo": prima i moduli il cui nome comincia così, poi quelli
  // che lo contengono nel nome, poi quelli che lo citano solo nella descrizione.
  const rank = (d: ModuleDefinition): number => {
    const name = d.label[lang].toLowerCase()
    return name.startsWith(wanted) ? 0 : name.includes(wanted) ? 1 : 2
  }
  const found = all.filter((d) => `${d.label[lang]} ${d.description[lang]}`.toLowerCase().includes(wanted))
  const defs = wanted ? [...found].sort((a, b) => rank(a) - rank(b)) : found
  const current = Math.min(index, Math.max(0, defs.length - 1))

  const move = (to: number) => {
    const next = Math.max(0, Math.min(defs.length - 1, to))
    setIndex(next)
    items.current[next]?.focus()
  }
  const onKeyDown = (event: KeyboardEvent, def: ModuleDefinition) => {
    const keys: Record<string, () => void> = {
      ArrowDown: () => move(current + 1),
      ArrowUp: () => move(current - 1),
      Home: () => move(0),
      End: () => move(defs.length - 1),
      Enter: () => onAdd(def),
      ' ': () => onAdd(def),
    }
    const action = keys[event.key]
    if (!action || event.ctrlKey || event.metaKey || event.altKey) return
    event.preventDefault()
    action()
  }
  // Dalla ricerca: Freccia giù entra nell'elenco, Invio aggiunge il primo risultato.
  const onSearchKey = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' && defs.length) {
      event.preventDefault()
      move(0)
    } else if (event.key === 'Enter' && defs.length) {
      event.preventDefault()
      onAdd(defs[0])
    } else if (event.key === 'Escape' && query) {
      event.preventDefault()
      setQuery('')
    }
  }
  const count =
    defs.length === 0
      ? t('library.none')
      : defs.length === 1
        ? t('dialog.count.one')
        : t('dialog.count.other', { n: String(defs.length) })

  // Il conteggio si dice quando si smette di scrivere, non a ogni lettera.
  const [spoken, setSpoken] = useState('')
  const said = wanted ? count : ''
  useEffect(() => {
    // Svuotato il campo, il conteggio sparisce subito; altrimenti dopo una pausa.
    const timer = setTimeout(() => setSpoken(said), said ? 450 : 0)
    return () => clearTimeout(timer)
  }, [said])

  return (
    <>
      <label htmlFor={searchId}>{t('library.search')}</label>
      <input
        id={searchId}
        type="search"
        autoComplete="off"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setIndex(0)
        }}
        onKeyDown={onSearchKey}
      />
      <p className="hint" role="status">
        {spoken}
      </p>
      <p className="hint" id={hintId}>
        {t('library.hint')}
      </p>
      <div role="listbox" aria-label={t('zone.library')} aria-describedby={hintId}>
        {defs.map((def, i) => (
          <div
            key={def.type}
            role="option"
            data-pollen={pollenOf(def.type)}
            aria-selected={i === current}
            aria-label={`${def.label[lang]}. ${def.description[lang]}`}
            tabIndex={i === current ? 0 : -1}
            ref={(el) => {
              items.current[i] = el
            }}
            onFocus={() => setIndex(i)}
            onClick={() => move(i)}
            onDoubleClick={() => onAdd(def)}
            onKeyDown={(event) => onKeyDown(event, def)}
          >
            {def.label[lang]}
            <small>{def.description[lang]}</small>
          </div>
        ))}
      </div>
    </>
  )
}
