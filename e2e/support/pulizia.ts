// Le cartelle temporanee delle prove end-to-end (dati di Arnia, cioè profili completi di Electron, cartelle
// di lavoro, progetti copiati): stanno tutte in una cartella del giro, arnia-e2e-giro-*, che si cancella
// alla fine del giro, anche quando le prove falliscono. Senza, ogni giro lasciava decine di profili in os.tmpdir().
// Playwright passa ai worker le variabili d'ambiente impostate qui; cartellaTemporanea() (arnia.ts) le legge.
// La pulizia gira dopo che i worker sono finiti: con loro Playwright ha già chiuso le app Electron avviate.
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const VARIABILE = 'ARNIA_E2E_CARTELLE'
const PREFISSO = 'arnia-e2e-giro-'
/** Un giro interrotto di colpo (SIGKILL) lascia la sua cartella: la cancella il giro dopo, passato un giorno. */
const VECCHIA = 24 * 60 * 60 * 1000

function cancella(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  } catch (err) {
    console.warn(`Cartella temporanea non cancellata: ${dir} (${(err as Error).message})`)
  }
}

export default function globalSetup(): () => void {
  const base = tmpdir()
  for (const nome of readdirSync(base)) {
    if (!nome.startsWith(PREFISSO)) continue
    const dir = join(base, nome)
    try {
      if (Date.now() - statSync(dir).mtimeMs > VECCHIA) cancella(dir)
    } catch {
      // sparita nel frattempo
    }
  }
  const giro = mkdtempSync(join(base, PREFISSO))
  process.env[VARIABILE] = giro
  return () => cancella(giro)
}
