// @vitest-environment node
// La sezione Documenti nel principale: cartelle collegate, file caricati, stato, consenso delle automazioni e
// archivi dei progetti eliminati.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Grants } from '../src/main/grants'
import { automationFingerprint } from '../src/main/handlers/automations'
import { createDocumentsHandlers } from '../src/main/handlers/documents'
import { addUploads, projectDir, removeUpload, sweepOrphans, uniqueUploadName, validUploadName } from '../src/main/documents-files'
import { Origins } from '../src/main/origins'
import { createProjectStore } from '../src/main/project-store'
import { sanitizeProject } from '../src/shared/policy'
import { loadProject, type Project } from '../src/shared/project'
import { emptyProject } from '../src/renderer/src/util'
import { cartellaTemporanea } from './fixtures/cartelle'

const DAY = 24 * 60 * 60_000
const STATUS = { ready: 1, reading: 0, skipped: 0, total: 1, paused: false, needsVectors: false, current: null, truncated: false, ocrUnavailable: false }

function setup(opts: { folder?: string | null; files?: string[]; hostFails?: string } = {}) {
  const root = cartellaTemporanea('arnia-documenti-gestori-')
  const userData = join(root, 'dati')
  const dir = join(root, 'Arnia')
  mkdirSync(userData, { recursive: true })
  const origins = new Origins(join(root, 'origini.json'))
  const store = createProjectStore({ dir: () => dir, isDefaultDir: () => true, trash: async () => undefined, origins, approve: () => undefined })
  const grants = new Grants(join(userData, 'autorizzazioni.json'))
  const calls: { type: string; projectId: string; sources?: unknown }[] = []
  const sent: { projectFile: string; status: unknown }[] = []
  const fail = (type: string) => {
    if (opts.hostFails === type || opts.hostFails === '*') throw { code: 'documents-unavailable', message: 'testo della domanda segreto' }
  }
  const host = {
    open: async (projectId: string, sources: unknown) => {
      calls.push({ type: 'open', projectId, sources })
      fail('open')
    },
    status: async (projectId: string) => {
      calls.push({ type: 'status', projectId })
      fail('status')
      return STATUS
    },
    skipped: async (projectId: string) => {
      calls.push({ type: 'skipped', projectId })
      fail('skipped')
      return [{ name: 'a.xyz', reason: 'unsupported' }]
    },
    pause: async (projectId: string) => void calls.push({ type: 'pause', projectId }),
    resume: async (projectId: string) => void calls.push({ type: 'resume', projectId }),
    rebuild: async (projectId: string) => void calls.push({ type: 'rebuild', projectId }),
  }
  const probed: string[] = []
  const handlers = createDocumentsHandlers({
    userData,
    projects: store,
    grants,
    host,
    chooseFolder: async () => (opts.folder === undefined ? join(root, 'cartella') : opts.folder),
    chooseFiles: async () => opts.files ?? [],
    probeFolder: (folder) => void probed.push(folder),
    sendStatus: (projectFile, status) => void sent.push({ projectFile, status }),
  })
  const read = (file: string): Project => {
    const loaded = loadProject(JSON.parse(readFileSync(join(dir, file), 'utf8')))
    if (!loaded.ok) throw new Error('progetto non valido')
    return loaded.project
  }
  return { root, userData, dir, store, grants, host, calls, sent, probed, handlers, read }
}

