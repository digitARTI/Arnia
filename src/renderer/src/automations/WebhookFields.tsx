// I campi dell'innesco "Webhook" (pacchetto W, docs/tappa-3.md 5.3). Niente da scrivere: l'indirizzo e la chiave
// sono campi di sola lettura, che lo screen reader legge e che si copiano con un pulsante; un esempio curl da copiare.
//
// L'innesco salvato ha solo il percorso (`{ path }`): per un'automazione nuova si crea qui, 32 byte casuali, e va
// subito a `onChange`. La chiave segreta non sta mai nell'innesco: la crea e la custodisce il processo principale
// (safeStorage). L'interfaccia la chiede solo quando la persona sceglie "Mostra la chiave" o "Copia la chiave", con
// `loadSecret`, e ne fa una nuova con `newSecret`, dopo una conferma nei campi. Senza `loadSecret` (automazione
// non ancora salvata) i campi dicono che la chiave si crea al salvataggio. L'esempio curl non contiene la chiave vera,
// così non finisce nella cronologia del terminale per sbaglio.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { TriggerFieldsProps } from './types'

const DEFAULT_PORT = 47321
const ID = /^[A-Za-z0-9_-]{43}$/
/** Quello che mostra il campo della chiave nascosta: mai la chiave. */
const MASK = '••••••••••••'

/** Le proprietà in più che il modulo dell'automazione (pacchetto U) passa ai campi. */
export interface WebhookFieldsExtra {
  /** La porta delle Impostazioni (predefinita 47321). */
  port?: number
  /** Chiede al processo principale la chiave dell'automazione salvata; null se non c'è. */
  loadSecret?: () => Promise<string | null>
  /** Fa creare al processo principale una chiave nuova; restituisce la nuova, o null se non è riuscito. */
  newSecret?: () => Promise<string | null>
  /** Copia negli appunti (predefinito: navigator.clipboard). */
  copy?: (text: string) => Promise<void>
  /** Solo per le prove: il percorso di un'automazione nuova. */
  newPath?: () => string
}

