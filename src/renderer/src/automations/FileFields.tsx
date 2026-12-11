// I campi dell'innesco "Su cartella" (pacchetto C, docs/tappa-3.md 5.2). Resoconto in docs/tappa-3-C.md.
//
// La cartella si sceglie solo con la finestra di sistema (`chooseFolder`, che la autorizza per il progetto come
// `folder:choose`): non si scrive a mano. Il resto sono una casella, due elenchi e una scelta; le estensioni si scrivono
// come vengono ("PDF, .txt; md").
//
// `onChange` riceve la configurazione quando i campi sono validi, altrimenti null: chi salva (pacchetto U) non salva
// con null. Gli errori compaiono uscendo dal campo o quando il modulo prova a salvare; in quel caso il fuoco va al
// primo campo con l'errore.
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import type { TriggerFieldsProps } from './types'

// La stessa forma di `FileConfig` in src/engine/triggers/file.ts, che l'interfaccia non importa.
// La prova tests/trigger-file-fields.test.tsx controlla che il motore accetti ciò che i campi mandano.
const TYPES = ['all', 'documents', 'images', 'text', 'extensions'] as const
type Types = (typeof TYPES)[number]
const WHEN = ['new', 'new-or-changed'] as const
type When = (typeof WHEN)[number]

export interface FileConfig {
  folder: string
  recursive: boolean
  when: When
  types: Types
  extensions: string[]
  existing: 'ignore' | 'include'
}

interface Form {
  folder: string
  recursive: boolean
  when: When
  types: Types
  extensions: string
  existing: 'ignore' | 'include'
}

function formOf(value: unknown): Form {
  const form: Form = { folder: '', recursive: false, when: 'new', types: 'all', extensions: '', existing: 'ignore' }
  if (!value || typeof value !== 'object') return form
  const v = value as Partial<FileConfig>
  return {
    folder: typeof v.folder === 'string' ? v.folder : '',
    recursive: v.recursive === true,
    when: WHEN.includes(v.when as When) ? (v.when as When) : 'new',
    types: TYPES.includes(v.types as Types) ? (v.types as Types) : 'all',
    extensions: Array.isArray(v.extensions) ? v.extensions.filter((e) => typeof e === 'string').join(', ') : '',
    existing: v.existing === 'include' ? 'include' : 'ignore',
  }
}

type Problem = { key: 'folder.missing' } | { key: 'extensions.empty' } | { key: 'extensions.bad'; text: string }

function check(form: Form): { problems: Record<string, Problem>; config: FileConfig | null } {
  const problems: Record<string, Problem> = {}
  if (!form.folder) problems.folder = { key: 'folder.missing' }
  let extensions: string[] = []
  if (form.types === 'extensions') {
    const words = form.extensions
      .split(/[\s,;]+/)
      .map((w) => w.replace(/^\.+/, '').toLowerCase())
      .filter(Boolean)
    const bad = words.find((w) => !/^[a-z0-9]{1,16}$/.test(w))
    if (bad !== undefined) problems.extensions = { key: 'extensions.bad', text: bad }
    else if (words.length === 0) problems.extensions = { key: 'extensions.empty' }
    extensions = [...new Set(words)]
  }
  if (Object.keys(problems).length) return { problems, config: null }
  return { problems, config: { folder: form.folder, recursive: form.recursive, when: form.when, types: form.types, extensions, existing: form.existing } }
}

