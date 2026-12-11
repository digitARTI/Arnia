// Ripetizione delle chiamate ai modelli (docs/tappa-3.md, 4.1). Ogni chiamata ha un identificativo
// deterministico (`site`): la prima volta si fa davvero e si registra, risultato o errore, insieme alla
// spesa; alla ripresa dopo un arresto la stessa chiamata restituisce ciò che era registrato, senza rete.
import { createHash } from 'node:crypto'
import { callCost, type ModelCall } from '../shared/engine'
import type { ChatResult } from '../shared/openai'
import type { RunPorts } from './runner'
import { dayKey, type SpendGuard } from './spend'
import type { Store } from './store'

/** Una risposta più lunga si salva troncata e non si può ripetere: alla ripresa quel punto si ferma (3.4). */
export const MAX_RECORDED_CHARS = 1_000_000

export interface ReplayDeps {
  store: Store
  runId: string
  /** null per le esecuzioni a mano: la loro spesa va sotto ''. */
  automationId: string | null
  now: () => number
  local(profile: string): boolean
  /** Il controllo dei limiti di spesa del giorno e del mese, prima di ogni chiamata in rete. */
  guard?: SpendGuard
  /** Dice quando una risposta viene dal registro invece che dal servizio (per `replayed` dei passi). */
  onSource?(site: string, from: 'record'): void
}

/** L'impronta della richiesta: se alla ripresa cambia, l'esecuzione ha preso un'altra strada. */
export function requestHash(call: ModelCall): string {
  const { profile, model, temperature, messages, tools, json } = call
  return createHash('sha256')
    .update(JSON.stringify({ profile, model, temperature: temperature ?? null, messages, tools: tools ?? null, json: json === true }))
    .digest('hex')
}

/** L'errore che un servizio ha dato, nella forma che il motore conosce: { code, message, status? }. */
function shapeOf(error: unknown): { code: string; message: string; status?: number } {
  const e = (error ?? {}) as { code?: unknown; message?: unknown; status?: unknown }
  return {
    code: typeof e.code === 'string' ? e.code : 'unknown',
    message: typeof e.message === 'string' ? e.message : String(error),
    ...(typeof e.status === 'number' ? { status: e.status } : {}),
  }
}

export function replayChat(deps: ReplayDeps, chat: RunPorts['chat']): RunPorts['chat'] {
  return async (call, onDelta, signal) => {
    const site = call.site
    if (!site) return chat(call, onDelta, signal)
    const hash = requestHash(call)
    const recorded = deps.store.llmCall(deps.runId, site)
    if (recorded) {
      if (recorded.request_hash !== hash) throw { code: 'replay-diverged', message: `The request at ${site} is not the one recorded.` }
      deps.onSource?.(site, 'record')
      if (recorded.status === 'failed') throw JSON.parse(recorded.error_json ?? '{}') as unknown
      const result = JSON.parse(recorded.result_json ?? '{}') as ChatResult & { truncated?: boolean }
      if (result.truncated) throw { code: 'replay-diverged', message: `The answer at ${site} was too long to be kept.` }
      // Il testo arriva come un solo spezzone, così l'interfaccia lo mostra come la prima volta.
      if (result.text) onDelta(result.text)
      return result
    }

    const local = deps.local(call.profile)
    const base = { runId: deps.runId, site, requestHash: hash, profile: call.profile, model: call.model, local }
    const blocked = local ? null : (deps.guard?.(call) ?? null)
    if (blocked) {
      // Anche il limite si registra: dopo di lui il modulo può passare alla riserva (3.13), e alla ripresa,
      // magari il giorno dopo, la stessa chiamata deve dare lo stesso esito, così la strada resta quella già pagata.
      const error = { code: 'max-cost', cause: blocked, message: `Spending limit reached (${blocked}).` }
      deps.store.recordLlm({ ...base, status: 'failed', error, at: deps.now() })
      throw error
    }

    let result: ChatResult
    try {
      result = await chat(call, onDelta, signal)
    } catch (error) {
      // Fermata dalla persona: non è un esito del servizio, alla ripresa la chiamata si rifà.
      if (signal.aborted) throw error
      deps.store.recordLlm({ ...base, status: 'failed', error: shapeOf(error), at: deps.now() })
      throw error
    }
    if (signal.aborted) return result
    const at = deps.now()
    const spent = callCost(call, result, local)
    const kept = JSON.stringify(result).length > MAX_RECORDED_CHARS ? { text: result.text.slice(0, MAX_RECORDED_CHARS), truncated: true } : result
    // Risultato e spesa nella stessa transazione: un arresto non lascia una chiamata contata a metà.
    deps.store.transaction(() => {
      deps.store.recordLlm({ ...base, status: 'ok', result: kept, inputTokens: spent.inputTokens, outputTokens: spent.outputTokens, cost: spent.cost, at })
      deps.store.addSpend(dayKey(at), deps.automationId ?? '', spent.cost)
      deps.store.addRunCost(deps.runId, spent.cost)
    })
    return result
  }
}
