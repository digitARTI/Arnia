// @vitest-environment node
// I moduli con un effetto preciso dei template di automazione (voce 3.15): Salva in un file, Sposta file,
// Salva bozza email. Non decidono nulla da soli: chiedono uno strumento, che passa dal cancello del principale.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ToolGate, type Confirmation } from '../src/main/gate'
import { Grants } from '../src/main/grants'
import { runProject, type RunEvent, type RunHost, type ToolRequest } from '../src/shared/engine'
import { validate } from '../src/shared/graph'
import { builtinModules } from '../src/shared/modules'
import { allowedUse, needsApproval, unwrapUntrusted, wrapUntrusted } from '../src/shared/policy'
import type { Project } from '../src/shared/project'
import { toolDef, toolsFor } from '../src/shared/tools'

const permissions = { folders: [] as string[], tools: [] as string[], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 }
const link = (from: string, to: string) => {
  const [a, b] = [from.split('.'), to.split('.')]
  return { from: { module: a[0], port: a[1] }, to: { module: b[0], port: b[1] } }
}
const make = (modules: Project['modules'], connections: Project['connections']): Project => ({
  format: 'arnia.project',
  version: 1,
  id: 'prova',
  name: 'Prova',
  description: '',
  modules,
  connections,
  permissions,
})
const input = (id: string) => ({ id, type: 'input', name: id, config: { question: `${id}?` } })

function host(answers: Record<string, string>, tool: (request: ToolRequest) => string | Error = () => 'ok') {
  const events: RunEvent[] = []
  const requests: ToolRequest[] = []
  const h: RunHost = {
    askInput: async (id) => answers[id] ?? '',
    chat: async () => ({ text: '' }),
    emit: (e) => events.push(e),
    callTool: async (_id, request) => {
      requests.push(request)
      const out = tool(request)
      if (out instanceof Error) throw out
      return out
    },
  }
  return { h, events, requests, error: () => events.find((e) => e.type === 'error') }
}

describe('i moduli nuovi e i loro strumenti', () => {
  it('ci sono, agiscono fuori dall’app e gli strumenti non si offrono mai a un Agente', () => {
    for (const type of ['saveFile', 'moveFile', 'emailDraft']) {
      const def = builtinModules.get(type)!
      expect(def.sideEffects).toBe(true)
      expect(def.category).toBe('output')
    }
    expect(toolDef('move_file')?.sideEffects).toBe(true)
    expect(toolDef('save_draft')?.sideEffects).toBe(true)
    const everything = { readFiles: true, writeFiles: true, web: true, module: true, moveFiles: true, drafts: true }
    expect(toolsFor(everything).map((t) => t.name)).toEqual(['list_files', 'read_file', 'search_files', 'write_file', 'fetch_url'])
  })

  it('l’involucro dei dati da fuori si toglie solo quando è intero', () => {
    const wrapped = wrapUntrusted('file', { field: 'percorso' }, '/In arrivo/fattura.pdf')
    expect(unwrapUntrusted(wrapped)).toBe('/In arrivo/fattura.pdf')
    expect(unwrapUntrusted('solo testo')).toBe('solo testo')
    expect(unwrapUntrusted(`${wrapped} e altro`)).toBe(`${wrapped} e altro`)
  })
})

describe('Salva in un file', () => {
  const project = (config: Record<string, unknown> = {}, named = true) =>
    make(
      [input('testo'), ...(named ? [input('nome')] : []), { id: 'salva', type: 'saveFile', name: 'Salva', config: { folder: '/note', fileName: 'risultato.md', ...config } }],
      [link('testo.text', 'salva.text'), ...(named ? [link('nome.text', 'salva.name')] : [])],
    )

  it('scrive con write_file nella sua cartella, con il nome che riceve', async () => {
    const run = host({ testo: 'Il riepilogo', nome: 'riepilogo-2026-12-11.md' })
    expect(await runProject(project(), run.h)).toBe('done')
    expect(run.requests).toEqual([
      { name: 'write_file', args: { path: 'riepilogo-2026-12-11.md', content: 'Il riepilogo' }, folder: '/note', path: ['salva'], inner: false, site: 'salva#1' },
    ])
  })

  it('senza nome in ingresso usa quello delle proprietà', async () => {
    const run = host({ testo: 'x' })
    await runProject(project({}, false), run.h)
    expect(run.requests[0].args.path).toBe('risultato.md')
  })

  it('un nome con cartelle o caratteri vietati non arriva al cancello', async () => {
    for (const nome of ['../fuori.md', 'sotto/file.md', 'a:b.md', '..']) {
      const run = host({ testo: 'x', nome })
      expect(await runProject(project(), run.h)).toBe('error')
      expect(run.requests).toEqual([])
      expect(run.error()).toMatchObject({ code: 'module', moduleId: 'salva', cause: { code: 'bad-name' } })
    }
  })
})

