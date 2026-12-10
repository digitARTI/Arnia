// Porta in Playwright le prove ARNIA_PROVA=esegui, agente e approvazione, con un finto
// servizio compatibile OpenAI al posto del modello: nessuna rete, risposte sempre uguali.
import { expect, test } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  aggiungiServizio,
  annuncio,
  apriProgetto,
  avviaArnia,
  cartellaTemporanea,
  chiudiArnia,
  esegui,
  FINE,
  finestreDiSistema,
  progettoDiProva,
  ROOT,
  type Arnia,
} from './support/arnia'
import { avviaFintoModello, FILE_SCRITTO, RISPOSTA, type FintoModello } from './support/finto-modello'

let modello: FintoModello
let arnia: Arnia
let servizio: string
test.beforeEach(async () => {
  modello = await avviaFintoModello()
  arnia = await avviaArnia()
  servizio = await aggiungiServizio(arnia.page, modello.baseUrl)
})
test.afterEach(async () => {
  await chiudiArnia(arnia)
  await modello.chiudi()
})

test('esegue un progetto e mostra risultato e passi nel Registro', async () => {
  const { page } = arnia
  await apriProgetto(arnia, progettoDiProva('assistente', servizio))
  await expect(annuncio(page)).toHaveText('Progetto Assistente aperto. 4 moduli, 0 problemi.')
  await esegui(page, 'Di che colore è il cielo sereno di giorno?')
  await expect(annuncio(page)).toHaveText(`Esecuzione terminata. Risposta: ${RISPOSTA}`)

  const registro = page.getByRole('region', { name: 'Registro' })
  await expect(registro.getByRole('heading', { name: 'Risultato' })).toBeVisible()
  await expect(registro).toContainText(RISPOSTA)
  await expect(registro.getByRole('listitem').filter({ hasText: /^Modello\./ })).toContainText('1 richiesta al modello')
  // Il modello ha ricevuto le istruzioni e la domanda.
  expect(modello.richieste).toHaveLength(1)
  expect(JSON.stringify(modello.richieste[0].messages)).toContain('Di che colore è il cielo sereno di giorno?')
})

test.describe('agente con la cartella di lavoro', () => {
  const prepara = async () => {
    const { app, page } = arnia
    await apriProgetto(arnia, progettoDiProva('agente-documenti', servizio))
    const cartella = cartellaTemporanea()
    await finestreDiSistema(app, { cartella })
    await page.getByRole('treeitem', { name: /^Agente\./ }).focus()
    const proprieta = page.getByRole('form', { name: 'Proprietà di Agente' })
    await proprieta.getByRole('button', { name: /^Scegli cartella/ }).click()
    await expect(proprieta.getByRole('textbox', { name: /^Cartella di lavoro/ })).toHaveValue(cartella)
    return cartella
  }

  test('chiede il permesso prima di scrivere e scrive se lo concedi', async () => {
    const { page } = arnia
    const cartella = await prepara()
    await esegui(page, 'Scrivi una nota sulle api.')
    const permesso = page.getByRole('dialog', { name: 'Agente vuole scrivere un file' })
    await expect(permesso).toBeVisible()
    await expect(permesso).toContainText(`File ${FILE_SCRITTO.path} nella cartella di lavoro`)
    await expect(permesso).toContainText(FILE_SCRITTO.content)
    await permesso.getByRole('button', { name: 'Consenti' }).click()
    await expect(annuncio(page)).toHaveText(FINE)
    await expect(annuncio(page)).toContainText('terminata')
    expect(readFileSync(join(cartella, FILE_SCRITTO.path), 'utf8')).toBe(FILE_SCRITTO.content)
  })

  test('non scrive nulla se rifiuti', async () => {
    const { page } = arnia
    const cartella = await prepara()
    await esegui(page, 'Scrivi una nota sulle api.')
    const permesso = page.getByRole('dialog', { name: 'Agente vuole scrivere un file' })
    await permesso.getByRole('button', { name: 'Rifiuta' }).click()
    await expect(annuncio(page)).toHaveText(FINE)
    expect(existsSync(join(cartella, FILE_SCRITTO.path))).toBe(false)
    // Il rifiuto torna al modello come risultato dello strumento.
    expect(modello.richieste.length).toBeGreaterThanOrEqual(2)
  })
})

test.describe('approvazione umana', () => {
  const prepara = async () => {
    await apriProgetto(arnia, progettoDiProva(join(ROOT, 'e2e/progetti/bozza.arnia.json'), servizio))
    await esegui(arnia.page, 'Scrivi a Marta che arrivo domani.')
    const richiesta = arnia.page.getByRole('dialog', { name: 'Controllo: serve la tua approvazione' })
    const testo = richiesta.getByRole('textbox', { name: /^Testo da controllare/ })
    // Il fuoco va sul testo da controllare.
    await expect(testo).toBeFocused()
    await expect(testo).toHaveValue(RISPOSTA)
    return { richiesta, testo }
  }
  const registro = () => arnia.page.getByRole('region', { name: 'Registro' })

  test('approva', async () => {
    const { richiesta } = await prepara()
    await richiesta.getByRole('button', { name: 'Approva' }).click()
    await expect(annuncio(arnia.page)).toHaveText(FINE)
    await expect(registro().getByRole('listitem').filter({ hasText: /^Testo approvato\./ })).toContainText(RISPOSTA)
  })

  test('corregge e approva con Ctrl+Invio', async () => {
    const { testo } = await prepara()
    await testo.press('End')
    await testo.pressSequentially(' A presto, Marta.')
    await testo.press('ControlOrMeta+Enter')
    await expect(annuncio(arnia.page)).toHaveText(FINE)
    await expect(registro().getByRole('listitem').filter({ hasText: /^Testo approvato\./ })).toContainText('A presto, Marta.')
  })

  test('rifiuta con Esc', async () => {
    const { testo } = await prepara()
    await testo.press('Escape')
    await expect(annuncio(arnia.page)).toHaveText(FINE)
    await expect(registro().getByRole('listitem').filter({ hasText: /^Testo scartato\./ })).toContainText(RISPOSTA)
  })

  test("ferma l'esecuzione", async () => {
    const { richiesta } = await prepara()
    await richiesta.getByRole('button', { name: "Ferma l'esecuzione" }).click()
    await expect(annuncio(arnia.page)).toHaveText(/^Esecuzione (fermata|interrotta)/)
    await expect(richiesta).toBeHidden()
  })
})
