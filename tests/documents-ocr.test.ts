import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createOcr, LOW_PRIORITY, lowerPriority, OCR_COOLDOWN_MS, OcrError } from '../src/documents/ocr'

// Un finto aiutante: legge le richieste da stdin e risponde come vuole la prova.
interface Fake extends EventEmitter {
  stdin: PassThrough
  stdout: PassThrough
  stderr: PassThrough
  killed: boolean
  requests: { id: number; file: string; pages?: number[]; langs: string[] }[]
  kill(): boolean
  reply(message: unknown, split?: boolean): void
  die(code?: number): void
}

function fakeSpawn() {
  const children: Fake[] = []
  const calls: { command: string; args: string[] }[] = []
  const spawn = ((command: string, args: string[]) => {
    const child = new EventEmitter() as Fake
    child.stdin = new PassThrough()
    child.stdout = new PassThrough()
    child.stderr = new PassThrough()
    child.killed = false
    child.requests = []
    let buffer = ''
    child.stdin.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8')
      let nl: number
      while ((nl = buffer.indexOf('\n')) >= 0) {
        child.requests.push(JSON.parse(buffer.slice(0, nl)))
        buffer = buffer.slice(nl + 1)
        child.emit('request')
      }
    })
    child.kill = () => {
      child.killed = true
      child.die(null as unknown as number)
      return true
    }
    child.reply = (message, split = false) => {
      const line = JSON.stringify(message) + '\n'
      if (!split) child.stdout.write(line)
      else {
        // A pezzi, con una lettera accentata spezzata a metà fra due chunk.
        const bytes = Buffer.from(line, 'utf8')
        const at = bytes.indexOf(Buffer.from('à', 'utf8')) + 1 || 5
        child.stdout.write(bytes.subarray(0, at))
        setTimeout(() => child.stdout.write(bytes.subarray(at)), 5)
      }
    }
    child.die = (code = 1) => {
      setImmediate(() => child.emit('exit', code, null))
    }
    ;(child as unknown as { pid: number }).pid = 4000 + children.length
    children.push(child)
    calls.push({ command, args })
    return child
  }) as unknown as typeof import('node:child_process').spawn
  return { spawn, children, calls }
}

// Aspetta che l'aiutante abbia ricevuto almeno n richieste (la scrittura può arrivare subito, nello stesso giro).
const nextRequest = (child: Fake, n = 1) =>
  new Promise<void>((resolve) => {
    const check = () => (child.requests.length >= n ? resolve() : child.once('request', check))
    check()
  })

