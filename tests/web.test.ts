// @vitest-environment node
import { createServer, type Server } from 'node:http'
import { isPrivateAddress, pinnedFetch, runTool } from '../src/main/tools'

const endless = () =>
  new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new TextEncoder().encode('<p>' + 'parola '.repeat(10_000) + '</p>'))
    },
  })

describe('indirizzi che non sono su Internet (SSRF)', () => {
  it('blocca anche gli intervalli speciali e le forme IPv6 che contengono un indirizzo IPv4', () => {
    for (const a of [
      '100.64.0.1', '100.127.255.254', '198.18.0.1', '198.19.255.1', '192.0.0.8', '192.0.2.1', '198.51.100.7', '203.0.113.9',
      '64:ff9b::a00:1', '64:ff9b::808:808', '::a00:1', '::ffff:a00:1', '::ffff:7f00:1', 'fec0::1', 'feff::1', 'ff02::1', '0:0:0:0:0:0:0:1',
    ]) {
      expect([a, isPrivateAddress(a)]).toEqual([a, true])
    }
    for (const a of ['100.63.255.255', '100.128.0.1', '198.20.0.1', '192.0.1.1', '2a00:1450:4002::1', '::ffff:808:808']) {
      expect([a, isPrivateAddress(a)]).toEqual([a, false])
    }
  })

  it('si collega all’indirizzo controllato: il nome del sito si risolve una volta sola', async () => {
    const resolved: string[] = []
    const used: string[] = []
    // Un DNS che cambia risposta (DNS rebinding): la prima volta pubblico, poi il computer stesso.
    const resolveHost = async (host: string) => {
      resolved.push(host)
      return resolved.length === 1 ? ['93.184.216.34'] : ['127.0.0.1']
    }
    const fetchFn = (async (_url: URL, init: { address: string }) => {
      used.push(init.address)
      return new Response('ok', { headers: { 'content-type': 'text/plain' } })
    }) as never
    expect(await runTool('fetch_url', { url: 'https://cambia.test/' }, { resolveHost, fetchFn })).toBe('ok')
    expect(resolved).toEqual(['cambia.test'])
    expect(used).toEqual(['93.184.216.34'])
  })

  it('il collegamento predefinito va all’indirizzo dato, senza chiedere di nuovo al DNS', async () => {
    const server: Server = createServer((req, res) => res.writeHead(200, { 'content-type': 'text/plain' }).end(`host=${req.headers.host}`))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const port = (server.address() as { port: number }).port
      const response = await pinnedFetch(new URL(`http://sito-che-non-esiste.invalid:${port}/`), { address: '127.0.0.1', headers: {} })
      expect(response.status).toBe(200)
      expect(await response.text()).toBe(`host=sito-che-non-esiste.invalid:${port}`)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})

describe('pagine troppo grandi', () => {
  it('una pagina senza fine si legge fino al limite e poi si smette', async () => {
    const fetchFn = (async () => new Response(endless(), { headers: { 'content-type': 'text/html' } })) as never
    const text = await runTool('fetch_url', { url: 'https://grande.test/' }, { resolveHost: async () => ['93.184.216.34'], fetchFn })
    expect(text.startsWith('parola parola')).toBe(true)
    expect(text).toMatch(/Text cut/)
  }, 8000)
})
