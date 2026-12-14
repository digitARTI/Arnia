// Le Proprietà del modulo selezionato: un campo per ogni impostazione.
import { useEffect, useId, useRef, useState } from 'react'
import type { Sign } from '../../../shared/module-card'
import {
  FIELD_TABS,
  fieldNeeded,
  tabsOf,
  visibleFields,
  type FieldContext,
  type FieldDef,
  type FieldTab,
  type Lang,
  type ModuleDefinition,
} from '../../../shared/modules'
import type { Translate } from '../i18n'
import { Tabs } from '../Tabs'
import { ModuleCard } from './ModuleCard'

export function Properties(props: {
  lang: Lang
  t: Translate
  title: string
  def: ModuleDefinition
  /** Il nome dato al modulo nel progetto. */
  name: string
  /** I segni del modulo così com'è configurato. */
  signs: Sign[]
  /** I problemi di questo modulo: ognuno porta al suo campo. */
  problems: { text: string; fieldId?: string }[]
  onProblem: (fieldId?: string) => void
  /** Le impostazioni avanzate sono aperte: di partenza in modalità avanzata, poi come le lascia la persona. */
  moreOpen: boolean
  onMore: () => void
  /** Che cosa si sa dei servizi: decide quali campi hanno effetto. */
  fieldCtx: FieldContext
  /** La scheda scelta: una sola per tutti i moduli, così passando a un altro modulo resta la stessa. */
  tab: FieldTab
  onTab: (tab: FieldTab) => void
  announce: (text: string) => void
  /** Apre la finestra dei server MCP. */
  onAddServer: () => void
  config: Record<string, unknown>
  choices: (field: FieldDef) => { value: string; label: string }[] | undefined
  note: (field: FieldDef) => string
  /** I server MCP configurati su questo computer. */
  servers: { id: string; label: string }[]
  onChange: (field: FieldDef, value: unknown) => void
  onPick: (field: FieldDef) => void | Promise<void>
}) {
  const { lang, t, def, config, onChange } = props
  const baseId = useId()
  const fieldOf = (id?: string) => def.fields.find((f) => f.id === id)
  // Un problema su un campo avanzato mostra da sé le impostazioni avanzate: il campo da correggere si deve vedere.
  // Restano aperte anche dopo la correzione (le Proprietà ripartono a ogni modulo): chiuderle mentre si scrive
  // farebbe sparire il campo con il fuoco.
  const forcing = props.problems.some((p) => fieldOf(p.fieldId)?.advanced)
  const [latched, setLatched] = useState(forcing)
  if (forcing && !latched) setLatched(true)
  const advancedOpen = props.moreOpen || latched
  const fields = visibleFields(def, config, props.fieldCtx, { advanced: advancedOpen })
  const hasAdvanced = visibleFields(def, config, props.fieldCtx, { advanced: true }).some((f) => f.advanced)
  const tabs = tabsOf(def, fields)
  const tabbed = tabs.length >= 2
  const current = tabs.includes(props.tab) ? props.tab : tabs[0]
  const inTab = (f: FieldDef) => !tabbed || (f.tab ?? 'main') === current
  const needed = (f: FieldDef) => fieldNeeded(f, config)
  const tabLabel = (id: FieldTab) => {
    const name = id === 'main' && def.mainTab ? def.mainTab[lang] : FIELD_TABS.find((x) => x.id === id)!.label[lang]
    const n = props.problems.filter((p) => (fieldOf(p.fieldId)?.tab ?? 'main') === id && fieldOf(p.fieldId)).length
    if (n === 0) return name
    return n === 1 ? t('properties.tab.problems.one', { tab: name }) : t('properties.tab.problems.other', { tab: name, n: String(n) })
  }

  // Quando una scelta fa comparire o sparire campi lo si dice una volta; il fuoco resta sul controllo cambiato.
  const shownIds = fields.map((f) => f.id).join(' ')
  const before = useRef({ ids: shownIds, advanced: advancedOpen })
  const formRef = useRef<HTMLFormElement>(null)
  useEffect(() => {
    const was = before.current
    before.current = { ids: shownIds, advanced: advancedOpen }
    if (was.ids === shownIds) return
    // Il controllo con il fuoco è sparito: il fuoco va alla scheda scelta o, senza schede, al primo controllo.
    if (document.activeElement === document.body) {
      const form = formRef.current
      ;(form?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ?? form?.querySelector<HTMLElement>('input, select, textarea, button'))?.focus()
    }
    // Aprire o chiudere le impostazioni avanzate lo dice già il pulsante.
    if (was.advanced !== advancedOpen) return
    const old = new Set(was.ids.split(' '))
    const now = new Set(shownIds.split(' '))
    const names = (ids: string[]) => ids.map((id) => fieldOf(id)?.label[lang] ?? id).join(', ')
    const appeared = [...now].filter((id) => !old.has(id))
    const gone = [...old].filter((id) => !now.has(id))
    const parts = [
      appeared.length > 0 ? t('properties.shown', { fields: names(appeared) }) : '',
      gone.length > 0 ? t('properties.hidden', { fields: names(gone) }) : '',
    ].filter(Boolean)
    if (parts.length > 0) props.announce(parts.join(' '))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- si guarda solo l'elenco dei campi a vista
  }, [shownIds, advancedOpen])
  /** Una riserva in rete senza prezzo non parte mai sotto un limite: "usa la riserva al limite" non ha effetto. */
  const backupWithoutPrice = () => {
    const backup = typeof config.backupProfile === 'string' ? config.backupProfile : ''
    const priced = typeof config.backupPriceIn === 'number' || typeof config.backupPriceOut === 'number'
    return backup !== '' && props.fieldCtx.localProfile(backup) === false && !priced
  }
  const control = (f: FieldDef) => {
    const id = `${baseId}-${f.id}`
    // Un campo che manca (un progetto di prima) mostra il valore che vale davvero, senza scriverlo nel file.
    const value = config[f.id] ?? f.missing ?? ''
    const common = {
      id,
      'data-field': f.id,
      'aria-describedby': `${id}-help`,
      'aria-required': needed(f) || undefined,
      'aria-invalid': (needed(f) && value === '') || undefined,
    }
    if (f.kind === 'folder' || f.kind === 'project') {
      const isProject = f.kind === 'project'
      // Di un progetto incluso si mostra il nome.
      const shown = isProject ? (typeof value === 'object' ? String((value as { name?: unknown }).name ?? '') : '') : String(value)
      return (
        <>
          <input
            {...common}
            type="text"
            readOnly
            value={shown}
            placeholder={t(isProject ? 'properties.noProject' : 'properties.noFolder')}
          />
          <button type="button" data-pick={f.id} onClick={() => void props.onPick(f)}>
            {t(isProject ? 'properties.chooseProject' : 'properties.chooseFolder')}
          </button>
        </>
      )
    }
    if (f.kind === 'multiline') {
      return <textarea {...common} rows={4} value={String(value)} onChange={(e) => onChange(f, e.target.value)} />
    }
    if (f.kind === 'select') {
      const listed = props.choices(f) ?? []
      // Il valore scritto nel progetto resta scelto anche se il sistema ora non lo elenca.
      const current = String(value)
      const options =
        current === '' || listed.some((o) => o.value === current)
          ? listed
          : [{ value: current, label: current }, ...listed]
      return (
        <select {...common} value={String(value)} onChange={(e) => onChange(f, e.target.value)}>
          {f.emptyLabel ? <option value="">{f.emptyLabel[lang]}</option> : value === '' && <option value="">{t('properties.choose')}</option>}
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )
    }
    if (f.kind === 'boolean') {
      return <input {...common} type="checkbox" checked={value === true} onChange={(e) => onChange(f, e.target.checked)} />
    }
    if (f.kind === 'number') {
      return (
        <input
          {...common}
          type="number"
          step="any"
          value={String(value)}
          onChange={(e) => onChange(f, e.target.value === '' ? '' : Number(e.target.value))}
        />
      )
    }
    // Un testo con suggerimenti (i quaderni della Memoria): si sceglie dall'elenco o si scrive un nome nuovo.
    const suggested = f.source ? (props.choices(f) ?? []) : []
    return (
      <>
        <input {...common} type="text" list={suggested.length > 0 ? `${id}-list` : undefined} value={String(value)} onChange={(e) => onChange(f, e.target.value)} />
        {suggested.length > 0 && (
          <datalist id={`${id}-list`}>
            {suggested.map((o) => (
              <option key={o.value} value={o.value} />
            ))}
          </datalist>
        )}
      </>
    )
  }
  const fieldsView = (
    <>
      {fields.filter(inTab).map((f) => {
        if (f.kind !== 'servers') return null
        // Un gruppo di caselle: una per server. Resta visibile anche un server scelto che qui non c'è.
        const chosen = Array.isArray(config[f.id]) ? (config[f.id] as unknown[]).filter((s): s is string => typeof s === 'string') : []
        const entries = [
          ...props.servers,
          ...chosen.filter((id) => !props.servers.some((s) => s.id === id)).map((id) => ({ id, label: t('mcp.field.missing', { id }) })),
        ]
        if (entries.length === 0) {
          // Nessun server su questo computer: niente gruppo vuoto, ma il modo di aggiungerne uno.
          return (
            <div key={f.id} className="field-empty">
              <p className="hint" id={`${baseId}-${f.id}-help`}>
                {f.label[lang]}: {t('mcp.field.none')}
              </p>
              <button type="button" data-field={f.id} aria-describedby={`${baseId}-${f.id}-help`} onClick={props.onAddServer}>
                {t('mcp.field.add')}
              </button>
            </div>
          )
        }
        return (
          <fieldset key={f.id} data-field={f.id} aria-describedby={`${baseId}-${f.id}-help`}>
            <legend>{f.label[lang]}</legend>
            {entries.map((entry) => (
              <label key={entry.id} className="check">
                <input
                  type="checkbox"
                  data-server={entry.id}
                  checked={chosen.includes(entry.id)}
                  onChange={(e) => onChange(f, e.target.checked ? [...chosen, entry.id] : chosen.filter((id) => id !== entry.id))}
                />{' '}
                {entry.label}
              </label>
            ))}
            <p className="help" id={`${baseId}-${f.id}-help`}>
              {f.help[lang]}
            </p>
          </fieldset>
        )
      })}
      {fields.filter((f) => f.kind !== 'servers' && inTab(f)).map((f) => (
        <div key={f.id}>
          <label htmlFor={`${baseId}-${f.id}`}>
            {f.label[lang]}
            {needed(f) ? ` (${t('properties.required')})` : ''}
          </label>
          {control(f)}
          <p className="help" id={`${baseId}-${f.id}-help`}>
            {[f.help[lang], props.note(f), f.id === 'backupOnCap' && backupWithoutPrice() ? t('properties.backupOnCap.noPrice') : '']
              .filter(Boolean)
              .join(' ')}
          </p>
        </div>
      ))}
    </>
  )
  return (
    <form ref={formRef} aria-label={props.title} onSubmit={(e) => e.preventDefault()}>
      <ModuleCard t={t} lang={lang} type={def.type} name={props.name} signs={props.signs} conditional={false} />
      {props.problems.length > 0 && (
        <ul className="problems module-problems">
          {props.problems.map((p, i) => (
            <li key={i}>
              <button type="button" onClick={() => props.onProblem(p.fieldId)}>
                {p.text}
              </button>
            </li>
          ))}
        </ul>
      )}
      {tabbed ? (
        <Tabs
          label={t('properties.tabs', { name: props.name })}
          orientation="horizontal"
          listClassName="tabs-row"
          panelClassName="tabs-panel"
          tabs={tabs.map((id) => ({ id, label: tabLabel(id) }))}
          selected={current}
          onSelect={props.onTab}
        >
          {fieldsView}
        </Tabs>
      ) : (
        fieldsView
      )}
      {/* Finché un problema le tiene aperte, un pulsante per nasconderle non farebbe niente: non c'è. */}
      {hasAdvanced && !forcing && (
        <button
          type="button"
          className="more-fields"
          aria-expanded={advancedOpen}
          onClick={() => {
            if (latched) {
              setLatched(false)
              if (props.moreOpen) props.onMore()
            } else props.onMore()
          }}
        >
          {advancedOpen ? t('properties.more.hide') : t('properties.more.show')}
        </button>
      )}
    </form>
  )
}
