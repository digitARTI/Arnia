// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { searchRoots } from '../src/main/documents-access'
import { uploadsDir } from '../src/main/documents-files'
import { knowledge } from '../src/main/knowledge'
import { ToolError } from '../src/main/tools'
import { passagesOf, select, stems, type KnowledgeRequest, type KnowledgeResult, type KnowledgeSummary } from '../src/shared/knowledge'
import { ToolGate } from '../src/main/gate'
import { Grants } from '../src/main/grants'
import { createToolHandlers } from '../src/main/handlers/tools'
import { McpStore } from '../src/main/mcp'
import { runProject, type RunHost } from '../src/shared/engine'
import { addModule, validate } from '../src/shared/graph'
import { builtinModules, fieldNeeded, fieldShown, UNKNOWN_CONTEXT } from '../src/shared/modules'
import { allowedUse } from '../src/shared/policy'
import { powerLines } from '../src/shared/powers'
import type { Project } from '../src/shared/project'
import { cartellaTemporanea } from './fixtures/cartelle'
import { translator } from '../src/renderer/src/i18n'
import { errorReason, knowledgeText } from '../src/renderer/src/run/words'

let root: string
let folder: string

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'arnia-conoscenza-'))
  folder = join(root, 'documenti')
  mkdirSync(join(folder, 'contratti'), { recursive: true })
  mkdirSync(join(folder, '.nascosta'))
  mkdirSync(join(folder, 'node_modules'))
  writeFileSync(
    join(folder, 'orari.txt'),
    '﻿Orari del negozio\n\nIl negozio è aperto dal lunedì al venerdì, dalle 9 alle 18.\n\nIl sabato è aperto solo la mattina, dalle 9 alle 13. La domenica è chiuso.\n',
  )
  writeFileSync(
    join(folder, 'resi.md'),
    '# Resi\n\nUn prodotto si può restituire entro 30 giorni dall’acquisto, con lo scontrino.\n\nIl rimborso arriva entro 14 giorni sullo stesso metodo di pagamento.\n',
  )
  writeFileSync(join(folder, 'contratti', 'fornitori.txt'), 'I fornitori vengono pagati a 60 giorni dalla fattura.\n')
  writeFileSync(join(folder, 'pagina.html'), '<html><head><style>p{color:red}</style></head><body><p>La spedizione costa 5 euro.</p></body></html>')
  writeFileSync(join(folder, 'foto.jpg'), Buffer.from([255, 216, 0, 1, 2, 0]))
  writeFileSync(join(folder, 'grande.txt'), 'orari '.repeat(500))
  writeFileSync(join(folder, '.nascosta', 'segreto.txt'), 'orari segreti del negozio')
  writeFileSync(join(folder, 'node_modules', 'x.txt'), 'orari del pacchetto')
  writeFileSync(join(root, 'fuori.txt'), 'orari fuori dalla cartella')
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

// Nelle prove "troppo grande" vuol dire più di 2000 byte.
const limits = { docBytes: 2000, docs: 2000 }

