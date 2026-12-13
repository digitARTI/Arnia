// I campi dell'innesco "Nuova email" (pacchetto E, docs/tappa-3.md 5.4): l'account (o uno nuovo, con la prova del
// collegamento e un esito che si legge), la cartella, i due filtri facoltativi e ogni quanto controllare.
//
// `onChange` riceve la regola (`EmailRule`, src/shared/mail.ts) quando i campi sono validi, altrimenti null: chi
// salva (pacchetto U) non salva con null. Al tentativo di salvare l'errore compare e il fuoco va al primo campo
// sbagliato, come per l'orario. La password non entra mai nella regola: va al processo principale con
// `saveMailAccount`, che la cifra (src/main/credentials.ts); l'interfaccia sa solo se c'è.
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  DEFAULT_CHECK,
  isMicrosoft,
  MAIL_CHECKS,
  MAIL_KINDS,
  parseEmailRule,
  type EmailRule,
  type MailAccountInfo,
  type MailCheck,
  type MailFolder,
  type MailKind,
  type MailTestResult,
  type SaveMailAccountInput,
  type SaveMailAccountResult,
} from '../../../shared/mail'
import type { MessageKey } from '../i18n'
import type { TriggerFieldsProps } from './types'

/** I canali del preload che servono a questi campi (li espone il pacchetto U, vedi docs/tappa-3-E.md). */
export interface MailApi {
  listMailAccounts(): Promise<MailAccountInfo[]>
  saveMailAccount(input: SaveMailAccountInput): Promise<SaveMailAccountResult>
  testMailAccount(accountId: string): Promise<MailTestResult>
  /** Toglie l'account e la sua password (le Impostazioni). Vero se l'ha tolto. */
  removeMailAccount?(accountId: string): Promise<boolean>
}

export function bridgeMail(): MailApi | null {
  const bridge = (globalThis as { arnia?: Partial<MailApi> }).arnia
  if (!bridge?.listMailAccounts || !bridge.saveMailAccount || !bridge.testMailAccount) return null
  return {
    listMailAccounts: bridge.listMailAccounts,
    saveMailAccount: bridge.saveMailAccount,
    testMailAccount: bridge.testMailAccount,
    ...(bridge.removeMailAccount ? { removeMailAccount: bridge.removeMailAccount } : {}),
  }
}

const NEW = 'new'
const INBOX = 'INBOX'

interface Draft {
  kind: MailKind
  address: string
  password: string
  host: string
  port: string
}

type Status = { busy: true; text: string } | { busy: false; text: string; ok: boolean } | null

