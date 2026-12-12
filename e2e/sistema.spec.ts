// Arnia nel sistema (docs/tappa-3.md, sezione 6): viva a finestra chiusa con automazioni attive, il menu dell'icona,
// l'istanza singola, la partenza all'accesso senza finestra e l'uscita con un'esecuzione in corso.
// L'icona vera, le notifiche viste a schermo e l'avvio all'accesso registrato nel sistema non si provano qui:
// vanno nel copione manuale (docs/tappa-3-Y.md). Finché il pacchetto R non dà automazioni vere,
// ARNIA_AUTOMAZIONI_ATTIVE (solo in sviluppo) finge quante sono attive.
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { aggiungiServizio, apriProgetto, avviaArnia, cartellaTemporanea, chiudiArnia, progettoDiProva, ROOT, type Arnia } from './support/arnia'
import { avviaFintoModello } from './support/finto-modello'

const electronPath = createRequire(__filename)('electron') as unknown as string

type Voce = { id?: string; label?: string; enabled?: boolean; type?: string }

/** Le voci del menu dell'icona, come le legge uno screen reader: etichetta e se è disattivata. */
const menuIcona = (app: ElectronApplication) =>
  app.evaluate(() => {
    const sistema = (globalThis as unknown as { arniaSistema: { tray: { items(): Voce[] } } }).arniaSistema
    return sistema.tray.items().map((i) => (i.type === 'separator' ? '—' : `${i.label}${i.enabled === false ? ' (disattivata)' : ''}`))
  })

/** Sceglie una voce del menu dell'icona, come col clic o con Invio. */
const scegli = (app: ElectronApplication, id: string) =>
  app.evaluate((_electron, id) => {
    const sistema = (globalThis as unknown as { arniaSistema: { tray: { items(): (Voce & { click?: () => void })[] } } }).arniaSistema
    sistema.tray.items().find((i) => i.id === id)!.click!()
  }, id)

const suggerimento = (app: ElectronApplication) =>
  app.evaluate(() => {
    // Prima di app.whenReady l'aggancio non c'è ancora.
    const sistema = (globalThis as unknown as { arniaSistema?: { tray: { state(): unknown } } }).arniaSistema
    return sistema?.tray.state() ?? null
  })

const finestre = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)

/** Ciò che l'app scrive nel registro: lì finiscono le notifiche in sviluppo. */
function registro(app: ElectronApplication): string[] {
  const righe: string[] = []
  app.process().stdout?.on('data', (chunk: Buffer) => righe.push(...chunk.toString().split('\n')))
  return righe
}

/** L'ambiente per un Arnia avviato a mano, come fa avviaArnia. */
function ambiente(dati: string, extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith('ARNIA_')) env[k] = v
  delete env.ELECTRON_RENDERER_URL
  delete env.ELECTRON_RUN_AS_NODE
  // Come in avviaArnia: si parte dall'editor, e la cartella dei progetti è quella temporanea.
  return { ...env, ARNIA_DATI: dati, ARNIA_NOTIFICHE: 'registro', ARNIA_AVVIO: 'editor', ARNIA_PROGETTI: join(dati, 'Progetti'), ...extra }
}

/** Avvia Arnia come processo, e dice con che codice e dopo quanto termina (null se non termina entro `entro`). */
function avviaProcesso(args: string[], env: Record<string, string>, entro = 20_000): Promise<{ code: number | null; ms: number }> {
  const t0 = Date.now()
  const child = spawn(electronPath, ['.', ...args], { cwd: ROOT, env, stdio: 'ignore' })
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      resolve({ code: null, ms: Date.now() - t0 })
    }, entro)
    child.on('exit', (code) => {
      clearTimeout(timer)
      resolve({ code, ms: Date.now() - t0 })
    })
  })
}

