// Il pannello Automazioni in Chromium vero (docs/tappa-3.md, 7.1): tastiera, fuoco, annunci, axe con il contrasto,
// e le schermate nelle due esperienze, di giorno e di sera.
// I canali del pannello li registra la sessione dei collegamenti (ramo claude/elated-pare-70f869, docs/tappa-3-collegamenti.md):
// finché non sono in questo ramo, qui il processo principale li finge con dati fissi, e il pannello si apre in una seconda
// finestra con lo stesso preload, come farà panel:open. Quando i canali veri arrivano, questa prova va rifatta
// sulle automazioni vere del motore.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { avviaArnia, chiudiArnia, finiteLeAnimazioni, ROOT, type Arnia } from './support/arnia'

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']
const SCHERMATE = join(ROOT, 'test-results', 'schermate-automazioni')

async function controlla(page: Page, dove: string) {
  // Una finestra che sta ancora comparendo (animazione di opacità) lascia vedere la scena sfumata dietro: axe segna
  // il contrasto di tutto il testo come incerto, e nella Guida rapida non resta nessun elemento controllato.
  // Era la causa della prova che falliva a volte su "contrasto controllato". Si aspetta la fine delle animazioni.
  await finiteLeAnimazioni(page)
  const risultato = await new AxeBuilder({ page }).setLegacyMode(true).withTags(WCAG).analyze()
  const violazioni = risultato.violations.map((v) => ({ regola: v.id, nodi: v.nodes.map((n) => `${n.target.join(' ')}: ${n.failureSummary?.split('\n')[1]?.trim() ?? ''}`) }))
  expect(violazioni, `violazioni di axe in ${dove}`).toEqual([])
  expect(risultato.passes.some((r) => r.id === 'color-contrast'), 'contrasto controllato').toBe(true)
}

/** I canali del pannello, finti nel processo principale. */
async function fingiCanali(arnia: Arnia) {
  await arnia.app.evaluate(({ ipcMain }) => {
    const ora = Date.parse('2026-12-11T19:00:00Z')
    const automazione = (extra: Record<string, unknown>) => ({
      id: 'a1',
      name: 'Riepilogo mattino',
      projectId: 'riepilogo',
      projectName: 'Riepilogo giornaliero',
      triggerKind: 'schedule',
      trigger: { repeat: 'weekdays', times: ['08:30'] },
      inputs: {},
      missed: 'catch-up',
      concurrency: 'queue',
      maxParallel: 1,
      askEffects: true,
      dayCapUsd: null,
      monthCapUsd: null,
      maxRunsDay: 100,
      pendingHours: 72,
      enabled: true,
      state: 'ok',
      stateDetail: null,
      nextDue: Date.parse('2026-12-14T07:30:00Z'),
      lastFired: null,
      running: 0,
      queued: 0,
      ...extra,
    })
    const stato = {
      paused: false,
      items: [
        automazione({}),
        automazione({ id: 'a2', name: 'Smista fatture', projectName: 'Fatture', triggerKind: 'file', trigger: { folder: '/Fatture' }, enabled: false, nextDue: null }),
        automazione({ id: 'a3', name: 'Rassegna stampa', projectName: 'Rassegna', state: 'error', stateDetail: 'day-cap', lastFired: ora - 3_600_000 }),
      ],
      fermate: 0,
    }
    const riga = (extra: Record<string, unknown>) => ({
      id: 'r1',
      automation_id: 'a1',
      project_id: 'riepilogo',
      project_name: 'Riepilogo giornaliero',
      kind: 'schedule',
      status: 'done',
      detail: null,
      trigger_json: JSON.stringify({ kind: 'schedule', fields: { quando: 'oggi alle 8:30' } }),
      queued_at: ora - 36_000_000,
      started_at: ora - 36_000_000,
      ended_at: ora - 35_988_000,
      cost_usd: 0.0123,
      ...extra,
    })
    const righe = [riga({}), riga({ id: 'r2', automation_id: 'a3', project_name: 'Rassegna', status: 'error', detail: 'day-cap', cost_usd: null, queued_at: ora - 3_600_000 })]
    const finti: Record<string, (...args: unknown[]) => unknown> = {
      'automations:list': () => ({ items: stato.items, paused: stato.paused }),
      'pending:list': () => ({
        items: [
          {
            id: 'p1',
            runId: 'r9',
            automationId: 'a1',
            site: 'review',
            kind: 'review',
            question: { moduleId: 'controllo', request: { text: 'Testo intero del riepilogo.' } },
            createdAt: ora - 600_000,
            expiresAt: ora + 72 * 3_600_000,
          },
        ],
      }),
      'confirms:list': () => [],
      'history:query': () => ({ rows: righe, next: null }),
      'history:run': (_e, id) => ({ ok: true, run: righe.find((r) => r.id === id) ?? righe[0], events: [{ seq: 1, at: 1, type: 'done', outputs: { risposta: 'Tre note lette.' } }] }),
      'automation:enabled': (_e, req) => {
        const { id, on } = req as { id: string; on: boolean }
        stato.items = stato.items.map((i) => (i.id === id ? { ...i, enabled: on } : i))
        return { ok: true }
      },
      'automation:run-now': () => ({ ok: true, runId: 'r10' }),
      'automations:pause': (_e, paused) => {
        stato.paused = paused === true
      },
      'runs:stop-all': () => {
        stato.paused = true
        return { stopped: 2 }
      },
      'system:login': () => ({ on: false, status: 'off' }),
    }
    for (const [canale, risposta] of Object.entries(finti)) {
      ipcMain.removeHandler(canale)
      ipcMain.handle(canale, risposta as never)
    }
  })
}

