// Il percorso intero di un'automazione a orario nell'app vera (docs/tappa-3-collegamenti.md): attivata con la
// finestra di sistema (ARNIA_CONFERME=si), parte da sola a finestra chiusa, l'esecuzione va in archivio, la
// conferma della scrittura va in coda (con la notifica col nome e il numero nel menu dell'icona), la persona la
// sceglie, il motore ripete la richiesta e l'esecuzione finisce.
// Il pannello delle automazioni è del pacchetto U: finché non c'è, la prova usa i gestori del principale
// dall'aggancio di sviluppo `arniaAutomazioni` (solo fuori dal pacchetto), cioè gli stessi che il preload esporrà.
import { expect, test, type ElectronApplication } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { aggiungiServizio, avviaArnia, cartellaTemporanea, chiudiArnia, type Arnia } from './support/arnia'
import { avviaFintoModello, FILE_SCRITTO, type FintoModello } from './support/finto-modello'

type Gestori = Record<string, (arg?: unknown) => Promise<unknown> | unknown>
type Aggancio = { automations: Gestori; tools: Gestori; engine: { send(type: string, body: Record<string, unknown>): void }; state(): { active: number; running: number } }

/** Chiama un gestore del principale dall'aggancio di sviluppo. */
const gestore = (app: ElectronApplication, gruppo: 'automations' | 'tools', nome: string, arg?: unknown) =>
  app.evaluate(
    async (_electron, { gruppo, nome, arg }) => {
      const aggancio = (globalThis as unknown as { arniaAutomazioni: Aggancio }).arniaAutomazioni
      return aggancio[gruppo][nome](arg)
    },
    { gruppo, nome, arg },
  )

/** Porta l'orologio spostabile del motore (ARNIA_OROLOGIO=manuale) fino a quell'ora: niente attese vere. */
const portaOrologio = (app: ElectronApplication, to: number) =>
  app.evaluate((_electron, to) => (globalThis as unknown as { arniaAutomazioni: Aggancio }).arniaAutomazioni.engine.send('dev.clock', { to }), to)

const voceApprovazioni = (app: ElectronApplication) =>
  app.evaluate(() => {
    const sistema = (globalThis as unknown as { arniaSistema: { tray: { items(): { id?: string; label?: string }[] } } }).arniaSistema
    return sistema.tray.items().find((i) => i.id === 'pending')?.label ?? ''
  })

function registro(app: ElectronApplication): string[] {
  const righe: string[] = []
  app.process().stdout?.on('data', (chunk: Buffer) => righe.push(...chunk.toString().split('\n')))
  return righe
}