describe('Sposta file', () => {
  const project = () =>
    make(
      [input('file'), input('dove'), { id: 'sposta', type: 'moveFile', name: 'Sposta', config: { folder: '/arrivo' } }],
      [link('file.text', 'sposta.path'), link('dove.text', 'sposta.to')],
    )

  it('chiede move_file con il percorso senza involucro e la sottocartella', async () => {
    const run = host({ file: wrapUntrusted('file', { field: 'percorso' }, '/arrivo/fattura 12.pdf'), dove: 'Fatture' }, () => 'Fatture/fattura 12.pdf')
    expect(await runProject(project(), run.h)).toBe('done')
    expect(run.requests).toEqual([
      { name: 'move_file', args: { path: '/arrivo/fattura 12.pdf', to: 'Fatture' }, folder: '/arrivo', path: ['sposta'], inner: false, site: 'sposta#1' },
    ])
  })

  it('una sottocartella che non è un nome semplice non arriva al cancello', async () => {
    for (const dove of ['../fuori', 'a/b', 'a\\b', '', '.', 'C:', 'x'.repeat(101)]) {
      const run = host({ file: '/arrivo/a.txt', dove })
      expect(await runProject(project(), run.h)).toBe('error')
      expect(run.requests).toEqual([])
    }
  })
})

describe('Salva bozza email', () => {
  const project = (config: Record<string, unknown> = {}) =>
    make(
      [input('a'), input('oggetto'), input('testo'), input('id'), { id: 'bozza', type: 'emailDraft', name: 'Bozza', config }],
      [link('a.text', 'bozza.to'), link('oggetto.text', 'bozza.subject'), link('testo.text', 'bozza.text'), link('id.text', 'bozza.replyTo')],
    )
  const email = (field: string, value: string) => wrapUntrusted('email', { campo: field }, value)

  it('chiede save_draft con il destinatario controllato, "Re:" e il messaggio a cui risponde', async () => {
    const run = host({ a: 'mario@esempio.it', oggetto: email('oggetto', 'Fattura di dicembre'), testo: 'Grazie, la guardo.', id: email('id', '<abc@esempio.it>') })
    expect(await runProject(project(), run.h)).toBe('done')
    expect(run.requests).toEqual([
      {
        name: 'save_draft',
        args: { to: 'mario@esempio.it', subject: 'Re: Fattura di dicembre', text: 'Grazie, la guardo.', inReplyTo: '<abc@esempio.it>' },
        folder: '',
        path: ['bozza'],
        inner: false,
        site: 'bozza#1',
      },
    ])
  })

  it('non raddoppia "Re:" e lascia fuori un codice che non ha la forma giusta', async () => {
    const run = host({ a: 'mario@esempio.it', oggetto: 'RE: Ciao', testo: 'x', id: 'non un codice' })
    await runProject(project(), run.h)
    expect(run.requests[0].args).toEqual({ to: 'mario@esempio.it', subject: 'RE: Ciao', text: 'x' })
  })

  it('un destinatario che non è un indirizzo non arriva al cancello', async () => {
    for (const a of ['', 'Mario <mario@esempio.it>', email('mittente', 'mario@esempio.it, altro@esempio.it'), 'a@b.c\nBcc: x@y.z']) {
      const run = host({ a, oggetto: 'x', testo: 'x', id: '' })
      expect(await runProject(project(), run.h)).toBe('error')
      expect(run.requests).toEqual([])
      expect(run.error()).toMatchObject({ cause: { code: 'bad-address' } })
    }
  })

  it('i campi obbligatori sono il destinatario e il testo', () => {
    const p = make([{ id: 'bozza', type: 'emailDraft', name: 'Bozza', config: {} }], [])
    expect(validate(p, builtinModules).map((x) => x.portId)).toEqual(['to', 'text'])
  })
})

