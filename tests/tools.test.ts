// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isPrivateAddress, pageText, runTool, ToolError } from '../src/main/tools'

let root: string
let folder: string

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'arnia-strumenti-'))
  folder = join(root, 'lavoro')
  mkdirSync(join(folder, 'note'), { recursive: true })
  mkdirSync(join(folder, 'node_modules'))
  writeFileSync(join(folder, 'elenco.txt'), '\uFEFFpane\nLatte fresco\nuova\n')
  writeFileSync(join(folder, 'note', 'idee.md'), '# Idee\nComprare il latte di mandorla\n')
  writeFileSync(join(folder, 'node_modules', 'x.txt'), 'latte nascosto\n')
  writeFileSync(join(folder, 'foto.bin'), Buffer.from([1, 0, 2, 0]))
  writeFileSync(join(root, 'segreto.txt'), 'fuori dalla cartella')
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

const code = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise
    return 'nessun errore'
  } catch (error) {
    return error instanceof ToolError ? error.code : `altro: ${String(error)}`
  }
}

describe('strumenti sui file', () => {
  it('elenca, legge e cerca dentro la cartella di lavoro', async () => {
    expect(await runTool('list_files', {}, { folder })).toBe('elenco.txt\nfoto.bin\nnode_modules/\nnote/')
    expect(await runTool('list_files', { path: 'note' }, { folder })).toBe('idee.md')
    expect(await runTool('read_file', { path: 'elenco.txt' }, { folder })).toBe('pane\nLatte fresco\nuova\n')
    expect(await runTool('read_file', { path: 'note/idee.md' }, { folder })).toBe('# Idee\nComprare il latte di mandorla\n')
    expect(await runTool('search_files', { query: 'LATTE' }, { folder })).toBe(
      'elenco.txt:2: Latte fresco\nnote/idee.md:2: Comprare il latte di mandorla',
    )
    expect(await runTool('search_files', { query: 'zucchero' }, { folder })).toBe('No matches.')
  })

  it('scrive solo dentro la cartella, creando le sottocartelle', async () => {
    expect(await runTool('write_file', { path: 'nuove/lista.txt', content: 'uno\ndue' }, { folder })).toBe(
      'Written nuove/lista.txt (7 characters).',
    )
    expect(readFileSync(join(folder, 'nuove', 'lista.txt'), 'utf8')).toBe('uno\ndue')
  })

  it('rifiuta tutto ciò che esce dalla cartella', async () => {
    expect(await code(runTool('read_file', { path: '../segreto.txt' }, { folder }))).toBe('outside-folder')
    expect(await code(runTool('read_file', { path: join(root, 'segreto.txt') }, { folder }))).toBe('outside-folder')
    expect(await code(runTool('list_files', { path: '..' }, { folder }))).toBe('outside-folder')
    expect(await code(runTool('write_file', { path: '../../fuori.txt', content: 'x' }, { folder }))).toBe('outside-folder')
    expect(await code(runTool('write_file', { path: 'note/../../fuori.txt', content: 'x' }, { folder }))).toBe('outside-folder')
    expect(await code(runTool('read_file', { path: 'elenco.txt' }, {}))).toBe('outside-folder')
  })

  it('spiega gli altri errori', async () => {
    expect(await code(runTool('read_file', { path: 'manca.txt' }, { folder }))).toBe('not-found')
    expect(await code(runTool('read_file', { path: 'foto.bin' }, { folder }))).toBe('not-text')
    expect(await code(runTool('read_file', {}, { folder }))).toBe('bad-arguments')
    expect(await code(runTool('write_file', { path: 'a.txt' }, { folder }))).toBe('bad-arguments')
    expect(await code(runTool('cancella_tutto', {}, { folder }))).toBe('unknown-tool')
  })
})

describe('strumento per le pagine web', () => {
  const page = (body: string, type = 'text/html') => new Response(body, { headers: { 'content-type': type } })

  it('riconosce gli indirizzi che non sono su Internet', () => {
    for (const a of ['127.0.0.1', '10.1.2.3', '192.168.1.10', '172.20.0.1', '169.254.169.254', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) {
      expect([a, isPrivateAddress(a)]).toEqual([a, true])
    }
    for (const a of ['93.184.216.34', '8.8.8.8', '172.32.0.1', '2606:2800:220:1::1']) {
      expect([a, isPrivateAddress(a)]).toEqual([a, false])
    }
  })

  it('restituisce il testo della pagina senza codice', async () => {
    const html = '<html><head><title>T</title><style>p{}</style></head><body><h1>Orari</h1><script>x()</script><p>Aperto &amp; gratuito</p></body></html>'
    expect(pageText(html)).toBe('Orari\nAperto & gratuito')
    const seen: string[] = []
    const text = await runTool(
      'fetch_url',
      { url: 'https://esempio.test/orari' },
      {
        resolveHost: async () => ['93.184.216.34'],
        fetchFn: (async (url: URL) => {
          seen.push(String(url))
          return page(html)
        }) as unknown as typeof fetch,
      },
    )
    expect(text).toBe('Orari\nAperto & gratuito')
    expect(seen).toEqual(['https://esempio.test/orari'])
  })

  it('non raggiunge il computer né la rete locale, nemmeno tramite un rinvio', async () => {
    const never = (async () => {
      throw new Error('non doveva essere contattato')
    }) as unknown as typeof fetch
    expect(await code(runTool('fetch_url', { url: 'http://localhost:11434/api' }, { resolveHost: async () => ['127.0.0.1'], fetchFn: never }))).toBe('blocked-address')
    expect(await code(runTool('fetch_url', { url: 'http://192.168.1.1/' }, { fetchFn: never }))).toBe('blocked-address')
    expect(await code(runTool('fetch_url', { url: 'file:///C:/Windows/win.ini' }, { fetchFn: never }))).toBe('blocked-address')
    expect(await code(runTool('fetch_url', { url: 'non un indirizzo' }, { fetchFn: never }))).toBe('bad-arguments')

    const contacted: string[] = []
    const redirecting = (async (url: URL) => {
      contacted.push(url.hostname)
      return new Response(null, { status: 302, headers: { location: 'http://interno.test/admin' } })
    }) as unknown as typeof fetch
    const resolveHost = async (host: string) => (host === 'interno.test' ? ['10.0.0.5'] : ['93.184.216.34'])
    expect(await code(runTool('fetch_url', { url: 'https://esempio.test/' }, { resolveHost, fetchFn: redirecting }))).toBe('blocked-address')
    expect(contacted).toEqual(['esempio.test'])
  })

  it('spiega gli errori del sito', async () => {
    const resolveHost = async () => ['93.184.216.34']
    const missing = (async () => new Response('no', { status: 404 })) as unknown as typeof fetch
    expect(await code(runTool('fetch_url', { url: 'https://esempio.test/x' }, { resolveHost, fetchFn: missing }))).toBe('web')
    const image = (async () => page('…', 'image/png')) as unknown as typeof fetch
    expect(await code(runTool('fetch_url', { url: 'https://esempio.test/x.png' }, { resolveHost, fetchFn: image }))).toBe('not-text')
  })
})