describe('OCR del sistema: il cliente', () => {
  it('manda una richiesta e legge la risposta', async () => {
    const { spawn, children, calls } = fakeSpawn()
    const ocr = createOcr({ platform: 'darwin', resources: '/risorse', spawn })
    const result = ocr.read('/doc/scansione.pdf', [3, 4])
    await nextRequest(children[0])
    // Il percorso si compone con path.join: con le barre del sistema su cui gira la prova.
    expect(calls[0].command).toBe(join('/risorse', 'ocr', 'mac', 'arnia-ocr'))
    const req = children[0].requests[0]
    expect(req).toEqual({ id: req.id, file: '/doc/scansione.pdf', pages: [3, 4], langs: ['it-IT', 'en-US'] })
    children[0].reply({ id: req.id, pages: [{ page: 3, text: 'Città' }, { page: 4, text: 'marzo' }] }, true)
    await expect(result).resolves.toEqual([
      { page: 3, text: 'Città' },
      { page: 4, text: 'marzo' },
    ])
    ocr.close()
  })

  it('un\'immagine si chiede senza pagine e torna con page null', async () => {
    const { spawn, children } = fakeSpawn()
    const ocr = createOcr({ platform: 'darwin', resources: '/risorse', spawn })
    const result = ocr.read('/doc/foto.png', null)
    await nextRequest(children[0])
    const req = children[0].requests[0]
    expect('pages' in req).toBe(false)
    children[0].reply({ id: req.id, pages: [{ page: null, text: 'contratto' }] })
    await expect(result).resolves.toEqual([{ page: null, text: 'contratto' }])
    ocr.close()
  })

  it('su Windows avvia PowerShell con lo script', async () => {
    const { spawn, children, calls } = fakeSpawn()
    const ocr = createOcr({ platform: 'win32', resources: 'C:\\Arnia\\resources', spawn, env: { SystemRoot: 'D:\\WIN' } })
    const result = ocr.read('C:\\doc\\foto.png', null)
    await nextRequest(children[0])
    // Il percorso intero: non si cerca powershell.exe nel PATH.
    expect(calls[0].command).toBe('D:\\WIN\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    expect(calls[0].args).toEqual([
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      'C:\\Arnia\\resources\\ocr\\win\\arnia-ocr.ps1',
    ])
    children[0].reply({ id: children[0].requests[0].id, pages: [{ page: null, text: 'x' }] })
    await result
    ocr.close()
    // Senza SystemRoot si usa C:\\Windows.
    const other = fakeSpawn()
    const fallback = createOcr({ platform: 'win32', resources: 'C:\\R', spawn: other.spawn, env: {} })
    void fallback.read('C:\\doc\\foto.png', null).catch(() => {})
    await nextRequest(other.children[0])
    expect(other.calls[0].command).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    fallback.close()
  })

  it('due richieste in fila non si mescolano', async () => {
    const { spawn, children } = fakeSpawn()
    const ocr = createOcr({ platform: 'darwin', resources: '/risorse', spawn })
    const first = ocr.read('/a.png', null)
    const second = ocr.read('/b.png', null)
    await nextRequest(children[0])
    // Una sola richiesta alla volta: la seconda parte solo dopo la risposta alla prima.
    await new Promise((r) => setTimeout(r, 10))
    expect(children[0].requests).toHaveLength(1)
    expect(children[0].requests[0].file).toBe('/a.png')
    const waiting = nextRequest(children[0], 2)
    children[0].reply({ id: children[0].requests[0].id, pages: [{ page: null, text: 'A' }] })
    await waiting
    expect(children[0].requests[1].file).toBe('/b.png')
    children[0].reply({ id: children[0].requests[1].id, pages: [{ page: null, text: 'B' }] })
    await expect(first).resolves.toEqual([{ page: null, text: 'A' }])
    await expect(second).resolves.toEqual([{ page: null, text: 'B' }])
    expect(children).toHaveLength(1)
    ocr.close()
  })

  it('un errore dell\'aiutante diventa OcrError con il suo codice', async () => {
    const { spawn, children } = fakeSpawn()
    const ocr = createOcr({ platform: 'darwin', resources: '/risorse', spawn })
    const result = ocr.read('/a.pdf', [1])
    await nextRequest(children[0])
    children[0].reply({ id: children[0].requests[0].id, error: 'no-language', detail: 'nessuna lingua' })
    const error = await result.catch((e: unknown) => e)
    expect(error).toBeInstanceOf(OcrError)
    expect((error as OcrError).code).toBe('no-language')
    expect((error as OcrError).message).toContain('nessuna lingua')
    // Un formato d'immagine che il sistema non sa leggere (HEIC su un Windows senza l'estensione).
    const heic = ocr.read('/foto.heic', null)
    await nextRequest(children[0], 2)
    children[0].reply({ id: children[0].requests[1].id, error: 'no-codec', detail: 'manca il decodificatore' })
    await expect(heic).rejects.toMatchObject({ code: 'no-codec' })
    // Un codice sconosciuto diventa failed.
    const other = ocr.read('/b.pdf', [1])
    await nextRequest(children[0], 3)
    children[0].reply({ id: children[0].requests[2].id, error: 'boh' })
    await expect(other).rejects.toMatchObject({ code: 'failed' })
    ocr.close()
  })

  it('se l\'aiutante cade leggendo un file, quel file è failed e il seguente parte su un aiutante nuovo', async () => {
    const { spawn, children } = fakeSpawn()
    const ocr = createOcr({ platform: 'darwin', resources: '/risorse', spawn })
    const first = ocr.read('/rotto.pdf', [1])
    const second = ocr.read('/b.png', null)
    await nextRequest(children[0])
    children[0].die(1)
    const error = await first.catch((e: unknown) => e)
    expect(error).toBeInstanceOf(OcrError)
    expect((error as OcrError).code).toBe('failed')
    expect((error as OcrError).message).toMatch(/fermato/)
    await new Promise((r) => setTimeout(r, 5))
    expect(children).toHaveLength(2)
    await nextRequest(children[1])
    // Il file che l'ha fatto cadere non si riprova.
    expect(children[1].requests.map((r) => r.file)).toEqual(['/b.png'])
    children[1].reply({ id: children[1].requests[0].id, pages: [{ page: null, text: 'B' }] })
    await expect(second).resolves.toEqual([{ page: null, text: 'B' }])
    ocr.close()
  })

  it('due cadute di fila senza una risposta in mezzo: unavailable', async () => {
    const { spawn, children } = fakeSpawn()
    const ocr = createOcr({ platform: 'darwin', resources: '/risorse', spawn })
    const first = ocr.read('/a.png', null)
    const second = ocr.read('/b.png', null)
    const third = ocr.read('/c.png', null)
    await nextRequest(children[0])
    children[0].die(1)
    await expect(first).rejects.toMatchObject({ code: 'failed' })
    await new Promise((r) => setTimeout(r, 5))
    await nextRequest(children[1])
    children[1].die(1)
    await expect(second).rejects.toMatchObject({ code: 'failed' })
    await expect(third).rejects.toMatchObject({ code: 'unavailable' })
    await expect(ocr.read('/d.png', null)).rejects.toMatchObject({ code: 'unavailable' })
    expect(children).toHaveLength(2)
    ocr.close()
  })

  it('una caduta, una risposta, una caduta: l\'OCR resta disponibile', async () => {
    const { spawn, children } = fakeSpawn()
    const ocr = createOcr({ platform: 'darwin', resources: '/risorse', spawn })
    const a = ocr.read('/a.png', null)
    await nextRequest(children[0])
    children[0].die(1)
    await expect(a).rejects.toMatchObject({ code: 'failed' })
    const b = ocr.read('/b.png', null)
    await nextRequest(children[1])
    children[1].reply({ id: children[1].requests[0].id, pages: [{ page: null, text: 'B' }] })
    await expect(b).resolves.toEqual([{ page: null, text: 'B' }])
    const c = ocr.read('/c.png', null)
    await nextRequest(children[1], 2)
    children[1].die(1)
    await expect(c).rejects.toMatchObject({ code: 'failed' })
    const d = ocr.read('/d.png', null)
    await nextRequest(children[2])
    children[2].reply({ id: children[2].requests[0].id, pages: [{ page: null, text: 'D' }] })
    await expect(d).resolves.toEqual([{ page: null, text: 'D' }])
    ocr.close()
  })

  it('dopo una pausa si riprova con un aiutante nuovo', async () => {
    const { spawn, children } = fakeSpawn()
    let now = 0
    const ocr = createOcr({ platform: 'darwin', resources: '/risorse', spawn, now: () => now })
    const first = ocr.read('/a.png', null)
    const second = ocr.read('/b.png', null)
    await nextRequest(children[0])
    children[0].die(1)
    await expect(first).rejects.toMatchObject({ code: 'failed' })
    await new Promise((r) => setTimeout(r, 5))
    await nextRequest(children[1])
    children[1].die(1)
    await expect(second).rejects.toMatchObject({ code: 'failed' })
    now += OCR_COOLDOWN_MS - 1
    await expect(ocr.read('/c.png', null)).rejects.toMatchObject({ code: 'unavailable' })
    expect(children).toHaveLength(2)
    now += 1
    const again = ocr.read('/d.png', null)
    await nextRequest(children[2])
    children[2].reply({ id: children[2].requests[0].id, pages: [{ page: null, text: 'D' }] })
    await expect(again).resolves.toEqual([{ page: null, text: 'D' }])
    ocr.close()
  })

  it('l\'aiutante gira a bassa priorità', async () => {
    const { spawn, children } = fakeSpawn()
    const setPriority = vi.fn()
    const ocr = createOcr({ platform: 'darwin', resources: '/risorse', spawn, setPriority })
    const result = ocr.read('/a.png', null)
    await nextRequest(children[0])
    expect(setPriority).toHaveBeenCalledWith(4000, LOW_PRIORITY)
    children[0].reply({ id: children[0].requests[0].id, pages: [] })
    await result
    ocr.close()
    // Se il sistema non lo permette, l'OCR va avanti lo stesso.
    const refused = fakeSpawn()
    const other = createOcr({
      platform: 'darwin',
      resources: '/risorse',
      spawn: refused.spawn,
      setPriority: () => {
        throw new Error('EACCES')
      },
    })
    const read = other.read('/a.png', null)
    await nextRequest(refused.children[0])
    refused.children[0].reply({ id: refused.children[0].requests[0].id, pages: [{ page: null, text: 'A' }] })
    await expect(read).resolves.toEqual([{ page: null, text: 'A' }])
    other.close()
  })

  it('il processo dei documenti si mette a bassa priorità, e se non può va avanti', () => {
    const set = vi.fn()
    lowerPriority(set)
    expect(set).toHaveBeenCalledWith(0, LOW_PRIORITY)
    expect(() =>
      lowerPriority(() => {
        throw new Error('EPERM')
      }),
    ).not.toThrow()
  })

  it('se l\'aiutante non parte due volte l\'OCR è unavailable', async () => {
    const { spawn, children } = fakeSpawn()
    const ocr = createOcr({ platform: 'darwin', resources: '/risorse', spawn })
    const first = ocr.read('/a.png', null)
    const second = ocr.read('/b.png', null)
    await nextRequest(children[0])
    children[0].emit('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }))
    children[0].die(-2)
    await expect(first).rejects.toMatchObject({ code: 'failed' })
    await new Promise((r) => setTimeout(r, 5))
    await nextRequest(children[1])
    children[1].emit('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }))
    await expect(second).rejects.toMatchObject({ code: 'failed' })
    await expect(ocr.read('/c.png', null)).rejects.toMatchObject({ code: 'unavailable' })
    ocr.close()
  })

  it('se spawn lancia subito, la richiesta è unavailable e niente scappa', async () => {
    const spawn = (() => {
      throw new Error('EPERM')
    }) as unknown as typeof import('node:child_process').spawn
    const ocr = createOcr({ platform: 'darwin', resources: '/risorse', spawn })
    await expect(ocr.read('/a.png', null)).rejects.toMatchObject({ code: 'unavailable' })
    await expect(ocr.read('/b.png', null)).rejects.toMatchObject({ code: 'unavailable' })
    ocr.close()
  })

  it('una riga oltre 8 MB senza a capo ferma l\'aiutante: quel file è failed', async () => {
    const { spawn, children } = fakeSpawn()
    const ocr = createOcr({ platform: 'darwin', resources: '/risorse', spawn })
    const first = ocr.read('/a.png', null)
    await nextRequest(children[0])
    children[0].stdout.write('x'.repeat(4 * 1024 * 1024))
    children[0].stdout.write('x'.repeat(4 * 1024 * 1024 + 10))
    await expect(first).rejects.toMatchObject({ code: 'failed' })
    expect(children[0].killed).toBe(true)
    const second = ocr.read('/b.png', null)
    await nextRequest(children[1])
    children[1].reply({ id: children[1].requests[0].id, pages: [{ page: null, text: 'B' }] })
    await expect(second).resolves.toEqual([{ page: null, text: 'B' }])
    ocr.close()
  })

  it('l\'annullamento ferma l\'attesa', async () => {
    const { spawn, children } = fakeSpawn()
    const ocr = createOcr({ platform: 'darwin', resources: '/risorse', spawn })
    const controller = new AbortController()
    const first = ocr.read('/a.png', null, controller.signal)
    const second = ocr.read('/b.png', null)
    await nextRequest(children[0])
    controller.abort()
    await expect(first).rejects.toMatchObject({ name: 'AbortError' })
    // L'aiutante finisce la sua pagina: la risposta tardiva si scarta, poi parte la seconda.
    await new Promise((r) => setTimeout(r, 10))
    expect(children[0].requests).toHaveLength(1)
    const waiting = nextRequest(children[0], 2)
    children[0].reply({ id: children[0].requests[0].id, pages: [{ page: null, text: 'tardi' }] })
    await waiting
    children[0].reply({ id: children[0].requests[1].id, pages: [{ page: null, text: 'B' }] })
    await expect(second).resolves.toEqual([{ page: null, text: 'B' }])
    expect(children[0].killed).toBe(false)
    ocr.close()
  })

  it('una richiesta già annullata non parte', async () => {
    const { spawn, children } = fakeSpawn()
    const ocr = createOcr({ platform: 'darwin', resources: '/risorse', spawn })
    const controller = new AbortController()
    controller.abort()
    await expect(ocr.read('/a.png', null, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(children.every((c) => c.requests.length === 0)).toBe(true)
    ocr.close()
  })

  it('close() ferma l\'aiutante e rifiuta le richieste in attesa', async () => {
    const { spawn, children } = fakeSpawn()
    const ocr = createOcr({ platform: 'darwin', resources: '/risorse', spawn })
    const result = ocr.read('/a.png', null)
    await nextRequest(children[0])
    ocr.close()
    expect(children[0].killed).toBe(true)
    await expect(result).rejects.toMatchObject({ code: 'unavailable' })
    await new Promise((r) => setTimeout(r, 10))
    expect(children).toHaveLength(1)
    await expect(ocr.read('/b.png', null)).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('una richiesta senza risposta scade, e la seguente parte su un aiutante nuovo', async () => {
    const { spawn, children } = fakeSpawn()
    const ocr = createOcr({ platform: 'darwin', resources: '/risorse', spawn, timeoutPerPageMs: 30 })
    const stuck = ocr.read('/a.pdf', [1, 2])
    const next = ocr.read('/b.png', null)
    await nextRequest(children[0])
    const started = Date.now()
    const error = await stuck.catch((e: unknown) => e)
    // 30 ms per pagina, due pagine.
    expect(Date.now() - started).toBeGreaterThanOrEqual(50)
    expect(error).toBeInstanceOf(OcrError)
    expect((error as OcrError).code).toBe('failed')
    expect((error as OcrError).message).toMatch(/tempo/i)
    expect(children[0].killed).toBe(true)
    await new Promise((r) => setTimeout(r, 5))
    expect(children).toHaveLength(2)
    await nextRequest(children[1])
    expect(children[1].requests[0].file).toBe('/b.png')
    children[1].reply({ id: children[1].requests[0].id, pages: [{ page: null, text: 'B' }] })
    await expect(next).resolves.toEqual([{ page: null, text: 'B' }])
    // Lo scadere non conta come caduta: dopo una caduta vera l'OCR resta disponibile.
    const third = ocr.read('/c.png', null)
    await nextRequest(children[1], 2)
    children[1].die(1)
    await expect(third).rejects.toMatchObject({ code: 'failed' })
    const fourth = ocr.read('/d.png', null)
    await nextRequest(children[2])
    children[2].reply({ id: children[2].requests[0].id, pages: [{ page: null, text: 'D' }] })
    await expect(fourth).resolves.toEqual([{ page: null, text: 'D' }])
    ocr.close()
  })

  it('una riga che non è JSON si ignora', async () => {
    const { spawn, children } = fakeSpawn()
    const ocr = createOcr({ platform: 'darwin', resources: '/risorse', spawn })
    const result = ocr.read('/a.png', null)
    await nextRequest(children[0])
    children[0].stdout.write('rumore\n')
    children[0].reply({ id: children[0].requests[0].id, pages: [{ page: null, text: 'ok' }] })
    await expect(result).resolves.toEqual([{ page: null, text: 'ok' }])
    ocr.close()
  })
})
