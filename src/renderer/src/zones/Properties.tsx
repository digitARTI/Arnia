// Le Proprietà del modulo selezionato: un campo per ogni impostazione.
import { useId } from 'react'
import { fieldNeeded, type FieldDef, type Lang, type ModuleDefinition } from '../../../shared/modules'
import type { Translate } from '../i18n'

export function Properties(props: {
  lang: Lang
  t: Translate
  title: string
  def: ModuleDefinition
  /** In modalità semplice i campi avanzati non compaiono. */
  advanced: boolean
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
  const fields = def.fields.filter((f) => props.advanced || !f.advanced)
  const hidden = def.fields.length - fields.length
  const needed = (f: FieldDef) => fieldNeeded(f, config)
  const control = (f: FieldDef) => {
    const id = `${baseId}-${f.id}`
    const value = config[f.id] ?? ''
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
    return <input {...common} type="text" value={String(value)} onChange={(e) => onChange(f, e.target.value)} />
  }
  return (
    <form aria-label={props.title} onSubmit={(e) => e.preventDefault()}>
      <p className="hint">{def.description[lang]}</p>
      {fields.map((f) => {
        if (f.kind !== 'servers') return null
        // Un gruppo di caselle: una per server. Resta visibile anche un server scelto che qui non c'è.
        const chosen = Array.isArray(config[f.id]) ? (config[f.id] as unknown[]).filter((s): s is string => typeof s === 'string') : []
        const entries = [
          ...props.servers,
          ...chosen.filter((id) => !props.servers.some((s) => s.id === id)).map((id) => ({ id, label: t('mcp.field.missing', { id }) })),
        ]
        return (
          <fieldset key={f.id} data-field={f.id} aria-describedby={`${baseId}-${f.id}-help`}>
            <legend>{f.label[lang]}</legend>
            {entries.length === 0 && <p className="hint">{t('mcp.field.none')}</p>}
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
      {fields.filter((f) => f.kind !== 'servers').map((f) => (
        <div key={f.id}>
          <label htmlFor={`${baseId}-${f.id}`}>
            {f.label[lang]}
            {needed(f) ? ` (${t('properties.required')})` : ''}
          </label>
          {control(f)}
          <p className="help" id={`${baseId}-${f.id}-help`}>
            {[f.help[lang], props.note(f)].filter(Boolean).join(' ')}
          </p>
        </div>
      ))}
      {hidden > 0 && (
        <p className="hint">
          {hidden === 1 ? t('properties.more.one') : t('properties.more.other', { n: String(hidden) })}
        </p>
      )}
    </form>
  )
}
