// Un finto modello che si presenta al posto di Ollama (http://localhost:11434/v1), per una prova che non spende
// e non ha bisogno di un modello installato. Parte solo se Ollama non c'è: la porta deve essere libera.
// Risponde come un servizio compatibile OpenAI: /v1/models e /v1/chat/completions, anche in streaming.
// Se nella cartella della prova c'è il file "modello-spento", risponde 503: è la giornata con il modello spento.
import { existsSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'

export const PORTA_OLLAMA = 11434
export const NOME_FINTO = 'prova-settimana'

const corpo = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    let testo = ''
    req.setEncoding('utf8')
    req.on('data', (pezzo: string) => {
      testo += pezzo
      if (testo.length > 4 * 1024 * 1024) req.destroy()
    })
    req.on('end', () => resolve(testo))
    req.on('error', reject)
  })

/** La risposta del finto modello: una frase breve che cita l'inizio dell'ultimo messaggio. */
export function risposta(messaggi: { role: string; content?: unknown }[]): string {
  const ultimo = [...messaggi].reverse().find((m) => m.role === 'user')
  const testo = typeof ultimo?.content === 'string' ? ultimo.content : JSON.stringify(ultimo?.content ?? '')
  const inizio = testo.replace(/\s+/g, ' ').trim().slice(0, 60)
  return `Ricevuto: ${inizio}`
}

function gestisci(spento: () => boolean) {
  return (req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      if (spento()) {
        res.writeHead(503, { 'content-type': 'text/plain' }).end('modello spento per la prova')
        return
      }
      const url = req.url ?? ''
      if (req.method === 'GET' && (url.endsWith('/models') || url.endsWith('/api/tags'))) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ object: 'list', data: [{ id: NOME_FINTO, object: 'model' }], models: [{ name: NOME_FINTO, model: NOME_FINTO }] }))
        return
      }
      if (req.method !== 'POST' || !url.endsWith('/chat/completions')) {
        res.writeHead(404).end()
        return
      }
      const richiesta = JSON.parse(await corpo(req)) as { stream?: boolean; messages?: { role: string; content?: unknown }[] }
      const testo = risposta(richiesta.messages ?? [])
      const uso = { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 }
      if (!richiesta.stream) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ id: 'finto', object: 'chat.completion', model: NOME_FINTO, choices: [{ index: 0, message: { role: 'assistant', content: testo }, finish_reason: 'stop' }], usage: uso }))
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      const manda = (x: unknown) => res.write(`data: ${JSON.stringify(x)}\n\n`)
      for (const pezzo of testo.match(/.{1,12}/gs) ?? []) manda({ choices: [{ index: 0, delta: { content: pezzo } }] })
      manda({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })
      manda({ choices: [], usage: uso })
      res.end('data: [DONE]\n\n')
    })().catch(() => res.destroy())
  }
}

function ascolta(server: Server, host: string, porta: number): Promise<boolean> {
  return new Promise((resolve) => {
    server.once('error', () => resolve(false))
    server.listen(porta, host, () => resolve(true))
  })
}

/**
 * Avvia il finto modello su 127.0.0.1 e ::1 (Arnia chiama "localhost"). Restituisce null se la porta è occupata,
 * per esempio da Ollama vero.
 */
export async function avviaFintoModello(fileSpento: string, porta = PORTA_OLLAMA): Promise<{ chiudi: () => Promise<void> } | null> {
  const spento = () => existsSync(fileSpento)
  const v4 = createServer(gestisci(spento))
  if (!(await ascolta(v4, '127.0.0.1', porta))) return null
  const v6 = createServer(gestisci(spento))
  const conV6 = await ascolta(v6, '::1', porta)
  const chiudi = (s: Server) => new Promise<void>((resolve) => s.close(() => resolve()))
  return { chiudi: async () => void (await Promise.all([chiudi(v4), ...(conV6 ? [chiudi(v6)] : [])])) }
}

/** Vero se Ollama (o qualcosa al suo posto) risponde; con l'elenco dei modelli. */
export async function modelliOllama(porta = PORTA_OLLAMA): Promise<string[] | null> {
  try {
    const r = await fetch(`http://127.0.0.1:${porta}/api/tags`, { signal: AbortSignal.timeout(2000) })
    if (!r.ok) return null
    const dati = (await r.json()) as { models?: { name?: string; model?: string }[] }
    return (dati.models ?? []).map((m) => m.name ?? m.model ?? '').filter(Boolean)
  } catch {
    return null
  }
}
