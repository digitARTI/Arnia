// Connettore per i servizi compatibili OpenAI: servizi a chiave e AI in locale.
import { textLimited } from './http'
import type { Localized } from './modules'

export interface Profile {
  id: string
  name: Localized
  baseUrl: string
  /** Vero se i dati restano sul computer. */
  local: boolean
}

// Per ora solo i programmi di AI in locale. I servizi a chiave arrivano con il portachiavi (attività 1.20).
export const PROFILES: Profile[] = [
  {
    id: 'ollama',
    name: { it: 'Ollama, sul computer', en: 'Ollama, on this computer' },
    baseUrl: 'http://localhost:11434/v1',
    local: true,
  },
  {
    id: 'lmstudio',
    name: { it: 'LM Studio, sul computer', en: 'LM Studio, on this computer' },
    baseUrl: 'http://localhost:1234/v1',
    local: true,
  },
]

// Servizi a chiave proposti quando se ne aggiunge uno. Gli indirizzi sono quelli
// compatibili OpenAI dichiarati dai fornitori; non sono stati provati con una chiave reale.
export const PRESETS: { id: string; name: Localized; baseUrl: string }[] = [
  { id: 'openai', name: { it: 'OpenAI', en: 'OpenAI' }, baseUrl: 'https://api.openai.com/v1' },
  { id: 'anthropic', name: { it: 'Anthropic', en: 'Anthropic' }, baseUrl: 'https://api.anthropic.com/v1' },
  {
    id: 'google',
    name: { it: 'Google Gemini', en: 'Google Gemini' },
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
  },
  { id: 'openrouter', name: { it: 'OpenRouter', en: 'OpenRouter' }, baseUrl: 'https://openrouter.ai/api/v1' },
  { id: 'custom', name: { it: 'Altro servizio compatibile', en: 'Other compatible service' }, baseUrl: '' },
]

/** Una richiesta del modello di usare uno strumento. Gli argomenti sono testo JSON, come li scrive il modello. */
export interface ToolCall {
  id: string
  name: string
  arguments: string
}

export interface ToolSpec {
  name: string
  description: string
  /** Schema JSON dei parametri. */
  parameters: Record<string, unknown>
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  /** Su un messaggio del modello: gli strumenti che ha chiesto di usare. */
  toolCalls?: ToolCall[]
  /** Su un messaggio 'tool': la richiesta a cui risponde. */
  toolCallId?: string
}

export interface ChatRequest {
  baseUrl: string
  apiKey?: string
  model: string
  messages: ChatMessage[]
  temperature?: number
  tools?: ToolSpec[]
  /** Chiede al servizio una risposta che sia un oggetto di dati. */
  json?: boolean
}

export interface ChatResult {
  text: string
  toolCalls?: ToolCall[]
  usage?: { inputTokens: number; outputTokens: number }
}

export type LlmErrorCode = 'unreachable' | 'http' | 'bad-response'

export class LlmError extends Error {
  constructor(
    public code: LlmErrorCode,
    message: string,
    public status?: number,
  ) {
    super(message)
  }
}

type Fetch = typeof fetch

/** Quanto può essere lungo il corpo di un errore o l'elenco dei modelli. */
const MAX_SMALL_BODY = 1024 * 1024
/** Quanto può essere lunga, in tutto, una risposta in streaming. */
const MAX_STREAM_BYTES = 32 * 1024 * 1024

interface WireToolDelta {
  index?: number
  id?: string
  function?: { name?: string; arguments?: string }
}

/** Il messaggio nella forma che i servizi compatibili OpenAI si aspettano. */
function wireMessage(m: ChatMessage): Record<string, unknown> {
  if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId, content: m.content }
  if (m.toolCalls?.length) {
    return {
      role: m.role,
      content: m.content,
      tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments || '{}' } })),
    }
  }
  return { role: m.role, content: m.content }
}

function headers(apiKey?: string): Record<string, string> {
  return { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) }
}

async function request(fetchFn: Fetch, url: string, init: RequestInit): Promise<Response> {
  let response: Response
  try {
    // Nessun reindirizzamento: la chiave va solo all'indirizzo scelto dalla persona.
    response = await fetchFn(url, { ...init, redirect: 'error' })
  } catch (error) {
    if (init.signal?.aborted) throw error
    throw new LlmError('unreachable', error instanceof Error ? error.message : String(error))
  }
  if (!response.ok) {
    const body = (await textLimited(response, 64 * 1024).catch(() => ({ text: '' }))).text
    let message = body.slice(0, 300)
    try {
      const parsed = JSON.parse(body) as { error?: { message?: string } | string }
      message = (typeof parsed.error === 'string' ? parsed.error : parsed.error?.message) ?? message
    } catch {
      // il corpo non è JSON: resta il testo grezzo
    }
    throw new LlmError('http', message, response.status)
  }
  return response
}

