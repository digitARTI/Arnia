// @vitest-environment node
// Il protocollo tra processo principale e motore (docs/tappa-3.md, 2.5): ogni messaggio valido passa,
// ogni campo malformato o in più è rifiutato.
import { parseFromEngine, parseFromMain, parseReply, parseUiAnswer, parseUiStart, PROTOCOL_VERSION } from '../src/shared/protocol'

const v = PROTOCOL_VERSION

describe('dal principale al motore', () => {
  const valid: Record<string, unknown>[] = [
    { v, type: 'hello', id: 1, userData: '/dati', lang: 'it', settings: {}, profiles: [{ id: 'ollama', baseUrl: 'http://localhost:11434/v1', local: true }], mcpServers: [{ id: 's1', name: 'Posta' }] },
    { v, type: 'config.update', lang: 'en' },
    { v, type: 'config.update', profiles: [] },
    { v, type: 'run.start', id: 2, runId: 'r1', project: { any: 'thing' }, kind: 'manual', mode: { step: false, resume: false } },
    { v, type: 'run.start', id: 3, runId: 'r2', project: {}, kind: 'chat', mode: { step: false, resume: false }, message: 'ciao', conversationId: 'c1', lang: 'it' },
    { v, type: 'run.start', id: 4, runId: 'r3', project: {}, kind: 'case', mode: { step: true, resume: true, from: 'm1' }, answers: { m1: 'x' } },
    { v, type: 'run.answer', runId: 'r1', askId: 'a1', answer: 'testo' },
    { v, type: 'run.answer', runId: 'r1', askId: 'a1', answer: null },
    { v, type: 'run.answer', runId: 'r1', askId: 'a1', answer: { approved: true, text: 'ok' } },
    { v, type: 'run.answer', runId: 'r1', askId: 'a1', answer: true },
    { v, type: 'run.answer', runId: 'r1', askId: 'a1', answer: 'all' },
    { v, type: 'run.stop', runId: 'r1' },
    { v, type: 'runs.stopAll', id: 5 },
    { v, type: 'automations.pause', paused: true },
    { v, type: 'automations.list', id: 6 },
    { v, type: 'automation.remove', id: 7, automationId: 'a' },
    { v, type: 'automation.setEnabled', id: 8, automationId: 'a', enabled: false },
    { v, type: 'automation.runNow', id: 9, automationId: 'a' },
    { v, type: 'automation.save', id: 10, definition: {}, snapshot: {}, ledger: 'abc' },
    { v, type: 'history.query', id: 11, filter: { status: 'done' }, limit: 50 },
    { v, type: 'history.run', id: 12, runId: 'r1' },
    { v, type: 'pending.list', id: 13 },
    { v, type: 'pending.answer', id: 14, pendingId: 'p', answer: 'sì' },
    { v, type: 'confirm.answer', pendingId: 'p', allowed: true },
    { v, type: 'mail.test', id: 16, accountId: 'm' },
    { v, type: 'system', event: 'resume' },
    { v, type: 'system', event: 'unlock' },
    { v, type: 'system', event: 'timezone', zone: 'Asia/Tokyo' },
    { v, type: 'system.events', id: 19 },
    { v, type: 'system.events', id: 20, from: 0, to: 10, limit: 500 },
    { v, type: 'shutdown', id: 17, reason: 'quit' },
    { v, type: 'ping', id: 18 },
    { v, type: 'reply', re: 3, body: { ok: true } },
  ]
  it.each(valid.map((m) => [m.type, m]))('accetta %s', (_type, message) => {
    expect(parseFromMain(message).ok).toBe(true)
  })

  const invalid: unknown[] = [
    // La scoperta degli strumenti di un server MCP la fa il principale: il motore non la riceve più.
    { v, type: 'mcp.discover', id: 15, server: 's1', fresh: true },
    null,
    'hello',
    [],
    { type: 'ping', id: 1 },
    { v: 2, type: 'ping', id: 1 },
    { v, type: 'sconosciuto', id: 1 },
    { v, type: 'ping', id: 1, extra: true },
    { v, type: 'ping', id: 'uno' },
    { v, type: 'ping', id: -1 },
    { v, type: 'run.start', id: 2, runId: '', project: {}, kind: 'manual', mode: { step: false, resume: false } },
    { v, type: 'run.start', id: 2, runId: 'r', project: {}, kind: 'automation', mode: { step: false, resume: false } },
    { v, type: 'run.start', id: 2, runId: 'r', project: {}, kind: 'manual', mode: { step: false } },
    { v, type: 'run.start', id: 2, runId: 'r', project: {}, kind: 'manual', mode: { step: false, resume: false, x: 1 } },
    { v, type: 'run.start', id: 2, runId: 'r', project: {}, kind: 'manual', mode: { step: false, resume: false }, answers: { m: 3 } },
    { v, type: 'run.start', id: 2, runId: 'r'.repeat(300), project: {}, kind: 'manual', mode: { step: false, resume: false } },
    { v, type: 'run.answer', runId: 'r1', askId: 'a1', answer: 5 },
    { v, type: 'run.answer', runId: 'r1', askId: 'a1', answer: { approved: 'sì', text: 'x' } },
    { v, type: 'run.answer', runId: 'r1', answer: 'x' },
    { v, type: 'history.query', id: 11, filter: {}, limit: 500 },
    { v, type: 'hello', id: 1, userData: '/dati', lang: 'fr', settings: {}, profiles: [], mcpServers: [] },
    { v, type: 'hello', id: 1, userData: '/dati', lang: 'it', settings: {}, profiles: [{ id: 'x', baseUrl: 'u', local: true, apiKey: 'segreto' }], mcpServers: [] },
    { v, type: 'system', event: 'reboot' },
    { v, type: 'system', event: 'timezone', zone: '' },
    { v, type: 'system.events', id: 21, limit: 501 },
    { v, type: 'confirm.answer', pendingId: 'p', allowed: 'sì' },
  ]
  it.each(invalid.map((m, i) => [i, m]))('rifiuta il messaggio malformato n. %s', (_i, message) => {
    expect(parseFromMain(message).ok).toBe(false)
  })
})

