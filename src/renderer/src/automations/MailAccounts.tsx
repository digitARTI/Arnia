// Gli account di posta nelle Impostazioni (docs/tappa-3.md 5.4, docs/tappa-3-E.md): si vedono e si tolgono. Si
// aggiungono dai campi di un'automazione "Nuova email" (EmailFields.tsx), con la prova del collegamento. Togliere un
// account che un'automazione usa chiede prima, dicendo quale: quell'automazione andrebbe in errore al giro dopo.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { MailAccountInfo } from '../../../shared/mail'
import type { MessageKey, Translate } from '../i18n'
import type { AutomationItem, AutomationServices } from './api'
import { bridgeMail, type MailApi } from './EmailFields'

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** Le automazioni "Nuova email" che leggono da quell'account (come `usesAccount` del principale). */
export function usersOf(items: readonly AutomationItem[], accountId: string): string[] {
  return items.filter((item) => item.triggerKind === 'email' && isObject(item.trigger) && item.trigger.accountId === accountId).map((item) => item.name)
}

/** Dove mettere il fuoco dopo il prossimo disegno: il pulsante di un account, la domanda, o il titolo. */
type Focus = { kind: 'remove'; id: string } | { kind: 'keep' } | { kind: 'title' } | null

export function MailAccounts(props: { t: Translate; automations: AutomationServices; announce: (text: string) => void; mail?: MailApi | null }): ReactNode {
  const { t, automations, announce } = props
  const id = useId()
  const mail = useMemo(() => (props.mail === undefined ? bridgeMail() : props.mail), [props.mail])
  const [accounts, setAccounts] = useState<MailAccountInfo[] | null>(null)
  const [items, setItems] = useState<AutomationItem[]>([])
  const [asking, setAsking] = useState<MailAccountInfo | null>(null)
  const [focus, setFocus] = useState<Focus>(null)
  const section = useRef<HTMLElement>(null)

  const read = useCallback(
    async () => (mail ? Promise.all([mail.listMailAccounts().catch((): MailAccountInfo[] => []), automations.list()]) : null),
    [mail, automations],
  )
  const reload = async () => {
    const found = await read()
    if (!found) return
    setAccounts(found[0])
    setItems(found[1].items)
    return found[0]
  }

  useEffect(() => {
    let live = true
    void read().then((found) => {
      if (!live || !found) return
      setAccounts(found[0])
      setItems(found[1].items)
    })
    return () => {
      live = false
    }
  }, [read])

  useLayoutEffect(() => {
    if (!focus) return
    const root = section.current
    const target =
      focus.kind === 'title'
        ? root?.querySelector<HTMLElement>('h3')
        : focus.kind === 'keep'
          ? root?.querySelector<HTMLElement>('[data-keep]')
          : root?.querySelector<HTMLElement>(`[data-account="${CSS.escape(focus.id)}"]`)
    if (target) {
      target.focus()
      setFocus(null)
    }
  }, [focus, accounts, asking])

  const names = (list: string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')}${t('auto.email.accounts.and')}${list.at(-1)}`)
  const kindOf = (account: MailAccountInfo) => t(`auto.email.kind.${account.kind}` as MessageKey)

  const remove = async (account: MailAccountInfo) => {
    const before = accounts ?? []
    const index = before.findIndex((a) => a.id === account.id)
    const ok = (await mail?.removeMailAccount?.(account.id).catch(() => false)) === true
    setAsking(null)
    if (!ok) {
      announce(t('auto.email.accounts.failed'))
      setFocus({ kind: 'remove', id: account.id })
      return
    }
    const list = (await reload()) ?? []
    announce(t('auto.email.accounts.removed', { address: account.address }))
    // Il fuoco va all'account che ora sta al suo posto, o a quello prima; se non ne resta nessuno, al titolo.
    const next = list[Math.min(index, list.length - 1)]
    setFocus(next ? { kind: 'remove', id: next.id } : { kind: 'title' })
  }

  const ask = (account: MailAccountInfo) => {
    if (usersOf(items, account.id).length === 0) return void remove(account)
    setAsking(account)
    setFocus({ kind: 'keep' })
  }

  const keep = () => {
    const account = asking
    setAsking(null)
    if (account) setFocus({ kind: 'remove', id: account.id })
  }

  const users = asking ? usersOf(items, asking.id) : []
  return (
    <section aria-labelledby={`${id}-title`} className="settings-section" ref={section}>
      <h3 id={`${id}-title`} tabIndex={-1}>
        {t('auto.email.accounts')}
      </h3>
      <p className="help">{t('auto.email.accounts.help')}</p>
      {!mail ? (
        <p>{t('auto.email.unavailable')}</p>
      ) : accounts === null ? (
        <p>{t('auto.email.loading')}</p>
      ) : accounts.length === 0 ? (
        <p>{t('auto.email.accounts.none')}</p>
      ) : (
        <ul className="mail-accounts">
          {accounts.map((account) => {
            const by = usersOf(items, account.id)
            return (
              <li key={account.id}>
                <span>
                  {t('auto.email.accounts.item', { address: account.address, kind: kindOf(account) })}{' '}
                  {by.length === 0 ? t('auto.email.accounts.unused') : t(by.length === 1 ? 'auto.email.accounts.usedBy.one' : 'auto.email.accounts.usedBy.other', { names: names(by) })}
                </span>
                <button
                  type="button"
                  data-account={account.id}
                  aria-label={t('auto.email.accounts.remove.label', { address: account.address })}
                  disabled={!mail.removeMailAccount || asking !== null}
                  onClick={() => ask(account)}
                >
                  {t('auto.email.accounts.remove')}
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {asking && (
        <div role="group" className="mail-confirm" aria-labelledby={`${id}-ask`} aria-describedby={`${id}-ask-why`}>
          <p id={`${id}-ask`}>
            <strong>{t('auto.email.accounts.confirm', { address: asking.address })}</strong>
          </p>
          <p id={`${id}-ask-why`}>{t(users.length === 1 ? 'auto.email.accounts.confirm.one' : 'auto.email.accounts.confirm.other', { names: names(users) })}</p>
          <div className="dialog-actions">
            <button type="button" data-keep onClick={keep}>
              {t('auto.email.accounts.confirm.no')}
            </button>
            <button type="button" onClick={() => void remove(asking)}>
              {t('auto.email.accounts.confirm.yes')}
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
