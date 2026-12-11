// I campi dell'innesco "Webhook" (docs/tappa-3.md, 5.3 e 7.1): indirizzo e chiave da leggere e copiare con lo
// screen reader, la chiave nascosta finché non la si chiede, "Crea una nuova chiave" con una conferma, un esempio
// curl senza la chiave vera, italiano e inglese, axe senza violazioni nelle due esperienze.
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { useState } from 'react'
import { WebhookFields, type WebhookFieldsExtra } from '../src/renderer/src/automations/WebhookFields'
import { translator } from '../src/renderer/src/i18n'
import type { Lang } from '../src/shared/modules'

const PATH = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde'
const NEW_PATH = 'ZZZdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde'
const SECRET = 'segreto-di-prova-0123456789abcdefghijklmnop'
const FRESH = 'nuovo-segreto-0123456789abcdefghijklmnopqrs'

function Harness(props: { lang?: Lang; initial?: unknown; seen?: unknown[] } & WebhookFieldsExtra) {
  const { lang = 'it', initial = null, seen = [], ...extra } = props
  const [value, setValue] = useState<unknown>(initial)
  return (
    <form onSubmit={(e) => e.preventDefault()}>
      <WebhookFields
        value={value}
        onChange={(next) => {
          seen.push(next)
          setValue(next)
        }}
        t={translator(lang)}
        lang={lang}
        newPath={() => NEW_PATH}
        {...extra}
      />
    </form>
  )
}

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