export function EmailFields(props: TriggerFieldsProps & { mail?: MailApi | null }): ReactNode {
  const { t } = props
  const mail = useMemo(() => (props.mail === undefined ? bridgeMail() : props.mail), [props.mail])
  const saved = useMemo(() => parseEmailRule(props.value), [props.value])
  const id = useId()
  const box = useRef<HTMLFieldSetElement>(null)

  const [accounts, setAccounts] = useState<MailAccountInfo[] | null>(null)
  const [accountId, setAccountId] = useState<string>(saved?.accountId ?? '')
  const [folder, setFolder] = useState(saved?.folder ?? INBOX)
  const [folders, setFolders] = useState<MailFolder[]>([])
  const [from, setFrom] = useState(saved?.from ?? '')
  const [subject, setSubject] = useState(saved?.subject ?? '')
  const [check, setCheck] = useState<MailCheck>(saved?.check ?? DEFAULT_CHECK)
  const [draft, setDraft] = useState<Draft>({ kind: 'gmail', address: '', password: '', host: '', port: '993' })
  /** L'errore di un campo del nuovo account, dal principale o dall'indirizzo Microsoft. */
  const [fieldError, setFieldError] = useState<{ field: 'address' | 'password' | 'host' | 'port'; key: MessageKey } | null>(null)
  const [status, setStatus] = useState<Status>(null)
  const [accountMissing, setAccountMissing] = useState(false)
  const [submits, setSubmits] = useState(0)
  const focusField = useRef<string | null>(null)

  const emit = useRef(props.onChange)
  useEffect(() => {
    emit.current = props.onChange
  })

  const fieldId = (key: string) => `${id}-${key}`

  const ruleOf = useCallback(
    (patch: Partial<EmailRule> = {}): EmailRule | null =>
      parseEmailRule({ accountId, folder, from: from.trim(), subject: subject.trim(), check, ...patch }),
    [accountId, folder, from, subject, check],
  )

  // Gli account salvati, una volta. Se ce n'è uno solo e la regola è nuova, si sceglie quello.
  const initial = useRef(saved)
  useEffect(() => {
    if (!mail) return
    const saved = initial.current
    let alive = true
    void mail.listMailAccounts().then(
      (list) => {
        if (!alive) return
        setAccounts(list)
        if (!saved && list.length === 1) {
          setAccountId(list[0].id)
          emit.current(parseEmailRule({ accountId: list[0].id, folder: INBOX, from: '', subject: '', check: DEFAULT_CHECK }))
        } else if (!saved && list.length === 0) setAccountId(NEW)
      },
      () => alive && setAccounts([]),
    )
    return () => {
      alive = false
    }
  }, [mail])

  // Una regola nuova senza account non è valida finché non se ne sceglie uno.
  useEffect(() => {
    if (!initial.current) emit.current(null)
  }, [])

  useEffect(() => {
    if (!focusField.current) return
    document.getElementById(focusField.current)?.focus()
    focusField.current = null
  })

  useEffect(() => {
    if (submits > 0) box.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [submits])

  // Quando il modulo prova a salvare: l'errore dell'account in vista e il fuoco sul primo campo sbagliato.
  useEffect(() => {
    const owner = box.current?.form
    if (!owner) return
    const onSubmit = () => {
      setAccountMissing(true)
      setSubmits((n) => n + 1)
    }
    owner.addEventListener('submit', onSubmit)
    return () => owner.removeEventListener('submit', onSubmit)
  }, [])

  const update = (patch: Partial<EmailRule>) => {
    if (patch.accountId !== undefined) setAccountId(patch.accountId)
    if (patch.folder !== undefined) setFolder(patch.folder)
    if (patch.from !== undefined) setFrom(patch.from)
    if (patch.subject !== undefined) setSubject(patch.subject)
    if (patch.check !== undefined) setCheck(patch.check)
    props.onChange(ruleOf(patch))
  }

  const testText = (result: MailTestResult) =>
    result.ok
      ? result.folders.length === 1
        ? t('auto.email.test.ok.one')
        : t('auto.email.test.ok.other', { n: String(result.folders.length) })
      : t(`auto.email.error.${result.code}` as MessageKey)

  // Mentre prova o salva, i pulsanti restano raggiungibili (aria-disabled: non perdono il fuoco) ma non ripartono.
  const runTest = async (target: string) => {
    if (!mail || status?.busy) return
    setStatus({ busy: true, text: t('auto.email.testing') })
    let result: MailTestResult
    try {
      result = await mail.testMailAccount(target)
    } catch {
      result = { ok: false, code: 'other' }
    }
    if (result.ok) setFolders(result.folders)
    setStatus({ busy: false, ok: result.ok, text: testText(result) })
  }

  const saveAccount = async () => {
    if (!mail || status?.busy) return
    const microsoft = isMicrosoft(draft.address) || (draft.kind === 'other' && isMicrosoft(draft.host))
    if (microsoft) {
      setFieldError({ field: draft.kind === 'other' && isMicrosoft(draft.host) ? 'host' : 'address', key: 'auto.email.error.microsoft' })
      focusField.current = fieldId(draft.kind === 'other' && isMicrosoft(draft.host) ? 'host' : 'address')
      return
    }
    setFieldError(null)
    setStatus({ busy: true, text: t('auto.email.saving') })
    const port = Number(draft.port.trim())
    const input: SaveMailAccountInput = {
      kind: draft.kind,
      address: draft.address,
      password: draft.password,
      ...(draft.kind === 'other' ? { host: draft.host, port: draft.port.trim() === '' || !Number.isFinite(port) ? -1 : port } : {}),
    }
    let result: SaveMailAccountResult
    try {
      result = await mail.saveMailAccount(input)
    } catch {
      result = { ok: false, code: 'not-found' }
    }
    if (!result.ok) {
      const field = ({ 'bad-address': 'address', microsoft: 'address', 'no-password': 'password', 'bad-host': 'host', 'bad-port': 'port' } as const)[
        result.code as 'bad-address'
      ]
      const key = `auto.email.error.${result.code}` as MessageKey
      if (field) {
        setFieldError({ field, key })
        setStatus(null)
        focusField.current = fieldId(field)
      } else setStatus({ busy: false, ok: false, text: t(key) })
      return
    }
    const account = result.account
    setAccounts((list) => [...(list ?? []).filter((a) => a.id !== account.id), account])
    setDraft({ kind: 'gmail', address: '', password: '', host: '', port: '993' })
    update({ accountId: account.id })
    setAccountMissing(false)
    focusField.current = fieldId('account')
    await runTest(account.id)
  }

  const kindName = (kind: MailKind) => t(`auto.email.kind.${kind}` as MessageKey)
  const accountInvalid = accountMissing && (accountId === '' || accountId === NEW)

  if (!mail)
    return (
      <fieldset ref={box}>
        <legend>{t('auto.email.legend')}</legend>
        <p className="help">{t('auto.email.unavailable')}</p>
      </fieldset>
    )

  /** Un campo di testo con etichetta, aiuto ed errore legati. */
  const text = (key: string, label: string, value: string, set: (v: string) => void, extra: { help?: string; error?: string; type?: string; autoComplete?: string; inputMode?: 'numeric'; onBlur?: () => void } = {}) => {
    const describedBy = [extra.error ? `${fieldId(key)}-error` : '', extra.help ? `${fieldId(key)}-help` : ''].filter(Boolean).join(' ')
    return (
      <div>
        <label htmlFor={fieldId(key)}>{label}</label>
        <input
          id={fieldId(key)}
          type={extra.type ?? 'text'}
          autoComplete={extra.autoComplete ?? 'off'}
          spellCheck={false}
          inputMode={extra.inputMode}
          value={value}
          aria-invalid={extra.error ? true : undefined}
          aria-describedby={describedBy || undefined}
          onChange={(e) => set(e.target.value)}
          onBlur={extra.onBlur}
        />
        {extra.error && (
          <p className="field-error" id={`${fieldId(key)}-error`}>
            {extra.error}
          </p>
        )}
        {extra.help && (
          <p className="help" id={`${fieldId(key)}-help`}>
            {extra.help}
          </p>
        )}
      </div>
    )
  }

  const errorFor = (field: 'address' | 'password' | 'host' | 'port') => (fieldError?.field === field ? t(fieldError.key) : undefined)
  const setDraftField = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }))
    if (fieldError && Object.keys(patch).includes(fieldError.field)) setFieldError(null)
  }

  const folderOptions: [string, string][] = [
    [INBOX, t('auto.email.folder.inbox')],
    ...folders.filter((f) => f.path.toUpperCase() !== INBOX).map((f): [string, string] => [f.path, f.path]),
  ]
  if (!folderOptions.some(([path]) => path === folder)) folderOptions.push([folder, folder])

  const statusLine = (
    <p role="status" aria-live="polite" className={status && !status.busy && !status.ok ? 'field-error' : 'help'}>
      {status?.text ?? ''}
    </p>
  )

  return (
    <fieldset ref={box}>
      <legend>{t('auto.email.legend')}</legend>
      {accounts === null ? (
        <p className="help">{t('auto.email.loading')}</p>
      ) : (
        <div>
          <label htmlFor={fieldId('account')}>{t('auto.email.account')}</label>
          <select
            id={fieldId('account')}
            value={accountId === '' ? NEW : accountId}
            aria-invalid={accountInvalid ? true : undefined}
            aria-describedby={[accountInvalid ? `${fieldId('account')}-error` : '', `${fieldId('account')}-help`].filter(Boolean).join(' ')}
            onChange={(e) => {
              setStatus(null)
              setFolders([])
              update({ accountId: e.target.value })
            }}
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {t('auto.email.account.option', { address: a.address, kind: kindName(a.kind) })}
              </option>
            ))}
            <option value={NEW}>{t('auto.email.account.new')}</option>
          </select>
          {accountInvalid && (
            <p className="field-error" id={`${fieldId('account')}-error`}>
              {t('auto.email.account.none')}
            </p>
          )}
          <p className="help" id={`${fieldId('account')}-help`}>
            {t('auto.email.account.help')}
          </p>
        </div>
      )}

      {accounts !== null && accountId !== '' && accountId !== NEW && (
        <div>
          <button type="button" aria-disabled={status?.busy === true || undefined} onClick={() => void runTest(accountId)}>
            {t('auto.email.test')}
          </button>
        </div>
      )}

      {accounts !== null && (accountId === '' || accountId === NEW) && (
        <fieldset>
          <legend>{t('auto.email.newAccount')}</legend>
          <div>
            <label htmlFor={fieldId('kind')}>{t('auto.email.kind')}</label>
            <select
              id={fieldId('kind')}
              value={draft.kind}
              aria-describedby={`${fieldId('kind')}-help`}
              onChange={(e) => setDraftField({ kind: e.target.value as MailKind })}
            >
              {MAIL_KINDS.map((k) => (
                <option key={k} value={k}>
                  {kindName(k)}
                </option>
              ))}
            </select>
            <p className="help" id={`${fieldId('kind')}-help`}>
              {t(`auto.email.help.${draft.kind}` as MessageKey)}
            </p>
          </div>
          {text('address', t('auto.email.address'), draft.address, (v) => setDraftField({ address: v }), {
            type: 'email',
            autoComplete: 'email',
            error: errorFor('address'),
            // Un indirizzo Microsoft riceve la spiegazione appena si esce dal campo, prima di scrivere la password.
            onBlur: () => {
              if (isMicrosoft(draft.address)) setFieldError({ field: 'address', key: 'auto.email.error.microsoft' })
            },
          })}
          {text('password', t('auto.email.password'), draft.password, (v) => setDraftField({ password: v }), {
            type: 'password',
            autoComplete: 'new-password',
            error: errorFor('password'),
          })}
          {draft.kind === 'other' && (
            <>
              {text('host', t('auto.email.host'), draft.host, (v) => setDraftField({ host: v }), {
                help: t('auto.email.host.help'),
                error: errorFor('host'),
                onBlur: () => {
                  if (isMicrosoft(draft.host)) setFieldError({ field: 'host', key: 'auto.email.error.microsoft' })
                },
              })}
              {text('port', t('auto.email.port'), draft.port, (v) => setDraftField({ port: v }), {
                help: t('auto.email.port.help'),
                error: errorFor('port'),
                inputMode: 'numeric',
              })}
            </>
          )}
          <div>
            <button type="button" aria-disabled={status?.busy === true || undefined} onClick={() => void saveAccount()}>
              {t('auto.email.save')}
            </button>
          </div>
        </fieldset>
      )}

      {statusLine}

      <div>
        <label htmlFor={fieldId('folder')}>{t('auto.email.folder')}</label>
        <select id={fieldId('folder')} value={folder} aria-describedby={`${fieldId('folder')}-help`} onChange={(e) => update({ folder: e.target.value })}>
          {folderOptions.map(([path, name]) => (
            <option key={path} value={path}>
              {name}
            </option>
          ))}
        </select>
        <p className="help" id={`${fieldId('folder')}-help`}>
          {t('auto.email.folder.help')}
        </p>
      </div>
      {text('from', t('auto.email.from'), from, (v) => update({ from: v }), { help: t('auto.email.from.help') })}
      {text('subject', t('auto.email.subject'), subject, (v) => update({ subject: v }), { help: t('auto.email.subject.help') })}
      <div>
        <label htmlFor={fieldId('check')}>{t('auto.email.check')}</label>
        <select
          id={fieldId('check')}
          value={String(check)}
          aria-describedby={`${fieldId('check')}-help`}
          onChange={(e) => update({ check: (e.target.value === 'idle' ? 'idle' : Number(e.target.value)) as MailCheck })}
        >
          {MAIL_CHECKS.map((c) => (
            <option key={String(c)} value={String(c)}>
              {c === 'idle' ? t('auto.email.check.idle') : t('auto.email.check.other', { n: String(c) })}
            </option>
          ))}
        </select>
        <p className="help" id={`${fieldId('check')}-help`}>
          {t('auto.email.check.help')}
        </p>
      </div>
      <p className="help">{t('auto.email.untrusted')}</p>
    </fieldset>
  )
}
