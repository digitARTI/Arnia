// Un finto servizio compatibile OpenAI, per le prove end-to-end: risponde da solo, in streaming,
// senza rete né modelli veri. Se la richiesta offre lo strumento write_file e non c'è ancora
// un risultato di strumento, chiede di scrivere un file; altrimenti risponde con un testo fisso.
// Con `eco` ripete invece tutto ciò che ha ricevuto (istruzioni e domanda): così una prova legge nella risposta
// ciò che i moduli prima del Modello gli hanno passato.
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export type Richiesta = { model: string; messages: { role: string; content?: unknown }[]; tools?: { function: { name: string } }[] }

export type FintoModello = {
  baseUrl: string
  richieste: Richiesta[]
  chiudi: () => Promise<void>
}

export const RISPOSTA = 'Il cielo sereno di giorno è azzurro.'
export const FILE_SCRITTO = { path: 'nota.txt', content: 'Le api vivono in colonie.' }

const body = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    let text = ''
    req.setEncoding('utf8')
    req.on('data', (part: string) => (text += part))
    req.on('end', () => resolve(text))
    req.on('error', reject)
  })

/** Il testo di tutti i messaggi ricevuti, uno per riga. */
const ricevuto = (richiesta: Richiesta): string =>
  richiesta.messages.map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? ''))).join('\n')

export async function avviaFintoModello(opzioni: { eco?: boolean } = {}): Promise<FintoModello> {
  const richieste: Richiesta[] = []
  const server: Server = createServer((req, res) => {
    void (async () => {
      if (req.method === 'GET' && req.url?.endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: [{ id: 'finto' }] }))
        return
      }
      if (req.method !== 'POST' || !req.url?.endsWith('/chat/completions')) {
        res.writeHead(404).end()
        return
      }
      const richiesta = JSON.parse(await body(req)) as Richiesta
      richieste.push(richiesta)
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      const send = (chunk: unknown) => res.write(`data: ${JSON.stringify(chunk)}\n\n`)
      const canWrite = richiesta.tools?.some((t) => t.function.name === 'write_file')
      const hasToolResult = richiesta.messages.some((m) => m.role === 'tool')
      if (canWrite && !hasToolResult) {
        send({
          choices: [
            {
              delta: {
                tool_calls: [
                  { index: 0, id: 'call_1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify(FILE_SCRITTO) } },
                ],
              },
            },
          ],
        })
      } else {
        // A pezzi, come un modello vero.
        const testo = opzioni.eco ? ricevuto(richiesta) : RISPOSTA
        for (const piece of testo.match(/[\s\S]{1,8}/g) ?? []) send({ choices: [{ delta: { content: piece } }] })
      }
      send({ choices: [], usage: { prompt_tokens: 12, completion_tokens: 8 } })
      res.end('data: [DONE]\n\n')
    })().catch(() => res.destroy())
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    richieste,
    chiudi: () => new Promise((resolve) => server.close(() => resolve())),
  }
}