/** Domanda → Agente che scrive un file chiedendo ogni volta → Risposta, sul finto servizio. */
function progetto(servizio: string, cartella: string) {
  return {
    format: 'arnia.project',
    version: 1,
    id: 'riepilogo-e2e',
    name: 'Riepilogo',
    description: '',
    modules: [
      { id: 'domanda', type: 'input', name: 'Domanda', config: { question: 'Quando?' } },
      {
        id: 'agente',
        type: 'agent',
        name: 'Agente',
        config: { profile: servizio, model: 'finto', readFiles: false, writeFiles: true, folder: cartella, web: false, confirmWrites: 'ask', maxTurns: 4 },
      },
      { id: 'risposta', type: 'output', name: 'Risposta', config: { format: 'plain' } },
    ],
    connections: [
      { from: { module: 'domanda', port: 'text' }, to: { module: 'agente', port: 'prompt' } },
      { from: { module: 'agente', port: 'text' }, to: { module: 'risposta', port: 'text' } },
    ],
    permissions: { folders: [cartella], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
  }
}

test.describe('un’automazione a orario, da sola', () => {
  let arnia: Arnia
  let modello: FintoModello
  test.afterEach(async () => {
    if (arnia) await chiudiArnia(arnia)
    await modello?.chiudi()
  })

  test('parte a finestra chiusa, chiede in coda, la persona consente, finisce in archivio', async () => {
    test.setTimeout(90_000)
    modello = await avviaFintoModello()
    const cartella = cartellaTemporanea('arnia-e2e-lavoro-')
    // L'orologio del motore si sposta solo quando lo dice la prova: l'orario è lontano un'ora e non arriva da solo.
    arnia = await avviaArnia({ env: { ARNIA_NOTIFICHE: 'registro', ARNIA_CARTELLA: cartella, ARNIA_OROLOGIO: 'manuale' } })
    const { app, page } = arnia
    const righe = registro(app)
    const servizio = await aggiungiServizio(page, modello.baseUrl)
    const p = progetto(servizio, cartella)

    // La cartella si autorizza per il progetto come nell'editor (ARNIA_CARTELLA al posto della finestra di sistema).
    expect(await gestore(app, 'tools', 'folder:choose', p.id)).toBe(cartella)
    // Attivare: finestra di sistema (ARNIA_CONFERME=si), impronta della copia congelata, motore.
    const prima = Date.now() + 3_600_000
    const attivata = (await gestore(app, 'automations', 'automation:activate', {
      id: 'mattino',
      name: 'Riepilogo del mattino',
      trigger: { kind: 'schedule', repeat: 'minutes', every: 5, anchor: prima },
      project: p,
      options: { inputs: { domanda: 'quando' } },
    })) as { ok: boolean }
    expect(attivata).toMatchObject({ ok: true })
    expect(righe.some((r) => r.includes('[prova] conferma automation: si'))).toBe(true)
    const elenco = (await gestore(app, 'automations', 'automations:list')) as { items: { id: string; enabled: boolean; nextDue: number; triggerText: string }[] }
    expect(elenco.items).toEqual([expect.objectContaining({ id: 'mattino', enabled: true, nextDue: prima, triggerText: 'Ogni 5 minuti' })])

    // La finestra si chiude: con un'automazione attiva (dato vero del motore) Arnia resta viva.
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { arniaAutomazioni: Aggancio }).arniaAutomazioni.state().active)).toBe(1)
    await page.close()
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0)

    // Niente parte prima dell'ora.
    expect(await gestore(app, 'automations', 'confirms:list')).toEqual([])
    // L'ora arriva (l'orologio del motore portato all'orario): l'esecuzione parte da sola e la scrittura chiede, in coda.
    await portaOrologio(app, prima)
    type Voce = { id: string; automationId: string; kind: string; target: string }
    await expect.poll(async () => (await gestore(app, 'automations', 'confirms:list')) as Voce[], { timeout: 30_000 }).toEqual([
      expect.objectContaining({ automationId: 'mattino', kind: 'write', target: FILE_SCRITTO.path }),
    ])
    expect(existsSync(join(cartella, FILE_SCRITTO.path))).toBe(false)
    await expect.poll(() => voceApprovazioni(app)).toBe('Approvazioni in attesa (1)')
    await expect.poll(() => righe.some((r) => r.includes('[prova] notifica: Riepilogo del mattino: approvazione in attesa'))).toBe(true)
    type Riga = { id: string; status: string; trigger_json: string }
    const inCorso = (await gestore(app, 'automations', 'history:query', { filter: { automationId: 'mattino' } })) as { rows: Riga[] }
    expect(inCorso.rows).toEqual([expect.objectContaining({ status: 'running' })])
    expect(JSON.parse(inCorso.rows[0].trigger_json)).toMatchObject({ fields: { recuperata: 'no' }, untrusted: false })

    // La persona sceglie la voce: finestra di sistema (ARNIA_CONFERME=si), poi il motore ripete la richiesta.
    const [voce] = (await gestore(app, 'automations', 'confirms:list')) as Voce[]
    expect(await gestore(app, 'automations', 'confirms:ask', voce.id)).toEqual({ ok: true, allowed: true })
    await expect
      .poll(async () => ((await gestore(app, 'automations', 'history:query', { filter: { automationId: 'mattino' } })) as { rows: Riga[] }).rows[0]?.status, {
        timeout: 30_000,
      })
      .toBe('done')
    expect(readFileSync(join(cartella, FILE_SCRITTO.path), 'utf8')).toBe(FILE_SCRITTO.content)
    await expect.poll(() => voceApprovazioni(app)).toBe('Approvazioni in attesa (0)')
    // Il modello ha ricevuto il dato dell'orario all'Ingresso: «alle 8:00», ma tra l'una e le due «all’1:00».
    expect(JSON.stringify(modello.richieste[0].messages)).toMatch(/all(e |’)\d/)
    // Dopo l'esecuzione: niente resta registrato nel cancello per lei, e l'app è ancora viva senza finestre.
    expect(await app.evaluate(({ app }) => app.isReady())).toBe(true)
  })
})
