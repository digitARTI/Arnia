// La scelta di un modulo: la ricerca, i moduli divisi per famiglia e, sotto, la scheda di quello scelto.
// La stessa nella zona Moduli e nella finestra Aggiungi modulo.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { FAMILIES, familyOf } from '../../../shared/families'
import { cardOf, signsOfType } from '../../../shared/module-card'
import { builtinModules, type Lang, type ModuleDefinition } from '../../../shared/modules'
import { FamilyIcon } from '../experience/Icons'
import type { Translate } from '../i18n'
import { ModuleCard } from './ModuleCard'

/** I nomi che i moduli avevano prima del linguaggio comune: chi li cerca trova ancora il modulo. */
const FORMER: Record<string, Partial<Record<Lang, string>>> = {
  input: { it: 'Ingresso', en: 'Input' },
  output: { it: 'Uscita', en: 'Output' },
}

/**
 * Quanto bene un modulo risponde a una ricerca (già in minuscolo): 0 se il nome comincia così, 1 se il nome lo
 * contiene, 2 se lo cita altrove. Il nome di prima (Ingresso, Uscita) vale come il nome: chi lo cerca trova quel
 * modulo per primo, anche se un altro lo nomina nella descrizione.
 */
export function matchRank(d: ModuleDefinition, wanted: string, lang: Lang): number {
  const names = [d.label[lang], FORMER[d.type]?.[lang] ?? ''].filter(Boolean).map((n) => n.toLowerCase())
  if (!wanted || names.some((n) => n.startsWith(wanted))) return 0
  return names.some((n) => n.includes(wanted)) ? 1 : 2
}

export function ModuleChooser(props: {
  lang: Lang
  t: Translate
  /** Il nome dell'elenco per lo screen reader. */
  label: string
  searchLabel: string
  /** Nella finestra Aggiungi modulo la ricerca riceve il fuoco all'apertura (lo fa Dialog). */
  focusSearch?: boolean
  onAdd: (def: ModuleDefinition) => void
}) {
  const { lang, t, onAdd } = props
  const all = useMemo(() => [...builtinModules.values()], [])
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const items = useRef<(HTMLDivElement | null)[]>([])
  const hintId = useId()
  // La scheda del modulo scelto descrive la sua opzione: lo screen reader la legge dopo il nome.
  const cardId = `${hintId}-card`
  const searchId = useId()
  const wanted = query.trim().toLowerCase()
  const short = (d: ModuleDefinition) => cardOf(d.type).short[lang]
  const rank = (d: ModuleDefinition): number => matchRank(d, wanted, lang)
  const found = all.filter((d) => `${d.label[lang]} ${FORMER[d.type]?.[lang] ?? ''} ${short(d)} ${d.description[lang]}`.toLowerCase().includes(wanted))
  // I gruppi seguono l'ordine delle famiglie; cercando, prima il gruppo con il risultato migliore.
  const groups = FAMILIES.map((family, order) => {
    const defs = found.filter((d) => familyOf(d.type) === family.id).sort((a, b) => rank(a) - rank(b))
    return { family, order, defs, best: Math.min(...defs.map(rank)) }
  })
    .filter((g) => g.defs.length > 0)
    .sort((a, b) => a.best - b.best || a.order - b.order)
  const defs = groups.flatMap((g) => g.defs)
  const current = Math.min(index, Math.max(0, defs.length - 1))
  const chosen = defs[current]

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
  // Dalla ricerca: Freccia giù entra nell'elenco, Invio aggiunge il primo risultato, Esc svuota.
  const onSearchKey = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' && defs.length) {
      event.preventDefault()
      move(0)
    } else if (event.key === 'Enter' && defs.length) {
      event.preventDefault()
      onAdd(defs[0])
    } else if (event.key === 'Escape' && query) {
      // Con la ricerca piena, Esc la svuota e non chiude la finestra.
      event.preventDefault()
      event.stopPropagation()
      setQuery('')
    }
  }
  const count =
    defs.length === 0 ? t('library.none') : defs.length === 1 ? t('dialog.count.one') : t('dialog.count.other', { n: String(defs.length) })

  // Il conteggio si dice quando si smette di scrivere, non a ogni lettera.
  const [spoken, setSpoken] = useState('')
  const said = wanted ? count : ''
  useEffect(() => {
    const timer = setTimeout(() => setSpoken(said), said ? 450 : 0)
    return () => clearTimeout(timer)
  }, [said])

  // La posizione di ogni modulo nell'elenco piatto, nell'ordine dei gruppi.
  const positionOf = new Map(groups.flatMap((g) => g.defs).map((def, i) => [def.type, i]))
  return (
    <div className="chooser">
      <label htmlFor={searchId}>{props.searchLabel}</label>
      <input
        id={searchId}
        type="search"
        autoComplete="off"
        value={query}
        data-autofocus={props.focusSearch || undefined}
        onChange={(e) => {
          setQuery(e.target.value)
          setIndex(0)
        }}
        onKeyDown={onSearchKey}
      />
      <p className="hint chooser-count" role="status">
        {spoken}
      </p>
      <p className="visually-hidden" id={hintId}>
        {t('library.hint')}
      </p>
      <div role="listbox" aria-label={props.label} aria-describedby={hintId} className="chooser-list">
        {groups.map((g) => (
          <div role="group" aria-label={g.family.label[lang]} key={g.family.id} className="chooser-group">
            <div className="chooser-family" aria-hidden="true">
              {g.family.label[lang]}
            </div>
            {g.defs.map((def) => {
              const i = positionOf.get(def.type) ?? -1
              return (
                <div
                  key={def.type}
                  role="option"
                  className="chooser-option"
                  aria-selected={i === current}
                  aria-label={`${def.label[lang]}. ${short(def)}`}
                  aria-describedby={i === current && chosen?.type === def.type ? cardId : undefined}
                  tabIndex={i === current ? 0 : -1}
                  ref={(el) => {
                    items.current[i] = el
                  }}
                  onFocus={() => setIndex(i)}
                  onClick={() => move(i)}
                  onDoubleClick={() => onAdd(def)}
                  onKeyDown={(event) => onKeyDown(event, def)}
                >
                  <FamilyIcon family={familyOf(def.type)} />
                  <span className="chooser-text">
                    <span className="option-name">{def.label[lang]}</span>
                    <span className="option-short">{short(def)}</span>
                  </span>
                </div>
              )
            })}
          </div>
        ))}
      </div>
      {chosen && <ModuleCard t={t} lang={lang} type={chosen.type} signs={signsOfType(chosen.type)} conditional spokenId={cardId} />}
    </div>
  )
}
