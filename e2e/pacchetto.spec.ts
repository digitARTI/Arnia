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