describe('dal motore al principale', () => {
  const request = { name: 'write_file', args: { path: 'a.txt', content: 'x' }, folder: '/c', path: ['agente'], inner: false, site: 'agente#1' }
  const valid: Record<string, unknown>[] = [
    { v, type: 'run.event', runId: 'r1', seq: 0, event: { type: 'module-start', moduleId: 'm' } },
    { v, type: 'run.event', runId: 'r1', seq: 3, event: { type: 'done' } },
    { v, type: 'run.ask', runId: 'r1', askId: 'a1', kind: 'input', payload: { moduleId: 'm', question: 'Che cosa?' } },
    { v, type: 'run.ask', runId: 'r1', askId: 'a2', kind: 'review', payload: { moduleId: 'm', request: { message: 'ok?', text: 't', allowEdit: true, notify: false } } },
    { v, type: 'run.ask', runId: 'r1', askId: 'a3', kind: 'step', payload: { moduleId: 'm', received: ['x'] }, automationId: 'a' },
    { v, type: 'run.ask', runId: 'r1', askId: 'a4', kind: 'review', payload: { moduleId: 'm', name: 'Controllo', type: 'approval', request: { message: 'ok?', text: 't', allowEdit: true, notify: false, via: 'Dentro', viaType: 'approval' } } },
    { v, type: 'run.ask', runId: 'r1', askId: 'a5', kind: 'review', payload: { moduleId: 'm', name: 'Ciclo', type: 'loop', request: { message: 'ok?', text: 't', allowEdit: true, notify: false, via: '2 › A › B', viaType: 'approval', viaName: 'A › B', viaPath: '2' } } },
    { v, type: 'run.ask', runId: 'r1', askId: 'a5', kind: 'input', payload: { moduleId: 'm', name: 'Domanda', type: 'input', question: 'Che cosa?' } },
    { v, type: 'run.ended', runId: 'r1', outcome: 'done', summary: '' },
    { v, type: 'gate.begin', id: 1, runId: 'r1', project: {}, automationId: 'a', trigger: { kind: 'schedule', config: {} } },
    { v, type: 'gate.authorize', id: 2, runId: 'r1', requestId: 'q1', request },
    { v, type: 'gate.end', runId: 'r1' },
    { v, type: 'tool.run', id: 3, runId: 'r1', requestId: 'q1', request },
    { v, type: 'tool.abort', requestId: 'q1' },
    { v, type: 'mcp.tools', id: 4, runId: 'r1', servers: ['s1'] },
    { v, type: 'secret.get', id: 5, kind: 'profile', of: 'openai', runId: 'r1' },
    { v, type: 'notify', kind: 'error', title: 'Arnia', body: 'Non riuscita' },
    { v, type: 'pending.changed', count: 2 },
    { v, type: 'automations.changed' },
    { v, type: 'busy', busy: true },
    { v, type: 'log', level: 'warn', text: 'attenzione' },
    { v, type: 'reply', re: 1, body: { ok: true } },
  ]
  it.each(valid.map((m) => [m.type, m]))('accetta %s', (_type, message) => {
    expect(parseFromEngine(message).ok).toBe(true)
  })

  const invalid: unknown[] = [
    { v, type: 'run.event', runId: 'r1', seq: -1, event: { type: 'done' } },
    { v, type: 'run.event', runId: 'r1', seq: 1, event: { type: 'inventato' } },
    { v, type: 'run.event', runId: 'r1', seq: 1, event: 'done' },
    { v, type: 'run.ask', runId: 'r1', askId: 'a1', kind: 'confirm', payload: {} },
    { v, type: 'run.ask', runId: 'r1', askId: 'a1', kind: 'input', payload: { moduleId: 'm' } },
    { v, type: 'run.ask', runId: 'r1', askId: 'a1', kind: 'input', payload: { moduleId: 'm', question: '?', type: 'x'.repeat(201) } },
    { v, type: 'run.ended', runId: 'r1', outcome: 'forse', summary: '' },
    { v, type: 'tool.run', id: 3, runId: 'r1', requestId: 'q1', request: { name: 'write_file' } },
    { v, type: 'secret.get', id: 5, kind: 'password', of: 'x' },
    { v, type: 'mcp.tools', id: 4, runId: 'r1', servers: 's1' },
    { v, type: 'log', level: 'warn', text: 'x', secret: 'k' },
    { v, type: 'busy', busy: 'sì' },
  ]
  it.each(invalid.map((m, i) => [i, m]))('rifiuta il messaggio malformato n. %s', (_i, message) => {
    expect(parseFromEngine(message).ok).toBe(false)
  })
})