/** Apre il pannello in una seconda finestra, con lo stesso preload della prima, come farà panel:open. */
async function apriPannello(arnia: Arnia, tab = ''): Promise<Page> {
  const attesa = arnia.app.waitForEvent('window')
  await arnia.app.evaluate(({ BrowserWindow }, { tab, preload }) => {
    const prima = BrowserWindow.getAllWindows()[0]
    const url = new URL(prima.webContents.getURL())
    url.search = `?view=panel${tab ? `&tab=${tab}` : ''}`
    const win = new BrowserWindow({ width: 1180, height: 820, webPreferences: { preload, contextIsolation: true, sandbox: true } })
    void win.loadURL(url.toString())
  }, { tab, preload: join(ROOT, 'out', 'preload', 'index.js') })
  const page = await attesa
  await page.waitForLoadState('domcontentloaded')
  await expect(page.getByRole('heading', { level: 1, name: 'Automazioni' })).toBeVisible()
  return page
}

let arnia: Arnia
test.beforeEach(async () => {
  arnia = await avviaArnia()
  await fingiCanali(arnia)
})
test.afterEach(async () => {
  await chiudiArnia(arnia)
})

test('tutto da tastiera: schede, tabella, interruttore, Ferma tutto', async () => {
  const page = await apriPannello(arnia)
  await expect(page).toHaveTitle('Arnia: Automazioni')
  const tabella = page.getByRole('table', { name: '3 automazioni, 2 attive' })
  await expect(tabella).toBeVisible()
  // Il fuoco parte dalla scheda scelta; le frecce cambiano scheda.
  await expect(page.getByRole('tab', { name: 'Automazioni' })).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('tab', { name: 'Cronologia' })).toBeFocused()
  await expect(page.getByRole('table', { name: /^Esecuzioni/ })).toBeVisible()
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByRole('tab', { name: 'Automazioni' })).toBeFocused()

  const interruttore = page.getByRole('button', { name: 'Attiva Riepilogo mattino' })
  await interruttore.focus()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('button', { name: 'Attiva Smista fatture' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Attiva Smista fatture' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Attiva Smista fatture' })).toBeFocused()
  await expect(page.locator('[data-channel="polite"]')).toHaveText(/Smista fatture/)

  await page.getByRole('button', { name: 'Ferma tutto' }).click()
  await expect(page.locator('[data-channel="urgent"]')).toHaveText(/^Fermate 2 esecuzioni\./)
})

test('il dettaglio di un’esecuzione e ritorno, con il fuoco dove ci si aspetta', async () => {
  const page = await apriPannello(arnia, 'history')
  const dettagli = page.getByRole('button', { name: /^Dettagli Riepilogo mattino/ })
  await dettagli.click()
  await expect(page.getByRole('heading', { level: 2, name: /^Riepilogo mattino, / })).toBeFocused()
  await page.getByRole('button', { name: 'Torna alla cronologia' }).click()
  await expect(page.getByRole('button', { name: /^Dettagli Riepilogo mattino/ })).toBeFocused()
})

