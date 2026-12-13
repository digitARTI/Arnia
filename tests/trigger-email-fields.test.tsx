// I campi dell'innesco "Nuova email" (docs/tappa-3.md 5.4 e 7.1): etichette visibili, errori legati al campo,
// la prova del collegamento con un esito che si legge, Microsoft spiegato subito, la password mai nella regola,
// italiano e inglese, axe senza violazioni nelle due esperienze.
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { useState } from 'react'
import { EmailFields, type MailApi } from '../src/renderer/src/automations/EmailFields'
import { translator } from '../src/renderer/src/i18n'
import type { Lang } from '../src/shared/modules'
import type { EmailRule, MailAccountInfo, MailTestResult, SaveMailAccountInput, SaveMailAccountResult } from '../src/shared/mail'

const GMAIL: MailAccountInfo = { id: 'acc1', kind: 'gmail', address: 'anna@gmail.com', host: 'imap.gmail.com', port: 993, hasPassword: true }
const ICLOUD: MailAccountInfo = { id: 'acc2', kind: 'icloud', address: 'anna@icloud.com', host: 'imap.mail.me.com', port: 993, hasPassword: true }

function fakeMail(accounts: MailAccountInfo[], opts: { save?: (i: SaveMailAccountInput) => SaveMailAccountResult; test?: MailTestResult } = {}) {
  const saved: SaveMailAccountInput[] = []
  const tested: string[] = []
  const api: MailApi = {
    listMailAccounts: async () => accounts,
    saveMailAccount: async (input) => {
      saved.push(input)
      return opts.save ? opts.save(input) : { ok: true, account: { id: 'nuovo', kind: input.kind, address: input.address, host: 'imap.gmail.com', port: 993, hasPassword: true } }
    },
    testMailAccount: async (id) => {
      tested.push(id)
      return opts.test ?? { ok: true, folders: [{ path: 'INBOX', name: 'INBOX' }, { path: 'Fatture', name: 'Fatture' }, { path: '[Gmail]/Bozze', name: 'Bozze', specialUse: '\\Drafts' }] }
    },
  }
  return { api, saved, tested }
}

function Harness(props: { mail: MailApi | null; lang?: Lang; initial?: EmailRule | null; seen: unknown[] }) {
  const lang = props.lang ?? 'it'
  const [value, setValue] = useState<unknown>(props.initial ?? null)
  return (
    <form onSubmit={(e) => e.preventDefault()}>
      <EmailFields
        value={value}
        onChange={(next) => {
          props.seen.push(next)
          setValue(next)
        }}
        t={translator(lang)}
        lang={lang}
        mail={props.mail}
      />
      <button type="submit">Salva</button>
    </form>
  )
}

const last = (seen: unknown[]) => seen[seen.length - 1]
const status = () => screen.getByRole('status').textContent
let focused: EventTarget | null = null
const track = (e: FocusEvent) => {
  focused = e.target
}
beforeEach(() => document.addEventListener('focusin', track))
afterEach(() => document.removeEventListener('focusin', track))

const noViolations = async () => {
  const results = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } })
  expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([])
}

