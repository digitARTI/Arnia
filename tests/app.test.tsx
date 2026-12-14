import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { App } from '../src/renderer/src/App'
import type { Project } from '../src/shared/project'

const zoneOf = (el: Element | null) => el?.closest('section')?.querySelector('h2')?.textContent
const status = () => {
  // Le notizie urgenti (un'esecuzione interrotta) hanno un canale loro; l'altro resta vuoto.
  const urgent = document.querySelector('[data-channel="urgent"]')?.textContent?.trim()
  return urgent || screen.getAllByRole('status').at(-1)!.textContent!.trim()
}
const labels = () => screen.queryAllByRole('treeitem').map((i) => i.getAttribute('aria-label'))
const focused = () => document.activeElement?.getAttribute('aria-label')
const ADD = '{Control>}{Shift>}a{/Shift}{/Control}'
const empty: Project = {
  format: 'arnia.project',
  version: 2,
  id: 'nuovo',
  name: 'Nuovo agente',
  description: '',
  modules: [],
  connections: [],
  permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
}
const checkAxe = async (container: Element) => {
  const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
  expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([])
}

describe('zone e navigazione', () => {
  it('ha cinque zone con nome; Problemi si aggiunge solo quando ce ne sono', () => {
    render(<App lang="it" />)
    expect(screen.getAllByRole('region')).toHaveLength(5)
    for (const name of ['Moduli', 'Struttura', 'Proprietà', 'Registro', 'Diagramma']) {
      expect(screen.getByRole('region', { name })).toBeTruthy()
    }
  })

  it('F6 e Maiusc+F6 girano tra le zone e lo annunciano', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    const visited: (string | null | undefined)[] = []
    for (let i = 0; i < 7; i++) {
      await user.keyboard('{F6}')
      visited.push(zoneOf(document.activeElement))
    }
    expect(visited).toEqual(['Proprietà', 'Registro', 'Diagramma', 'Moduli', 'Struttura', 'Proprietà', 'Registro'])
    // Il nome della zona lo legge lo screen reader entrando nella regione: l'app non lo ripete.
    expect(status()).not.toBe('Zona Proprietà')
    await user.keyboard('{Shift>}{F6}{/Shift}')
    expect(zoneOf(document.activeElement)).toBe('Proprietà')
  })

  it('lo stesso avviso due volte di seguito cambia la regione, così anche VoiceOver lo ripete', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    const polite = () => screen.getAllByRole('status').at(-1)!.textContent!
    await user.click(screen.getAllByRole('treeitem')[0] ?? screen.getByRole('tree'))
    await user.keyboard('{Control>}z{/Control}')
    const first = polite()
    expect(first.trim()).toBe('Niente da annullare.')
    await user.keyboard('{Control>}z{/Control}')
    const second = polite()
    expect(second).not.toBe(first)
    expect(second.trim()).toBe('Niente da annullare.')
    await user.keyboard('{Control>}z{/Control}')
    expect(polite()).not.toBe(second)
  })

  it("l'albero si percorre con le frecce e dice dove va il flusso", async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    const tree = screen.getByRole('tree', { name: 'Struttura di Assistente' })
    const items = within(tree).getAllByRole('treeitem')
    expect(labels()).toEqual([
      'Domanda. consegna a: Modello',
      'Modello. consegna a: Risposta',
      'Risposta. qui finisce',
      'Istruzioni. consegna a: Modello',
      'consegna anche a Modello, già sopra',
    ])
    items[0].focus()
    await user.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(items[1])
    expect(screen.getByRole('form', { name: 'Proprietà di Modello' })).toBeTruthy()
    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(items[2])
    // Sinistra torna al genitore; di nuovo sinistra chiude il ramo; ancora sinistra sale.
    await user.keyboard('{ArrowLeft}')
    expect(document.activeElement).toBe(items[1])
    expect(items[1].getAttribute('aria-expanded')).toBe('true')
    await user.keyboard('{ArrowLeft}')
    expect(items[1].getAttribute('aria-expanded')).toBe('false')
    expect(labels()).not.toContain('Risposta. qui finisce')
    await user.keyboard('{ArrowDown}')
    // Il ramo chiuso si salta: dopo Modello viene Istruzioni.
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Istruzioni. consegna a: Modello')
    await user.keyboard('{ArrowUp}{ArrowRight}')
    expect(screen.getAllByRole('treeitem')[1].getAttribute('aria-expanded')).toBe('true')
    // Sinistra chiude di nuovo Modello, poi sale a Domanda.
    await user.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(document.activeElement).toBe(screen.getAllByRole('treeitem')[0])
    expect(labels()).toHaveLength(4)
    // L'asterisco riapre tutti i rami allo stesso livello di Modello.
    await user.keyboard('{ArrowDown}*')
    expect(labels()).toHaveLength(5)
    await user.keyboard('{End}')
    expect(document.activeElement).toBe(screen.getAllByRole('treeitem')[4])
    expect(within(tree).getAllByRole('treeitem').filter((i) => i.tabIndex === 0)).toHaveLength(1)
    // Le prime lettere di un nome portano lì.
    await user.keyboard('ri')
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Risposta. qui finisce')
    // Invio porta alle proprietà del modulo (Uscita non ha campi di base: la zona stessa).
    await user.keyboard('{Enter}')
    expect(screen.getByRole('region', { name: 'Proprietà' }).contains(document.activeElement)).toBe(true)
  })

  it('non ha violazioni rilevabili in automatico, nemmeno con una finestra aperta', async () => {
    const user = userEvent.setup()
    const { container } = render(<App lang="it" />)
    await checkAxe(container)
    screen.getAllByRole('treeitem')[1].focus()
    await user.keyboard('{Control>}g{/Control}')
    expect(screen.getByRole('dialog', { name: 'Moduli collegati a Modello' })).toBeTruthy()
    await checkAxe(container)
  })
})

