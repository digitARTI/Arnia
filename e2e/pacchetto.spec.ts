// Prova di fumo dell'app impacchettata: parte solo se ARNIA_PACCHETTO indica l'eseguibile
// (per esempio dist/mac-arm64/Arnia.app/Contents/MacOS/Arnia o dist/win-unpacked/Arnia.exe).
// Usa una cartella dei dati temporanea, per non toccare quella vera.
import { _electron as electron, expect, test } from '@playwright/test'
import { existsSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { cartellaTemporanea } from './support/arnia'

const eseguibile = process.env.ARNIA_PACCHETTO

test('il pacchetto si avvia e mostra la Struttura', async () => {
  test.skip(!eseguibile, 'ARNIA_PACCHETTO non impostato')
  const dati = realpathSync(cartellaTemporanea('arnia-pacchetto-'))
  const app = await electron.launch({
    executablePath: eseguibile!,
    args: [`--user-data-dir=${dati}`, ...(process.platform === 'linux' && process.env.CI ? ['--no-sandbox'] : [])],
  })
  try {
    const page = await app.firstWindow()
    // Al primo avvio si apre la configurazione guidata.
    await expect(page.getByRole('heading', { level: 1, name: /^Benvenuto in Arnia/ })).toBeVisible()
    const info = await app.evaluate(({ app }) => ({ packaged: app.isPackaged, userData: app.getPath('userData') }))
    expect(info.packaged).toBe(true)
    expect(info.userData).toBe(dati)
    await expect(page).toHaveTitle(/Arnia/)
    // Il motore delle esecuzioni parte come processo a parte e apre il suo archivio (node:sqlite nel pacchetto).
    await expect
      .poll(() => app.evaluate(({ app }) => app.getAppMetrics().some((m) => m.type === 'Utility' && (m.serviceName === 'Arnia motore' || m.name === 'Arnia motore'))))
      .toBe(true)
    await expect.poll(() => existsSync(join(dati, 'archivio.db'))).toBe(true)
  } finally {
    await app.close()
  }
})

// I Documenti (docs/documenti-verifica.md): dentro l'app installata il processo dei Documenti carica sqlite-vec,
// onnxruntime e il modello e5 dalle Resources, e trova vicini il brano e la domanda in italiano. Nell'app installata
// il comando di sviluppo (ARNIA_VERIFICA_DOCUMENTI) è spento: il processo si avvia da qui, nel principale.
test('il pacchetto porta sqlite-vec, onnxruntime e il modello dei Documenti', async () => {
  test.skip(!eseguibile, 'ARNIA_PACCHETTO non impostato')
  const dati = realpathSync(cartellaTemporanea('arnia-pacchetto-'))
  const app = await electron.launch({ executablePath: eseguibile!, args: [`--user-data-dir=${dati}`] })
  try {
    await app.firstWindow()
    const reply = await app.evaluate(
      ({ app, utilityProcess }) =>
        new Promise<unknown>((resolve) => {
          const child = utilityProcess.fork(`${app.getAppPath()}/out/main/documents.js`, [], { serviceName: 'Arnia documenti', stdio: 'inherit' })
          child.on('message', (message) => {
            resolve(message)
            child.kill()
          })
          child.on('exit', (code) => resolve({ ok: false, error: `terminato (${code})` }))
          child.postMessage({ type: 'verifica' })
        }),
    )
    console.log(`[arnia] verifica documenti nel pacchetto: ${JSON.stringify(reply)}`)
    expect(reply).toMatchObject({ ok: true, vec: true, dims: 384 })
    expect((reply as { distance: number }).distance).toBeLessThan(0.25)
  } finally {
    await app.close()
  }
})
