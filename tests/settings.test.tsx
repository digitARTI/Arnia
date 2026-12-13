import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { App } from '../src/renderer/src/App'
import { accelerator, matchesCommand, shortcutText } from '../src/shared/commands'
import { duplicateModule, outline, swapSiblings } from '../src/shared/graph'
import { DEFAULT_SETTINGS, fromRenderer, mergeSettings } from '../src/shared/settings'
import { templates } from '../src/shared/templates'

const status = () => {
  // Le notizie urgenti (un'esecuzione interrotta) hanno un canale loro; l'altro resta vuoto.
  const urgent = document.querySelector('[data-channel="urgent"]')?.textContent?.trim()
  return urgent || screen.getAllByRole('status').at(-1)!.textContent!.trim()
}
const labels = () => screen.getAllByRole('treeitem').map((i) => i.getAttribute('aria-label'))
const focused = () => document.activeElement?.getAttribute('aria-label')
const SETTINGS = '{Control>},{/Control}'
const base = () => templates('it')[0].project

describe('impostazioni', () => {
  it('dall’interfaccia non arrivano la cartella dei progetti né lo stato della migrazione: li decide il processo principale', () => {
    expect(mergeSettings(DEFAULT_SETTINGS, fromRenderer({ projectsDir: '/Users/altri', migrated: true, ui: 'essential' }))).toMatchObject({ projectsDir: null, migrated: false, ui: 'essential' })
    expect(fromRenderer('niente')).toEqual({})
  })

  it('accetta solo valori validi', () => {
    expect(mergeSettings(DEFAULT_SETTINGS, { lang: 'en', mode: 'boh', diagram: 'sì', altro: 1 })).toEqual({
      ...DEFAULT_SETTINGS,
      lang: 'en',
    })
    expect(mergeSettings(DEFAULT_SETTINGS, 'rotto')).toEqual(DEFAULT_SETTINGS)
  })

  it('la modalità semplice nasconde i campi avanzati e offre di mostrarli', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    act(() => screen.getAllByRole('treeitem')[1].focus())
    const properties = () => screen.getByRole('region', { name: 'Proprietà' })
    expect(within(properties()).queryByLabelText('Variabilità delle risposte')).toBeNull()
    expect(within(properties()).getByRole('button', { name: 'Mostra le impostazioni avanzate' })).toBeTruthy()

    await user.keyboard(SETTINGS)
    const dialog = screen.getByRole('dialog', { name: 'Impostazioni' })
    // Il fuoco parte dal primo gruppo, Generale, che contiene Lingua e Modalità.
    expect(document.activeElement).toBe(within(dialog).getByRole('tab', { name: 'Generale' }))
    await user.selectOptions(within(dialog).getByLabelText('Modalità'), 'advanced')
    expect(status()).toBe('Modalità avanzata.')
    await user.keyboard('{Escape}')
    expect(within(properties()).getByLabelText('Variabilità delle risposte')).toBeTruthy()
    expect(properties().textContent).not.toContain('In modalità avanzata')
  })

  it('cambia lingua senza riavvio e lo annuncia nella lingua nuova', async () => {
    const user = userEvent.setup()
    const { container } = render(<App lang="it" />)
    await user.keyboard(SETTINGS)
    await user.selectOptions(screen.getByLabelText('Lingua'), 'en')
    expect(status()).toBe('Interface language: English.')
    expect(document.documentElement.lang).toBe('en')
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy()
    const results = await axe.run(container.ownerDocument.body, { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } })
    expect(results.violations.map((v) => v.id)).toEqual([])
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.getByRole('region', { name: 'Structure' })).toBeTruthy()
    await user.keyboard(SETTINGS)
    await user.selectOptions(screen.getByLabelText('Language'), 'system')
    expect(screen.getByRole('dialog', { name: 'Impostazioni' })).toBeTruthy()
  })

  it('parte con le impostazioni ricevute e le salva quando cambiano', async () => {
    const user = userEvent.setup()
    const saved: unknown[] = []
    const services = {
      setSettings: async (patch: unknown) => {
        saved.push(patch)
        return DEFAULT_SETTINGS
      },
      setDirty: () => {},
      setDraft: () => {},
      onMenuCommand: () => () => {},
      listProfiles: async () => [],
      listServers: async () => [],
      listModels: async () => ({ ok: true as const, models: [] }),
    }
    // Solo le funzioni che questa prova tocca.
    render(<App lang="it" services={services as never} settings={{ ...DEFAULT_SETTINGS, lang: 'en', mode: 'advanced', diagram: false }} />)
    expect(screen.getByRole('region', { name: 'Structure' })).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Diagram' })).toBeNull()
    await user.keyboard(SETTINGS)
    await user.click(screen.getByRole('tab', { name: 'Appearance' }))
    await user.click(screen.getByLabelText('Show the diagram'))
    expect(status()).toBe('Diagram shown.')
    expect(saved).toEqual([{ diagram: true }])
    expect(screen.getByRole('region', { name: 'Diagram', hidden: true })).toBeTruthy()
  })
})