function randomPath(): string {
  const bytes = new Uint8Array(32)
  globalThis.crypto.getRandomValues(bytes)
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

function pathOf(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const path = (value as { path?: unknown }).path
  return Object.keys(value).length === 1 && typeof path === 'string' && ID.test(path) ? path : null
}

const clipboard = (text: string) => navigator.clipboard.writeText(text)

export function WebhookFields(props: TriggerFieldsProps & WebhookFieldsExtra): ReactNode {
  const { t, onChange } = props
  const id = useId()
  const saved = pathOf(props.value)
  const [fresh] = useState(() => (saved ? null : (props.newPath ?? randomPath)()))
  const path = saved ?? fresh ?? ''
  const port = props.port ?? DEFAULT_PORT
  const address = `http://127.0.0.1:${port}/a/${path}`
  const example = `curl -X POST "${address}" -H "Content-Type: text/plain" -H "X-Arnia-Chiave: ${t('auto.webhook.example.placeholder')}" --data "${t('auto.webhook.example.body')}"`
  const copy = props.copy ?? clipboard
  const canManage = Boolean(props.loadSecret)
  const canRenew = Boolean(props.newSecret)

  const [secret, setSecret] = useState<string | null>(null)
  const [shown, setShown] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [message, setMessage] = useState('')
  const secretField = useRef<HTMLInputElement>(null)
  const createButton = useRef<HTMLButtonElement>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const focusAfter = useRef<'secret' | 'create' | null>(null)

  // Un'automazione nuova: il percorso appena creato va al modulo, una volta sola.
  const sent = useRef(false)
  useEffect(() => {
    if (!fresh || sent.current) return
    sent.current = true
    onChange({ path: fresh })
  }, [fresh, onChange])

  useEffect(() => {
    if (confirming) cancelButton.current?.focus()
  }, [confirming])

  useEffect(() => {
    const target = focusAfter.current
    focusAfter.current = null
    if (target === 'secret') secretField.current?.focus()
    if (target === 'create') createButton.current?.focus()
  })

  const copyText = async (text: string, done: string) => {
    try {
      await copy(text)
      setMessage(done)
    } catch {
      setMessage(t('auto.webhook.copyFailed'))
    }
  }

  /** La chiave, chiesta al principale la prima volta che serve. */
  const theSecret = async (): Promise<string | null> => {
    if (secret !== null) return secret
    const loaded = (await props.loadSecret?.()) ?? null
    if (loaded === null) setMessage(t('auto.webhook.secret.missing'))
    else setSecret(loaded)
    return loaded
  }

  const toggle = async () => {
    if (shown) return setShown(false)
    if ((await theSecret()) !== null) setShown(true)
  }

  const copySecret = async () => {
    const value = await theSecret()
    if (value !== null) await copyText(value, t('auto.webhook.secret.copied'))
  }

  const regenerate = async () => {
    setConfirming(false)
    let created: string | null = null
    try {
      created = (await props.newSecret?.()) ?? null
    } catch {
      created = null
    }
    if (created === null) {
      focusAfter.current = 'create'
      setMessage(t('auto.webhook.secret.failed'))
      return
    }
    setSecret(created)
    setShown(true)
    focusAfter.current = 'secret'
    setMessage(t('auto.webhook.secret.created'))
  }

  const cancel = () => {
    setConfirming(false)
    focusAfter.current = 'create'
  }

  const field = (key: string) => `${id}-${key}`
  const visible = shown && secret !== null

  return (
    <fieldset>
      <legend>{t('auto.webhook.legend')}</legend>
      <p className="help">{t('auto.webhook.intro')}</p>

      <div>
        <label htmlFor={field('address')}>{t('auto.webhook.address')}</label>
        <input id={field('address')} type="text" readOnly value={address} spellCheck={false} autoComplete="off" aria-describedby={`${field('address')}-help`} />
        <p className="help" id={`${field('address')}-help`}>
          {t('auto.webhook.address.help')}
        </p>
        <button type="button" onClick={() => void copyText(address, t('auto.webhook.address.copied'))}>
          {t('auto.webhook.address.copy')}
        </button>
      </div>

      {canManage ? (
        <div>
          <label htmlFor={field('secret')}>{t('auto.webhook.secret')}</label>
          <input
            ref={secretField}
            id={field('secret')}
            type={visible ? 'text' : 'password'}
            readOnly
            value={visible ? secret : MASK}
            spellCheck={false}
            autoComplete="off"
            aria-describedby={`${field('secret')}-help`}
          />
          <p className="help" id={`${field('secret')}-help`}>
            {visible ? t('auto.webhook.secret.shownHelp') : t('auto.webhook.secret.hiddenHelp')}
          </p>
          <button type="button" aria-pressed={visible} onClick={() => void toggle()}>
            {t('auto.webhook.secret.show')}
          </button>
          <button type="button" onClick={() => void copySecret()}>
            {t('auto.webhook.secret.copy')}
          </button>
          {canRenew && (
            <>
              <button ref={createButton} type="button" aria-expanded={confirming} aria-controls={field('confirm')} onClick={() => setConfirming(true)}>
                {t('auto.webhook.secret.new')}
              </button>
              <div id={field('confirm')}>
                {confirming && (
                  <div role="group" aria-label={t('auto.webhook.secret.new')} aria-describedby={`${field('confirm')}-text`}>
                    <p id={`${field('confirm')}-text`}>{t('auto.webhook.secret.confirm')}</p>
                    <button type="button" onClick={() => void regenerate()}>
                      {t('auto.webhook.secret.confirmYes')}
                    </button>
                    <button ref={cancelButton} type="button" onClick={cancel}>
                      {t('auto.webhook.secret.confirmNo')}
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      ) : (
        <p className="help">{t('auto.webhook.secret.unsaved')}</p>
      )}

      <div>
        <label htmlFor={field('example')}>{t('auto.webhook.example')}</label>
        <textarea id={field('example')} readOnly rows={3} value={example} spellCheck={false} aria-describedby={`${field('example')}-help`} />
        <p className="help" id={`${field('example')}-help`}>
          {t('auto.webhook.example.help', { placeholder: t('auto.webhook.example.placeholder') })}
        </p>
        <button type="button" onClick={() => void copyText(example, t('auto.webhook.example.copied'))}>
          {t('auto.webhook.example.copy')}
        </button>
      </div>

      <p className="help">{t('auto.webhook.data')}</p>
      <p role="status" aria-live="polite" className="help">
        {message}
      </p>
    </fieldset>
  )
}