describe('la sezione Documenti nel principale', () => {
  it('collegare una cartella la autorizza solo per quel progetto e la scrive nel file', async () => {
    const s = setup()
    const { file } = await s.store.create(emptyProject('Uno'))
    const { file: other } = await s.store.create(emptyProject('Due'))
    const folder = join(s.root, 'cartella')
    expect(await s.handlers['documents:addFolder'](file)).toEqual({ ok: true, added: folder })
    const project = s.read(file)
    expect(project.documents).toEqual({ folders: [{ path: folder, recursive: true }] })
    expect(s.grants.hasFolder(project.id, folder)).toBe(true)
    expect(s.grants.hasFolder(s.read(other).id, folder)).toBe(false)
    expect(s.probed).toEqual([folder])
    // Il processo dei documenti si riallinea con le fonti nuove: la cartella autorizzata e i caricati.
    expect(s.calls.at(-1)).toEqual({ type: 'open', projectId: project.id, sources: [{ kind: 'folder', path: folder, recursive: true }, { kind: 'uploads' }] })
    // Una seconda volta la stessa cartella non si ripete.
    await s.handlers['documents:addFolder'](file)
    expect(s.read(file).documents?.folders).toHaveLength(1)
  })

  it('la finestra annullata non cambia nulla; un percorso non assoluto si rifiuta', async () => {
    const s = setup({ folder: null })
    const { file } = await s.store.create(emptyProject('Uno'))
    expect(await s.handlers['documents:addFolder'](file)).toEqual({ ok: true, added: null })
    expect(s.read(file).documents).toBeUndefined()
    const t = setup({ folder: 'relativa/cartella' })
    const { file: f2 } = await t.store.create(emptyProject('Due'))
    expect(await t.handlers['documents:addFolder'](f2)).toMatchObject({ ok: false, message: expect.stringMatching(/cartella/) })
  })

  it('togliere una cartella la toglie dal file e riallinea il processo', async () => {
    const s = setup()
    const { file } = await s.store.create(emptyProject('Uno'))
    const folder = join(s.root, 'cartella')
    await s.handlers['documents:addFolder'](file)
    expect(await s.handlers['documents:removeFolder'](file, folder)).toEqual({ ok: true })
    expect(s.read(file).documents).toEqual({ folders: [] })
    expect(s.calls.at(-1)).toMatchObject({ type: 'open', sources: [{ kind: 'uploads' }] })
  })

  it('lo stato apre il progetto con le sole cartelle autorizzate su questo computer e dice quali non lo sono', async () => {
    const s = setup()
    const p = emptyProject('Uno')
    const { file } = await s.store.create({ ...p, documents: { folders: [{ path: '/altrove', recursive: false }, { path: '/mia', recursive: true }] } })
    s.grants.addFolder(p.id, '/mia')
    const reply = await s.handlers['documents:status'](file)
    expect(reply).toEqual({
      ok: true,
      status: STATUS,
      folders: [
        { path: '/altrove', recursive: false, authorized: false },
        { path: '/mia', recursive: true, authorized: true },
      ],
      uploads: [],
    })
    expect(s.calls[0]).toEqual({ type: 'open', projectId: p.id, sources: [{ kind: 'folder', path: '/mia', recursive: true }, { kind: 'uploads' }] })
    // Gli eventi del processo arrivano alla finestra con il file del progetto.
    s.handlers.onStatus(p.id, STATUS)
    s.handlers.onStatus('sconosciuto', STATUS)
    expect(s.sent).toEqual([{ projectFile: file, status: STATUS }])
    expect(s.handlers.openIds()).toEqual([p.id])
  })

  it('gli errori all’interfaccia sono frasi in italiano, senza il messaggio del processo', async () => {
    const s = setup({ hostFails: '*' })
    const { file } = await s.store.create(emptyProject('Uno'))
    const errors: unknown[] = []
    const spy = vi.spyOn(console, 'error').mockImplementation((...args) => void errors.push(args))
    const reply = (await s.handlers['documents:status'](file)) as { ok: boolean; message: string }
    const skipped = (await s.handlers['documents:skipped'](file)) as { ok: boolean; message: string }
    spy.mockRestore()
    expect(reply.ok).toBe(false)
    expect(reply.message).toMatch(/Documenti/)
    expect(JSON.stringify([reply, skipped, errors])).not.toContain('segreto')
    expect(await s.handlers['documents:status']('non-esiste.arnia.json')).toMatchObject({ ok: false, message: expect.stringMatching(/progetto/) })
    expect(await s.handlers['documents:status'](42)).toMatchObject({ ok: false })
  })

  it('pausa, ripresa e rilettura vanno al processo per il codice del progetto', async () => {
    const s = setup()
    const p = emptyProject('Uno')
    const { file } = await s.store.create(p)
    expect(await s.handlers['documents:pause'](file)).toEqual({ ok: true })
    expect(await s.handlers['documents:resume'](file)).toEqual({ ok: true })
    expect(await s.handlers['documents:rebuild'](file)).toEqual({ ok: true })
    expect(await s.handlers['documents:skipped'](file)).toEqual({ ok: true, skipped: [{ name: 'a.xyz', reason: 'unsupported' }] })
    expect(s.calls.map((c) => c.type)).toEqual(['pause', 'resume', 'rebuild', 'skipped'])
    expect(s.calls.every((c) => c.projectId === p.id)).toBe(true)
  })

  it('caricare copia i file scelti nei caricati, più file insieme, e li toglie su richiesta', async () => {
    const root = cartellaTemporanea('arnia-documenti-scelti-')
    const a = join(root, 'nota.pdf')
    const b = join(root, 'altra.txt')
    writeFileSync(a, 'uno')
    writeFileSync(b, 'due')
    const s = setup({ files: [a, b, a] })
    const p = emptyProject('Uno')
    const { file } = await s.store.create(p)
    expect(await s.handlers['documents:upload'](file)).toEqual({ ok: true, added: ['nota.pdf', 'altra.txt', 'nota (2).pdf'], refused: [] })
    const uploads = join(projectDir(s.userData, p.id), 'caricati')
    expect(readdirSync(uploads).sort()).toEqual(['altra.txt', 'nota (2).pdf', 'nota.pdf'])
    // Copiati, non spostati.
    expect(existsSync(a) && existsSync(b)).toBe(true)
    expect(s.calls.at(-1)).toMatchObject({ type: 'open', projectId: p.id })
    expect(await s.handlers['documents:removeUpload'](file, 'nota.pdf')).toEqual({ ok: true })
    expect(readdirSync(uploads).sort()).toEqual(['altra.txt', 'nota (2).pdf'])
    expect(await s.handlers['documents:removeUpload'](file, '../nota.pdf')).toMatchObject({ ok: false })
    expect(await s.handlers['documents:removeUpload'](file, 'manca.pdf')).toMatchObject({ ok: false })
  })

  it('collegare una cartella cambia l’impronta di un’automazione permessa; caricare un file no', async () => {
    const root = cartellaTemporanea('arnia-documenti-impronta-')
    const chosen = join(root, 'documento.pdf')
    writeFileSync(chosen, 'contenuto')
    const s = setup({ files: [chosen] })
    const { file } = await s.store.create(emptyProject('Uno'))
    const trigger = { kind: 'schedule', every: 'day' }
    const fingerprint = () => automationFingerprint('auto', sanitizeProject(s.read(file)).project, trigger)
    const before = fingerprint()
    await s.handlers['documents:addFolder'](file)
    // La copia ripulita tiene le cartelle dei Documenti.
    expect(sanitizeProject(s.read(file)).project.documents?.folders).toHaveLength(1)
    const linked = fingerprint()
    expect(linked).not.toBe(before)
    await s.handlers['documents:upload'](file)
    expect(fingerprint()).toBe(linked)
  })
})

