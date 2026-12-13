// Le due esperienze: visiva (telaino, movimento) ed essenziale (niente effetti, per gli screen reader).
// Si cambiano senza riavviare, la scelta resta, e in entrambe tutto funziona da tastiera.
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { App } from '../src/renderer/src/App'
import type { Services } from '../src/renderer/src/services'
import { DEFAULT_SETTINGS, type Settings } from '../src/shared/settings'
import { loadProject } from '../src/shared/project'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const status = () => {
  const urgent = document.querySelector('[data-channel="urgent"]')?.textContent?.trim()
  return urgent || screen.getAllByRole('status').at(-1)!.textContent!.trim()
}
const diagram = () => screen.getByRole('region', { name: 'Diagramma' })
const noViolations = async (where: Element = document.body) => {
  const results = await axe.run(where, { rules: { 'color-contrast': { enabled: false } } })
  expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([])
}

/** Servizi finti: solo ciò che serve; il resto risponde "niente". */
function fake(start: Partial<Settings> = {}) {
  const saved: Partial<Settings>[] = []
  const known: Partial<Services> = {
    recentProjects: async () => [],
    listProfiles: async () => [],
    listServers: async () => [],
    getDraft: async () => null,
    listModels: async () => ({ ok: true, models: [] }),
    onMenuCommand: () => () => {},
    setDirty: () => {},
    setDraft: () => {},
    getSettings: async () => ({ ...DEFAULT_SETTINGS, ...start }),
    setSettings: async (patch) => {
      saved.push(patch as Partial<Settings>)
      return { ...DEFAULT_SETTINGS, ...start, ...(patch as Partial<Settings>) }
    },
  }
  const services = new Proxy(known, {
    get: (target, key: string) => (key in target ? target[key as keyof Services] : async () => null),
  }) as Services
  return { services, saved, settings: { ...DEFAULT_SETTINGS, ...start } }
}

function reducedMotion(reduce: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: reduce && query.includes('reduce'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
}

afterEach(() => {
  delete (window as Partial<Window>).matchMedia
  delete document.documentElement.dataset.ui
})

describe('esperienza visiva', () => {
  it('è quella di partenza: telaino con equivalente testuale, nascosto agli screen reader', async () => {
    reducedMotion(false)
    render(<App lang="it" />)
    expect(document.documentElement.dataset.ui).toBe('visual')
    const figure = diagram().querySelector('figure.telaino')!
    expect(figure).toBeTruthy()
    expect(figure.getAttribute('data-motion')).toBe('on')
    // La scena è decorazione che aiuta a capire: la stessa cosa è detta a parole nella didascalia.
    expect(figure.querySelector('.telaino-stage')?.getAttribute('aria-hidden')).toBe('true')
    expect(figure.querySelector('figcaption')?.textContent).toMatch(/Domanda/)
    // Le celle non sono mai l'unico modo: la Struttura ha gli stessi moduli.
    expect(figure.querySelectorAll('[data-module]').length).toBe(screen.getAllByRole('treeitem').length - 1)
    await noViolations()
  })

  it('nessun colore di polline: il tipo lo dicono icona e nome', () => {
    render(<App lang="it" />)
    expect(document.querySelector('[data-pollen]')).toBeNull()
  })

  it('una cella con un problema ha il segno ! oltre al colore', () => {
    const loaded = loadProject(JSON.parse(readFileSync(resolve(__dirname, '../examples/agente-documenti.arnia.json'), 'utf8')))
    if (!loaded.ok) throw new Error('esempio illeggibile')
    render(<App lang="it" initial={loaded.project} />)
    const cells = [...diagram().querySelectorAll('figure.telaino [data-module]')]
    const troubled = cells.filter((c) => c.classList.contains('has-problem'))
    expect(troubled.length).toBeGreaterThan(0)
    for (const cell of cells) {
      const mark = cell.querySelector('.cell-mark')
      if (cell.classList.contains('has-problem')) expect(mark?.textContent).toBe('!')
      else expect(mark).toBeNull()
    }
  })

  it('senza movimento se il sistema chiede di ridurlo', () => {
    reducedMotion(true)
    render(<App lang="it" />)
    expect(diagram().querySelector('figure.telaino')?.getAttribute('data-motion')).toBe('off')
  })

  it('la barra in alto ha nomi chiari e si usa da tastiera', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    const bar = screen.getByRole('group', { name: 'Comandi principali' })
    const names = within(bar)
      .getAllByRole('button')
      .map((b) => b.querySelector('.bar-text')?.textContent)
    expect(names).toEqual(['Progetti', 'Tutti i comandi', 'Aggiungi modulo', 'Esegui'])
    within(bar).getByRole('button', { name: /Tutti i comandi/ }).focus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('dialog', { name: 'Tutti i comandi' })).toBeTruthy()
  })
})

