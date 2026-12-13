// Un template di automazione dall'inizio alla fine nell'app vera (voce 3.15): "Smistamento di una cartella" si
// sceglie dalla galleria, si completano modello e cartella nelle Proprietà, "Nuova automazione da questo progetto"
// parte già con l'innesco su cartella e gli Ingressi collegati, si attiva con la finestra di sistema
// (ARNIA_CONFERME=si). Poi un file nuovo: lo spostamento chiede in coda, la persona consente, il file è spostato.
import { expect, test, type ElectronApplication } from '@playwright/test'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { aggiungiServizio, annuncio, avviaArnia, cartellaTemporanea, chiudiArnia, finestreDiSistema, MOD, scorciatoia, type Arnia } from './support/arnia'
import { avviaFintoModello, type FintoModello } from './support/finto-modello'

type Gestori = Record<string, (arg?: unknown) => Promise<unknown> | unknown>
const gestore = (app: ElectronApplication, nome: string, arg?: unknown) =>
  app.evaluate(
    async (_electron, { nome, arg }) => (globalThis as unknown as { arniaAutomazioni: { automations: Gestori } }).arniaAutomazioni.automations[nome](arg),
    { nome, arg },
  )

/** Sceglie una voce del menu dell'app per nome, come con il mouse o la tastiera. */
const voceDelMenu = (app: ElectronApplication, nome: string) =>
  app.evaluate(({ Menu }, nome) => {
    const cerca = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
      for (const item of items) {
        if (item.label === nome) return item
        const dentro = item.submenu ? cerca(item.submenu.items) : undefined
        if (dentro) return dentro
      }
      return undefined
    }
    const item = cerca(Menu.getApplicationMenu()?.items ?? [])
    if (!item) throw new Error(`voce assente: ${nome}`)
    item.click()
  }, nome)

let arnia: Arnia
let modello: FintoModello
test.afterEach(async () => {
  if (arnia) await chiudiArnia(arnia)
  await modello?.chiudi()
})

test('dal template Smistamento all’automazione attiva: un file nuovo si sposta dopo il sì della persona', async () => {
  test.setTimeout(120_000)
  modello = await avviaFintoModello()
  const cartella = cartellaTemporanea('arnia-e2e-smista-')
  // Il servizio finto si aggiunge e l'app riparte: l'editor legge i servizi all'avvio.
  const primo = await avviaArnia({ env: { ARNIA_CARTELLA: cartella } })
  await aggiungiServizio(primo.page, modello.baseUrl)
  await chiudiArnia(primo)
  arnia = await avviaArnia({ dati: primo.dati, env: { ARNIA_CARTELLA: cartella } })
  const { app, page } = arnia
  await finestreDiSistema(app, { cartella })

  // La galleria: il template si sceglie con la tastiera e l'annuncio dice come attivarlo.
  await scorciatoia(arnia, `${MOD}+Shift+N`)
  const galleria = page.getByRole('dialog', { name: 'Da quale template vuoi partire?' })
  await galleria.getByRole('option', { name: /^Smistamento di una cartella\. Automazione su cartella/ }).click()
  await expect(annuncio(page)).toContainText('È un’automazione: per attivarla scegli Nuova automazione da questo progetto')

  // Il modello e la cartella, nelle Proprietà: è ciò che dipende da questo computer.
  await page.getByRole('treeitem', { name: /^Riconosce il file\./ }).focus()
  const modelloProp = page.getByRole('form', { name: 'Proprietà di Riconosce il file' })
  await modelloProp.getByRole('combobox', { name: /^Servizio/ }).selectOption({ label: 'Finto' })
  await expect(modelloProp.getByRole('combobox', { name: /^Modello/ }).locator('option', { hasText: 'finto' })).toHaveCount(1)
  await modelloProp.getByRole('combobox', { name: /^Modello/ }).selectOption('finto')
  await page.getByRole('treeitem', { name: /^Sposta il file\./ }).focus()
  const sposta = page.getByRole('form', { name: 'Proprietà di Sposta il file' })
  await sposta.getByRole('button', { name: /^Scegli la cartella/ }).click()
  // Senza problemi la zona Problemi non c'è: lo dice la barra di stato.
  await expect(page.getByRole('region', { name: 'Problemi' })).toHaveCount(0)
  await expect(page.getByRole('group', { name: 'Barra di stato' })).toContainText('Nessun problema')

  // Nuova automazione: parte già con l'innesco su cartella e gli Ingressi collegati ai campi del file.
  await voceDelMenu(app, 'Nuova automazione da questo progetto')
  const modulo = page.getByRole('dialog', { name: /^Nuova automazione da Smistamento di una cartella/ })
  await expect(modulo.getByRole('radio', { name: 'Su file o cartella' })).toBeChecked()
  await expect(modulo.getByRole('combobox', { name: 'File', exact: true })).toHaveValue('percorso')
  await expect(modulo.getByRole('combobox', { name: 'Contenuto', exact: true })).toHaveValue('testo')
  await modulo.getByRole('tab', { name: 'Come gira' }).click()
  await expect(modulo.getByRole('checkbox', { name: /^Chiedi prima di ogni azione/ })).toBeChecked()
  await modulo.getByRole('tab', { name: 'Quando parte' }).click()
  await modulo.getByRole('button', { name: /^Scegli la cartella/ }).click()
  await modulo.getByRole('button', { name: 'Salva e attiva' }).click()
  await expect(modulo).toBeHidden({ timeout: 15_000 })
  type Voce = { id: string; automationId: string; kind: string; target: string }
  const elenco = (await gestore(app, 'automations:list')) as { items: { id: string; name: string; enabled: boolean }[] }
  expect(elenco.items).toEqual([expect.objectContaining({ name: 'Smistamento di una cartella', enabled: true })])
  const id = elenco.items[0].id

  // Un file nuovo: il finto modello non dice né fattura né documento, quindi va in "Da guardare", dopo il sì.
  writeFileSync(join(cartella, 'lettera.txt'), 'Cara Anna, ti scrivo per salutarti.')
  await expect.poll(async () => (await gestore(app, 'confirms:list')) as Voce[], { timeout: 45_000 }).toEqual([
    expect.objectContaining({ automationId: id, kind: 'move' }),
  ])
  expect(existsSync(join(cartella, 'lettera.txt'))).toBe(true)
  const [voce] = (await gestore(app, 'confirms:list')) as Voce[]
  expect(await gestore(app, 'confirms:ask', voce.id)).toEqual({ ok: true, allowed: true })
  await expect.poll(() => existsSync(join(cartella, 'Da guardare', 'lettera.txt')), { timeout: 30_000 }).toBe(true)
  expect(existsSync(join(cartella, 'lettera.txt'))).toBe(false)
  type Riga = { status: string }
  await expect
    .poll(async () => ((await gestore(app, 'history:query', { filter: { automationId: id } })) as { rows: Riga[] }).rows.map((r) => r.status), { timeout: 30_000 })
    .toEqual(['done'])
  // Il file arrivato in "Da guardare" non fa ripartire niente (la cartella non è osservata in profondità, e comunque
  // lo spostamento è di Arnia).
  expect(modello.richieste).toHaveLength(1)
})
