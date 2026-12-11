// Gli account di posta nelle Impostazioni (fonte E, 5.4): si vedono, si tolgono; se un'automazione ne usa uno,
// prima si chiede, dicendo quale. Fuoco prevedibile e un annuncio per ogni cambiamento.
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { MailAccounts } from '../src/renderer/src/automations/MailAccounts'
import type { MailApi } from '../src/renderer/src/automations/EmailFields'
import { translator } from '../src/renderer/src/i18n'
import type { MailAccountInfo } from '../src/shared/mail'
import { automation, fakeAutomations } from './fixtures/automazioni-finte'
import { fuoco } from './fixtures/pagina'

const account = (id: string, address: string, kind: MailAccountInfo['kind'] = 'gmail'): MailAccountInfo => ({ id, kind, address, host: 'imap.gmail.com', port: 993, hasPassword: true })

function setup(options: { accounts?: MailAccountInfo[]; removeOk?: boolean; mail?: null; lang?: 'it' | 'en' } = {}) {
  let accounts = options.accounts ?? [account('m1', 'anna@gmail.com'), account('m2', 'ufficio@icloud.com', 'icloud')]
  const removed: string[] = []
  const mail: MailApi = {
    listMailAccounts: async () => accounts,
    saveMailAccount: async () => ({ ok: false, code: 'bad-host' }),
    testMailAccount: async () => ({ ok: false, code: 'other' }),
    removeMailAccount: async (id) => {
      removed.push(id)
      if (options.removeOk === false) return false
      accounts = accounts.filter((a) => a.id !== id)
      return true
    },
  }
  const { services } = fakeAutomations({
    items: [
      automation({ id: 'a1', name: 'Posta clienti', triggerKind: 'email', trigger: { kind: 'email', accountId: 'm1', folder: 'INBOX' } }),
      automation({ id: 'a2', name: 'Fatture', triggerKind: 'email', trigger: { accountId: 'm1', folder: 'INBOX' } }),
      automation({ id: 'a3', name: 'Riepilogo mattino' }),
    ],
  })
  const announced: string[] = []
  render(<MailAccounts t={translator(options.lang ?? 'it')} automations={services} mail={options.mail === null ? null : mail} announce={(text) => announced.push(text)} />)
  return { removed, announced, user: userEvent.setup() }
}

describe('account di posta nelle impostazioni', () => {
  it('ci sono gli account, ognuno con chi lo usa e un pulsante per toglierlo', async () => {
    setup()
    const section = screen.getByRole('region', { name: 'Account di posta' })
    const items = await within(section).findAllByRole('listitem')
    expect(items.map((i) => i.textContent)).toEqual([
      'anna@gmail.com (Gmail). Lo usano Posta clienti e Fatture.Togli',
      'ufficio@icloud.com (iCloud). Nessuna automazione lo usa.Togli',
    ])
    expect(within(items[0]).getByRole('button', { name: 'Togli anna@gmail.com' })).toBeTruthy()
    const results = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations.map((v) => v.id)).toEqual([])
  })

  it('un account che nessuno usa si toglie subito; il fuoco va al pulsante rimasto', async () => {
    const { user, removed, announced } = setup()
    await user.click(await screen.findByRole('button', { name: 'Togli ufficio@icloud.com' }))
    expect(removed).toEqual(['m2'])
    await waitFor(() => expect(screen.queryByText(/ufficio@icloud\.com/)).toBeNull())
    expect(announced).toEqual(['Account ufficio@icloud.com tolto.'])
    expect(fuoco()).toBe(screen.getByRole('button', { name: 'Togli anna@gmail.com' }))
  })

  it('un account usato chiede prima, dicendo quali automazioni lo usano; "Tieni" riporta il fuoco dov’era', async () => {
    const { user, removed } = setup()
    const togli = await screen.findByRole('button', { name: 'Togli anna@gmail.com' })
    await user.click(togli)
    const domanda = screen.getByRole('group', { name: 'Togliere anna@gmail.com?' })
    expect(domanda.textContent).toContain('Posta clienti e Fatture usano questo account: se lo togli, si fermano con un errore finché non scegli un altro account.')
    expect(fuoco()).toBe(within(domanda).getByRole('button', { name: 'Tieni l’account' }))
    expect(removed).toEqual([])
    await user.click(within(domanda).getByRole('button', { name: 'Tieni l’account' }))
    expect(screen.queryByRole('group', { name: 'Togliere anna@gmail.com?' })).toBeNull()
    expect(fuoco()).toBe(screen.getByRole('button', { name: 'Togli anna@gmail.com' }))
  })

  it('"Togli lo stesso" lo toglie; se era l’ultimo il fuoco va al titolo della sezione', async () => {
    const { user, removed, announced } = setup({ accounts: [account('m1', 'anna@gmail.com')] })
    await user.click(await screen.findByRole('button', { name: 'Togli anna@gmail.com' }))
    await user.click(screen.getByRole('button', { name: 'Togli lo stesso' }))
    expect(removed).toEqual(['m1'])
    await waitFor(() => expect(screen.getByText(/Nessun account di posta/)).toBeTruthy())
    expect(announced).toEqual(['Account anna@gmail.com tolto.'])
    expect(fuoco()).toBe(screen.getByRole('heading', { name: 'Account di posta' }))
  })

  it('se il principale non lo toglie lo dice, e l’account resta', async () => {
    const { user, announced } = setup({ removeOk: false })
    await user.click(await screen.findByRole('button', { name: 'Togli ufficio@icloud.com' }))
    await waitFor(() => expect(announced).toEqual(['Non sono riuscito a togliere l’account. Riprova tra poco.']))
    expect(screen.getByRole('button', { name: 'Togli ufficio@icloud.com' })).toBeTruthy()
  })

  it('senza account lo dice; senza canali dice che qui non ci sono', async () => {
    setup({ accounts: [] })
    expect(await screen.findByText('Nessun account di posta. Lo aggiungi dai campi di un’automazione che parte con una nuova email.')).toBeTruthy()
  })

  it('senza canali dice che qui non ci sono', () => {
    setup({ mail: null })
    expect(screen.getByText('Gli account di posta non sono disponibili in questa finestra.')).toBeTruthy()
  })

  it('in inglese', async () => {
    const { user } = setup({ lang: 'en' })
    expect(await screen.findByText(/Used by Posta clienti and Fatture\./)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Remove anna@gmail.com' }))
    expect(screen.getByRole('group', { name: 'Remove anna@gmail.com?' }).textContent).toContain(
      'Posta clienti and Fatture use this account: if you remove it, they stop with an error until you choose another account.',
    )
    act(() => undefined)
  })
})