describe('scelta dei brani', () => {
  it('divide in brani senza spezzare i paragrafi che ci stanno', () => {
    expect(passagesOf('uno\n\ndue\n\ntre', 8)).toEqual(['uno\n\ndue', 'tre'])
    expect(passagesOf('a'.repeat(25), 10)).toEqual(['a'.repeat(10), 'a'.repeat(10), 'a'.repeat(5)])
    expect(passagesOf('  \n\n  ')).toEqual([])
  })

  it('riduce le parole alla radice e lascia stare quelle vuote', () => {
    expect(stems('Le fatture e la FATTURA')).toEqual(['fattu', 'fattu'])
    expect(stems('pagamento, pagamenti')).toEqual(['pagamen', 'pagamen'])
    expect(stems('È aperto il sabato? Alle 9')).toEqual(['aper', 'saba', '9'])
    expect(stems('perché così')).toEqual(['perc', 'cosi'])
  })

  it('mette per primo il brano che riguarda di più la domanda', () => {
    const docs = [
      { name: 'a.txt', text: 'Il gatto dorme sul divano.\n\n' + 'x '.repeat(400) + '\n\nIl cane abbaia in giardino.' },
      { name: 'b.txt', text: 'Ricetta della torta di mele.' },
    ]
    const r = select(docs, 'Dove abbaia il cane?', 'search', 6000)
    expect(r.passages).toBe(1)
    expect(r.used).toEqual(['a.txt'])
    expect(r.text).toBe('<document name="a.txt" part="3/3">\nIl cane abbaia in giardino.\n</document>')
    expect(select(docs, 'astronave', 'search', 6000)).toEqual({ text: '', passages: 0, used: [], cut: false })
    expect(select(docs, 'il la di', 'search', 6000).passages).toBe(0)
  })

  it('anche il nome del documento aiuta a trovarlo', () => {
    const docs = [
      { name: 'listino.txt', text: 'Pane 3 euro. Latte 2 euro.' },
      { name: 'note.txt', text: 'Telefonare a Luca.' },
    ]
    expect(select(docs, 'Che cosa dice il listino?', 'search', 6000).used).toEqual(['listino.txt'])
  })
})

describe('lettura della cartella', () => {
  it('trova i brani giusti e dice da quali documenti vengono', async () => {
    const r = await knowledge(folder, { query: 'Il negozio è aperto il sabato?', mode: 'search', maxChars: 6000 }, undefined, limits)
    expect(r.files).toBe(4)
    expect(r.used).toEqual(['orari.txt'])
    expect(r.text).toContain('<document name="orari.txt" part="1/1">')
    expect(r.text).toContain('Il sabato è aperto solo la mattina')
    expect(r.text.startsWith('<document')).toBe(true)
    expect(r.text).not.toContain('﻿')
    expect(r.cut).toBe(false)
  })

  it('legge le sottocartelle e toglie i tag dalle pagine', async () => {
    expect((await knowledge(folder, { query: 'Quando si pagano i fornitori?' }, undefined, limits)).used).toEqual(['contratti/fornitori.txt'])
    const page = await knowledge(folder, { query: 'Quanto costa la spedizione?' }, undefined, limits)
    expect(page.text).toBe('<document name="pagina.html" part="1/1">\nLa spedizione costa 5 euro.\n</document>')
  })

  it('salta e riferisce i file troppo grandi e quelli che non sono testo; non entra nelle cartelle nascoste', async () => {
    const r = await knowledge(folder, { query: 'orari segreti del pacchetto' }, undefined, limits)
    expect(r.tooLarge).toEqual(['grande.txt'])
    expect(r.tooLargeCount).toBe(1)
    expect(r.notText).toEqual(['foto.jpg'])
    expect(r.notTextCount).toBe(1)
    expect(r.used).toEqual(['orari.txt'])
    expect(r.text).not.toMatch(/segreti|pacchetto|fuori/)
  })

  it('"tutti i documenti" li passa in ordine di nome finché ci stanno, e dice se ha tagliato', async () => {
    const all = await knowledge(folder, { query: '', mode: 'all', maxChars: 6000 }, undefined, limits)
    expect(all.used).toEqual(['contratti/fornitori.txt', 'orari.txt', 'pagina.html', 'resi.md'])
    expect(all.cut).toBe(false)
    const short = await knowledge(folder, { query: '', mode: 'all', maxChars: 200 }, undefined, limits)
    expect(short.used).toEqual(['contratti/fornitori.txt', 'orari.txt'])
    expect(short.cut).toBe(true)
    expect(short.text.length).toBeLessThan(200 + 2 * 60)
  })

  it('con poco spazio passa i brani migliori e dice che altro testo utile è rimasto fuori', async () => {
    const r = await knowledge(folder, { query: 'giorni', maxChars: 200 }, undefined, limits)
    expect(r.passages).toBe(1)
    expect(r.cut).toBe(true)
  })

  it('se i documenti sono troppi lo dice', async () => {
    const r = await knowledge(folder, { query: 'negozio' }, undefined, { docBytes: 2000, docs: 2 })
    expect(r.truncated).toBe(true)
    expect(r.files).toBeLessThanOrEqual(2)
  })

  it('legge anche i file di testo salvati da Windows in altre codifiche', async () => {
    const other = join(root, 'codifiche')
    mkdirSync(other)
    writeFileSync(join(other, 'vecchio.txt'), Buffer.from('Il caffè costa più di un euro.', 'latin1'))
    writeFileSync(join(other, 'blocconote.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Il tè è gratis il lunedì.', 'utf16le')]))
    const r = await knowledge(other, { query: '', mode: 'all' })
    expect(r.notTextCount).toBe(0)
    expect(r.text).toContain('Il tè è gratis il lunedì.')
    expect(r.text).toContain('Il caffè costa più di un euro.')
    expect(r.text).not.toContain(String.fromCharCode(0xfffd))
    expect(r.text).not.toContain(String.fromCharCode(0xfeff))
  })

  it('una cartella che non esiste più dà un errore chiaro', async () => {
    const error = await knowledge(join(root, 'sparita'), { query: 'x' }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ToolError)
    expect((error as ToolError).code).toBe('not-found')
  })
})

