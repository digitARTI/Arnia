// @vitest-environment node
import { listModels, streamChat } from '../src/shared/openai'
import { readLimited } from '../src/shared/http'

const req = { baseUrl: 'http://x/v1', model: 'm', messages: [{ role: 'user' as const, content: 'ciao' }] }

const sse = (lines: string[]) =>
  (async () => new Response(lines.map((l) => `data: ${l}\n`).join(''))) as unknown as typeof fetch

/** Un corpo che non finisce mai: un servizio ostile o guasto. */
const endless = (chunk = 'x'.repeat(64 * 1024)) =>
  new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new TextEncoder().encode(chunk))
    },
  })

describe('richieste degli strumenti a pezzi (F7)', () => {
  it('ricompone due richieste i cui frammenti arrivano alternati', async () => {
    const result = await streamChat(
      req,
      () => {},
      undefined,
      sse([
        '{"choices":[{"delta":{"tool_calls":[{"index":0,"id":"a","function":{"name":"read_file","arguments":"{\\"path\\""}}]}}]}',
        '{"choices":[{"delta":{"tool_calls":[{"index":1,"id":"b","function":{"name":"list_files","arguments":"{\\"path\\""}}]}}]}',
        '{"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":":\\"a.txt\\"}"}}]}}]}',
        '{"choices":[{"delta":{"tool_calls":[{"index":1,"function":{"arguments":":\\"note\\"}"}}]}}]}',
        '[DONE]',
      ]),
    )
    expect(result.toolCalls).toEqual([
      { id: 'a', name: 'read_file', arguments: '{"path":"a.txt"}' },
      { id: 'b', name: 'list_files', arguments: '{"path":"note"}' },
    ])
  })

  it('un nuovo identificativo con lo stesso indice apre comunque una nuova richiesta', async () => {
    const result = await streamChat(
      req,
      () => {},
      undefined,
      sse([
        '{"choices":[{"delta":{"tool_calls":[{"index":0,"id":"a","function":{"name":"f","arguments":"{}"}}]}}]}',
        '{"choices":[{"delta":{"tool_calls":[{"index":0,"id":"b","function":{"name":"g","arguments":"{}"}}]}}]}',
      ]),
    )
    expect(result.toolCalls?.map((c) => c.id)).toEqual(['a', 'b'])
  })
})

describe('richieste ai modelli', () => {
  it('non seguono i reindirizzamenti: la chiave va solo all’indirizzo scelto', async () => {
    const seen: RequestInit[] = []
    const spy = (async (_url: string, init: RequestInit) => {
      seen.push(init)
      return init.method === 'POST' ? new Response('data: [DONE]\n') : new Response('{"data":[]}')
    }) as unknown as typeof fetch
    await streamChat(req, () => {}, undefined, spy)
    await listModels('http://x/v1', 'k', undefined, spy)
    expect(seen.map((init) => init.redirect)).toEqual(['error', 'error'])
  })

  it('un errore con un corpo senza fine non blocca', async () => {
    const hostile = (async () => new Response(endless(), { status: 500 })) as unknown as typeof fetch
    await expect(streamChat(req, () => {}, undefined, hostile)).rejects.toMatchObject({ code: 'http', status: 500 })
  }, 5000)

  it('un elenco dei modelli senza fine non blocca', async () => {
    const hostile = (async () => new Response(endless())) as unknown as typeof fetch
    await expect(listModels('http://x/v1', undefined, undefined, hostile)).rejects.toMatchObject({ code: 'bad-response' })
  }, 5000)

  it('una risposta in streaming senza fine riga e senza fine non riempie la memoria', async () => {
    const hostile = (async () => new Response(endless())) as unknown as typeof fetch
    await expect(streamChat(req, () => {}, undefined, hostile)).rejects.toMatchObject({ code: 'bad-response' })
  }, 10_000)
})

describe('lettura limitata', () => {
  it('legge fino al limite e poi smette', async () => {
    const read = await readLimited(new Response(endless('abc')), 10)
    expect(read).toEqual({ bytes: new TextEncoder().encode('abcabcabca'), cut: true })
    expect(await readLimited(new Response('ciao'), 10)).toEqual({ bytes: new TextEncoder().encode('ciao'), cut: false })
  })
})