export function FileFields(props: TriggerFieldsProps & { chooseFolder?: () => Promise<string | null> }): ReactNode {
  const { t } = props
  const initialForm = useMemo(() => formOf(props.value), []) // eslint-disable-line react-hooks/exhaustive-deps
  const [form, setForm] = useState<Form>(initialForm)
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set())
  const [all, setAll] = useState(false)
  const [submits, setSubmits] = useState(0)
  const id = useId()
  const box = useRef<HTMLFieldSetElement>(null)

  const { problems } = check(form)

  // Un'automazione riaperta manda subito il suo valore (normalizzato); una nuova manda null finché manca la cartella.
  const emit = useRef(props.onChange)
  emit.current = props.onChange
  useEffect(() => {
    emit.current(check(initialForm).config)
  }, [initialForm])

  useEffect(() => {
    if (submits > 0) box.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [submits])

  useEffect(() => {
    const owner = box.current?.form
    if (!owner) return
    const onSubmit = () => {
      setAll(true)
      setSubmits((n) => n + 1)
    }
    owner.addEventListener('submit', onSubmit)
    return () => owner.removeEventListener('submit', onSubmit)
  }, [])

  const update = (patch: Partial<Form>) => {
    const next = { ...form, ...patch }
    setForm(next)
    props.onChange(check(next).config)
  }

  const fieldId = (key: string) => `${id}-${key}`
  const visible = (key: string) => (all || touched.has(key) ? problems[key] : undefined)
  const described = (key: string, help?: boolean) => {
    const problem = visible(key)
    const ids = [problem ? `${fieldId(key)}-error` : '', help ? `${fieldId(key)}-help` : ''].filter(Boolean).join(' ')
    return { 'aria-invalid': problem ? true : undefined, 'aria-describedby': ids || undefined }
  }
  const errorOf = (key: string) => {
    const problem = visible(key)
    if (!problem) return null
    return (
      <p className="field-error" id={`${fieldId(key)}-error`}>
        {problem.key === 'extensions.bad' ? t('auto.file.extensions.bad', { text: problem.text }) : t(`auto.file.${problem.key}`)}
      </p>
    )
  }
  const help = (key: string, text: string) => (
    <p className="help" id={`${fieldId(key)}-help`}>
      {text}
    </p>
  )
  const leave = (key: string) => setTouched((s) => new Set(s).add(key))

  const choose = async () => {
    const folder = await props.chooseFolder?.()
    if (folder) update({ folder })
  }

  const select = <T extends string>(key: string, label: string, value: T, options: readonly T[], name: (v: T) => string, set: (v: T) => void, helpText?: string) => (
    <div>
      <label htmlFor={fieldId(key)}>{label}</label>
      <select id={fieldId(key)} value={value} onChange={(e) => set(e.target.value as T)} aria-describedby={helpText ? `${fieldId(key)}-help` : undefined}>
        {options.map((option) => (
          <option key={option} value={option}>
            {name(option)}
          </option>
        ))}
      </select>
      {helpText && help(key, helpText)}
    </div>
  )

  const existingName = useId()

  return (
    <fieldset ref={box}>
      <legend>{t('auto.file.legend')}</legend>

      <div>
        <label htmlFor={fieldId('folder')}>{t('auto.file.folder')}</label>
        <input id={fieldId('folder')} type="text" readOnly value={form.folder || t('auto.file.folder.none')} {...described('folder', true)} />
        <button type="button" onClick={() => void choose()}>
          {form.folder ? t('auto.file.folder.change') : t('auto.file.folder.choose')}
        </button>
        {errorOf('folder')}
        {help('folder', t('auto.file.folder.help'))}
      </div>

      <div>
        <label>
          <input type="checkbox" checked={form.recursive} onChange={(e) => update({ recursive: e.target.checked })} />
          {t('auto.file.recursive')}
        </label>
      </div>

      {select('when', t('auto.file.when'), form.when, WHEN, (v) => t(`auto.file.when.${v}`), (when) => update({ when }), t('auto.file.when.help'))}
      {select('types', t('auto.file.types'), form.types, TYPES, (v) => t(`auto.file.types.${v}`), (types) => update({ types }))}

      {form.types === 'extensions' && (
        <div>
          <label htmlFor={fieldId('extensions')}>{t('auto.file.extensions')}</label>
          <input
            id={fieldId('extensions')}
            type="text"
            autoComplete="off"
            spellCheck={false}
            value={form.extensions}
            {...described('extensions', true)}
            onChange={(e) => update({ extensions: e.target.value })}
            onBlur={() => leave('extensions')}
          />
          {errorOf('extensions')}
          {help('extensions', t('auto.file.extensions.help'))}
        </div>
      )}

      <fieldset>
        <legend>{t('auto.file.existing')}</legend>
        {(['ignore', 'include'] as const).map((choice) => (
          <div key={choice}>
            <label>
              <input type="radio" name={existingName} checked={form.existing === choice} onChange={() => update({ existing: choice })} />
              {t(`auto.file.existing.${choice}`)}
            </label>
          </div>
        ))}
      </fieldset>
    </fieldset>
  )
}