describe('Conoscenza e i Documenti del progetto', () => {
  const permissions = { folders: [] as string[], tools: [] as string[], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 }
  const docsModule = (config: Record<string, unknown>) => ({ id: 'docs', type: 'knowledge', name: 'Documenti', config })
  const projectWith = (modules: Project['modules'], id = 'progetto', folders: string[] = []): Project => ({
    format: 'arnia.project',
    version: 2,
    id,
    name: 'Progetto',
    description: '',
    modules,
    connections: [],
    permissions: { ...permissions, folders },
  })
  const empty: KnowledgeResult = { text: '', files: 0, used: [], passages: 0, cut: false, tooLarge: [], tooLargeCount: 0, notText: [], notTextCount: 0, truncated: false }
  const fromDocuments: KnowledgeResult = { ...empty, text: 'dal progetto', files: 3, reading: 1, vectors: 'memoria' }

  function handlers(search: (projectId: string) => Promise<KnowledgeResult> = async () => fromDocuments) {
    const dir = cartellaTemporanea('arnia-conoscenza-documenti-')
    const grants = new Grants(join(dir, 'grants.json'))
    const store = new McpStore(join(dir, 'mcp.json'), { available: () => true, encrypt: (t: string) => t, decrypt: (t: string) => t })
    const folders: string[] = []
    const searched: { projectId: string; req: { roots?: string[] } & Record<string, unknown>; signal?: AbortSignal; runId: string }[] = []
    const h = createToolHandlers({
      gate: new ToolGate({ grants, mcp: store, confirm: async () => true }),
      grants,
      mcp: store,
      hub: { callTool: async () => '', discover: async () => store.list()[0], close: () => {} },
      runTool: async () => '',
      knowledge: async (folder) => {
        folders.push(folder)
        return { ...empty, text: 'dalla cartella' }
      },
      documents: {
        search: async (project, req, signal, runId) => {
          searched.push({ projectId: project.id, req, signal, runId })
          return search(project.id)
        },
        roots: (project) => searchRoots(project, grants, join(dir, 'dati')),
        tools: () => undefined,
      },
      confirm: async () => true,
      chooseFolder: async () => null,
      origins: { of: () => 'this-computer', trust: () => {} },
      running: new Map(),
      lang: () => 'it',
    })
    return { h, grants, folders, searched, userData: join(dir, 'dati') }
  }

  it('un progetto di oggi con Conoscenza su una cartella funziona come prima', async () => {
    // Il modulo, senza `source`, chiede alla cartella.
    const requests: KnowledgeRequest[] = []
    const host: RunHost = {
      askInput: async () => 'Quando apre il negozio?',
      chat: async () => ({ text: '' }),
      emit: () => {},
      knowledge: async (_id, request) => {
        requests.push(request)
        return { ...empty, text: 'brani' }
      },
    }
    const today = projectWith([
      { id: 'domanda', type: 'input', name: 'Domanda', config: { question: '?' } },
      docsModule({ folder: '/docs', mode: 'search', maxChars: 6000 }),
    ])
    today.connections = [{ from: { module: 'domanda', port: 'text' }, to: { module: 'docs', port: 'query' } }]
    await runProject(today, host, new AbortController().signal)
    expect(requests).toEqual([expect.objectContaining({ folder: '/docs', source: 'folder', query: 'Quando apre il negozio?' })])
    // Il cancello: la cartella del modulo, come prima.
    const module = today.modules[1]
    expect(allowedUse(today, module, { name: 'knowledge', folder: '/docs' })).toBeNull()
    expect(allowedUse(today, module, { name: 'knowledge', folder: '' })).toBe('not-allowed')
    // Il principale legge la cartella, non i Documenti.
    const s = handlers()
    const run = await s.h['run:begin']({ project: today })
    if (!run.ok) throw new Error('non registrata')
    s.grants.addFolder('progetto', '/docs')
    const ask = { requestId: 'r1', runId: run.runId, name: 'knowledge', args: { query: 'x', mode: 'search', maxChars: 6000, source: 'folder' }, folder: '/docs', path: ['docs'], inner: false }
    expect(await s.h['tool:run'](ask)).toMatchObject({ ok: true })
    expect(s.folders).toEqual(['/docs'])
    expect(s.searched).toEqual([])
  })

  it('Conoscenza con source project cerca nei documenti del progetto esterno anche da un Sotto-agente', async () => {
    const inner = projectWith([docsModule({ source: 'project', mode: 'search', maxChars: 4000 })], 'interno')
    const outer = projectWith([{ id: 'sub', type: 'subagent', name: 'Sotto-agente', config: { project: inner } }], 'esterno', ['/solo/questa'])
    const s = handlers()
    const run = await s.h['run:begin']({ project: outer })
    if (!run.ok) throw new Error('non registrata')
    const ask = {
      requestId: 'r1',
      runId: run.runId,
      name: 'knowledge',
      args: { query: 'quando scade?', mode: 'search', maxChars: 4000, source: 'project' },
      folder: '',
      path: ['sub', 'docs'],
      inner: true,
    }
    // Nessuna cartella da autorizzare, e i limiti delle cartelle del progetto valgono per i Documenti (Task 10).
    const result = await s.h['tool:run'](ask)
    expect(result).toEqual({ ok: true, text: JSON.stringify(fromDocuments) })
    expect(s.searched).toHaveLength(1)
    expect(s.searched[0]).toMatchObject({ projectId: 'esterno', req: { query: 'quando scade?', mode: 'search', maxChars: 4000 } })
    expect(s.searched[0].signal).toBeInstanceOf(AbortSignal)
    // L'esecuzione per cui si cerca: alla sua fine il progetto non si segue più per lei.
    expect(s.searched[0].runId).toMatch(/\w/)
    expect(s.folders).toEqual([])
    // Con i Documenti la cartella resta vuota: un'altra non passa.
    expect(await s.h['tool:run']({ ...ask, requestId: 'r2', folder: '/docs' })).toMatchObject({ ok: false, code: 'not-allowed' })
  })

  it('la Conoscenza di un\'esecuzione cerca solo nelle cartelle della sua copia: una collegata dopo resta fuori', async () => {
    const s = handlers()
    const approved = { ...projectWith([docsModule({ source: 'project' })]), documents: { folders: [{ path: '/fatture', recursive: true }] } }
    s.grants.addFolder('progetto', '/fatture')
    const run = await s.h['run:begin']({ project: approved })
    if (!run.ok) throw new Error('non registrata')
    // Dopo l'approvazione la persona collega un'altra cartella al progetto, e la autorizza.
    s.grants.addFolder('progetto', '/cartelle-cliniche')
    const ask = { requestId: 'r1', runId: run.runId, name: 'knowledge', args: { query: 'q', source: 'project' }, folder: '', path: ['docs'], inner: false }
    expect(await s.h['tool:run'](ask)).toMatchObject({ ok: true })
    expect(s.searched[0].req.roots).toEqual(['/fatture', uploadsDir(s.userData, 'progetto')])
    // Una cartella della copia fuori dai limiti del progetto non si cerca.
    const limited = { ...approved, permissions: { ...approved.permissions, folders: ['/altrove'] } }
    const second = await s.h['run:begin']({ project: limited })
    if (!second.ok) throw new Error('non registrata')
    expect(await s.h['tool:run']({ ...ask, requestId: 'r2', runId: second.runId })).toMatchObject({ ok: true })
    expect(s.searched[1].req.roots).toEqual([uploadsDir(s.userData, 'progetto')])
  })

  it('un errore dei Documenti arriva con il suo codice, senza il messaggio del processo', async () => {
    const s = handlers(() => Promise.reject({ code: 'not-available', message: 'quando scade il contratto?' }))
    const run = await s.h['run:begin']({ project: projectWith([docsModule({ source: 'project' })]) })
    if (!run.ok) throw new Error('non registrata')
    const result = await s.h['tool:run']({ requestId: 'r', runId: run.runId, name: 'knowledge', args: { query: 'q' }, folder: '', path: ['docs'], inner: false })
    expect(result).toEqual({ ok: false, code: 'not-available', message: '' })
  })

  it('con source project il campo cartella non si vede e non è obbligatorio', () => {
    const def = builtinModules.get('knowledge')!
    const folder = def.fields.find((f) => f.id === 'folder')!
    const source = def.fields.find((f) => f.id === 'source')!
    expect(source.kind).toBe('select')
    expect(source.options?.map((o) => o.value)).toEqual(['project', 'folder'])
    expect(source.options?.map((o) => o.label.it)).toEqual(['I documenti del progetto', 'Una cartella'])
    expect(fieldShown(folder, { source: 'project' }, UNKNOWN_CONTEXT)).toBe(false)
    expect(fieldNeeded(folder, { source: 'project' })).toBe(false)
    // Senza `source` (i progetti di oggi) vale «una cartella»: il campo si vede ed è obbligatorio.
    expect(fieldShown(folder, {}, UNKNOWN_CONTEXT)).toBe(true)
    expect(fieldNeeded(folder, {})).toBe(true)
    expect(fieldNeeded(folder, { source: 'folder' })).toBe(true)
    // Un modulo nuovo nasce con i documenti del progetto.
    const added = addModule(projectWith([]), def, 'Documenti')
    expect(added.project.modules[0].config.source).toBe('project')
    expect(validate(added.project, builtinModules).filter((p) => p.fieldId === 'folder')).toEqual([])
  })

  it('la descrizione di Conoscenza dice che i dati non escono', () => {
    const def = builtinModules.get('knowledge')!
    expect(def.dataMayLeaveDevice).toBe(false)
    expect(def.description.it).toMatch(/PDF/)
    expect(def.description.it).toMatch(/Word/)
    expect(def.description.it).toMatch(/scansioni/)
    expect(def.description.it).toMatch(/resta su questo computer/)
    expect(def.description.en).toMatch(/stays on this computer/)
  })
})

