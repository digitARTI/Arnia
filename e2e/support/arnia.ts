// Avvio di Arnia per le prove end-to-end: l'app compilata in out/, una cartella dei dati
// temporanea (ARNIA_DATI), lingua italiana, e le finestre di sistema sostituite da percorsi fissi.
// Le conferme del processo principale (scritture, server, prima esecuzione di un progetto ricevuto) sono finestre
// di sistema che Playwright non vede: le risolve ARNIA_CONFERME, "si" se la prova non dice altro.
import { _electron as electron, expect, type ElectronApplication, type Page } from '@playwright/test'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { accelerator, COMMANDS, keysOf, menuOwnsKeys, type CommandId } from '../../src/shared/commands'
import { VARIABILE as CARTELLE_DEL_GIRO } from './pulizia'

export const ROOT = resolve(__dirname, '../..')

/** Ctrl su Windows e Linux, Cmd sul Mac: l'app accetta entrambi, ma sul Mac il menu usa Cmd. */
export const MOD = 'ControlOrMeta'

/** Il comando che sul Mac riceve il menu nativo per questi tasti (scritti come per page.keyboard), se c'è. */
function comandoDelMenu(tasti: string): CommandId | null {
  const voluti = tasti
    .split('+')
    .map((parte) => (parte === MOD || parte === 'Meta' ? 'Mod' : parte === 'Comma' ? ',' : parte === 'Period' ? '.' : parte))
    .join('+')
    .toLowerCase()
  const ids = Object.keys(COMMANDS) as CommandId[]
  return ids.find((id) => menuOwnsKeys(id) && keysOf(id, undefined, true)[0]?.toLowerCase() === voluti) ?? null
}

/**
 * Preme una scorciatoia come la preme una persona. Sul Mac le scorciatoie con Cmd dei comandi globali
 * le riceve il menu nativo (src/main/services.ts) e l'interfaccia le lascia a lui; i tasti finti di Playwright
 * arrivano solo alla pagina e il menu non li vede. Lì si sceglie la voce del menu con quella scorciatoia,
 * che è ciò che fa il tasto vero. Su Windows e Linux, e per tutti gli altri tasti, si preme davvero.
 */
export async function scorciatoia(arnia: Pick<Arnia, 'app' | 'page'>, tasti: string): Promise<void> {
  const id = process.platform === 'darwin' ? comandoDelMenu(tasti) : null
  if (!id) return arnia.page.keyboard.press(tasti)
  const voce = accelerator(id, undefined, true)
  const esito = await arnia.app.evaluate(({ Menu }, voce) => {
    const cerca = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
      for (const item of items) {
        if (item.accelerator === voce) return item
        const dentro = item.submenu ? cerca(item.submenu.items) : undefined
        if (dentro) return dentro
      }
      return undefined
    }
    const item = cerca(Menu.getApplicationMenu()?.items ?? [])
    if (!item) return 'assente'
    if (!item.enabled) return 'disattivata'
    item.click()
    return 'ok'
  }, voce)
  if (esito !== 'ok') throw new Error(`voce del menu per ${tasti} (${voce}): ${esito}`)
}

export type Arnia = { app: ElectronApplication; page: Page; dati: string }

/**
 * Una cartella nuova dentro la cartella del giro (support/pulizia.ts), che si cancella alla fine del giro
 * anche quando le prove falliscono. Fuori da Playwright (senza la variabile) sta in os.tmpdir().
 */
export function cartellaTemporanea(prefix = 'arnia-e2e-'): string {
  return mkdtempSync(join(process.env[CARTELLE_DEL_GIRO] ?? tmpdir(), prefix))
}

/**
 * `pagina: 'automatica'` lascia scegliere ad Arnia la pagina d'avvio (benvenuto, progetti, editor);
 * altrimenti si parte dall'editor con l'esempio, come le prove scritte prima delle pagine.
 */
export async function avviaArnia(
  options: { dati?: string; env?: Record<string, string>; pagina?: 'automatica'; impostazioni?: Record<string, unknown>; /** Riavvio: le impostazioni salvate restano. */ riavvio?: boolean } = {},
): Promise<Arnia> {
  const dati = options.dati ?? cartellaTemporanea()
  mkdirSync(dati, { recursive: true })
  // Le prove leggono i nomi accessibili in italiano, qualunque sia la lingua del sistema.
  if (!options.riavvio) writeFileSync(join(dati, 'settings.json'), JSON.stringify({ lang: 'it', ...options.impostazioni }))
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith('ARNIA_')) env[k] = v
  delete env.ELECTRON_RENDERER_URL
  const app = await electron.launch({
    cwd: ROOT,
    // Su Linux in CI la sandbox di Chromium non ha i permessi di cui ha bisogno.
    args: [...(process.platform === 'linux' && process.env.CI ? ['--no-sandbox'] : []), '.'],
    // La cartella dei progetti sta sempre nella cartella temporanea: le prove non toccano mai Documenti/Arnia.
    env: {
      ...env,
      ARNIA_DATI: dati,
      ARNIA_CONFERME: 'si',
      ARNIA_PROGETTI: join(dati, 'Progetti'),
      ...(options.pagina ? {} : { ARNIA_AVVIO: 'editor' }),
      ...options.env,
    },
  })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  if (!options.pagina) await expect(page.getByRole('tree')).toBeVisible()
  return { app, page, dati }
}