describe('campi dell’innesco webhook', () => {
  it('un’automazione nuova riceve un percorso casuale; la chiave si crea al salvataggio', () => {
    const seen: unknown[] = []
    render(<Harness seen={seen} />)
    expect(seen).toEqual([{ path: NEW_PATH }])
    const group = screen.getByRole('group', { name: 'Indirizzo e chiave del webhook' })
    const address = within(group).getByRole('textbox', { name: 'Indirizzo', description: 'La porta si cambia nelle Impostazioni.' }) as HTMLInputElement
    expect(address.value).toBe(`http://127.0.0.1:47321/a/${NEW_PATH}`)
    expect(address.readOnly).toBe(true)
    expect(screen.getByText('La chiave segreta si crea quando salvi l’automazione. Poi la ritrovi qui.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Mostra la chiave' })).toBeNull()
  })

  it('il percorso generato davvero è di 32 byte in base64url', () => {
    const seen: unknown[] = []
    render(
      <WebhookFields value={null} onChange={(v) => seen.push(v)} t={translator('it')} lang="it" />,
    )
    expect((seen[0] as { path: string }).path).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it('un’automazione salvata tiene il suo percorso e usa la porta delle Impostazioni', () => {
    const seen: unknown[] = []
    render(<Harness seen={seen} initial={{ path: PATH }} port={50000} loadSecret={() => Promise.resolve(SECRET)} />)
    expect(seen).toEqual([])
    expect((screen.getByRole('textbox', { name: 'Indirizzo' }) as HTMLInputElement).value).toBe(`http://127.0.0.1:50000/a/${PATH}`)
  })

  it('copia l’indirizzo e lo annuncia', async () => {
    const user = userEvent.setup()
    const copied: string[] = []
    render(<Harness initial={{ path: PATH }} copy={(text) => Promise.resolve(void copied.push(text))} />)
    await user.click(screen.getByRole('button', { name: 'Copia l’indirizzo' }))
    expect(copied).toEqual([`http://127.0.0.1:47321/a/${PATH}`])
    expect(status()).toBe('Indirizzo copiato.')
  })

  it('se copiare non riesce, lo dice e suggerisce di copiare a mano', async () => {
    const user = userEvent.setup()
    render(<Harness initial={{ path: PATH }} copy={() => Promise.reject(new Error('no'))} />)
    await user.click(screen.getByRole('button', { name: 'Copia l’indirizzo' }))
    expect(status()).toBe('Non sono riuscito a copiare. Seleziona il testo nel campo e copialo a mano.')
  })

  it('la chiave è nascosta e non si chiede finché non si sceglie “Mostra la chiave”', async () => {
    const user = userEvent.setup()
    let asked = 0
    render(<Harness initial={{ path: PATH }} loadSecret={() => Promise.resolve((asked++, SECRET))} copy={() => Promise.resolve()} />)
    const field = screen.getByLabelText('Chiave segreta') as HTMLInputElement
    expect(field.type).toBe('password')
    expect(field.value).not.toBe(SECRET)
    expect(field).toHaveProperty('readOnly', true)
    expect(asked).toBe(0)
    const show = screen.getByRole('button', { name: 'Mostra la chiave' })
    expect(show.getAttribute('aria-pressed')).toBe('false')
    await user.click(show)
    await waitFor(() => expect(field.value).toBe(SECRET))
    expect(field.type).toBe('text')
    expect(show.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('textbox', { name: 'Chiave segreta', description: 'Tienila per te: chi la conosce può far partire l’automazione.' })).toBe(field)
    await user.click(show)
    expect(field.type).toBe('password')
    expect(field.value).not.toBe(SECRET)
  })

  it('copia la chiave senza doverla mostrare', async () => {
    const user = userEvent.setup()
    const copied: string[] = []
    render(<Harness initial={{ path: PATH }} loadSecret={() => Promise.resolve(SECRET)} copy={(text) => Promise.resolve(void copied.push(text))} />)
    await user.click(screen.getByRole('button', { name: 'Copia la chiave' }))
    await waitFor(() => expect(status()).toBe('Chiave copiata.'))
    expect(copied).toEqual([SECRET])
    expect((screen.getByLabelText('Chiave segreta') as HTMLInputElement).type).toBe('password')
  })

  it('una chiave che non si trova: lo dice e propone di crearne una nuova', async () => {
    const user = userEvent.setup()
    render(<Harness initial={{ path: PATH }} loadSecret={() => Promise.resolve(null)} copy={() => Promise.resolve()} />)
    await user.click(screen.getByRole('button', { name: 'Mostra la chiave' }))
    await waitFor(() => expect(status()).toBe('Non trovo la chiave di questa automazione. Crea una nuova chiave.'))
  })

  it('“Crea una nuova chiave” chiede conferma; Annulla non cambia niente e riporta il fuoco', async () => {
    const user = userEvent.setup()
    let created = 0
    render(<Harness initial={{ path: PATH }} loadSecret={() => Promise.resolve(SECRET)} newSecret={() => Promise.resolve((created++, FRESH))} />)
    const create = screen.getByRole('button', { name: 'Crea una nuova chiave' })
    expect(create.getAttribute('aria-expanded')).toBe('false')
    await user.click(create)
    expect(create.getAttribute('aria-expanded')).toBe('true')
    const confirm = screen.getByRole('group', { name: 'Crea una nuova chiave' })
    expect(within(confirm).getByText(/smetterà di funzionare subito/)).toBeTruthy()
    expect(focused).toBe(within(confirm).getByRole('button', { name: 'Annulla' }))
    await user.click(within(confirm).getByRole('button', { name: 'Annulla' }))
    expect(screen.queryByRole('group', { name: 'Crea una nuova chiave' })).toBeNull()
    expect(focused).toBe(create)
    expect(created).toBe(0)
  })

  it('confermata, la nuova chiave si mostra, si annuncia e prende il fuoco', async () => {
    const user = userEvent.setup()
    render(<Harness initial={{ path: PATH }} loadSecret={() => Promise.resolve(SECRET)} newSecret={() => Promise.resolve(FRESH)} />)
    await user.click(screen.getByRole('button', { name: 'Crea una nuova chiave' }))
    await user.click(screen.getByRole('button', { name: 'Sì, crea la nuova chiave' }))
    const field = screen.getByLabelText('Chiave segreta') as HTMLInputElement
    await waitFor(() => expect(field.value).toBe(FRESH))
    expect(field.type).toBe('text')
    expect(status()).toBe('Nuova chiave creata. Quella di prima non funziona più.')
    expect(focused).toBe(field)
  })

  it('se la nuova chiave non si crea, lo dice e la vecchia resta', async () => {
    const user = userEvent.setup()
    render(<Harness initial={{ path: PATH }} loadSecret={() => Promise.resolve(SECRET)} newSecret={() => Promise.resolve(null)} />)
    await user.click(screen.getByRole('button', { name: 'Crea una nuova chiave' }))
    await user.click(screen.getByRole('button', { name: 'Sì, crea la nuova chiave' }))
    await waitFor(() => expect(status()).toBe('Non sono riuscito a creare la nuova chiave. Quella di prima funziona ancora.'))
    expect(screen.getByRole('button', { name: 'Crea una nuova chiave' })).toBeTruthy()
  })

  it('l’esempio curl ha indirizzo e intestazione, ma non la chiave vera', async () => {
    const user = userEvent.setup()
    const copied: string[] = []
    render(<Harness initial={{ path: PATH }} loadSecret={() => Promise.resolve(SECRET)} copy={(text) => Promise.resolve(void copied.push(text))} />)
    await user.click(screen.getByRole('button', { name: 'Mostra la chiave' }))
    const example = screen.getByRole('textbox', {
      name: 'Esempio di comando',
      description: 'Sostituisci LA_TUA_CHIAVE con la chiave segreta. Su Windows scrivi curl.exe al posto di curl.',
    }) as HTMLTextAreaElement
    expect(example.readOnly).toBe(true)
    expect(example.value).toBe(
      `curl -X POST "http://127.0.0.1:47321/a/${PATH}" -H "Content-Type: text/plain" -H "X-Arnia-Chiave: LA_TUA_CHIAVE" --data "Ciao da curl"`,
    )
    expect(example.value).not.toContain(SECRET)
    await user.click(screen.getByRole('button', { name: 'Copia l’esempio' }))
    expect(copied).toEqual([example.value])
    expect(status()).toBe('Esempio copiato.')
  })

  it('in inglese', () => {
    render(<Harness lang="en" initial={{ path: PATH }} loadSecret={() => Promise.resolve(SECRET)} newSecret={() => Promise.resolve(FRESH)} />)
    expect(screen.getByRole('group', { name: 'Webhook address and key' })).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Address' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Show the key' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Create a new key' })).toBeTruthy()
    expect((screen.getByRole('textbox', { name: 'Example command' }) as HTMLTextAreaElement).value).toContain('X-Arnia-Chiave: YOUR_KEY')
  })

  for (const ui of ['visual', 'essential'] as const)
    it(`axe senza violazioni, esperienza ${ui}: nuova, salvata, chiave mostrata e conferma aperta`, async () => {
      document.documentElement.dataset.ui = ui
      const user = userEvent.setup()
      const { unmount } = render(<Harness />)
      await noViolations()
      unmount()
      render(<Harness initial={{ path: PATH }} loadSecret={() => Promise.resolve(SECRET)} newSecret={() => Promise.resolve(FRESH)} copy={() => Promise.resolve()} />)
      await noViolations()
      await user.click(screen.getByRole('button', { name: 'Mostra la chiave' }))
      await waitFor(() => expect((screen.getByLabelText('Chiave segreta') as HTMLInputElement).value).toBe(SECRET))
      await noViolations()
      await user.click(screen.getByRole('button', { name: 'Crea una nuova chiave' }))
      await noViolations()
      delete document.documentElement.dataset.ui
    })
})