describe('risposte', () => {
  it('controlla la forma della risposta secondo la richiesta', () => {
    expect(parseReply('hello', { schema: 1, recovering: false }).ok).toBe(true)
    expect(parseReply('hello', { schema: 'newer', recovering: false }).ok).toBe(true)
    expect(parseReply('hello', { schema: 'vecchio' }).ok).toBe(false)
    expect(parseReply('run.start', { ok: true, kept: ['m1'] }).ok).toBe(true)
    expect(parseReply('run.start', { ok: false, code: 'nothing-to-resume' }).ok).toBe(true)
    expect(parseReply('run.start', { ok: 'sì' }).ok).toBe(false)
    expect(parseReply('ping', { pong: true }).ok).toBe(true)
    expect(parseReply('tool.run', { ok: true, text: 'fatto' }).ok).toBe(true)
    expect(parseReply('tool.run', { ok: false, code: 'refused', message: 'no' }).ok).toBe(true)
    expect(parseReply('secret.get', { ok: true, value: 'k' }).ok).toBe(true)
    expect(parseReply('secret.get', { ok: false }).ok).toBe(true)
    expect(parseReply('history.query', { rows: [], next: null, prunedOverCap: 1 }).ok).toBe(true)
    expect(parseReply('history.query', { rows: [], next: null, prunedOverCap: 'ieri' }).ok).toBe(false)
    expect(parseReply('mcp.tools', { ok: true, tools: [{ server: 's', serverName: 'S', name: 't', description: '', parameters: {} }] }).ok).toBe(true)
    expect(parseReply('mcp.tools', { ok: false, code: 'server-missing', message: '', server: 'S' }).ok).toBe(true)
  })

  it('le risposte delle automazioni hanno una forma (collegamenti della tappa 3)', () => {
    expect(parseReply('automation.save', { ok: true, id: 'a1' }).ok).toBe(true)
    expect(parseReply('automation.save', { ok: false, errors: ['name: Required'] }).ok).toBe(true)
    expect(parseReply('automation.save', { ok: false, code: 'no-archive' }).ok).toBe(true)
    expect(parseReply('automation.save', { ok: 'sì' }).ok).toBe(false)
    expect(parseReply('automation.setEnabled', { ok: true }).ok).toBe(true)
    expect(parseReply('automation.setEnabled', {}).ok).toBe(false)
    expect(parseReply('automation.remove', { ok: false }).ok).toBe(true)
    expect(parseReply('automation.runNow', { ok: true, runId: 'r1' }).ok).toBe(true)
    expect(parseReply('automation.runNow', { ok: false, code: 'busy', runId: 'r1' }).ok).toBe(true)
    expect(parseReply('automation.runNow', { ok: true }).ok).toBe(false)
    expect(parseReply('automations.list', { items: [{ id: 'a', enabled: true, running: 1 }], paused: false }).ok).toBe(true)
    expect(parseReply('automations.list', { items: 'tutte', paused: false }).ok).toBe(false)
    // Il rischio di ciclo delle automazioni su cartella (C): le cartelle che si sovrappongono a quella osservata.
    expect(parseReply('automations.list', { items: [{ id: 'a', cycleRisk: ['/dati/In arrivo'] }], paused: false }).ok).toBe(true)
    expect(parseReply('automations.list', { items: [{ id: 'a', cycleRisk: true }], paused: false }).ok).toBe(false)
    expect(parseReply('system.events', { items: [{ at: 1, event: 'suspend', detail: null }, { at: 2, event: 'timezone', detail: 'Asia/Tokyo' }] }).ok).toBe(true)
    expect(parseReply('system.events', { items: [{ at: 1, event: 'reboot', detail: null }] }).ok).toBe(false)
    expect(parseReply('history.query', { rows: [], next: null }).ok).toBe(true)
    expect(parseReply('history.query', { rows: [], next: 5 }).ok).toBe(false)
    expect(parseReply('pending.list', { items: [{ id: 'p', runId: 'r', kind: 'review' }] }).ok).toBe(true)
    expect(parseReply('pending.list', { items: [{ runId: 'r' }] }).ok).toBe(false)
    expect(parseReply('pending.answer', { ok: false }).ok).toBe(true)
    expect(parseReply('pending.answer', { ok: 'forse' }).ok).toBe(false)
  })
})

