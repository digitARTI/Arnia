// La prova completa dei Documenti: un progetto nella cartella dei progetti collega l'archivio di prova
// (tests/fixtures/documenti/archivio: testo, PDF, Word e una scansione), aspetta che Arnia lo abbia letto tutto, poi
// esegue Domanda → Conoscenza (i documenti del progetto) → Modello → Risposta. Il modello è finto e ripete ciò che
// riceve: nella risposta c'è quindi il brano che la Conoscenza gli ha passato.
//
// Il modello di embedding invece è quello vero (build/modelli, scripts/modello-e5.mjs), e l'OCR quello del sistema:
// «quando finisce l'affitto?» non ha parole in comune con il contratto, che parla di «scadenza della locazione», e lo
// trova solo la ricerca per significato; il verbale di consegna delle chiavi è una scansione senza testo, e lo legge
// solo l'OCR.
import { test } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { aggiungiServizio, avviaArnia, chiudiArnia, type Arnia } from './support/arnia'
import { copiaArchivio, ID, percorsoDocumenti, progetto } from './support/documenti'
import { avviaFintoModello, type FintoModello } from './support/finto-modello'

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
  const servizio = await aggiungiServizio(arnia.page, modello.baseUrl)
  // I Documenti valgono per i progetti salvati nella cartella dei progetti (ARNIA_PROGETTI).
  const progetti = join(arnia.dati, 'Progetti')
  mkdirSync(progetti, { recursive: true })
  const file = join(progetti, `${ID}.arnia.json`)
  writeFileSync(file, JSON.stringify(progetto(servizio), null, 2))
  await percorsoDocumenti(arnia, modello, file, copiaArchivio())
})