export async function listModels(
  baseUrl: string,
  apiKey?: string,
  signal?: AbortSignal,
  fetchFn: Fetch = fetch,
): Promise<string[]> {
  const response = await request(fetchFn, `${baseUrl}/models`, { headers: headers(apiKey), signal })
  const { text, cut } = await textLimited(response, MAX_SMALL_BODY)
  if (cut) throw new LlmError('bad-response', 'elenco dei modelli troppo lungo')
  let data: { data?: { id?: unknown }[] }
  try {
    data = JSON.parse(text) as { data?: { id?: unknown }[] }
  } catch {
    throw new LlmError('bad-response', 'elenco dei modelli non valido')
  }
  if (!Array.isArray(data.data)) throw new LlmError('bad-response', 'elenco dei modelli non valido')
  return data.data.map((m) => m.id).filter((id): id is string => typeof id === 'string')
}

/** Invia la conversazione e chiama onDelta a ogni frammento di risposta. */
export async function streamChat(
  req: ChatRequest,
  onDelta: (text: string) => void,
  signal?: AbortSignal,
  fetchFn: Fetch = fetch,
): Promise<ChatResult> {
  const response = await request(fetchFn, `${req.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: headers(req.apiKey),
    signal,
    body: JSON.stringify({
      model: req.model,
      messages: req.messages.map(wireMessage),
      temperature: req.temperature,
      tools: req.tools?.length ? req.tools.map((tool) => ({ type: 'function', function: tool })) : undefined,
      response_format: req.json ? { type: 'json_object' } : undefined,
      stream: true,
      stream_options: { include_usage: true },
    }),
  })
  if (!response.body) throw new LlmError('bad-response', 'risposta senza contenuto')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const result: ChatResult = { text: '' }
  let buffer = ''
  // Le richieste di strumenti, nell'ordine in cui sono comparse, e quella aperta per ogni indice:
  // i frammenti di richieste diverse possono arrivare alternati.
  const calls: ToolCall[] = []
  const open = new Map<number, ToolCall>()
  let received = 0
  const handle = (line: string) => {
    if (!line.startsWith('data:')) return
    const payload = line.slice(5).trim()
    if (!payload || payload === '[DONE]') return
    let chunk: {
      choices?: { delta?: { content?: string | null; tool_calls?: WireToolDelta[] | null } }[]
      usage?: { prompt_tokens?: number; completion_tokens?: number } | null
      error?: { message?: string }
    }
    try {
      chunk = JSON.parse(payload)
    } catch {
      return
    }
    if (chunk.error) throw new LlmError('bad-response', chunk.error.message ?? 'errore del servizio')
    const delta = chunk.choices?.[0]?.delta?.content
    if (delta) {
      result.text += delta
      onDelta(delta)
    }
    for (const part of chunk.choices?.[0]?.delta?.tool_calls ?? []) {
      // Una richiesta può arrivare a pezzi (stesso indice) oppure intera. Alcuni programmi danno
      // lo stesso indice a richieste diverse: un nuovo identificativo ne apre comunque una nuova.
      const index = typeof part.index === 'number' ? part.index : 0
      const current = open.get(index)
      if (current && (!part.id || part.id === current.id)) {
        current.name += part.function?.name ?? ''
        current.arguments += part.function?.arguments ?? ''
      } else {
        const call = { id: part.id || `call_${calls.length + 1}`, name: part.function?.name ?? '', arguments: part.function?.arguments ?? '' }
        calls.push(call)
        open.set(index, call)
      }
    }
    if (chunk.usage) {
      result.usage = {
        inputTokens: chunk.usage.prompt_tokens ?? 0,
        outputTokens: chunk.usage.completion_tokens ?? 0,
      }
    }
  }
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    received += value.length
    if (received > MAX_STREAM_BYTES) {
      await reader.cancel().catch(() => {})
      throw new LlmError('bad-response', 'risposta troppo lunga')
    }
    const text = decoder.decode(value, { stream: true })
    buffer += text
    // Si divide solo quando arriva un a capo: ridividere un buffer lungo a ogni pezzo costa tempo quadratico.
    if (!text.includes('\n')) continue
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) handle(line.trim())
  }
  handle(buffer.trim())
  const toolCalls = calls.filter((c) => c.name)
  if (toolCalls.length > 0) result.toolCalls = toolCalls
  return result
}
