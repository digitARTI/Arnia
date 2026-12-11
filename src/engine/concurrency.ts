// Concorrenza delle automazioni (docs/tappa-3.md, 4.6). Solo decisioni, senza stato: il distributore
// (automations.ts) conta e chiede qui che cosa fare.

/** Quante esecuzioni possono aspettare in fila per un'automazione "una alla volta, le altre in fila". */
export const MAX_QUEUED = 10
/** "Esecuzioni automatiche insieme al massimo": da 1 a 5, predefinito 2 (decisione 11.6). */
export const DEFAULT_GLOBAL = 2

export type Policy = 'queue' | 'skip' | 'parallel'

/** Che cosa fare di un'esecuzione appena arrivata, date quelle dell'automazione in corso e in fila. */
export function onArrival(policy: Policy, maxParallel: number, running: number, queued: number): 'queue' | 'skip' | 'queue-full' {
  if (policy === 'skip') return running + queued > 0 ? 'skip' : 'queue'
  if (policy === 'parallel') return queued >= MAX_QUEUED && running >= limitOf(policy, maxParallel) ? 'queue-full' : 'queue'
  return queued >= MAX_QUEUED ? 'queue-full' : 'queue'
}

/** Quante esecuzioni della stessa automazione possono lavorare insieme. */
export function limitOf(policy: Policy, maxParallel: number): number {
  return policy === 'parallel' ? Math.min(Math.max(Math.round(maxParallel), 1), 3) : 1
}

/** Il limite globale dalle impostazioni, entro 1-5. */
export function globalLimit(setting: unknown): number {
  return typeof setting === 'number' && Number.isFinite(setting) ? Math.min(Math.max(Math.round(setting), 1), 5) : DEFAULT_GLOBAL
}

/** Vero se un'esecuzione in fila può partire ora. Le esecuzioni a mano non contano (una per finestra). */
export function canStart(policy: Policy, maxParallel: number, runningOfAutomation: number, runningAutomations: number, global: number): boolean {
  return runningOfAutomation < limitOf(policy, maxParallel) && runningAutomations < global
}