describe('il cancello per i moduli nuovi', () => {
  let dir: string
  beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'arnia-moduli-'))))
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const project = make(
    [
      { id: 'salva', type: 'saveFile', name: 'Salva', config: { folder: '/note', fileName: 'a.md' } },
      { id: 'sposta', type: 'moveFile', name: 'Sposta', config: { folder: '/arrivo' } },
      { id: 'bozza', type: 'emailDraft', name: 'Bozza', config: {} },
      { id: 'agente', type: 'agent', name: 'Agente', config: { profile: 'p', model: 'm', readFiles: true, writeFiles: true, web: true, folder: '/arrivo' } },
    ],
    [],
  )
  const mod = (id: string) => project.modules.find((m) => m.id === id)!

  it('ogni modulo usa solo il suo strumento, nella sua cartella', () => {
    expect(allowedUse(project, mod('salva'), { name: 'write_file', folder: '/note' })).toBeNull()
    expect(allowedUse(project, mod('salva'), { name: 'write_file', folder: '/altro' })).toBe('not-allowed')
    expect(allowedUse(project, mod('salva'), { name: 'move_file', folder: '/note' })).toBe('not-allowed')
    expect(allowedUse(project, mod('sposta'), { name: 'move_file', folder: '/arrivo' })).toBeNull()
    expect(allowedUse(project, mod('sposta'), { name: 'write_file', folder: '/arrivo' })).toBe('not-allowed')
    expect(allowedUse(project, mod('bozza'), { name: 'save_draft', folder: '' })).toBeNull()
    expect(allowedUse(project, mod('bozza'), { name: 'save_draft', folder: '/x' })).toBe('not-allowed')
    expect(allowedUse(project, mod('bozza'), { name: 'fetch_url', folder: '' })).toBe('not-allowed')
    // Un Agente non può usare gli strumenti dei moduli, qualunque cosa abbia acceso.
    expect(allowedUse(project, mod('agente'), { name: 'move_file', folder: '/arrivo' })).toBe('not-allowed')
    expect(allowedUse(project, mod('agente'), { name: 'save_draft', folder: '' })).toBe('not-allowed')
  })

  it('chiedono sempre, anche a mano', () => {
    for (const name of ['write_file', 'move_file', 'save_draft']) {
      expect(needsApproval({ name, inner: false, config: {} })).toBe(true)
      expect(needsApproval({ name, inner: false, config: {}, unattended: true })).toBe(true)
    }
  })

  it('la finestra di sistema dice che cosa sposta e a chi va la bozza', async () => {
    const grants = new Grants(join(dir, 'g.json'))
    grants.addFolder('prova', '/arrivo')
    const asked: Confirmation[] = []
    const gate = new ToolGate({ grants, mcp: { knows: () => false, policy: () => 'ask' }, confirm: async (q) => (asked.push(q), true) })
    const begun = gate.begin(project)
    if (!begun.ok) throw new Error('non registrato')
    const runId = begun.runId
    expect(await gate.authorize({ runId, name: 'move_file', args: { path: '/arrivo/a.pdf', to: 'Fatture' }, folder: '/arrivo', path: ['sposta'], inner: false })).toMatchObject({ ok: true })
    expect(
      await gate.authorize({ runId, name: 'save_draft', args: { to: 'mario@esempio.it', subject: 'Re: x', text: 'Grazie' }, folder: '', path: ['bozza'], inner: false }),
    ).toMatchObject({ ok: true })
    expect(asked).toEqual([
      { kind: 'move', module: 'Sposta', from: '/arrivo/a.pdf', to: 'Fatture' },
      { kind: 'draft', module: 'Bozza', to: 'mario@esempio.it', subject: 'Re: x', text: 'Grazie' },
    ])
    // Sposta file vuole la cartella autorizzata; la bozza non usa cartelle.
    expect(await gate.authorize({ runId, name: 'write_file', args: { path: 'a.md', content: '' }, folder: '/note', path: ['salva'], inner: false })).toMatchObject({
      ok: false,
      code: 'folder-not-approved',
    })
  })
})