describe('i file caricati', () => {
  it('upload rifiuta nomi con separatori o ..', () => {
    for (const bad of ['', 'a/b.pdf', 'a\\b.pdf', '..', '.', '../a.pdf', 'a..b/c', 'nul\0.pdf', '..\\x', 'a..b.txt']) expect(validUploadName(bad), bad).toBe(false)
    for (const good of ['nota.pdf', 'Fattura 2026.PDF', 'a.b.txt', '.nascosto']) expect(validUploadName(good), good).toBe(true)
  })

  it('due file con lo stesso nome diventano nome (2).pdf, nome (3).pdf', () => {
    expect(uniqueUploadName('nome.pdf', new Set())).toBe('nome.pdf')
    expect(uniqueUploadName('nome.pdf', new Set(['nome.pdf']))).toBe('nome (2).pdf')
    expect(uniqueUploadName('Nome.PDF', new Set(['nome.pdf', 'nome (2).pdf']))).toBe('Nome (3).PDF')
    expect(uniqueUploadName('senza', new Set(['senza']))).toBe('senza (2)')
  })

  it('un nome scelto non valido si rifiuta, gli altri si copiano', async () => {
    const userData = cartellaTemporanea('arnia-documenti-caricati-')
    const source = join(userData, 'sorgente')
    mkdirSync(source)
    writeFileSync(join(source, 'buono.txt'), 'x')
    const result = await addUploads(userData, 'progetto', [join(source, 'buono.txt'), source, join(source, 'manca.txt')])
    expect(result.added).toEqual(['buono.txt'])
    expect(result.refused.map((r) => r.name)).toEqual(['sorgente', 'manca.txt'])
    expect(await removeUpload(userData, 'progetto', 'a/b')).toBe(false)
  })

  it('il codice del progetto non esce dalla cartella dei documenti', () => {
    expect(projectDir('/dati', 'abc-1')).toBe(join('/dati', 'documenti', 'abc-1'))
    expect(() => projectDir('/dati', '../fuori')).toThrow()
    expect(() => projectDir('/dati', '')).toThrow()
  })
})

