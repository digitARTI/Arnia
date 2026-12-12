// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Origins } from '../src/main/origins'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'arnia-origini-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const text = (id: string, extra = '') => JSON.stringify({ format: 'arnia.project', id, name: extra })

describe('provenienza dei progetti (punto 4)', () => {
  it('un file salvato da Arnia è di questo computer; uno arrivato da fuori è ricevuto', () => {
    const origins = new Origins(join(dir, 'origini.json'))
    const mine = join(dir, 'mio.arnia.json')
    writeFileSync(mine, text('mio'))
    origins.saved(mine, text('mio'))
    expect(origins.of(mine)).toBe('this-computer')
    const received = join(dir, 'scaricato.arnia.json')
    writeFileSync(received, text('altro'))
    expect(origins.of(received)).toBe('received')
    // Un file di questo computer cambiato da fuori torna a essere ricevuto.
    writeFileSync(mine, text('mio', 'modificato fuori'))
    expect(origins.of(mine)).toBe('received')
    expect(new Origins(join(dir, 'origini.json')).of(join(dir, 'inesistente.json'))).toBeNull()
  })

  it('salvare un progetto ricevuto, prima di averlo confermato, non lo rende di questo computer', () => {
    const origins = new Origins(join(dir, 'origini.json'))
    const received = join(dir, 'scaricato.arnia.json')
    writeFileSync(received, text('altro'))
    expect(origins.of(received)).toBe('received')
    const copy = join(dir, 'copia.arnia.json')
    writeFileSync(copy, text('altro', 'modificato'))
    origins.saved(copy, text('altro', 'modificato'))
    expect(origins.of(copy)).toBe('received')
    // Dopo la conferma sì, e anche i salvataggi seguenti.
    origins.trust(copy)
    expect(origins.of(copy)).toBe('this-computer')
    writeFileSync(copy, text('altro', 'ancora'))
    origins.saved(copy, text('altro', 'ancora'))
    expect(new Origins(join(dir, 'origini.json')).of(copy)).toBe('this-computer')
  })
})

describe('provenienza delle copie', () => {
  it('una copia eredita la provenienza dell’originale', () => {
    const origins = new Origins(join(dir, 'origini.json'))
    const mine = join(dir, 'mio.arnia.json')
    writeFileSync(mine, text('mio'))
    origins.saved(mine, text('mio'))
    const copy = join(dir, 'copia.arnia.json')
    writeFileSync(copy, text('copia'))
    origins.copy(mine, copy)
    expect(origins.of(copy)).toBe('this-computer')
    const received = join(dir, 'arrivato.arnia.json')
    writeFileSync(received, text('arrivato'))
    const copy2 = join(dir, 'copia2.arnia.json')
    writeFileSync(copy2, text('copia2'))
    origins.copy(received, copy2)
    expect(origins.of(copy2)).toBe('received')
  })
})