describe('esperienza essenziale', () => {
  it('si accende con un comando, senza riavviare, e la scelta viene ricordata', async () => {
    const user = userEvent.setup()
    const { services, saved } = fake()
    render(<App lang="it" services={services} />)
    await waitFor(() => expect(document.documentElement.dataset.ui).toBe('visual'))
    act(() => screen.getAllByRole('treeitem')[1].focus())
    const before = document.activeElement

    await user.keyboard('{Control>}{Shift>}e{/Shift}{/Control}')
    expect(document.documentElement.dataset.ui).toBe('essential')
    expect(status()).toBe('Esperienza essenziale attiva.')
    expect(saved).toContainEqual({ ui: 'essential' })
    // Il focus resta dov'era: cambiare esperienza non fa perdere il segno.
    expect(document.activeElement).toBe(before)
    // Nel diagramma niente telaino: il diagramma classico, statico.
    expect(diagram().querySelector('figure.telaino')).toBeNull()
    expect(diagram().querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
    await noViolations()

    await user.keyboard('{Control>}{Shift>}e{/Shift}{/Control}')
    expect(document.documentElement.dataset.ui).toBe('visual')
    expect(status()).toBe('Esperienza visiva attiva.')
  })

  it('parte essenziale se così era stata lasciata, e c’è anche nelle Impostazioni', async () => {
    const user = userEvent.setup()
    const { services, saved, settings } = fake({ ui: 'essential' })
    // All'avvio le impostazioni salvate arrivano già pronte, prima del primo disegno.
    render(<App lang="it" services={services} settings={settings} />)
    await waitFor(() => expect(document.documentElement.dataset.ui).toBe('essential'))
    await user.keyboard('{Control>},{/Control}')
    const dialog = screen.getByRole('dialog', { name: 'Impostazioni' })
    await user.click(within(dialog).getByRole('tab', { name: 'Aspetto' }))
    const select = within(dialog).getByLabelText('Esperienza')
    expect((select as HTMLSelectElement).value).toBe('essential')
    await user.selectOptions(select, 'visual')
    expect(document.documentElement.dataset.ui).toBe('visual')
    expect(saved).toContainEqual({ ui: 'visual' })
    await noViolations(dialog)
  })

  it('F6 gira tra le stesse zone in entrambe le esperienze', async () => {
    const user = userEvent.setup()
    const { services, settings } = fake({ ui: 'essential' })
    render(<App lang="it" services={services} settings={settings} />)
    await waitFor(() => expect(document.documentElement.dataset.ui).toBe('essential'))
    // Senza problemi le zone sono cinque.
    expect(screen.getAllByRole('region')).toHaveLength(5)
    const visited: (string | null | undefined)[] = []
    for (let i = 0; i < 5; i++) {
      await user.keyboard('{F6}')
      visited.push(document.activeElement?.closest('section')?.querySelector('h2')?.textContent)
    }
    expect(new Set(visited).size).toBe(5)
  })
})

describe('finestre e annunci', () => {
  it('un campo obbligatorio vuoto dice cosa manca e riceve il focus', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    act(() => screen.getAllByRole('treeitem')[1].focus())
    await user.keyboard('{F2}')
    const dialog = screen.getByRole('dialog')
    const field = within(dialog).getByRole('textbox')
    await user.clear(field)
    await user.keyboard('{Enter}')
    expect(field.getAttribute('aria-invalid')).toBe('true')
    const error = document.getElementById(field.getAttribute('aria-describedby')!)
    expect(error?.textContent).toMatch(/obbligatorio/)
    expect(document.activeElement).toBe(field)
    // Le finestre non sono aria-modal: lo sfondo è inert e gli annunci si sentono comunque.
    expect(dialog.getAttribute('aria-modal')).toBeNull()
    expect(document.querySelector('main')?.hasAttribute('inert')).toBe(true)
  })
})