describe('gli archivi dei progetti eliminati', () => {
  const archive = (userData: string, id: string) => {
    const dir = projectDir(userData, id)
    mkdirSync(join(dir, 'caricati'), { recursive: true })
    writeFileSync(join(dir, 'archivio.sqlite'), 'x')
    return dir
  }

  it('un archivio orfano si cancella dopo 30 giorni, e non se il progetto torna', async () => {
    const userData = cartellaTemporanea('arnia-documenti-orfani-')
    const t0 = Date.UTC(2026, 11, 1)
    const live = archive(userData, 'vivo')
    const gone = archive(userData, 'andato')
    const back = archive(userData, 'tornato')
    // Prima volta: si scrive la data, nulla si cancella.
    expect(await sweepOrphans(userData, new Set(['vivo']), t0)).toEqual([])
    expect(existsSync(join(gone, 'orfano')) && existsSync(join(back, 'orfano'))).toBe(true)
    expect(existsSync(join(live, 'orfano'))).toBe(false)
    // Il progetto torna dal cestino: la data si toglie.
    expect(await sweepOrphans(userData, new Set(['vivo', 'tornato']), t0 + 10 * DAY)).toEqual([])
    expect(existsSync(join(back, 'orfano'))).toBe(false)
    // Prima dei 30 giorni resta.
    expect(await sweepOrphans(userData, new Set(['vivo', 'tornato']), t0 + 29 * DAY)).toEqual([])
    expect(existsSync(gone)).toBe(true)
    // Passati 30 giorni si chiude nel processo e si cancella; il resto non si tocca.
    const closed: string[] = []
    expect(await sweepOrphans(userData, new Set(['vivo']), t0 + 30 * DAY, async (id) => void closed.push(id))).toEqual(['andato'])
    expect(closed).toEqual(['andato'])
    expect(existsSync(gone)).toBe(false)
    expect(existsSync(join(live, 'archivio.sqlite'))).toBe(true)
    // «tornato» è di nuovo orfano: la data riparte da adesso, non da prima.
    expect(existsSync(back)).toBe(true)
  })

  it('una data illeggibile si riscrive; le cartelle con nomi che non sono codici non si toccano', async () => {
    const userData = cartellaTemporanea('arnia-documenti-orfani-2-')
    const t0 = Date.UTC(2026, 11, 1)
    const dir = archive(userData, 'rotto')
    writeFileSync(join(dir, 'orfano'), 'non una data')
    mkdirSync(join(userData, 'documenti', 'Strana Cartella'))
    expect(await sweepOrphans(userData, new Set(), t0 + 100 * DAY)).toEqual([])
    expect(existsSync(dir)).toBe(true)
    expect(await sweepOrphans(userData, new Set(), t0 + 130 * DAY)).toEqual(['rotto'])
    expect(existsSync(join(userData, 'documenti', 'Strana Cartella'))).toBe(true)
    // Senza la cartella dei documenti non c'è nulla da fare.
    expect(await sweepOrphans(cartellaTemporanea('arnia-documenti-vuota-'), new Set(), t0)).toEqual([])
  })
})
