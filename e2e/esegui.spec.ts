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
  diQuestoComputer,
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
  const prepara = async (arnia: Arnia, path: string, ricevuto = true) => {
    const { app, page } = arnia
    await apriProgetto(arnia, path, { ricevuto })
    const cartella = cartellaTemporanea()
    await finestreDiSistema(app, { cartella })
    await page.getByRole('treeitem', { name: /^Agente\./ }).focus()
    const proprieta = page.getByRole('form', { name: 'Proprietà di Agente' })
    // La cartella sta nella scheda di ciò che l'Agente può usare.
    await proprieta.getByRole('tab', { name: 'Cosa può usare' }).click()
    await proprieta.getByRole('button', { name: /^Scegli la cartella/ }).click()
    await expect(proprieta.getByRole('textbox', { name: /^Cartella di lavoro/ })).toHaveValue(cartella)
    return cartella
  }

  test('scrive dopo la conferma nella finestra di sistema, senza chiedere una seconda volta', async () => {
    // ARNIA_CONFERME=si: il processo principale consente la prima esecuzione e la scrittura.
    const { page } = arnia
    const cartella = await prepara(arnia, progettoDiProva('agente-documenti', servizio))
    await esegui(page, 'Scrivi una nota sulle api.')
    await expect(annuncio(page)).toHaveText(FINE)
    await expect(annuncio(page)).toContainText('terminata')
    expect(readFileSync(join(cartella, FILE_SCRITTO.path), 'utf8')).toBe(FILE_SCRITTO.content)
    await expect(page.getByRole('region', { name: 'Registro' })).toContainText(`Agente: file ${FILE_SCRITTO.path} scritto.`)
  })

  test('non scrive nulla se rifiuti, e il modello lo viene a sapere', async () => {
    // Un progetto già di questo computer, così la prima esecuzione non chiede conferma; le altre conferme dicono no.
    // Il servizio finto si aggiunge con l'app avviata; poi, ad app chiusa, il file diventa "di questo computer".
    await chiudiArnia(arnia)
    const dati = cartellaTemporanea()
    arnia = await avviaArnia({ dati, env: { ARNIA_CONFERME: 'no' } })
    servizio = await aggiungiServizio(arnia.page, modello.baseUrl)
    const file = progettoDiProva('agente-documenti', servizio)
    await chiudiArnia(arnia)
    diQuestoComputer(dati, file)
    arnia = await avviaArnia({ dati, env: { ARNIA_CONFERME: 'no' } })
    const { page } = arnia
    const cartella = await prepara(arnia, file, false)
    await esegui(page, 'Scrivi una nota sulle api.')
    await expect(annuncio(page)).toHaveText(FINE)
    expect(existsSync(join(cartella, FILE_SCRITTO.path))).toBe(false)
    await expect(page.getByRole('region', { name: 'Registro' })).toContainText('Agente: scrittura rifiutata.')
    // Il rifiuto torna al modello come risultato dello strumento.
    expect(modello.richieste.length).toBeGreaterThanOrEqual(2)
    expect(JSON.stringify(modello.richieste.at(-1)!.messages)).toContain('The user refused to let you write this file')
  })

  test('un progetto ricevuto non confermato non parte', async () => {
    await chiudiArnia(arnia)
    arnia = await avviaArnia({ env: { ARNIA_CONFERME: 'no' } })
    servizio = await aggiungiServizio(arnia.page, modello.baseUrl)
    const { page } = arnia
    await apriProgetto(arnia, progettoDiProva('assistente', servizio))
    await page.keyboard.press('F5')
    await expect(annuncio(page)).toHaveText('Esecuzione annullata: il progetto non è stato confermato.')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(modello.richieste).toHaveLength(0)
  })
})

test.describe('approvazione umana', () => {
  const prepara = async () => {
    await apriProgetto(arnia, progettoDiProva(join(ROOT, 'e2e/progetti/bozza.arnia.json'), servizio))
    await esegui(arnia.page, 'Scrivi a Marta che arrivo domani.')
    // Il titolo è la domanda del modulo; da quale modulo arriva lo dice la descrizione.
    const richiesta = arnia.page.getByRole('dialog', { name: 'Va bene questo testo?' })
    await expect(richiesta).toHaveAccessibleDescription(/^Da Controllo, Approvazione umana\./)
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