describe("dall'interfaccia al principale", () => {
  it('accetta una richiesta di esecuzione e rifiuta campi in più o malformati', () => {
    const ok = { project: {}, path: null, kind: 'manual', mode: { step: false, resume: false }, lang: 'it' }
    expect(parseUiStart(ok).ok).toBe(true)
    expect(parseUiStart({ ...ok, path: '/p.arnia.json', kind: 'chat', message: 'ciao', conversationId: 'c' }).ok).toBe(true)
    expect(parseUiStart({ ...ok, runId: 'scelto-da-me' }).ok).toBe(false)
    expect(parseUiStart({ ...ok, kind: 'automation' }).ok).toBe(false)
    expect(parseUiStart({ ...ok, automationId: 'a' }).ok).toBe(false)
    expect(parseUiStart({ ...ok, path: 3 }).ok).toBe(false)
  })
  it('accetta solo risposte di contenuto', () => {
    expect(parseUiAnswer({ runId: 'r', askId: 'a', answer: 'testo' }).ok).toBe(true)
    expect(parseUiAnswer({ runId: 'r', askId: 'a', answer: { approved: false, text: '' } }).ok).toBe(true)
    expect(parseUiAnswer({ runId: 'r', askId: 'a', answer: false }).ok).toBe(true)
    expect(parseUiAnswer({ runId: 'r', askId: 'a', answer: 'x', allowed: true }).ok).toBe(false)
    expect(parseUiAnswer({ pendingId: 'p', allowed: true }).ok).toBe(false)
  })
})

describe('il testo di un documento per l’automazione su cartella', () => {
  it('document.text: il motore chiede il testo di un percorso assoluto; la risposta è il testo o null', () => {
    expect(parseFromEngine({ v, type: 'document.text', id: 7, path: '/cartella/contratto.pdf' }).ok).toBe(true)
    expect(parseFromEngine({ v, type: 'document.text', id: 7, path: 'C:\\cartella\\contratto.pdf' }).ok).toBe(true)
    expect(parseFromEngine({ v, type: 'document.text', id: 7, path: 'relativo.pdf' }).ok).toBe(false)
    expect(parseFromEngine({ v, type: 'document.text', id: 7, path: '/a.pdf', extra: 1 }).ok).toBe(false)
    expect(parseFromEngine({ v, type: 'document.text', path: '/a.pdf' }).ok).toBe(false)
    expect(parseReply('document.text', { text: 'Il contratto scade a marzo.', more: 0 }).ok).toBe(true)
    expect(parseReply('document.text', { text: 'Il contratto', more: 120 }).ok).toBe(true)
    expect(parseReply('document.text', { text: null, more: 0 }).ok).toBe(true)
    expect(parseReply('document.text', { text: 'x'.repeat(1024 * 1024 + 1), more: 0 }).ok).toBe(false)
    expect(parseReply('document.text', { text: 3 }).ok).toBe(false)
  })
})
