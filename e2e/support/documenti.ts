// Il percorso della prova completa dei Documenti (e2e/documenti.spec.ts), condiviso con la prova sul pacchetto
// (e2e/pacchetto.spec.ts): il progetto Domanda → Conoscenza → Modello → Risposta, l'archivio di prova
// (tests/fixtures/documenti/archivio) collegato come cartella, la lettura completa e le due domande.
import { expect } from '@playwright/test'
import { cpSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { annuncio, apriProgetto, cartellaTemporanea, esegui, FINE, finestreDiSistema, ROOT, type Arnia } from './arnia'
import type { FintoModello } from './finto-modello'

export const ARCHIVIO = join(ROOT, 'tests', 'fixtures', 'documenti', 'archivio')
/** Quanti documenti ha l'archivio di prova. */
export const DOCUMENTI = 21
export const ID = 'domande-documenti'

/** Domanda → Conoscenza (documenti del progetto) → Modello (istruzioni) ← Domanda (richiesta); Modello → Risposta. */
export function progetto(servizio: string) {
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

/** Una copia dell'archivio di prova, come una cartella vera della persona. */
export function copiaArchivio(): string {
  const cartella = join(cartellaTemporanea('arnia-e2e-archivio-'), 'Archivio di casa')
  cpSync(ARCHIVIO, cartella, { recursive: true })
  return cartella
}

/**
 * Apre il progetto `file` (nella cartella dei progetti), collega `cartella`, aspetta la lettura completa e fa le due
 * domande al modello finto con `eco`. `ricevuto`: se il progetto viene da un altro computer (apriProgetto).
 */
export async function percorsoDocumenti(arnia: Arnia, modello: FintoModello, file: string, cartella: string, { ricevuto = true } = {}): Promise<void> {
  const { app, page, dati } = arnia
  await apriProgetto(arnia, file, { ricevuto })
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
  // Un solo archivio: quello del progetto aperto. Il suo id è ID, o uno nuovo se il progetto è stato importato dalla
  // pagina Progetti (lì Ctrl+O ne fa una copia: così succede nell'app installata, che parte da quella pagina).
  const archivi = readdirSync(join(dati, 'documenti')).filter((id) => existsSync(join(dati, 'documenti', id, 'archivio.sqlite')))
  expect(archivi).toHaveLength(1)
  const archivio = new DatabaseSync(join(dati, 'documenti', archivi[0], 'archivio.sqlite'), { readOnly: true })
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
}