describe('campi dell’innesco email', () => {
  it('con un solo account lo sceglie e manda una regola valida: Posta in arrivo, ogni 5 minuti', async () => {
    const seen: unknown[] = []
    const { api } = fakeMail([GMAIL])
    render(<Harness mail={api} seen={seen} />)
    const account = await screen.findByRole('combobox', { name: 'Account' })
    expect(screen.getByRole('group', { name: 'Quale email' })).toBeTruthy()
    expect((account as HTMLSelectElement).value).toBe('acc1')
    expect(screen.getByRole('option', { name: 'anna@gmail.com (Gmail)' })).toBeTruthy()
    expect((screen.getByRole('combobox', { name: 'Cartella' }) as HTMLSelectElement).value).toBe('INBOX')
    expect(screen.getByRole('option', { name: 'Posta in arrivo' })).toBeTruthy()
    expect((screen.getByRole('combobox', { name: 'Controlla' }) as HTMLSelectElement).value).toBe('5')
    expect(last(seen)).toEqual({ accountId: 'acc1', folder: 'INBOX', from: '', subject: '', check: 5 })
  })

  it('prova il collegamento: l’esito si legge, e le cartelle del server diventano scelte', async () => {
    const user = userEvent.setup()
    const seen: unknown[] = []
    const { api, tested } = fakeMail([GMAIL, ICLOUD])
    render(<Harness mail={api} seen={seen} initial={{ accountId: 'acc2', folder: 'INBOX', from: '', subject: '', check: 'idle' }} />)
    await user.click(await screen.findByRole('button', { name: 'Prova il collegamento' }))
    expect(tested).toEqual(['acc2'])
    expect(status()).toBe('Collegamento riuscito. Ho trovato 3 cartelle.')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Cartella' }), 'Fatture')
    expect(last(seen)).toEqual({ accountId: 'acc2', folder: 'Fatture', from: '', subject: '', check: 'idle' })
  })

  it('mentre prova il collegamento il pulsante tiene il fuoco e non riparte', async () => {
    const user = userEvent.setup()
    let release: (r: MailTestResult) => void = () => {}
    const tested: string[] = []
    const api: MailApi = {
      listMailAccounts: async () => [GMAIL],
      saveMailAccount: async (): Promise<SaveMailAccountResult> => ({ ok: true, account: GMAIL }),
      testMailAccount: (id) => {
        tested.push(id)
        return new Promise((resolve) => (release = resolve))
      },
    }
    render(<Harness mail={api} seen={[]} initial={{ accountId: 'acc1', folder: 'INBOX', from: '', subject: '', check: 'idle' }} />)
    const prova = await screen.findByRole('button', { name: 'Prova il collegamento' })
    await user.click(prova)
    expect(prova.hasAttribute('disabled')).toBe(false)
    expect(prova.getAttribute('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(prova)
    await user.click(prova)
    expect(tested).toEqual(['acc1'])
    await act(async () => release({ ok: false, code: 'auth' }))
    expect(prova.getAttribute('aria-disabled')).toBe(null)
    expect(document.activeElement).toBe(prova)
  })

  it('un collegamento che non va dice perché, con parole chiare', async () => {
    const user = userEvent.setup()
    const { api } = fakeMail([GMAIL], { test: { ok: false, code: 'auth' } })
    render(<Harness mail={api} seen={[]} />)
    await user.click(await screen.findByRole('button', { name: 'Prova il collegamento' }))
    expect(status()).toBe('Il server ha rifiutato l’indirizzo o la password. Controlla di aver usato una password per le app e non quella normale dell’account. Se la posta del tuo lavoro o della tua scuola è gestita da Microsoft 365, anche con un indirizzo che non dice Microsoft, il motivo è questo: Microsoft non accetta le password per le app.')
    await noViolations()
  })

  it('filtri e frequenza entrano nella regola; la regola non ha mai la password', async () => {
    const user = userEvent.setup()
    const seen: unknown[] = []
    const { api } = fakeMail([GMAIL])
    render(<Harness mail={api} seen={seen} />)
    await screen.findByRole('combobox', { name: 'Account' })
    await user.type(screen.getByRole('textbox', { name: 'Solo dai mittenti che contengono', description: /Facoltativo/ }), '@comune.it')
    await user.type(screen.getByRole('textbox', { name: 'Solo se l’oggetto contiene' }), 'scadenza')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Controlla' }), 'Appena arriva, se il server lo permette')
    expect(last(seen)).toEqual({ accountId: 'acc1', folder: 'INBOX', from: '@comune.it', subject: 'scadenza', check: 'idle' })
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(
      expect.arrayContaining(['Appena arriva, se il server lo permette', 'Ogni 2 minuti', 'Ogni 5 minuti', 'Ogni 15 minuti', 'Ogni 60 minuti']),
    )
  })

  it('senza account: il nuovo account si compila, si salva, si prova, e diventa quello scelto', async () => {
    const user = userEvent.setup()
    const seen: unknown[] = []
    const { api, saved, tested } = fakeMail([])
    render(<Harness mail={api} seen={seen} />)
    const group = await screen.findByRole('group', { name: 'Nuovo account di posta' })
    expect(group).toBeTruthy()
    expect(last(seen)).toBeNull()
    expect(screen.getByRole('combobox', { name: 'Tipo' }).getAttribute('aria-describedby')).toBeTruthy()
    expect(screen.getByText(/verifica in due passaggi/)).toBeTruthy()
    await user.type(screen.getByRole('textbox', { name: 'Indirizzo email' }), 'anna@gmail.com')
    await user.type(screen.getByLabelText('Password per le app'), 'abcd efgh ijkl mnop')
    await user.click(screen.getByRole('button', { name: 'Salva e prova il collegamento' }))
    expect(saved).toEqual([{ kind: 'gmail', address: 'anna@gmail.com', password: 'abcd efgh ijkl mnop' }])
    expect(tested).toEqual(['nuovo'])
    expect(status()).toBe('Collegamento riuscito. Ho trovato 3 cartelle.')
    expect(screen.queryByRole('group', { name: 'Nuovo account di posta' })).toBeNull()
    expect(focused).toBe(screen.getByRole('combobox', { name: 'Account' }))
    expect(last(seen)).toEqual({ accountId: 'nuovo', folder: 'INBOX', from: '', subject: '', check: 5 })
    expect(JSON.stringify(seen)).not.toContain('abcd')
  })

  it('un indirizzo Outlook riceve subito la spiegazione, uscendo dal campo, e non si salva', async () => {
    const user = userEvent.setup()
    const { api, saved } = fakeMail([])
    render(<Harness mail={api} seen={[]} />)
    const address = await screen.findByRole('textbox', { name: 'Indirizzo email' })
    await user.type(address, 'anna@outlook.it')
    await user.tab()
    expect(address.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByRole('textbox', { name: 'Indirizzo email', description: /Microsoft chiede di accedere con il suo sistema/ })).toBe(address)
    await user.click(screen.getByRole('button', { name: 'Salva e prova il collegamento' }))
    expect(saved).toEqual([])
    expect(focused).toBe(address)
    await noViolations()
  })

  it('"Altro": server e porta; un errore del principale va sul suo campo, con il fuoco', async () => {
    const user = userEvent.setup()
    const { api, saved } = fakeMail([], { save: () => ({ ok: false, code: 'bad-host' }) })
    render(<Harness mail={api} seen={[]} />)
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Tipo' }), 'Altro')
    const host = screen.getByRole('textbox', { name: 'Server IMAP', description: /imap.fastmail.com/ })
    const port = screen.getByRole('textbox', { name: 'Porta', description: /STARTTLS/ }) as HTMLInputElement
    expect(port.value).toBe('993')
    await user.type(screen.getByRole('textbox', { name: 'Indirizzo email' }), 'a@fastmail.com')
    await user.type(screen.getByLabelText('Password per le app'), 'pw')
    await user.type(host, 'imap fastmail')
    await user.click(screen.getByRole('button', { name: 'Salva e prova il collegamento' }))
    expect(saved).toEqual([{ kind: 'other', address: 'a@fastmail.com', password: 'pw', host: 'imap fastmail', port: 993 }])
    expect(host.getAttribute('aria-invalid')).toBe('true')
    expect(focused).toBe(host)
    expect(screen.getByRole('textbox', { name: 'Server IMAP', description: /Manca il server IMAP/ })).toBe(host)
    await user.type(host, 'x')
    expect(host.getAttribute('aria-invalid')).toBeNull()
  })

  it('il portachiavi del sistema non disponibile: l’esito lo dice', async () => {
    const user = userEvent.setup()
    const { api } = fakeMail([], { save: () => ({ ok: false, code: 'no-keychain' }) })
    render(<Harness mail={api} seen={[]} />)
    await user.type(await screen.findByRole('textbox', { name: 'Indirizzo email' }), 'a@gmail.com')
    await user.type(screen.getByLabelText('Password per le app'), 'pw')
    await user.click(screen.getByRole('button', { name: 'Salva e prova il collegamento' }))
    expect(status()).toBe('Il sistema non può proteggere la password su questo computer, quindi Arnia non la salva.')
  })

  it('salvare senza account: l’errore va sull’Account e il fuoco anche', async () => {
    const user = userEvent.setup()
    const { api } = fakeMail([GMAIL, ICLOUD])
    render(<Harness mail={api} seen={[]} />)
    const account = await screen.findByRole('combobox', { name: 'Account' })
    expect((account as HTMLSelectElement).value).toBe('new')
    await user.click(screen.getByRole('button', { name: 'Salva' }))
    expect(account.getAttribute('aria-invalid')).toBe('true')
    expect(focused).toBe(account)
    expect(screen.getByRole('combobox', { name: 'Account', description: /Scegli un account, oppure aggiungine uno/ })).toBe(account)
  })

  it('una regola riaperta mostra i suoi valori, anche una cartella non ancora letta dal server', async () => {
    const seen: unknown[] = []
    const { api } = fakeMail([GMAIL])
    render(<Harness mail={api} seen={seen} initial={{ accountId: 'acc1', folder: 'Lavoro/Ordini', from: 'negozio', subject: '', check: 15 }} />)
    await screen.findByRole('combobox', { name: 'Account' })
    expect((screen.getByRole('combobox', { name: 'Cartella' }) as HTMLSelectElement).value).toBe('Lavoro/Ordini')
    expect((screen.getByRole('textbox', { name: 'Solo dai mittenti che contengono' }) as HTMLInputElement).value).toBe('negozio')
    expect((screen.getByRole('combobox', { name: 'Controlla' }) as HTMLSelectElement).value).toBe('15')
    expect(seen).toEqual([])
  })

  it('senza i canali del preload lo dice', () => {
    render(<Harness mail={null} seen={[]} />)
    expect(screen.getByText('Gli account di posta non sono disponibili in questa finestra.')).toBeTruthy()
  })

  it('in inglese', async () => {
    const { api } = fakeMail([])
    render(<Harness mail={api} seen={[]} lang="en" />)
    expect(await screen.findByRole('group', { name: 'New mail account' })).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Which email' })).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Email address' })).toBeTruthy()
    expect(screen.getByLabelText('App password')).toBeTruthy()
    expect(screen.getByRole('combobox', { name: 'Check' })).toBeTruthy()
    expect(screen.getByRole('option', { name: 'Inbox' })).toBeTruthy()
  })

  for (const ui of ['visual', 'essential'] as const)
    it(`axe senza violazioni, esperienza ${ui}: account scelto, nuovo account, Altro, esiti`, async () => {
      document.documentElement.dataset.ui = ui
      const user = userEvent.setup()
      const { api } = fakeMail([GMAIL], { test: { ok: false, code: 'network' } })
      render(<Harness mail={api} seen={[]} />)
      await user.click(await screen.findByRole('button', { name: 'Prova il collegamento' }))
      await noViolations()
      await user.selectOptions(screen.getByRole('combobox', { name: 'Account' }), 'Aggiungi un account di posta')
      await noViolations()
      await user.selectOptions(screen.getByRole('combobox', { name: 'Tipo' }), 'Altro')
      await user.type(screen.getByRole('textbox', { name: 'Server IMAP' }), 'outlook.office365.com')
      await user.tab()
      await noViolations()
      await user.selectOptions(screen.getByRole('combobox', { name: 'Tipo' }), 'iCloud')
      await noViolations()
      delete document.documentElement.dataset.ui
    })
})
