// La prova completa dei Documenti: un progetto nella cartella dei progetti collega l'archivio di prova
// (tests/fixtures/documenti/archivio: testo, PDF, Word e una scansione), aspetta che Arnia lo abbia letto tutto, poi
// esegue Domanda → Conoscenza (i documenti del progetto) → Modello → Risposta. Il modello è finto e ripete ciò che
// riceve: nella risposta c'è quindi il brano che la Conoscenza gli ha passato.
//
// Il modello di embedding invece è quello vero (build/modelli, scripts/modello-e5.mjs), e l'OCR quello del sistema:
// «quando finisce l'affitto?» non ha parole in comune con il contratto, che parla di «scadenza della locazione», e lo
// trova solo la ricerca per significato; il verbale di consegna delle chiavi è una scansione senza testo, e lo legge
// solo l'OCR.
import { expect, test } from '@playwright/test'
import { cpSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { aggiungiServizio, annuncio, apriProgetto, avviaArnia, cartellaTemporanea, chiudiArnia, esegui, FINE, finestreDiSistema, ROOT, type Arnia } from './support/arnia'
import { avviaFintoModello, type FintoModello } from './support/finto-modello'

const ARCHIVIO = join(ROOT, 'tests', 'fixtures', 'documenti', 'archivio')
/** Quanti documenti ha l'archivio di prova. */
const DOCUMENTI = 21
const ID = 'domande-documenti'

/** Domanda → Conoscenza (documenti del progetto) → Modello (istruzioni) ← Domanda (richiesta); Modello → Risposta. */
function progetto(servizio: string) {
  return {
    format: 'arnia.project',
    version: 2,
    id: ID,
    name: 'Domande sui documenti',
    description: 'Risponde con i documenti del progetto.',
    modules: [
      { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Che cosa vuoi sapere dai documenti?' } },
      // Poco testo: passano solo i brani più vicini alla domanda, non tutto l'archivio.
      { id: 'conoscenza', type: 'knowledge', name: 'Conoscenza', config: { source: 'project', mode: 'search', maxChars: 700 } },
      { id: 'modello', type: 'model', name: 'Modello', config: { profile: servizio, model: 'finto', temperature: 0 } },
      { id: 'risposta', type: 'output', name: 'Risposta', config: { format: 'plain' } },
    ],
    connections: [
      { from: { module: 'domanda', port: 'text' }, to: { module: 'conoscenza', port: 'query' } },
      { from: { module: 'domanda', port: 'text' }, to: { module: 'modello', port: 'prompt' } },
      { from: { module: 'conoscenza', port: 'text' }, to: { module: 'modello', port: 'instructions' } },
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

test('collega una cartella, la legge tutta e risponde con il brano giusto, anche da una scansione', async () => {
  // La prima lettura carica il modello e5 e l'OCR del sistema: su Windows ci vuole di più.
  test.setTimeout(300_000)
  const { app, page, dati } = arnia
  const servizio = await aggiungiServizio(page, modello.baseUrl)
  // I Documenti valgono per i progetti salvati nella cartella dei progetti (ARNIA_PROGETTI).
  const progetti = join(dati, 'Progetti')
  mkdirSync(progetti, { recursive: true })
  const file = join(progetti, `${ID}.arnia.json`)
  writeFileSync(file, JSON.stringify(progetto(servizio), null, 2))
  // Una copia dell'archivio, come una cartella vera della persona.
  const cartella = join(cartellaTemporanea('arnia-e2e-archivio-'), 'Archivio di casa')
  cpSync(ARCHIVIO, cartella, { recursive: true })

  await apriProgetto(arnia, file)
  const sezione = page.getByRole('region', { name: 'Documenti' })
  await expect(sezione).toContainText('Nessun documento')

  await finestreDiSistema(app, { cartella })
  await sezione.getByRole('button', { name: 'Collega cartella' }).click()
  await expect(sezione.getByRole('button', { name: `Togli la cartella ${cartella}` })).toBeVisible()

  // Tutti letti, nessuno saltato: la sezione lo scrive e lo annuncia una volta, alla fine.
  const riepilogo = sezione.locator('.documents-summary')
  await expect(riepilogo).toHaveText(`${DOCUMENTI} documenti pronti`, { timeout: 240_000 })
  await expect(page.locator('[data-documents-live]')).toHaveText(`Documenti pronti: ${DOCUMENTI}, non letti: 0`)
  // Si cerca per significato con sqlite-vec: nessuna nota sul ripiego in memoria o sulla ricerca solo per parole.
  await expect(sezione).not.toContainText('ricerca per significato')

  // La scansione è stata letta con l'OCR: l'archivio ne segna la pagina.
  const archivio = new DatabaseSync(join(dati, 'documenti', ID, 'archivio.sqlite'), { readOnly: true })
  try {
    const scansione = archivio.prepare("SELECT state, ocr_pages FROM documents WHERE rel = 'verbale-consegna-chiavi.pdf'").get()
    expect(scansione).toEqual({ state: 'ready', ocr_pages: '[1]' })
  } finally {
    archivio.close()
  }

  // Per significato: la domanda non ha parole in comune con il contratto.
  await esegui(page, "quando finisce l'affitto?")
  await expect(annuncio(page)).toHaveText(FINE, { timeout: 60_000 })
  await expect(annuncio(page)).toContainText('terminata')
  const registro = page.getByRole('region', { name: 'Registro' })
  await expect(registro).toContainText('La scadenza della locazione è fissata al 31 marzo 2027')
  expect(modello.richieste).toHaveLength(1)
  const istruzioni = JSON.stringify(modello.richieste[0].messages)
  expect(istruzioni).toContain('scadenza della locazione')
  expect(istruzioni).toContain('contratto-locazione.docx')

  // Dalla scansione: il testo c'è solo grazie all'OCR.
  await esegui(page, 'A chi sono state consegnate le chiavi?')
  await expect(annuncio(page)).toHaveText(FINE, { timeout: 60_000 })
  await expect(annuncio(page)).toContainText('terminata')
  expect(modello.richieste).toHaveLength(2)
  const dallaScansione = JSON.stringify(modello.richieste[1].messages)
  expect(dallaScansione).toContain('verbale-consegna-chiavi.pdf')
  expect(dallaScansione).toContain('Mario Rossi')
})
