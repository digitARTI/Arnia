// Le cartelle temporanee delle prove: ognuna si cancella alla fine del file di prova che l'ha creata,
// anche quando una prova fallisce. Senza, ogni giro lasciava centinaia di cartelle in os.tmpdir().
// L'hook si registra quando il modulo viene caricato: Vitest carica i moduli da capo per ogni file di prova,
// quindi ogni file ha il suo, e gira dopo gli afterAll del file (che chiudono motori e processi).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll } from 'vitest'

const create: string[] = []

afterAll(() => {
  for (const dir of create.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
    } catch {
      // Su Windows un archivio ancora aperto da un motore abbandonato non si cancella: lo lascia, senza far fallire le prove.
    }
  }
})

/** Una cartella nuova in os.tmpdir(), che si cancella alla fine del file di prova. */
export function cartellaTemporanea(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  create.push(dir)
  return dir
}
