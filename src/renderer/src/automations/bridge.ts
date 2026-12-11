// Il ponte tra l'interfaccia e i canali delle automazioni del preload. Ogni risposta si controlla: un canale che
// il principale non ha ancora registrato, o una risposta di forma sbagliata, diventano un valore vuoto o un
// "non disponibile", mai un'eccezione che lascerebbe il pannello senza parole.
import type { AskAnswer } from '../../../shared/protocol'
import type {
  AutomationItem,
  AutomationList,
  AutomationServices,
  CleanupResult,
  ConfirmItem,
  HistoryPage,
  HistoryRow,
  LoginStatus,
  PanelTarget,
  PendingItem,
  Result,
  RunDetail,
} from './api'

type Fn = (...args: unknown[]) => unknown
/** Le funzioni del preload, se ci sono: con un preload vecchio alcune mancano. */
export type AutomationBridge = Partial<Record<string, Fn>>

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const hasId = (value: unknown): value is { id: string } => isObject(value) && typeof value.id === 'string' && value.id.length > 0
const UNAVAILABLE = { ok: false as const, code: 'unavailable' }

async function call(bridge: AutomationBridge, name: string, ...args: unknown[]): Promise<unknown> {
  const fn = bridge[name]
  if (typeof fn !== 'function') throw new Error('unavailable')
  return await fn(...args)
}

/** Chiama e, se non va, restituisce il ripiego. */
async function safe<T>(bridge: AutomationBridge, fallback: T, read: (value: unknown) => T, name: string, ...args: unknown[]): Promise<T> {
  try {
    return read(await call(bridge, name, ...args))
  } catch {
    return fallback
  }
}

const result = (value: unknown): Result =>
  isObject(value) && value.ok === true ? { ok: true } : { ok: false, code: isObject(value) && typeof value.code === 'string' ? value.code : 'failed' }

const withRun = (value: unknown): { ok: true; runId?: string } | { ok: false; code: string } =>
  isObject(value) && value.ok === true
    ? typeof value.runId === 'string'
      ? { ok: true, runId: value.runId }
      : { ok: true }
    : { ok: false, code: isObject(value) && typeof value.code === 'string' ? value.code : 'failed' }

const listOf = <T>(value: unknown, key?: string): T[] => {
  const list = key && isObject(value) ? value[key] : value
  return Array.isArray(list) ? (list.filter(hasId) as T[]) : []
}

export function automationServices(bridge: AutomationBridge): AutomationServices {
  const listen = (name: string, handler: (message: unknown) => void): (() => void) => {
    const fn = bridge[name]
    if (typeof fn !== 'function') return () => {}
    const stop = fn(handler)
    return typeof stop === 'function' ? (stop as () => void) : () => {}
  }
  return {
    list: () =>
      safe<AutomationList>(bridge, { items: [], paused: false }, (v) => ({ items: listOf<AutomationItem>(v, 'items'), paused: isObject(v) && v.paused === true }), 'listAutomations'),
    // Il principale vuole l'innesco con i suoi campi accanto a kind: { kind: 'schedule', repeat, times }.
    activate: ({ trigger, ...request }) =>
      safe(bridge, UNAVAILABLE, result, 'activateAutomation', { ...request, trigger: { ...(isObject(trigger.config) ? trigger.config : {}), kind: trigger.kind } }),
    saveOptions: (options) => safe(bridge, UNAVAILABLE, result, 'saveAutomationOptions', options),
    setEffects: (id, on) => safe(bridge, UNAVAILABLE, result, 'setAutomationEffects', { id, on }),
    setEnabled: (id, enabled) => safe(bridge, UNAVAILABLE, result, 'setAutomationEnabled', id, enabled),
    runNow: (id) => safe(bridge, UNAVAILABLE, withRun, 'runAutomationNow', id),
    remove: (id) => safe(bridge, undefined, () => undefined, 'forgetAutomation', id),
    pause: (paused) => safe(bridge, undefined, () => undefined, 'pauseAutomations', paused),
    stopAll: () =>
      safe(bridge, { stopped: 0 }, (v) => ({ stopped: isObject(v) && typeof v.stopped === 'number' ? v.stopped : 0 }), 'stopAll'),
    queryHistory: (filter, cursor, limit) =>
      safe<HistoryPage>(
        bridge,
        { rows: [], next: null },
        (v) => {
          let rows = listOf<HistoryRow>(v, 'rows')
          // Finché il motore non sa filtrare le esecuzioni a mano, si filtrano qui (la pagina può risultare più corta).
          if (filter.manual) rows = rows.filter((r) => !r.automation_id)
          return { rows, next: isObject(v) && typeof v.next === 'string' ? v.next : null }
        },
        'queryHistory',
        { filter, ...(cursor ? { cursor } : {}), ...(limit ? { limit } : {}) },
      ),
    getRun: (runId) =>
      safe<RunDetail>(
        bridge,
        UNAVAILABLE,
        (v) =>
          isObject(v) && v.ok === true && isObject(v.run) && Array.isArray(v.events)
            ? { ok: true, run: v.run as unknown as HistoryRow, events: v.events.filter(isObject), ...('snapshot' in v ? { snapshot: v.snapshot } : {}) }
            : { ok: false, code: isObject(v) && typeof v.code === 'string' ? v.code : 'failed' },
        'getRun',
        runId,
      ),
    rerun: (runId) => safe(bridge, UNAVAILABLE, withRun, 'rerun', runId),
    listPending: () => safe<PendingItem[]>(bridge, [], (v) => listOf<PendingItem>(v, Array.isArray(v) ? undefined : 'items'), 'listPending'),
    listConfirms: () => safe<ConfirmItem[]>(bridge, [], (v) => listOf<ConfirmItem>(v), 'listConfirms'),
    askConfirm: (id) =>
      safe<{ ok: true; allowed: boolean } | { ok: false }>(
        bridge,
        { ok: false },
        (v) => (isObject(v) && v.ok === true && typeof v.allowed === 'boolean' ? { ok: true, allowed: v.allowed } : { ok: false }),
        'askConfirm',
        id,
      ),
    answerPending: (pendingId: string, answer: AskAnswer) => safe(bridge, UNAVAILABLE, result, 'answerPending', { pendingId, answer }),
    openPanel: (target: PanelTarget) => {
      void call(bridge, 'openPanel', target).catch(() => undefined)
    },
    onTarget: (handler) => listen('onPanelTarget', (m) => isObject(m) && typeof m.view === 'string' && handler(m as PanelTarget)),
    onChanged: (handler) => listen('onAutomationsChanged', () => handler()),
    onPendingCount: (handler) => listen('onPendingCount', (m) => typeof m === 'number' && Number.isFinite(m) && handler(m)),
    getLogin: () =>
      safe<{ on: boolean; status: LoginStatus }>(
        bridge,
        { on: false, status: 'unavailable' },
        (v) => ({ on: isObject(v) && v.on === true, status: isObject(v) && typeof v.status === 'string' ? (v.status as LoginStatus) : 'unavailable' }),
        'getLoginItem',
      ),
    setLogin: (on) => safe(bridge, UNAVAILABLE, result, 'setLoginItem', on),
    cleanup: () =>
      safe<CleanupResult>(bridge, UNAVAILABLE, (v) => (isObject(v) && v.ok === true ? (v as CleanupResult) : { ok: false, code: isObject(v) && typeof v.code === 'string' ? v.code : 'failed' }), 'cleanupAutomations'),
  }
}