describe('costruire un agente da zero con la tastiera', () => {
  it('aggiunge tre moduli, li collega da solo e porta al campo da correggere', async () => {
    const user = userEvent.setup()
    render(<App lang="it" initial={empty} />)
    expect(screen.getByText('Il progetto è vuoto. Aggiungi un modulo dalla zona Moduli.')).toBeTruthy()

    // Un progetto vuoto parte con il focus sulla Libreria.
    await user.keyboard('{Enter}')
    expect(status()).toBe('Modulo Domanda aggiunto. Non è collegato.')
    expect(focused()).toBe('Domanda. qui finisce. 1 problema')

    await user.keyboard(ADD)
    const dialog = screen.getByRole('dialog', { name: 'Aggiungi modulo' })
    expect(document.activeElement).toBe(within(dialog).getByLabelText('Cerca'))
    await user.keyboard('mod')
    // "mod" compare anche nella descrizione di Istruzioni: il modulo che inizia così viene prima.
    expect(within(dialog).getAllByRole('option').map((o) => o.getAttribute('aria-label')?.split('.')[0]).slice(0, 3)).toEqual([
      'Modello',
      'Istruzioni',
      'Agente',
    ])
    await waitFor(() => expect(within(dialog).getByRole('status').textContent).toBe('11 risultati'))
    await user.keyboard('{Enter}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(status()).toBe('Modulo Modello aggiunto e collegato a Domanda.')
    expect(focused()).toBe('Modello. qui finisce. I dati escono dal computer. 2 problemi')

    await user.keyboard(`${ADD}risp{ArrowDown}{Enter}`)
    expect(status()).toBe('Modulo Risposta aggiunto e collegato a Modello.')
    expect(labels()).toEqual([
      'Domanda. consegna a: Modello. 1 problema',
      'Modello. consegna a: Risposta. I dati escono dal computer. 2 problemi',
      'Risposta. qui finisce',
    ])

    const problems = within(screen.getByRole('region', { name: 'Problemi' })).getAllByRole('button')
    expect(problems.map((b) => b.textContent)).toEqual([
      'Domanda: il campo Domanda da mostrare è vuoto.',
      'Modello: il campo Servizio è vuoto.',
      'Modello: il campo Modello è vuoto.',
    ])
    await user.click(problems[1])
    const field = screen.getByLabelText('Servizio (obbligatorio)')
    expect(document.activeElement).toBe(field)
    expect(field.getAttribute('aria-invalid')).toBe('true')
    await user.selectOptions(field, 'ollama')
    expect(within(screen.getByRole('region', { name: 'Problemi' })).getAllByRole('button')).toHaveLength(2)
  })
})

describe('comandi sulla struttura', () => {
  it('scollega, annulla e ricollega', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    screen.getAllByRole('treeitem')[1].focus()
    await user.keyboard('{Control>}{Shift>}l{/Shift}{/Control}')
    const dialog = screen.getByRole('dialog', { name: 'Scollega Modello' })
    expect(within(dialog).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Riceve da Domanda: Testo',
      'Riceve da Istruzioni: Istruzioni',
      'Consegna a Risposta, che lo riceve come Testo',
    ])
    await user.keyboard('{Enter}')
    expect(status()).toBe('Domanda scollegato da Modello.')
    expect(focused()).toBe('Modello. consegna a: Risposta. 1 problema')
    expect(within(screen.getByRole('region', { name: 'Problemi' })).getByRole('button', { name: 'Modello: nessun modulo gli consegna Richiesta.' })).toBeTruthy()

    await user.keyboard('{Control>}l{/Control}')
    const options = within(screen.getByRole('dialog', { name: 'Collega Modello' })).getAllByRole('option')
    expect(options[0].textContent).toBe('Riceve Richiesta da Domanda, che consegna Testo')
    await user.keyboard('{Escape}')
    expect(focused()).toBe('Modello. consegna a: Risposta. 1 problema')

    await user.keyboard('{Control>}z{/Control}')
    expect(status()).toBe('Annullato: scollegamento tra Domanda e Modello.')
    expect(screen.queryByRole('button', { name: /non è collegato/ })).toBeNull()
    await user.keyboard('{Control>}y{/Control}')
    expect(status()).toBe('Ripetuto: scollegamento tra Domanda e Modello.')
    await user.keyboard('{Control>}l{/Control}{Enter}')
    expect(status()).toBe('Domanda collegato a Modello.')
    expect(screen.queryByRole('button', { name: /non è collegato/ })).toBeNull()
  })

  it('elimina con Canc, sposta il focus sul vicino e ripristina con Annulla', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    screen.getAllByRole('treeitem')[2].focus()
    await user.keyboard('{Delete}')
    expect(status()).toBe('Modulo Risposta eliminato. Ctrl più Z per annullare.')
    expect(focused()).toBe('Modello. qui finisce')
    expect(labels()).toHaveLength(4)
    await user.keyboard('{Control>}z{/Control}')
    expect(status()).toBe('Annullato: eliminazione di Risposta.')
    expect(labels()).toHaveLength(5)
    expect(focused()).toBe('Modello. consegna a: Risposta')
    await user.keyboard('{Control>}z{/Control}')
    expect(status()).toBe('Niente da annullare.')
  })

  it('rinomina con F2 e torna sul modulo', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    screen.getAllByRole('treeitem')[0].focus()
    await user.keyboard('{F2}')
    const input = within(screen.getByRole('dialog', { name: 'Rinomina Domanda' })).getByLabelText('Nuovo nome')
    expect(document.activeElement).toBe(input)
    await user.clear(input)
    await user.keyboard('Richiesta{Enter}')
    expect(status()).toBe('Modulo rinominato in Richiesta.')
    expect(focused()).toBe('Richiesta. Domanda. consegna a: Modello')
  })

  it('va al modulo collegato', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    screen.getAllByRole('treeitem')[1].focus()
    await user.keyboard('{Control>}g{/Control}')
    const options = within(screen.getByRole('dialog')).getAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual([
      'Consegna a Risposta',
      'Riceve da Domanda',
      'Riceve da Istruzioni',
    ])
    await user.keyboard('{End}{Enter}')
    expect(focused()).toBe('Istruzioni. consegna a: Modello')
  })

  it('la tavolozza elenca i comandi con le scorciatoie e li esegue', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    screen.getAllByRole('treeitem')[0].focus()
    await user.keyboard('{Control>}{Shift>}p{/Shift}{/Control}')
    const palette = screen.getByRole('dialog', { name: 'Tutti i comandi' })
    expect(within(palette).getAllByRole('option').map((o) => o.textContent)).toContain('Collega a, Ctrl+L')
    await user.keyboard('rin{Enter}')
    expect(screen.getByRole('dialog', { name: 'Rinomina Domanda' })).toBeTruthy()
    await user.keyboard('{Escape}')
    expect(focused()).toBe('Domanda. consegna a: Modello')
  })

  it('le scorciatoie di modifica non scattano mentre si scrive in un campo', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    const field = screen.getByLabelText('Domanda da mostrare (obbligatorio)')
    await user.click(field)
    await user.keyboard('{Delete}{Control>}l{/Control}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(labels()).toHaveLength(5)
  })

  it('la scrittura in un campo si annulla in un solo passo', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    const field = screen.getByLabelText<HTMLInputElement>('Domanda da mostrare (obbligatorio)')
    await user.click(field)
    await user.keyboard(' Grazie')
    expect(field.value).toBe('Che cosa vuoi chiedere? Grazie')
    screen.getAllByRole('treeitem')[0].focus()
    await user.keyboard('{Control>}z{/Control}')
    expect(status()).toBe('Annullato: modifica di Domanda da mostrare in Domanda.')
    expect(screen.getByLabelText<HTMLInputElement>('Domanda da mostrare (obbligatorio)').value).toBe(
      'Che cosa vuoi chiedere?',
    )
  })
})
