// Il pannello delle automazioni con il principale e il motore veri (docs/tappa-3-collegamenti-2.md): attivare dalla
// finestra del progetto con i canali del preload, aprire la seconda finestra con panel:open, poi un file nella cartella
// e una richiesta al webhook fanno partire due esecuzioni vere, che il pannello mostra. Le finestre di sistema
// rispondono da sé (ARNIA_CONFERME=si) e la cartella è ARNIA_CARTELLA. Nessun canale è finto.
import { expect, test, type Page } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { avviaArnia, cartellaTemporanea, chiudiArnia, type Arnia } from './support/arnia'

type Ponte = Record<string, (...args: unknown[]) => Promise<unknown>>
const ponte = <T,>(page: Page, nome: string, ...args: unknown[]) =>
  page.evaluate(({ nome, args }) => (window as unknown as { arnia: Ponte }).arnia[nome](...args), { nome, args }) as Promise<T>

/** Una porta libera per i webhook, così la prova non urta un Arnia già aperto. */
function portaLibera(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => resolve(port))
    })
  })
}

/** Domanda → Risposta: un progetto che non chiede niente al modello. */
const progetto = {
  format: 'arnia.project',
  version: 1,
  id: 'smista-e2e',
  name: 'Smista',
  description: '',
  modules: [
    { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Che cosa?' } },
    { id: 'risposta', type: 'output', name: 'Risposta', config: { format: 'plain' } },
  ],
  connections: [{ from: { module: 'domanda', port: 'text' }, to: { module: 'risposta', port: 'text' } }],
  permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
}

let arnia: Arnia
test.afterEach(async () => {
  if (arnia) await chiudiArnia(arnia)
})

test('il pannello vero: due automazioni del motore, un file e un webhook le fanno partire, la cronologia le mostra', async () => {
  test.setTimeout(90_000)
  const cartella = cartellaTemporanea('arnia-e2e-fatture-')
  arnia = await avviaArnia({ env: { ARNIA_CARTELLA: cartella } })
  const { app, page } = arnia
  const porta = await portaLibera()
  await ponte(page, 'setSettings', { webhookPort: porta })

  // Una cartella non scelta con la finestra di sistema non si osserva.
  const file = { kind: 'file', folder: cartella, recursive: false, when: 'new', types: 'all', extensions: [], existing: 'ignore' }
  expect(await ponte(page, 'activateAutomation', { id: 'fatture', name: 'Smista fatture', trigger: file, project: progetto, options: { inputs: { domanda: 'nome' } } })).toEqual({
    ok: false,
    code: 'folder-not-allowed',
  })
  expect(await ponte(page, 'chooseFolder', progetto.id)).toBe(cartella)
  expect(await ponte(page, 'activateAutomation', { id: 'fatture', name: 'Smista fatture', trigger: file, project: progetto, options: { inputs: { domanda: 'nome' } } })).toMatchObject({ ok: true })
  const path = randomBytes(32).toString('base64url')
  const ordini = { id: 'ordini', name: 'Ordini dal sito', trigger: { kind: 'webhook', path }, project: progetto, options: { inputs: { domanda: 'corpo' } } }
  // La chiave del webhook si tiene solo cifrata dal sistema (safeStorage). Dove il sistema non sa cifrare (Windows
  // da una connessione SSH con chiave: DPAPI non ha la chiave dell'utente) Arnia rifiuta di attivarla, ed è giusto:
  // lo si controlla, e il resto della prova (che ha bisogno del webhook) non si può fare lì.
  if (!(await app.evaluate(({ safeStorage }) => safeStorage.isEncryptionAvailable()))) {
    expect(await ponte(page, 'activateAutomation', ordini)).toEqual({ ok: false, code: 'no-keychain' })
    test.skip(true, 'il sistema non sa cifrare (safeStorage non disponibile): il webhook non si può attivare')
  }
  expect(await ponte(page, 'activateAutomation', ordini)).toMatchObject({ ok: true })

  // La seconda finestra, con panel:open vero.
  const attesa = app.waitForEvent('window')
  await page.evaluate(() => (window as unknown as { arnia: { openPanel(t: unknown): void } }).arnia.openPanel({ view: 'automations' }))
  const pannello = await attesa
  await pannello.waitForLoadState('domcontentloaded')
  await expect(pannello).toHaveTitle(/Automazioni/)
  await expect(pannello.getByRole('heading', { level: 1, name: 'Automazioni' })).toBeVisible()
  await expect(pannello.getByRole('row', { name: /Smista fatture/ })).toBeVisible()
  await expect(pannello.getByRole('row', { name: /Ordini dal sito/ })).toBeVisible()

  // Un file nuovo nella cartella: fermo per 2 secondi, poi l'esecuzione.
  writeFileSync(join(cartella, 'fattura-7.txt'), 'Fattura numero 7')
  // Una richiesta al webhook con la chiave che il principale custodisce.
  const chiave = await ponte<string>(page, 'webhookSecret', 'ordini')
  expect(chiave).toMatch(/^[A-Za-z0-9_-]{43}$/)
  // Il motore apre la porta appena l'automazione è registrata (con l'impronta della chiave chiesta al principale).
  const invia = (corpo: string, chiave?: string) =>
    fetch(`http://127.0.0.1:${porta}/a/${path}`, { method: 'POST', headers: { 'content-type': 'text/plain', ...(chiave ? { 'x-arnia-chiave': chiave } : {}) }, body: corpo })
      .then((r) => r.status)
      .catch(() => 0)
  await expect.poll(() => invia('Ordine 12')).toBe(404)
  expect(await invia('Ordine 12', chiave)).toBe(202)

  type Riga = { automation_id: string; status: string }
  await expect
    .poll(async () => ((await ponte<{ rows: Riga[] }>(page, 'queryHistory', { filter: {} })).rows.map((r) => `${r.automation_id}:${r.status}`).sort()), { timeout: 30_000 })
    .toEqual(['fatture:done', 'ordini:done'])

  // panel:open con la finestra già aperta: la stessa finestra va alla Cronologia (panel:target).
  await page.evaluate(() => (window as unknown as { arnia: { openPanel(t: unknown): void } }).arnia.openPanel({ view: 'history' }))
  await expect(pannello.getByRole('tab', { name: 'Cronologia', selected: true })).toBeVisible()
  expect(app.windows()).toHaveLength(2)
  await expect(pannello.getByRole('row', { name: /Smista fatture/ })).toBeVisible()
  await expect(pannello.getByRole('row', { name: /Ordini dal sito/ })).toBeVisible()

  // Spegnere dal pannello: il motore la spegne e l'elenco (automations:changed) lo dice.
  await pannello.getByRole('tab', { name: 'Automazioni' }).click()
  const interruttore = pannello.getByRole('row', { name: /Ordini dal sito/ }).getByRole('button', { name: /Attiva/ })
  await expect(interruttore).toHaveAttribute('aria-pressed', 'true')
  await interruttore.click()
  await expect(interruttore).toHaveAttribute('aria-pressed', 'false')
  const elenco = await ponte<{ items: { id: string; enabled: boolean }[] }>(page, 'listAutomations')
  expect(elenco.items.find((i) => i.id === 'ordini')?.enabled).toBe(false)
  // Spenta, il webhook non accetta più: era l'unica, quindi il motore chiude anche la porta (0 = rifiutata).
  await expect.poll(async () => [0, 404].includes(await invia('Ordine 13', chiave))).toBe(true)
})

test('un’impostazione cambiata nel pannello arriva subito alla finestra del progetto, e viceversa', async () => {
  arnia = await avviaArnia()
  const { app, page } = arnia
  const attesa = app.waitForEvent('window')
  await page.evaluate(() => (window as unknown as { arnia: { openPanel(t: unknown): void } }).arnia.openPanel({ view: 'automations' }))
  const pannello = await attesa
  await expect(pannello.getByRole('heading', { level: 1, name: 'Automazioni' })).toBeVisible()

  await ponte(pannello, 'setSettings', { theme: 'dark' })
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark')
  await ponte(page, 'setSettings', { lang: 'en' })
  await expect(pannello.getByRole('heading', { level: 1, name: 'Automations' })).toBeVisible()
  await ponte(page, 'setSettings', { lang: 'system', theme: 'system' })
})
