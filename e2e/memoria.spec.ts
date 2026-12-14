// La prova completa della Memoria: un progetto nella cartella dei progetti, Domanda → Ricordi → Modello (le istruzioni
// dai Ricordi) → Risposta. Nessun Salva nella memoria scrive nel quaderno dei Ricordi: alla fine di ogni esecuzione
// riuscita Arnia vi salva da sé la richiesta e la risposta. Il modello è finto e ripete ciò che riceve.
//
// La prima esecuzione non trova ricordi e salva in automatico; la seconda richiama quel ricordo (il modello finto lo
// riceve) e il Registro dice quanti ricordi sono entrati. Le esecuzioni dall'editor sono prove: la sezione Memoria
// segna i due ricordi «prova», e «Cancella i ricordi delle prove» li toglie.
//
// Il modello di embedding è quello vero (build/modelli, come per i Documenti): il Registro non dice «solo per parole».
import { expect, test } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { aggiungiServizio, annuncio, apriProgetto, avviaArnia, chiudiArnia, esegui, FINE, type Arnia } from './support/arnia'
import { avviaFintoModello, type FintoModello } from './support/finto-modello'

const ID = 'prova-memoria'

/** Domanda → Ricordi (quaderno «principale») → Modello (istruzioni) ← Domanda (richiesta); Modello → Risposta. */
function progetto(servizio: string) {
  return {
    format: 'arnia.project',
    version: 2,
    id: ID,
    name: 'Si ricorda di te',
    description: 'Risponde ricordando le conversazioni di prima.',
    modules: [
      { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Che cosa vuoi dirmi?' } },
      { id: 'ricordi', type: 'memoryRecall', name: 'Ricordi', config: {} },
      { id: 'modello', type: 'model', name: 'Modello', config: { profile: servizio, model: 'finto', temperature: 0 } },
      { id: 'risposta', type: 'output', name: 'Risposta', config: { format: 'plain' } },
    ],
    connections: [
      { from: { module: 'domanda', port: 'text' }, to: { module: 'ricordi', port: 'query' } },
      { from: { module: 'domanda', port: 'text' }, to: { module: 'modello', port: 'prompt' } },
      { from: { module: 'ricordi', port: 'text' }, to: { module: 'modello', port: 'instructions' } },
      { from: { module: 'modello', port: 'text' }, to: { module: 'risposta', port: 'text' } },
    ],
    permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
  }
}

let modello: FintoModello
let arnia: Arnia
test.beforeEach(async () => {
  modello = await avviaFintoModello({ eco: true })
  arnia = await avviaArnia()
})
test.afterEach(async () => {
  await chiudiArnia(arnia)
  await modello.chiudi()
})

test('salva da sé, richiama il ricordo nell’esecuzione dopo e cancella i ricordi delle prove', async () => {
  // La prima ricerca per significato carica il modello e5: su Windows ci vuole di più.
  test.setTimeout(240_000)
  const { page } = arnia
  const servizio = await aggiungiServizio(page, modello.baseUrl)
  // La Memoria vale per i progetti salvati nella cartella dei progetti (ARNIA_PROGETTI).
  const progetti = join(arnia.dati, 'Progetti')
  mkdirSync(progetti, { recursive: true })
  const file = join(progetti, `${ID}.arnia.json`)
  writeFileSync(file, JSON.stringify(progetto(servizio), null, 2))
  await apriProgetto(arnia, file)

  const sezione = page.getByRole('region', { name: 'Memoria' })
  const quaderni = sezione.getByRole('listbox', { name: /^Quaderni/ })
  // Il quaderno nominato dai Ricordi c'è già, ancora vuoto.
  await expect(quaderni.getByRole('option')).toHaveText(['principale, usato dai moduli, ancora vuoto'])
  const registro = page.getByRole('region', { name: 'Registro' })

  // Prima esecuzione: nessun ricordo; alla fine si salva in automatico.
  await esegui(page, 'Mi chiamo Anna e il mio colore preferito è il verde smeraldo.')
  await expect(annuncio(page)).toHaveText(FINE, { timeout: 60_000 })
  await expect(annuncio(page)).toContainText('terminata')
  await expect(registro).toContainText('Nessun ricordo dal quaderno principale.')
  await expect(registro).not.toContainText('solo per parole')
  // Alla fine dell'esecuzione la sezione si rilegge: il ricordo salvato è lì, segnato «prova».
  await expect(quaderni.getByRole('option')).toHaveText(['principale, 1 ricordo, 1 di prova'])
  const ricordi = sezione.getByRole('list', { name: /^Ricordi di principale/ })
  await expect(ricordi.getByRole('listitem')).toHaveCount(1)
  await expect(ricordi.getByRole('listitem').first()).toContainText('esecuzione dall’editor, prova: Richiesta:')

  // Seconda esecuzione: il ricordo della prima entra nelle istruzioni del modello.
  await esegui(page, 'Qual è il mio colore preferito?')
  await expect(annuncio(page)).toHaveText(FINE, { timeout: 120_000 })
  await expect(annuncio(page)).toContainText('terminata')
  expect(modello.richieste).toHaveLength(2)
  const prima = JSON.stringify(modello.richieste[0].messages)
  expect(prima).not.toContain('<memory')
  const seconda = JSON.stringify(modello.richieste[1].messages)
  expect(seconda).toContain('<memory')
  expect(seconda).toContain('verde smeraldo')
  await expect(registro).toContainText('1 ricordo dal quaderno principale.')
  // La ricerca per significato c'era (sqlite-vec con il modello vero): nessuna nota sul ripiego.
  await expect(registro).not.toContainText('solo per parole')

  // Due esecuzioni dall'editor, due ricordi di prova.
  await expect(quaderni.getByRole('option')).toHaveText(['principale, 2 ricordi, 2 di prova'])
  await expect(ricordi.getByRole('listitem')).toHaveCount(2)
  await sezione.getByRole('button', { name: 'Cancella i ricordi delle prove' }).click()
  const conferma = page.getByRole('dialog', { name: 'Cancellare i ricordi delle prove di principale?' })
  await expect(conferma).toContainText('Si cancellano per sempre 2 ricordi di prova.')
  await conferma.getByRole('button', { name: 'Cancella i ricordi delle prove' }).click()
  await expect(conferma).toBeHidden()
  await expect(page.locator('[data-memory-live]')).toContainText('2 ricordi di prova cancellati da principale.')
  await expect(sezione).toContainText('Nessun ricordo in questo quaderno.')
  await expect(ricordi.getByRole('listitem')).toHaveCount(0)
})