for (const ui of ['visual', 'essential'] as const) {
  for (const tema of ['light', 'dark'] as const) {
    test(`axe e schermate: ${ui === 'visual' ? 'visiva' : 'essenziale'}, ${tema === 'light' ? 'chiaro' : 'scuro'}`, async () => {
      await arnia.page.evaluate((ui) => (window as unknown as { arnia: { setSettings(p: unknown): Promise<unknown> } }).arnia.setSettings({ ui }), ui)
      const page = await apriPannello(arnia)
      await page.emulateMedia({ colorScheme: tema, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-ui', ui)
      mkdirSync(SCHERMATE, { recursive: true })
      const nome = `${ui}-${tema}`
      await expect(page.getByRole('table', { name: /automazioni/ })).toBeVisible()
      await controlla(page, `Automazioni, ${nome}`)
      await page.screenshot({ path: join(SCHERMATE, `automazioni-${nome}.png`), fullPage: true })

      await page.getByRole('tab', { name: 'Cronologia' }).click()
      await expect(page.getByRole('table', { name: /^Esecuzioni/ })).toBeVisible()
      await controlla(page, `Cronologia, ${nome}`)
      await page.screenshot({ path: join(SCHERMATE, `cronologia-${nome}.png`), fullPage: true })

      await page.getByRole('tab', { name: /^Approvazioni/ }).click()
      await expect(page.getByRole('table', { name: /approvazion/ })).toBeVisible()
      await controlla(page, `Approvazioni, ${nome}`)
      await page.screenshot({ path: join(SCHERMATE, `approvazioni-${nome}.png`), fullPage: true })

      await page.getByRole('tab', { name: 'Automazioni' }).click()
      await page.getByRole('button', { name: 'Modifica… Riepilogo mattino' }).click()
      await expect(page.getByRole('dialog', { name: 'Modifica Riepilogo mattino' })).toBeVisible()
      await controlla(page, `modulo, ${nome}`)
      await page.screenshot({ path: join(SCHERMATE, `modulo-${nome}.png`), fullPage: true })
    })
  }
}

test('con i colori forzati gli inneschi, lo stato e "Ferma tutto" restano distinguibili', async () => {
  const page = await apriPannello(arnia)
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' })
  await expect(page.getByRole('table', { name: /automazioni/ })).toBeVisible()
  await expect(page.locator('.trigger-icon').first()).toBeVisible()
  await finiteLeAnimazioni(page)
  mkdirSync(SCHERMATE, { recursive: true })
  await page.screenshot({ path: join(SCHERMATE, 'automazioni-colori-forzati.png'), fullPage: true })
})

test('al 200% di zoom il pannello scorre tutto insieme e i comandi restano raggiungibili', async () => {
  const page = await apriPannello(arnia)
  await page.setViewportSize({ width: 640, height: 450 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%'
  })
  mkdirSync(SCHERMATE, { recursive: true })
  await page.screenshot({ path: join(SCHERMATE, 'automazioni-zoom-200.png'), fullPage: true })
  await page.getByRole('button', { name: 'Ferma tutto' }).focus()
  await expect(page.getByRole('button', { name: 'Ferma tutto' })).toBeInViewport()
})

test('a 1440px le azioni di una riga stanno su una riga sola, a 1024px non si sovrappongono', async () => {
  const page = await apriPannello(arnia)
  const riga = page.getByRole('row', { name: /Riepilogo mattino/ })
  const scatole = async () => {
    const pulsanti = riga.locator('.row-actions button')
    const n = await pulsanti.count()
    expect(n).toBe(5)
    return Promise.all(Array.from({ length: n }, async (_, i) => (await pulsanti.nth(i).boundingBox())!))
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  const larghe = await scatole()
  for (const s of larghe) expect(Math.abs(s.y - larghe[0].y)).toBeLessThanOrEqual(2)

  await page.setViewportSize({ width: 1024, height: 768 })
  const strette = await scatole()
  for (let i = 0; i < strette.length; i++) {
    for (let j = i + 1; j < strette.length; j++) {
      const [a, b] = [strette[i], strette[j]]
      const sovrapposte = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
      expect(sovrapposte, `pulsanti ${i} e ${j}`).toBe(false)
    }
  }
})

test('chiusa una finestra con Esc, il fuoco torna al pulsante che l’aveva aperta', async () => {
  const page = await apriPannello(arnia)
  const impostazioni = page.getByRole('button', { name: 'Impostazioni', exact: true })
  await impostazioni.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(impostazioni).toBeFocused()
})