describe('il Registro e i Documenti del progetto', () => {
  const summary = (extra: Partial<KnowledgeSummary>): KnowledgeSummary => ({
    files: 120,
    passages: 2,
    used: ['contratto.pdf'],
    tooLarge: [],
    tooLargeCount: 0,
    notText: [],
    notTextCount: 0,
    truncated: false,
    cut: false,
    mode: 'search',
    maxChars: 6000,
    ...extra,
  })

  it('dice quanto dell’archivio è ancora in lettura', () => {
    const testo = knowledgeText(summary({ reading: 180, vectors: 'sqlite-vec' }), 'Documenti', translator('it'))
    expect(testo).toMatch(/archivio in lettura: 120 di 300/i)
    expect(knowledgeText(summary({ reading: 180 }), 'Documents', translator('en'))).toMatch(/archive still being read: 120 of 300/i)
    expect(knowledgeText(summary({ reading: 0 }), 'Documenti', translator('it'))).not.toContain('in lettura')
    // La Conoscenza su una cartella, senza archivio, non dice nulla di nuovo.
    expect(knowledgeText(summary({}), 'Documenti', translator('it'))).toBe('Documenti: documenti letti: 120. Brani passati: 2, da contratto.pdf.')
  })

  it('dice gli altri non letti e i letti in parte, con il motivo in parole', () => {
    const unread = [
      { name: 'chiuso.pdf', reason: 'protected' },
      { name: 'scansione.pdf', reason: 'ocr-language', partial: true as const },
    ]
    expect(knowledgeText(summary({ unread, unreadCount: 3 }), 'Documenti', translator('it'))).toContain(
      'Non letti o letti solo in parte: 3, cioè chiuso.pdf (protetto da password), scansione.pdf (letto in parte, scansione senza lingua italiana per l’OCR), e altri.',
    )
    expect(knowledgeText(summary({ unread, unreadCount: 2 }), 'Docs', translator('en'))).toContain(
      'Not read or read only in part: 2, namely chiuso.pdf (password protected), scansione.pdf (read in part, scan without the Italian language for OCR).',
    )
    expect(knowledgeText(summary({ unreadCount: 0 }), 'Documenti', translator('it'))).not.toContain('Non letti')
  })

  it('dice quando la ricerca per significato è più lenta o manca', () => {
    expect(knowledgeText(summary({ vectors: 'memoria' }), 'Documenti', translator('it'))).toMatch(/più lenta/)
    expect(knowledgeText(summary({ vectors: 'memoria' }), 'Documents', translator('en'))).toMatch(/slower/)
    const none = knowledgeText(summary({ vectors: 'assenti' }), 'Documenti', translator('it'))
    expect(none).toMatch(/solo per parole/)
    expect(none).toContain('«Rileggi tutto»')
    expect(knowledgeText(summary({ vectors: 'assenti' }), 'Documents', translator('en'))).toMatch(/only by words.*Read everything again/)
    expect(knowledgeText(summary({ vectors: 'sqlite-vec' }), 'Documenti', translator('it'))).not.toMatch(/lenta|parole/)
  })

  it('spiega a parole i Documenti fermi, non disponibili o senza archivio', () => {
    const moduleOf = () => ({ name: 'Documenti', type: 'knowledge' })
    const why = (code: string, lang: 'it' | 'en' = 'it') => errorReason({ type: 'error', code: 'module', moduleId: 'docs', cause: { code, message: '' } }, moduleOf, translator(lang))
    expect(why('documents-stopped')).toMatch(/^Documenti: .*ripart/)
    expect(why('documents-unavailable')).toMatch(/^Documenti: .*troppe volte/)
    expect(why('not-available')).toMatch(/^Documenti: .*sezione Documenti/)
    expect(why('documents-stopped', 'en')).toMatch(/^Documenti: .*restart/)
    expect(why('documents-unavailable', 'en')).toMatch(/^Documenti: .*too many times/)
    expect(why('not-available', 'en')).toMatch(/^Documenti: .*Documents section/)
  })
})

describe('il riepilogo di che cosa può fare un progetto', () => {
  it('Conoscenza sui documenti del progetto lo dice, senza una cartella «non scelta»', () => {
    const p: Project = {
      format: 'arnia.project',
      version: 2,
      id: 'p',
      name: 'P',
      description: '',
      modules: [
        { id: 'docs', type: 'knowledge', name: 'Documenti', config: { source: 'project' } },
        { id: 'vecchi', type: 'knowledge', name: 'Archivio', config: { folder: '/archivio' } },
      ],
      connections: [],
      permissions: { folders: [], tools: [], maxSteps: 10, maxCostUsd: null, maxMinutes: 10 },
    }
    expect(powerLines(p, 'it')).toEqual([
      'Documenti: legge i documenti del progetto (file caricati e cartelle collegate).',
      'Archivio: legge i file della cartella /archivio.',
    ])
    expect(powerLines(p, 'en')[0]).toBe('Documenti: reads the project documents (uploaded files and linked folders).')
  })
})
