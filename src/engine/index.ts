// Prova minima (tappa 3, pacchetto F, passo 1): node:sqlite dentro un utilityProcess.
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'

process.parentPort.on('message', (event) => {
  const message = event.data as { type: string; userData: string }
  if (message.type !== 'hello') return
  const db = new DatabaseSync(join(message.userData, 'archivio-prova.db'))
  db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS prova (x INTEGER)')
  db.prepare('INSERT INTO prova (x) VALUES (?)').run(42)
  const row = db.prepare('SELECT sqlite_version() AS v, count(*) AS n FROM prova').get() as { v: string; n: number }
  db.close()
  process.parentPort.postMessage({ type: 'ready', sqlite: row.v, rows: row.n, node: process.versions.node })
})
