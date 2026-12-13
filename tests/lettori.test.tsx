// Difetti trovati ascoltando Arnia con Grillo e NVDA su Windows (docs/prove-lettori.md).
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../src/renderer/src/App'

const descriptionOf = (el: Element) =>
  (el.getAttribute('aria-describedby') ?? '')
    .split(/\s+/)
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ')
    .trim()

describe('ciò che lo screen reader sente entrando in una finestra', () => {
  it('"Collega" senza scelte dice perché: la frase è la descrizione della finestra, scritta una volta', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    act(() => screen.getByRole('treeitem', { name: /^Risposta\./ }).focus())
    await user.keyboard('{Control>}l{/Control}')
    const dialog = screen.getByRole('dialog', { name: 'Collega Risposta' })
    expect(descriptionOf(dialog)).toBe('Nessun collegamento possibile per questo modulo.')
    expect(within(dialog).getAllByText('Nessun collegamento possibile per questo modulo.')).toHaveLength(1)
  })

  it('in "Tutti i comandi" il numero dei risultati si dice quando si smette di scrivere, non a ogni lettera', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    await user.keyboard('{Control>}{Shift>}p{/Shift}{/Control}')
    const dialog = screen.getByRole('dialog', { name: 'Tutti i comandi' })
    const status = within(dialog).getByRole('status')
    const seen: string[] = []
    const watch = new MutationObserver(() => seen.push(status.textContent ?? ''))
    watch.observe(status, { childList: true, subtree: true, characterData: true })
    await user.keyboard('salva')
    await waitFor(() => expect(status.textContent).toMatch(/^\d+ risultat/))
    watch.disconnect()
    expect(seen.filter(Boolean)).toEqual([status.textContent])
  })
})

describe('annunci e fuoco', () => {
  const statusText = () => document.querySelector('[role="status"][aria-live="polite"]')?.textContent ?? ''
  // Uno screen reader che sente prima l'annuncio e poi il fuoco spostarsi tronca l'annuncio (Grillo lo fa):
  // il fuoco va al suo posto prima, e l'annuncio arriva dopo.
  const order = async (keys: string, message: RegExp) => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    const atFocus: string[] = []
    const onFocus = () => atFocus.push(statusText())
    document.addEventListener('focusin', onFocus)
    await user.keyboard(keys)
    await waitFor(() => expect(statusText()).toMatch(message))
    document.removeEventListener('focusin', onFocus)
    expect(atFocus.length).toBeGreaterThan(0)
    expect(atFocus.filter((s) => message.test(s))).toEqual([])
  }
  it('Ctrl+D: prima il fuoco sulla copia, poi «duplicato»', () => order('{Control>}d{/Control}', /duplicato come/))
  it('Canc: prima il fuoco sul vicino, poi «eliminato»', () => order('{Delete}', /eliminato/))
  it('Alt+Freccia giù: prima il fuoco, poi «spostato»', () => order('{Alt>}{ArrowDown}{/Alt}', /spostato/))

  it('la cronologia degli annunci non si riempie dei nomi delle zone attraversate con F6', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    await user.keyboard('{F6}{F6}{F6}')
    const log = within(screen.getByRole('region', { name: 'Registro' })).queryAllByRole('listitem').map((li) => li.textContent)
    expect(log.filter((l) => /^Zona /.test(l ?? ''))).toEqual([])
  })
})
