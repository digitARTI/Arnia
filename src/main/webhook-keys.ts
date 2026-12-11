// Il custode delle chiavi del webhook locale (pacchetto W, docs/tappa-3-W.md punto 2). Ogni automazione webhook
// ha una chiave di 32 byte: la si crea all'attivazione, la si tiene cifrata dal sistema operativo (safeStorage:
// Portachiavi sul Mac, DPAPI su Windows) in `webhook-chiavi.json`, fuori dall'archivio del motore e da
// `autorizzazioni.json`. Al motore va solo l'impronta SHA-256; all'interfaccia la chiave solo quando la persona
// chiede di vederla o copiarla. Non importa Electron: la cifratura arriva da fuori, come per i servizi AI.
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { SystemCrypto } from './profiles'

const ID = /^[A-Za-z0-9_.:-]{1,200}$/

export class WebhookKeys {
  constructor(
    private file: string,
    private crypto: SystemCrypto,
  ) {}

  private read(): Map<string, string> {
    try {
      const data = JSON.parse(readFileSync(this.file, 'utf8')) as { keys?: unknown }
      const keys = new Map<string, string>()
      if (data.keys && typeof data.keys === 'object') {
        for (const [id, value] of Object.entries(data.keys)) if (ID.test(id) && typeof value === 'string') keys.set(id, value)
      }
      return keys
    } catch {
      return new Map()
    }
  }

  private write(keys: Map<string, string>): void {
    mkdirSync(dirname(this.file), { recursive: true })
    const temporary = `${this.file}.tmp`
    writeFileSync(temporary, JSON.stringify({ version: 1, keys: Object.fromEntries(keys) }, null, 2), { encoding: 'utf8', mode: 0o600 })
    renameSync(temporary, this.file)
  }

  /** La chiave in chiaro dell'automazione, oppure null (mancante, o il sistema non la sa decifrare). */
  get(id: string): string | null {
    const stored = ID.test(id) ? this.read().get(id) : undefined
    if (!stored) return null
    try {
      const key = this.crypto.decrypt(stored)
      return /^[A-Za-z0-9_-]{43}$/.test(key) ? key : null
    } catch {
      return null
    }
  }

  /** La chiave dell'automazione: quella che c'è, o una nuova. Null se il sistema non sa cifrare. */
  ensure(id: string): string | null {
    return this.get(id) ?? this.renew(id)
  }

  /** Una chiave nuova, che sostituisce la vecchia. Null se il sistema non sa cifrare: mai una chiave in chiaro su disco. */
  renew(id: string): string | null {
    if (!ID.test(id) || !this.crypto.available()) return null
    const key = randomBytes(32).toString('base64url')
    const keys = this.read()
    keys.set(id, this.crypto.encrypt(key))
    this.write(keys)
    return key
  }

  remove(id: string): void {
    const keys = this.read()
    if (keys.delete(id)) this.write(keys)
  }

  /** L'impronta SHA-256 della chiave in esadecimale: l'unica cosa che il motore riceve. */
  digest(id: string): string | null {
    const key = this.get(id)
    return key ? createHash('sha256').update(key, 'utf8').digest('hex') : null
  }
}
