// @vitest-environment node
// Il custode delle chiavi del webhook nel processo principale (docs/tappa-3-W.md, punto 2): chiave cifrata con
// safeStorage fuori dall'archivio e da autorizzazioni.json, al motore solo l'impronta.
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebhookKeys } from '../src/main/webhook-keys'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'arnia-chiavi-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** Una cifratura finta ma riconoscibile: il file non deve mai contenere la chiave in chiaro. */
const crypto = {
  available: () => true,
  encrypt: (text: string) => Buffer.from(`cifrato:${text}`).toString('base64').split('').reverse().join(''),
  decrypt: (data: string) => Buffer.from(data.split('').reverse().join(''), 'base64').toString().replace(/^cifrato:/, ''),
}

describe('custode delle chiavi del webhook', () => {
  it('crea una chiave di 32 byte per automazione, la tiene cifrata e la rilegge dopo un riavvio', () => {
    const file = join(dir, 'webhook-chiavi.json')
    const keys = new WebhookKeys(file, crypto)
    const key = keys.ensure('a1')
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(keys.ensure('a1')).toBe(key)
    expect(readFileSync(file, 'utf8')).not.toContain(key)
    expect(new WebhookKeys(file, crypto).get('a1')).toBe(key)
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
  })

  it('al motore va solo l’impronta SHA-256 in esadecimale', () => {
    const keys = new WebhookKeys(join(dir, 'k.json'), crypto)
    const key = keys.ensure('a1')!
    expect(keys.digest('a1')).toBe(createHash('sha256').update(key, 'utf8').digest('hex'))
    expect(keys.digest('nessuna')).toBeNull()
  })

  it('una chiave nuova sostituisce la vecchia; togliere l’automazione toglie la chiave', () => {
    const keys = new WebhookKeys(join(dir, 'k.json'), crypto)
    const old = keys.ensure('a1')
    const fresh = keys.renew('a1')
    expect(fresh).not.toBe(old)
    expect(keys.get('a1')).toBe(fresh)
    keys.remove('a1')
    expect(keys.get('a1')).toBeNull()
  })

  it('senza cifratura del sistema non salva niente in chiaro', () => {
    const keys = new WebhookKeys(join(dir, 'k.json'), { ...crypto, available: () => false })
    expect(keys.ensure('a1')).toBeNull()
    expect(keys.renew('a1')).toBeNull()
    expect(keys.get('a1')).toBeNull()
  })

  it('un file rovinato o una chiave che non si decifra non danno niente', () => {
    const file = join(dir, 'k.json')
    writeFileSync(file, '{rotto')
    expect(new WebhookKeys(file, crypto).get('a1')).toBeNull()
    writeFileSync(file, JSON.stringify({ version: 1, keys: { a1: 'x', __proto__: 'y', b: 7 } }))
    const keys = new WebhookKeys(file, { ...crypto, decrypt: () => { throw new Error('no') } })
    expect(keys.get('a1')).toBeNull()
    expect(keys.digest('a1')).toBeNull()
  })
})
