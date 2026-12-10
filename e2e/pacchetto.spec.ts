// Prova di fumo dell'app impacchettata: parte solo se ARNIA_PACCHETTO indica l'eseguibile
// (per esempio dist/mac-arm64/Arnia.app/Contents/MacOS/Arnia o dist/win-unpacked/Arnia.exe).
// Usa una cartella dei dati temporanea, per non toccare quella vera.
import { _electron as electron, expect, test } from '@playwright/test'
import { realpathSync } from 'node:fs'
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
    await expect(page.getByRole('tree')).toBeVisible()
    const info = await app.evaluate(({ app }) => ({ packaged: app.isPackaged, userData: app.getPath('userData') }))
    expect(info.packaged).toBe(true)
    expect(info.userData).toBe(dati)
    await expect(page).toHaveTitle(/Arnia/)
  } finally {
    await app.close()
  }
})