/** Sostituisce le finestre di sistema per aprire, salvare e scegliere cartelle. */
export async function finestreDiSistema(
  app: ElectronApplication,
  percorsi: { apri?: string; salva?: string; cartella?: string },
): Promise<void> {
  await app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = (async (...args: unknown[]) => {
      const options = args.at(-1) as { properties?: string[] }
      const path = options.properties?.includes('openDirectory') ? p.cartella : p.apri
      return path ? { canceled: false, filePaths: [path] } : { canceled: true, filePaths: [] }
    }) as typeof dialog.showOpenDialog
    dialog.showSaveDialog = (async () =>
      p.salva ? { canceled: false, filePath: p.salva } : { canceled: true, filePath: '' }) as unknown as typeof dialog.showSaveDialog
  }, percorsi)
}

/** Crea il servizio "Finto" che punta al finto modello e restituisce il suo identificativo. */
export async function aggiungiServizio(page: Page, baseUrl: string): Promise<string> {
  const result = await page.evaluate(
    (url) => (window as unknown as { arnia: { saveProfile: (i: unknown) => Promise<{ ok: boolean; profile?: { id: string } }> } }).arnia.saveProfile({ name: 'Finto', baseUrl: url }),
    baseUrl,
  )
  if (!result.ok || !result.profile) throw new Error(`servizio non creato: ${JSON.stringify(result)}`)
  return result.profile.id
}

/**
 * Copia un progetto in una cartella temporanea, facendolo puntare al finto servizio: `nome` è un esempio
 * (examples/<nome>.arnia.json) oppure il percorso assoluto di un file (su Windows con le barre rovesciate).
 */
export function progettoDiProva(nome: string, servizio: string, cartella = cartellaTemporanea()): string {
  const sorgente = isAbsolute(nome) ? nome : join(ROOT, 'examples', `${nome}.arnia.json`)
  const project = JSON.parse(readFileSync(sorgente, 'utf8')) as { modules: { config: Record<string, unknown> }[] }
  for (const m of project.modules) {
    if ('profile' in m.config) {
      m.config.profile = servizio
      m.config.model = 'finto'
    }
  }
  const path = join(cartella, `${basename(nome).replace(/\.arnia\.json$/, '')}.arnia.json`)
  writeFileSync(path, JSON.stringify(project, null, 2))
  return path
}

/**
 * Fa risultare un file di progetto "di questo computer", come se Arnia lo avesse salvato qui:
 * aperto, non mostra da solo il riepilogo e alla prima esecuzione non chiede conferma. Va fatto prima di avviare Arnia.
 */
export function diQuestoComputer(dati: string, path: string): void {
  mkdirSync(dati, { recursive: true })
  const hash = createHash('sha256').update(readFileSync(path)).digest('hex')
  writeFileSync(join(dati, 'origini.json'), JSON.stringify({ [path]: hash }))
}

/** L'ultimo annuncio dell'app (le regioni role=status). */
export const annuncio = (page: Page) => page.getByRole('status').last()

/** Il nome della zona (regione con titolo) in cui si trova il fuoco. */
export const zonaAttiva = (page: Page) =>
  page.evaluate(() => {
    const zone = document.activeElement?.closest('section, [role=region]')
    return zone?.querySelector('h2')?.textContent ?? null
  })

/**
 * Apre un progetto con Ctrl+O (Cmd+O sul Mac), con la finestra di sistema sostituita.
 * Un progetto ricevuto (ogni copia fatta da progettoDiProva) apre da solo il riepilogo "Che cosa può fare":
 * si controlla che ci sia, con il focus dentro, e lo si chiude con Esc.
 */
export async function apriProgetto(arnia: Arnia, path: string, { ricevuto = true } = {}): Promise<void> {
  await finestreDiSistema(arnia.app, { apri: path })
  await scorciatoia(arnia, `${MOD}+O`)
  await expect(annuncio(arnia.page)).toContainText('aperto')
  if (!ricevuto) return
  const riepilogo = arnia.page.getByRole('dialog', { name: /^Che cosa può fare / })
  await expect(riepilogo).toContainText('Questo progetto non è stato creato su questo computer.')
  await expect(riepilogo.getByRole('document')).toBeFocused()
  await arnia.page.keyboard.press('Escape')
  await expect(riepilogo).toBeHidden()
}

/**
 * Termina l'app di colpo, come un arresto improvviso: il processo principale e tutti i suoi figli.
 * Su Windows Playwright avvia Electron attraverso cmd.exe, e app.process() è quel cmd.exe: ucciderlo lascia vivo
 * Arnia (principale, motore, finestre), che continua a tenere aperti i canali di Playwright e il blocco
 * dell'istanza singola. Lì si termina l'albero intero con taskkill, come fa Playwright stesso.
 */
export function terminaArnia(app: ElectronApplication): void {
  const child = app.process()
  if (process.platform === 'win32' && child.pid) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
  else child.kill('SIGKILL')
}

/** Chiude l'app; se un avviso di sistema la trattiene, la termina dopo qualche secondo. */
export async function chiudiArnia(arnia: Arnia): Promise<void> {
  const closed = arnia.app.close().then(() => true)
  const late = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5000))
  if (!(await Promise.race([closed, late]))) {
    terminaArnia(arnia.app)
    await closed.catch(() => {})
  }
}

/** Avvia l'esecuzione con F5 e risponde alla domanda della Domanda. */
export async function esegui(page: Page, risposta: string): Promise<void> {
  await page.keyboard.press('F5')
  const domanda = page.getByRole('dialog')
  await expect(domanda.getByRole('textbox')).toBeFocused()
  await page.keyboard.type(risposta)
  await page.keyboard.press('Enter')
}

export const FINE = /^Esecuzione (terminata|interrotta|fermata)/

/** Aspetta che le animazioni e le transizioni in corso nella pagina finiscano (quelle infinite non ci sono). */
export async function finiteLeAnimazioni(page: Page): Promise<void> {
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))))
}
