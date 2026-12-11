// Servizi delle automazioni finti, per le prove del pannello e del modulo: dati in memoria, chiamate registrate.
import type {
  AutomationItem,
  AutomationServices,
  ConfirmItem,
  HistoryRow,
  PanelTarget,
  PendingItem,
  RunDetail,
} from '../../src/renderer/src/automations/api'

export const NOW = Date.parse('2026-12-11T19:00:00Z')

export function automation(over: Partial<AutomationItem> = {}): AutomationItem {
  return {
    id: 'a1',
    name: 'Riepilogo mattino',
    projectId: 'riepilogo',
    projectName: 'Riepilogo giornaliero',
    triggerKind: 'schedule',
    trigger: { repeat: 'weekdays', times: ['08:30'] },
    inputs: {},
    missed: 'catch-up',
    concurrency: 'queue',
    maxParallel: 1,
    askEffects: true,
    dayCapUsd: null,
    monthCapUsd: null,
    maxRunsDay: 100,
    pendingHours: 72,
    enabled: true,
    state: 'ok',
    stateDetail: null,
    nextDue: Date.parse('2026-12-14T07:30:00Z'),
    lastFired: null,
    running: 0,
    queued: 0,
    ...over,
  }
}

export function historyRow(over: Partial<HistoryRow> = {}): HistoryRow {
  return {
    id: 'r1',
    kind: 'automation',
    automation_id: 'a1',
    project_name: 'Riepilogo giornaliero',
    status: 'done',
    detail: null,
    queued_at: Date.parse('2026-12-11T07:30:00Z'),
    started_at: Date.parse('2026-12-11T07:30:00Z'),
    ended_at: Date.parse('2026-12-11T07:30:12Z'),
    trigger_json: JSON.stringify({ kind: 'schedule', fields: { recuperata: 'no' }, due: Date.parse('2026-12-11T07:30:00Z') }),
    cost_usd: 0,
    ...over,
  }
}

export interface FakeState {
  items: AutomationItem[]
  paused: boolean
  rows: HistoryRow[]
  pending: PendingItem[]
  confirms: ConfirmItem[]
  details: Record<string, RunDetail>
  calls: { name: string; args: unknown[] }[]
  /** Risposte preparate per alcune chiamate. */
  answers: Partial<Record<string, unknown>>
  opened: PanelTarget[]
  emit: { target?: (t: PanelTarget) => void; changed?: () => void; count?: (n: number) => void }
}

export function fakeAutomations(init: Partial<FakeState> = {}): { services: AutomationServices; state: FakeState } {
  const state: FakeState = {
    items: [automation(), automation({ id: 'a2', name: 'Smista fatture', triggerKind: 'file', trigger: { folder: '/In arrivo' }, enabled: false, nextDue: null })],
    paused: false,
    rows: [historyRow(), historyRow({ id: 'r2', status: 'error', detail: 'day-cap', cost_usd: 0.42, queued_at: Date.parse('2026-12-10T07:30:00Z') })],
    pending: [],
    confirms: [],
    details: {},
    calls: [],
    answers: {},
    opened: [],
    emit: {},
    ...init,
  }
  const log = (name: string, ...args: unknown[]) => state.calls.push({ name, args })
  const answer = <T>(name: string, fallback: T): T => (name in state.answers ? (state.answers[name] as T) : fallback)
  const services: AutomationServices = {
    list: async () => {
      log('list')
      return { items: state.items, paused: state.paused }
    },
    systemEvents: async (filter) => {
      log('systemEvents', filter)
      return answer('systemEvents', [])
    },
    chooseFolder: async (projectId) => {
      log('chooseFolder', projectId)
      return answer('chooseFolder', '/Utenti/anna/Fatture')
    },
    webhookSecret: async (id) => {
      log('webhookSecret', id)
      return answer('webhookSecret', 'chiave-segreta-di-prova')
    },
    renewWebhookSecret: async (id) => {
      log('renewWebhookSecret', id)
      return answer('renewWebhookSecret', 'chiave-nuova-di-prova')
    },
    activate: async (request) => {
      log('activate', request)
      return answer('activate', { ok: true })
    },
    saveOptions: async (options) => {
      log('saveOptions', options)
      return answer('saveOptions', { ok: true })
    },
    setEffects: async (id, on) => {
      log('setEffects', id, on)
      return answer('setEffects', { ok: true })
    },
    setEnabled: async (id, enabled) => {
      log('setEnabled', id, enabled)
      state.items = state.items.map((i) => (i.id === id ? { ...i, enabled } : i))
      return { ok: true }
    },
    runNow: async (id) => {
      log('runNow', id)
      return answer('runNow', { ok: true, runId: 'r9' })
    },
    remove: async (id) => {
      log('remove', id)
      state.items = state.items.filter((i) => i.id !== id)
    },
    pause: async (paused) => {
      log('pause', paused)
      state.paused = paused
    },
    stopAll: async () => {
      log('stopAll')
      state.paused = true
      return answer('stopAll', { stopped: 2 })
    },
    queryHistory: async (filter, cursor, limit) => {
      log('queryHistory', filter, cursor, limit)
      return answer('queryHistory', { rows: state.rows, next: null })
    },
    getRun: async (runId) => {
      log('getRun', runId)
      return state.details[runId] ?? { ok: false, code: 'unknown-run' }
    },
    rerun: async (runId) => {
      log('rerun', runId)
      return answer('rerun', { ok: true, runId: 'r10' })
    },
    listPending: async () => {
      log('listPending')
      return state.pending
    },
    listConfirms: async () => {
      log('listConfirms')
      return state.confirms
    },
    askConfirm: async (id) => {
      log('askConfirm', id)
      state.confirms = state.confirms.filter((c) => c.id !== id)
      return answer('askConfirm', { ok: true, allowed: true })
    },
    answerPending: async (pendingId, value) => {
      log('answerPending', pendingId, value)
      const result = answer<{ ok: true } | { ok: false; code: string }>('answerPending', { ok: true })
      if (result.ok) state.pending = state.pending.filter((p) => p.id !== pendingId)
      return result
    },
    openPanel: (target) => {
      log('openPanel', target)
      state.opened.push(target)
    },
    onTarget: (handler) => {
      state.emit.target = handler
      return () => undefined
    },
    onChanged: (handler) => {
      state.emit.changed = handler
      return () => undefined
    },
    onPendingCount: (handler) => {
      state.emit.count = handler
      return () => undefined
    },
    getLogin: async () => answer('getLogin', { on: false, status: 'off' as const }),
    setLogin: async (on) => {
      log('setLogin', on)
      return answer('setLogin', { ok: true })
    },
    cleanup: async () => {
      log('cleanup')
      return answer('cleanup', { ok: false, code: 'cancelled' })
    },
  }
  return { services, state }
}
