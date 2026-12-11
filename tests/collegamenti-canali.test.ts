// @vitest-environment node
// I canali del principale per il pannello delle automazioni (docs/tappa-3-collegamenti.md, "Per U"): ogni
// ingresso dell'interfaccia è controllato prima di arrivare al motore, e un motore fermo non blocca.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ToolGate } from '../src/main/gate'
import { Grants } from '../src/main/grants'
import { createAutomationHandlers } from '../src/main/handlers/automations'
import { McpStore } from '../src/main/mcp'

const crypto = { available: () => true, encrypt: (t: string) => t, decrypt: (t: string) => t }
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'arnia-canali-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function setup(reply: (type: string, body: Record<string, unknown>) => unknown = () => ({ ok: true })) {
  const grants = new Grants(join(dir, 'grants.json'))
  const gate = new ToolGate({ grants, mcp: new McpStore(join(dir, 'mcp.json'), crypto), confirm: async () => true })
  const requests: { type: string; body: Record<string, unknown> }[] = []
  const changed: string[] = []
  const sent: { type: string; body: Record<string, unknown> }[] = []
  const handlers = createAutomationHandlers({
    gate,
    grants,
    confirm: async () => true,
    lang: () => 'it',
    engine: {
      request: async (type, body) => {
        requests.push({ type, body })
        const answer = reply(type, body)
        if (answer instanceof Error) throw answer
        return answer
      },
      send: (type, body) => sent.push({ type, body: body ?? {} }),
    },
    automationsChanged: () => changed.push('automazioni'),
  })
  return { handlers, requests, changed, sent }
}

describe('canali del pannello', () => {
  it('passano al motore solo richieste ben formate', async () => {
    const s = setup((type) => (type === 'automations.list' ? { items: [], paused: false } : { ok: true }))
    expect(await s.handlers['automations:list']()).toEqual({ items: [], paused: false })
    expect(await s.handlers['automation:enabled']({ id: 'a1', on: false })).toEqual({ ok: true })
    expect(await s.handlers['automation:enabled']({ id: 'a1', on: 'sì' })).toEqual({ ok: false, code: 'invalid' })
    expect(await s.handlers['automation:enabled']({ id: '__proto__', on: true })).toEqual({ ok: false, code: 'invalid' })
    expect(await s.handlers['automation:run-now']('a1')).toEqual({ ok: true })
    expect(await s.handlers['automation:run-now'](42)).toEqual({ ok: false, code: 'invalid' })
    expect(await s.handlers['automations:pause'](true)).toEqual({ ok: true })
    expect(await s.handlers['automations:pause']('sì')).toEqual({ ok: false, code: 'invalid' })
    expect(await s.handlers['history:query']({ filter: { automationId: 'a1', text: 'ciao' }, limit: 20 })).toEqual({ ok: true })
    expect(await s.handlers['history:query']({ filter: { sql: 'DROP' } })).toEqual({ ok: false, code: 'invalid' })
    expect(await s.handlers['history:run']('r1')).toEqual({ ok: true })
    expect(await s.handlers['history:run']({})).toEqual({ ok: false, code: 'invalid' })
    expect(s.requests).toEqual([
      { type: 'automations.list', body: {} },
      { type: 'automation.setEnabled', body: { automationId: 'a1', enabled: false } },
      { type: 'automation.runNow', body: { automationId: 'a1' } },
      { type: 'history.query', body: { filter: { automationId: 'a1', text: 'ciao' }, limit: 20 } },
      { type: 'history.run', body: { runId: 'r1' } },
    ])
    // La pausa non ha risposta: si manda.
    expect(s.sent).toEqual([{ type: 'automations.pause', body: { paused: true } }])
    // Pausa e accensione: l'icona si aggiorna.
    expect(s.changed).toEqual(['automazioni', 'automazioni'])
  })

  it('pending:list dà solo le domande di contenuto; runs:stop-all dice quante si sono fermate', async () => {
    const s = setup((type) => (type === 'pending.list' ? { items: [{ id: 'p', runId: 'r', kind: 'review' }] } : { stopped: 3 }))
    expect(await s.handlers['pending:list']()).toEqual({ items: [{ id: 'p', runId: 'r', kind: 'review' }] })
    expect(await s.handlers['runs:stop-all']()).toEqual({ stopped: 3 })
  })

  it('con il motore fermo rispondono engine-stopped, senza restare appesi', async () => {
    const s = setup(() => Object.assign(new Error('fermo'), { code: 'engine-stopped' }))
    expect(await s.handlers['automations:list']()).toEqual({ ok: false, code: 'engine-stopped' })
    expect(await s.handlers['runs:stop-all']()).toEqual({ ok: false, code: 'engine-stopped' })
  })
})