describe('duplicare e spostare', () => {
  it('le funzioni sul progetto', () => {
    const p = base()
    const copy = duplicateModule(p, 'istruzioni', 'Istruzioni 2')!
    expect(copy.project.modules.map((m) => m.id)).toEqual(['domanda', 'istruzioni', 'instructions-1', 'modello', 'risposta'])
    expect(copy.project.modules[2].config).toEqual(p.modules[1].config)
    expect(copy.project.modules[2].config).not.toBe(p.modules[1].config)
    expect(copy.project.connections).toEqual(p.connections)
    expect(duplicateModule(p, 'manca', 'x')).toBeNull()

    const roots = (q: typeof p) => outline(q).map((n) => n.moduleId)
    expect(roots(swapSiblings(p, null, 'domanda', 'istruzioni'))).toEqual(['istruzioni', 'domanda'])
    // Sotto un modulo conta l'ordine dei collegamenti in uscita.
    const fork = { ...p, connections: [...p.connections, { from: { module: 'domanda', port: 'text' }, to: { module: 'risposta', port: 'text' } }] }
    const children = (q: typeof p) => outline(q)[0].children.map((n) => n.moduleId)
    expect(children(fork)).toEqual(['modello', 'risposta'])
    const swapped = swapSiblings(fork, 'domanda', 'risposta', 'modello')
    expect(children(swapped)).toEqual(['risposta', 'modello'])
    expect(swapped.connections).toHaveLength(fork.connections.length)
    expect(swapSiblings(fork, 'domanda', 'modello', 'manca')).toBe(fork)
  })

  it('Ctrl+D duplica il modulo con il focus e porta il focus sulla copia', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    act(() => screen.getAllByRole('treeitem')[3].focus())
    expect(focused()).toBe('Istruzioni. consegna a: Modello')
    await user.keyboard('{Control>}d{/Control}')
    expect(status()).toBe('Modulo Istruzioni duplicato come Istruzioni 2. La copia non è collegata.')
    expect(focused()).toBe('Istruzioni 2. Istruzioni. qui finisce')
    act(() => screen.getAllByRole('treeitem').at(-1)!.focus())
    const text = within(screen.getByRole('region', { name: 'Proprietà' })).getByLabelText<HTMLTextAreaElement>(/^Istruzioni/)
    expect(text.value).toBe('Sei un assistente cortese. Rispondi in modo chiaro e breve.')
    await user.keyboard('{Control>}z{/Control}')
    expect(labels()).toHaveLength(5)
  })

  it('Alt+frecce sposta tra i vicini, annuncia e tiene il focus sul modulo', async () => {
    const user = userEvent.setup()
    render(<App lang="it" />)
    act(() => screen.getAllByRole('treeitem')[0].focus())
    await user.keyboard('{Alt>}{ArrowUp}{/Alt}')
    expect(status()).toBe('Domanda è già il primo del suo gruppo.')
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}')
    expect(status()).toBe('Domanda spostato dopo Istruzioni.')
    expect(focused()).toBe('Domanda. consegna a: Modello')
    expect(labels()[0]).toBe('Istruzioni. consegna a: Modello')
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}')
    expect(status()).toBe('Domanda è già l’ultimo del suo gruppo.')
    await user.keyboard('{Control>}z{/Control}')
    expect(labels()[0]).toBe('Domanda. consegna a: Modello')
  })

  it('i tasti nuovi si riconoscono e si scrivono bene', () => {
    const key = (k: string, mods: object) => ({ key: k, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods })
    expect(matchesCommand('moveUp', key('ArrowUp', { altKey: true }))).toBe(true)
    expect(matchesCommand('moveUp', key('ArrowUp', {}))).toBe(false)
    expect(matchesCommand('duplicate', key('d', { ctrlKey: true }))).toBe(true)
    expect(matchesCommand('duplicate', key('d', { ctrlKey: true, altKey: true }))).toBe(false)
    expect(matchesCommand('settings', key(',', { ctrlKey: true }))).toBe(true)
    expect(shortcutText('moveDown', 'it', false)).toBe('Alt+Freccia giù')
    expect(shortcutText('settings', 'it', false)).toBe('Ctrl+Virgola')
    expect(accelerator('moveUp')).toBe('Alt+Up')
  })
})
