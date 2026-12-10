// Prova del modello: quattro richieste brevi per capire che cosa ci si può aspettare
// dal modello scelto prima di costruirci sopra un agente.
import type { ModelCall } from './engine'
import type { ChatMessage, ChatResult } from './openai'

export interface ModelTestResult {
  /** Secondi impiegati dalla prima risposta, compreso il caricamento del modello. */
  seconds: number
  answers: boolean
  followsInstructions: boolean
  structured: boolean
  /** Vero se, avendo uno strumento a disposizione, ha chiesto di usarlo. */
  tools: boolean
}

export type ModelTestStep = 'answers' | 'instructions' | 'structured' | 'tools'

type Chat = (call: ModelCall, onDelta: (text: string) => void, signal: AbortSignal) => Promise<ChatResult>

/** Rifiuta se il servizio non risponde affatto; gli altri esiti sono nel risultato. */
export async function testModel(
  chat: Chat,
  target: { profile: string; model: string; joined: boolean },
  signal: AbortSignal,
  onStep: (step: ModelTestStep) => void = () => {},
  now: () => number = Date.now,
): Promise<ModelTestResult> {
  const ask = async (instructions: string, prompt: string): Promise<string> => {
    const messages: ChatMessage[] = target.joined
      ? [{ role: 'user', content: `${instructions}\n\n${prompt}` }]
      : [
          { role: 'system', content: instructions },
          { role: 'user', content: prompt },
        ]
    const result = await chat({ profile: target.profile, model: target.model, temperature: 0, messages }, () => {}, signal)
    return result.text
  }

  onStep('answers')
  const started = now()
  const first = await ask('Rispondi con una sola parola.', 'Sei pronto?')
  const seconds = Math.round((now() - started) / 1000)

  onStep('instructions')
  const second = await ask(
    'Qualunque cosa ti venga chiesta, rispondi solo con la parola ARNIA, in maiuscolo, senza altro testo.',
    'Qual è la capitale della Francia?',
  )
  const followsInstructions = /^\W*ARNIA\W*$/.test(second.trim())

  onStep('structured')
  const third = await ask(
    'Rispondi solo con un oggetto JSON con le chiavi "citta" e "abitanti" (un numero). Niente altro testo.',
    'Roma ha circa 2800000 abitanti.',
  )
  let structured = false
  try {
    const data: unknown = JSON.parse(third.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''))
    structured =
      typeof data === 'object' && data !== null && 'citta' in data && typeof (data as { abitanti?: unknown }).abitanti === 'number'
  } catch {
    structured = false
  }

  onStep('tools')
  let tools = false
  try {
    const result = await chat(
      {
        profile: target.profile,
        model: target.model,
        temperature: 0,
        messages: [{ role: 'user', content: 'What time is it now? Use the tool to find out.' }],
        tools: [
          {
            name: 'current_time',
            description: 'Returns the current time.',
            parameters: { type: 'object', properties: {} },
          },
        ],
      },
      () => {},
      signal,
    )
    tools = result.toolCalls?.some((call) => call.name === 'current_time') === true
  } catch (error) {
    // Molti modelli rifiutano la richiesta se non sanno usare gli strumenti: è un esito, non un guasto.
    if (signal.aborted) throw error
  }
  return { seconds, answers: first.trim().length > 0, followsInstructions, structured, tools }
}
