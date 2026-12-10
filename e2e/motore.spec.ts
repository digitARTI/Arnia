// Il motore delle esecuzioni è un processo a parte (docs/tappa-3.md, sezione 2): se si ferma, l'esecuzione
// in corso finisce con un errore detto alla persona, il principale lo riavvia e l'esecuzione dopo funziona.
// Gli eventi restano nell'archivio. E la finestra si chiude e si riapre senza registrare di nuovo i canali.
import { expect, test, type ElectronApplication } from '@playwright/test'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { aggiungiServizio, annuncio, apriProgetto, avviaArnia, chiudiArnia, esegui, progettoDiProva, type Arnia } from './support/arnia'
import { avviaFintoModello, RISPOSTA, type FintoModello } from './support/finto-modello'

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

/** Il pid del processo del motore, o null se non c'è. */
const motore = (app: ElectronApplication) =>
  app.evaluate(({ app }) => app.getAppMetrics().find((m) => m.type === 'Utility' && (m.serviceName === 'Arnia motore' || m.name === 'Arnia motore'))?.pid ?? null)

/** Le esecuzioni salvate nell'archivio del motore, con quanti eventi ciascuna. */
const archivio = (dati: string) => {
  const db = new DatabaseSync(join(dati, 'archivio.db'), { readOnly: true })
  try {
    return db.prepare('SELECT r.kind, r.status, (SELECT COUNT(*) FROM events e WHERE e.run_id = r.id) AS eventi FROM runs r ORDER BY r.started_at').all() as {
      kind: string
      status: string
      eventi: number
    }[]
  } finally {
    db.close()
  }
}

test('il motore si ferma durante un’esecuzione: errore detto, riavvio, e l’esecuzione dopo funziona', async () => {
  const { app, page, dati } = arnia
  await apriProgetto(arnia, progettoDiProva('assistente', servizio))
  const primo = await motore(app)
  expect(primo).not.toBeNull()

  // L'esecuzione aspetta la persona all'Ingresso: si ferma il motore.
  await page.keyboard.press('F5')
  await expect(page.getByRole('dialog').getByRole('textbox')).toBeFocused()
  await app.evaluate((_electron, pid) => process.kill(pid, 'SIGKILL'), primo!)
  await expect(page.locator('[data-channel="urgent"]')).toHaveText(/^Il motore delle esecuzioni si è fermato/)
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page.getByRole('region', { name: 'Registro' })).toContainText('Il motore delle esecuzioni si è fermato')

  // Il principale lo riavvia da solo, con un nuovo processo.
  await expect.poll(() => motore(app), { timeout: 15_000 }).not.toBeNull()
  expect(await motore(app)).not.toBe(primo)

  await esegui(page, 'Di che colore è il cielo sereno di giorno?')
  await expect(annuncio(page)).toHaveText(`Esecuzione terminata. Risposta: ${RISPOSTA}`)

  // Nell'archivio: l'esecuzione interrotta dall'arresto e quella riuscita, con i suoi eventi.
  const runs = archivio(dati)
  expect(runs.map((r) => `${r.kind} ${r.status}`)).toEqual(['manual interrupted', 'manual done'])
  expect(runs[1].eventi).toBeGreaterThan(3)
})

test('la finestra si chiude e si riapre senza errori, e le esecuzioni funzionano ancora', async () => {
  const { app, page } = arnia
  const errori: string[] = []
  app.process().stderr?.on('data', (chunk: Buffer) => errori.push(chunk.toString()))
  // Senza finestre l'app di solito si chiude: qui resta aperta, come farà con le automazioni attive.
  await app.evaluate(({ app }) => app.removeAllListeners('window-all-closed'))
  await page.close()
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0)

  const nuova = app.waitForEvent('window')
  await app.evaluate(({ app }) => app.emit('activate'))
  const riaperta = await nuova
  await riaperta.waitForLoadState('domcontentloaded')
  await expect(riaperta.getByRole('tree')).toBeVisible()
  arnia.page = riaperta

  await apriProgetto(arnia, progettoDiProva('assistente', servizio))
  await esegui(riaperta, 'Di che colore è il cielo sereno di giorno?')
  await expect(annuncio(riaperta)).toHaveText(`Esecuzione terminata. Risposta: ${RISPOSTA}`)
  expect(errori.join('')).not.toMatch(/second handler|already registered/i)
})
