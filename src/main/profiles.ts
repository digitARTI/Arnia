// Archivio dei servizi AI. I programmi sul computer sono predefiniti; i servizi a chiave
// li aggiunge la persona. Le chiavi sono cifrate dal sistema operativo e non escono mai
// dal processo principale: l'interfaccia sa solo se una chiave c'è.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Lang } from '../shared/modules'
import { PROFILES } from '../shared/openai'

/** La cifratura del sistema: DPAPI su Windows, Portachiavi su Mac. */
export interface SystemCrypto {
  available(): boolean
  /** Restituisce il testo cifrato in base64. */
  encrypt(text: string): string
  decrypt(data: string): string
}

export interface ProfileInfo {
  id: string
  name: string
  baseUrl: string
  /** Vero se i dati restano sul computer. */
  local: boolean
  hasKey: boolean
  /** Vero per i servizi predefiniti, che non si possono rimuovere. */
  builtin: boolean
}

export type SaveProfileInput = { id?: string; name?: string; baseUrl?: string; key?: string }
export type SaveProfileResult =
  | { ok: true; profile: ProfileInfo }
  | { ok: false; code: 'no-keychain' | 'bad-url' | 'bad-name' | 'not-found' }

interface Stored {
  id: string
  name: string
  baseUrl: string
  key?: string
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** L'indirizzo ripulito, oppure null se non è accettabile: serve https, tranne che sul computer stesso. */
export function checkUrl(input: string): string | null {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    return null
  }
  const local = LOCAL_HOSTS.has(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null
  if (url.username || url.password || url.search || url.hash) return null
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}

export class ProfileStore {
  constructor(
    private file: string,
    private crypto: SystemCrypto,
    private lang: Lang,
  ) {}

  setLang(lang: Lang): void {
    this.lang = lang
  }

  private read(): Stored[] {
    try {
      const data = JSON.parse(readFileSync(this.file, 'utf8')) as { profiles?: unknown }
      if (!Array.isArray(data.profiles)) return []
      return data.profiles.filter(
        (p): p is Stored =>
          typeof p?.id === 'string' && typeof p?.name === 'string' && typeof p?.baseUrl === 'string',
      )
    } catch {
      return []
    }
  }

  private write(profiles: Stored[]): void {
    mkdirSync(dirname(this.file), { recursive: true })
    const temporary = `${this.file}.tmp`
    writeFileSync(temporary, JSON.stringify({ version: 1, profiles }, null, 2), 'utf8')
    renameSync(temporary, this.file)
  }

  private info(p: Stored): ProfileInfo {
    return { id: p.id, name: p.name, baseUrl: p.baseUrl, local: false, hasKey: !!p.key, builtin: false }
  }

  list(): ProfileInfo[] {
    const builtin = PROFILES.map((p) => ({
      id: p.id,
      name: p.name[this.lang],
      baseUrl: p.baseUrl,
      local: p.local,
      hasKey: false,
      builtin: true,
    }))
    return [...builtin, ...this.read().map((p) => this.info(p))]
  }

  /** Senza id crea un servizio; con id ne cambia nome, indirizzo o chiave. */
  save(input: SaveProfileInput): SaveProfileResult {
    const profiles = this.read()
    const key = input.key?.trim()
    if (key && !this.crypto.available()) return { ok: false, code: 'no-keychain' }
    let target: Stored
    if (input.id) {
      const found = profiles.find((p) => p.id === input.id)
      if (!found) return { ok: false, code: 'not-found' }
      target = found
    } else {
      target = { id: '', name: '', baseUrl: '' }
    }
    if (input.name !== undefined || !input.id) {
      const name = input.name?.trim() ?? ''
      if (!name || name.length > 80) return { ok: false, code: 'bad-name' }
      target.name = name
    }
    if (input.baseUrl !== undefined || !input.id) {
      const baseUrl = checkUrl(input.baseUrl ?? '')
      if (!baseUrl) return { ok: false, code: 'bad-url' }
      // La chiave vale per l'indirizzo a cui è stata data: se l'indirizzo cambia, quella vecchia si cancella.
      if (input.id && baseUrl !== target.baseUrl) delete target.key
      target.baseUrl = baseUrl
    }
    if (key) target.key = this.crypto.encrypt(key)
    if (!input.id) {
      const used = new Set([...PROFILES.map((p) => p.id), ...profiles.map((p) => p.id)])
      const slug = target.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'servizio'
      let id = slug
      for (let n = 2; used.has(id); n++) id = `${slug}-${n}`
      target.id = id
      profiles.push(target)
    }
    this.write(profiles)
    return { ok: true, profile: this.info(target) }
  }

  remove(id: string): void {
    const profiles = this.read()
    const rest = profiles.filter((p) => p.id !== id)
    if (rest.length !== profiles.length) this.write(rest)
  }

  /** Ciò che serve per chiamare il servizio. Resta nel processo principale. */
  resolve(id: string): { baseUrl: string; apiKey?: string } | null {
    const builtin = PROFILES.find((p) => p.id === id)
    if (builtin) return { baseUrl: builtin.baseUrl }
    const stored = this.read().find((p) => p.id === id)
    if (!stored) return null
    let apiKey: string | undefined
    if (stored.key) {
      try {
        apiKey = this.crypto.decrypt(stored.key)
      } catch {
        apiKey = undefined
      }
    }
    return { baseUrl: stored.baseUrl, apiKey }
  }
}
