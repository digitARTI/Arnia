// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ProfileStore } from '../src/main/profiles'

const crypto = { available: () => true, encrypt: (text: string) => `cifrato:${text}`, decrypt: (data: string) => data.replace('cifrato:', '') }
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'arnia-servizi-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('servizi a chiave', () => {
  it('cambiando l’indirizzo la chiave salvata si cancella: non deve andare a un altro sito', () => {
    const store = new ProfileStore(join(dir, 'services.json'), crypto, 'it')
    const saved = store.save({ name: 'Mio', baseUrl: 'https://api.example.com/v1', key: 'sk-1' })
    if (!saved.ok) throw new Error('non salvato')
    const moved = store.save({ id: saved.profile.id, baseUrl: 'https://altro.example.net/v1' })
    expect(moved).toMatchObject({ ok: true, profile: { hasKey: false } })
    expect(store.resolve(saved.profile.id)).toEqual({ baseUrl: 'https://altro.example.net/v1', apiKey: undefined })
  })

  it('con una chiave nuova insieme all’indirizzo tiene quella nuova', () => {
    const store = new ProfileStore(join(dir, 'services.json'), crypto, 'it')
    const saved = store.save({ name: 'Mio', baseUrl: 'https://api.example.com/v1', key: 'sk-1' })
    if (!saved.ok) throw new Error('non salvato')
    store.save({ id: saved.profile.id, baseUrl: 'https://altro.example.net/v1', key: 'sk-2' })
    expect(store.resolve(saved.profile.id)?.apiKey).toBe('sk-2')
  })

  it('cambiando solo il nome la chiave resta', () => {
    const store = new ProfileStore(join(dir, 'services.json'), crypto, 'it')
    const saved = store.save({ name: 'Mio', baseUrl: 'https://api.example.com/v1', key: 'sk-1' })
    if (!saved.ok) throw new Error('non salvato')
    store.save({ id: saved.profile.id, name: 'Nuovo', baseUrl: 'https://api.example.com/v1' })
    expect(store.resolve(saved.profile.id)?.apiKey).toBe('sk-1')
  })
})