test.describe('a finestra chiusa', () => {
  let arnia: Arnia
  test.afterEach(async () => {
    if (arnia) await chiudiArnia(arnia)
  })

  test('con automazioni attive Arnia resta viva, lo dice una volta, e il menu dell’icona riapre la finestra', async () => {
    arnia = await avviaArnia({ env: { ARNIA_AUTOMAZIONI_ATTIVE: '2', ARNIA_NOTIFICHE: 'registro' } })
    const { app, page } = arnia
    const righe = registro(app)

    await expect.poll(() => suggerimento(app)).toMatchObject({ active: 2, pending: 0 })
    expect(await menuIcona(app)).toEqual([
      'Apri Arnia',
      'Pannello automazioni',
      'Approvazioni in attesa (0) (disattivata)',
      'Metti in pausa le automazioni',
      'Ferma tutto',
      '—',
      'Esci',
    ])

    await page.close()
    await expect.poll(() => finestre(app)).toBe(0)
    // L'app è ancora viva e risponde.
    expect(await app.evaluate(({ app }) => app.isReady())).toBe(true)
    await expect.poll(() => righe.filter((r) => r.includes('[prova] notifica: Arnia continua a lavorare')).length).toBe(1)

    // "Apri Arnia" dal menu dell'icona.
    const nuova = app.waitForEvent('window')
    await scegli(app, 'open')
    const riaperta = await nuova
    await riaperta.waitForLoadState('domcontentloaded')
    await expect(riaperta.getByRole('tree')).toBeVisible()

    // La seconda volta la notifica non torna.
    await riaperta.close()
    await expect.poll(() => finestre(app)).toBe(0)
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(righe.filter((r) => r.includes('Arnia continua a lavorare'))).toHaveLength(1)

    // La pausa dal menu: la voce diventa "Riprendi".
    await scegli(app, 'pause')
    expect(await menuIcona(app)).toContain('Riprendi le automazioni')
  })

  test('senza automazioni attive, chiudere la finestra chiude Arnia come prima', async () => {
    arnia = await avviaArnia()
    const chiusa = arnia.app.waitForEvent('close')
    await arnia.page.close()
    await chiusa
  })

  test('con “continua a lavorare” spento, chiudere la finestra chiude Arnia anche con automazioni attive', async () => {
    const dati = cartellaTemporanea()
    arnia = await avviaArnia({ dati, env: { ARNIA_AUTOMAZIONI_ATTIVE: '1', ARNIA_NOTIFICHE: 'registro' } })
    await arnia.page.evaluate(() => (window as unknown as { arnia: { setSettings(p: unknown): Promise<unknown> } }).arnia.setSettings({ keepRunningWhenClosed: false }))
    const chiusa = arnia.app.waitForEvent('close')
    await arnia.page.close()
    await chiusa
  })
})

test.describe('istanza singola', () => {
  let arnia: Arnia
  test.afterEach(async () => {
    if (arnia) await chiudiArnia(arnia)
  })

  test('una seconda apertura termina subito e porta in primo piano la finestra che c’è', async () => {
    arnia = await avviaArnia()
    const { app, dati } = arnia
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize())
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized())).toBe(true)

    const seconda = await avviaProcesso([], ambiente(dati))
    expect(seconda.code).toBe(0)
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized())).toBe(false)
    expect(await finestre(app)).toBe(1)
  })
})

test.describe('partenza all’accesso (--background)', () => {
  test('senza automazioni attive Arnia controlla l’archivio e termina da sola', async () => {
    const dati = cartellaTemporanea()
    writeFileSync(join(dati, 'settings.json'), JSON.stringify({ lang: 'it' }))
    const esito = await avviaProcesso(['--background'], ambiente(dati))
    expect(esito.code).toBe(0)
    // Il motore ha aperto (e controllato) l'archivio prima che Arnia uscisse.
    expect(existsSync(join(dati, 'archivio.db'))).toBe(true)
  })

  test('con automazioni attive resta, senza finestra, con l’icona; “Apri Arnia” apre la finestra', async () => {
    const dati = cartellaTemporanea()
    writeFileSync(join(dati, 'settings.json'), JSON.stringify({ lang: 'it' }))
    const app = await electron.launch({ cwd: ROOT, args: ['.', '--background'], env: ambiente(dati, { ARNIA_AUTOMAZIONI_ATTIVE: '1' }) })
    try {
      await expect.poll(() => suggerimento(app)).toMatchObject({ active: 1 })
      expect(await app.evaluate(() => (globalThis as unknown as { arniaSistema: { background: boolean } }).arniaSistema.background)).toBe(true)
      // Qualche secondo dopo, ancora nessuna finestra (sul Mac anche l'"activate" della partenza è ignorato).
      await new Promise((resolve) => setTimeout(resolve, 3500))
      expect(await finestre(app)).toBe(0)

      const nuova = app.waitForEvent('window')
      await scegli(app, 'open')
      const finestra = await nuova
      await finestra.waitForLoadState('domcontentloaded')
      await expect(finestra.getByRole('tree')).toBeVisible()
    } finally {
      await chiudiArnia({ app } as Arnia)
    }
  })
})

test.describe('uscita', () => {
  test('con un’esecuzione in corso chiede prima di uscire; “Annulla” lascia Arnia aperta', async () => {
    const modello = await avviaFintoModello()
    const arnia = await avviaArnia()
    const righe = registro(arnia.app)
    try {
      const servizio = await aggiungiServizio(arnia.page, modello.baseUrl)
      await apriProgetto(arnia, progettoDiProva('assistente', servizio))
      await arnia.page.keyboard.press('F5')
      await expect(arnia.page.getByRole('dialog').getByRole('textbox')).toBeFocused()

      // La finestra di sistema dell'uscita risponde "Annulla" (ARNIA_CONFERME si legge a ogni domanda).
      await arnia.app.evaluate(() => {
        process.env.ARNIA_CONFERME = 'no'
      })
      await arnia.app.evaluate(({ app }) => app.quit())
      await expect.poll(() => righe.some((r) => r.includes('[prova] conferma: C’è 1 esecuzione in corso. Fermarla ed uscire? no'))).toBe(true)
      expect(await finestre(arnia.app)).toBe(1)
      await expect(arnia.page.getByRole('dialog').getByRole('textbox')).toBeVisible()
    } finally {
      await chiudiArnia(arnia)
      await modello.chiudi()
    }
  })
})
