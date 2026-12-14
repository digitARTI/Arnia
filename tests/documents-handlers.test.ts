// @vitest-environment node
// La sezione Documenti nel principale: cartelle collegate, file caricati, stato, consenso delle automazioni e
// archivi dei progetti eliminati.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Grants } from '../src/main/grants'
import { automationFingerprint } from '../src/main/handlers/automations'
import { createDocumentsHandlers } from '../src/main/handlers/documents'
import {
  addUploads,
  liveAtDeletion,
  markTrashed,
  projectGone,
  ensureProjectDir,
  listUploads,
  recordTrashed,
  projectDir,
  recordProjectFile,
  recordProjectText,
  removeUpload,
  sweepOrphans,
  systemTrashDirs,
  uniqueUploadName,
  validUploadName,
} from '../src/main/documents-files'
import { Origins } from '../src/main/origins'
import { texts } from '../src/main/texts'
import { createProjectStore } from '../src/main/project-store'
import { sanitizeProject } from '../src/shared/policy'
import { loadProject, type Project } from '../src/shared/project'
import { emptyProject } from '../src/renderer/src/util'
import { cartellaTemporanea } from './fixtures/cartelle'

// Una copia che non riesce, quando la prova lo chiede: uguale su ogni sistema.
const copyMock = vi.hoisted(() => ({ impl: null as null | ((from: unknown, to: unknown) => Promise<void>) }))
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  return {
    ...actual,
    copyFile: (async (...args: Parameters<typeof actual.copyFile>) =>
      copyMock.impl ? copyMock.impl(args[0], args[1]) : actual.copyFile(...args)) as typeof actual.copyFile,
  }
})

const DAY = 24 * 60 * 60_000
const STATUS = { ready: 1, reading: 0, skipped: 0, total: 1, paused: false, needsVectors: false, current: null, truncated: false, ocrUnavailable: false }

function setup(opts: { folder?: string | null; files?: string[]; hostFails?: string; lang?: 'it' | 'en' } = {}) {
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
  const owners: unknown[] = []
  const defaults: (string | undefined)[] = []
  const handlers = createDocumentsHandlers({
    userData,
    t: () => texts[opts.lang ?? 'it'],
    projects: store,
    grants,
    host,
    chooseFolder: async (owner: unknown, defaultPath?: string) => {
      owners.push(owner)
      defaults.push(defaultPath)
      return opts.folder === undefined ? join(root, 'cartella') : opts.folder
    },
    chooseFiles: async (owner: unknown) => {
      owners.push(owner)
      return opts.files ?? []
    },
    probeFolder: (folder) => void probed.push(folder),
    sendStatus: (projectFile, status) => void sent.push({ projectFile, status }),
  })
  const read = (file: string): Project => {
    const loaded = loadProject(JSON.parse(readFileSync(join(dir, file), 'utf8')))
    if (!loaded.ok) throw new Error('progetto non valido')
    return loaded.project
  }
  return { root, userData, dir, store, grants, host, calls, sent, probed, owners, defaults, handlers, read }
}

/** Gli stessi gestori dello stesso setup, con la finestra di sistema che sceglie `folder` (null: annullata). */
function withFolder(s: ReturnType<typeof setup>, folder: string | null) {
  return createDocumentsHandlers({
    userData: s.userData,
    t: () => texts.it,
    projects: s.store,
    grants: s.grants,
    host: s.host,
    chooseFolder: async (owner: unknown, defaultPath?: string) => {
      s.owners.push(owner)
      s.defaults.push(defaultPath)
      return folder
    },
    chooseFiles: async () => [],
    probeFolder: (f) => void s.probed.push(f),
    sendStatus: (projectFile, status) => void s.sent.push({ projectFile, status }),
  })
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

  describe('autorizzare una cartella già collegata', () => {
    it('la finestra si apre sulla cartella; scelta proprio quella, si autorizza solo per il progetto senza cambiare il file', async () => {
      const s = setup()
      const real = join(s.root, 'archivio')
      mkdirSync(real)
      const folder = join(s.root, 'scorciatoia')
      symlinkSync(real, folder)
      const p = emptyProject('Uno')
      const { file } = await s.store.create({ ...p, documents: { folders: [{ path: folder, recursive: true }] } })
      const before = readFileSync(join(s.dir, file), 'utf8')
      // La persona sceglie la cartella vera dietro il collegamento: è la stessa.
      const handlers = withFolder(s, real)
      expect(await handlers['documents:authorize'](file, folder, 'finestra-1')).toEqual({ ok: true, authorized: true })
      expect(s.defaults.at(-1)).toBe(folder)
      expect(s.owners.at(-1)).toBe('finestra-1')
      expect(s.grants.hasFolder(p.id, folder)).toBe(true)
      expect(readFileSync(join(s.dir, file), 'utf8')).toBe(before)
      expect(s.calls.at(-1)).toEqual({ type: 'open', projectId: p.id, sources: [{ kind: 'folder', path: folder, recursive: true }, { kind: 'uploads' }] })
    })

    it('un’altra cartella non autorizza nulla, non cambia il progetto e lo dice', async () => {
      const s = setup()
      const folder = join(s.root, 'archivio')
      mkdirSync(folder)
      mkdirSync(join(s.root, 'altra'))
      const p = emptyProject('Uno')
      const { file } = await s.store.create({ ...p, documents: { folders: [{ path: folder, recursive: true }] } })
      const before = readFileSync(join(s.dir, file), 'utf8')
      const handlers = withFolder(s, join(s.root, 'altra'))
      expect(await handlers['documents:authorize'](file, folder)).toEqual({ ok: false, message: texts.it.documentsOtherFolder })
      expect(s.grants.hasFolder(p.id, folder)).toBe(false)
      expect(s.grants.hasFolder(p.id, join(s.root, 'altra'))).toBe(false)
      expect(readFileSync(join(s.dir, file), 'utf8')).toBe(before)
      expect(s.calls).toEqual([])
    })

    it('la finestra annullata non autorizza; una cartella non collegata non apre nemmeno la finestra', async () => {
      const s = setup()
      const folder = join(s.root, 'archivio')
      mkdirSync(folder)
      const p = emptyProject('Uno')
      const { file } = await s.store.create({ ...p, documents: { folders: [{ path: folder, recursive: true }] } })
      expect(await withFolder(s, null)['documents:authorize'](file, folder)).toEqual({ ok: true, authorized: false })
      expect(s.grants.hasFolder(p.id, folder)).toBe(false)
      const opened = s.defaults.length
      expect(await withFolder(s, folder)['documents:authorize'](file, join(s.root, 'mai-collegata'))).toEqual({
        ok: false,
        message: texts.it.documentsNotLinked,
      })
      expect(s.defaults.length).toBe(opened)
      expect(await s.handlers['documents:authorize'](file, 42)).toMatchObject({ ok: false })
    })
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
    const before = readFileSync(join(s.dir, file), 'utf8')
    const calls = s.calls.length
    // Una cartella che non c'è: il file non si riscrive e il processo non si riapre.
    expect(await s.handlers['documents:removeFolder'](file, '/non-collegata')).toEqual({ ok: true })
    expect(readFileSync(join(s.dir, file), 'utf8')).toBe(before)
    expect(s.calls.length).toBe(calls)
    expect(await s.handlers['documents:removeFolder'](file, folder)).toEqual({ ok: true })
    // L'elenco vuoto toglie anche la chiave: il file torna com'era prima di collegare.
    expect(s.read(file).documents).toBeUndefined()
    expect(s.calls.at(-1)).toMatchObject({ type: 'open', sources: [{ kind: 'uploads' }] })
  })

  it('la finestra di sistema si apre sopra la finestra che l’ha chiesta', async () => {
    const s = setup({ files: [] })
    const { file } = await s.store.create(emptyProject('Uno'))
    await s.handlers['documents:addFolder'](file, 'finestra-1')
    await s.handlers['documents:upload'](file, 'finestra-2')
    expect(s.owners).toEqual(['finestra-1', 'finestra-2'])
  })

  it('se il file del progetto non si scrive, la cartella non si autorizza', async () => {
    const s = setup()
    const p = emptyProject('Uno')
    const { file } = await s.store.create(p)
    const update = vi.spyOn(s.store, 'update').mockResolvedValueOnce(null)
    expect(await s.handlers['documents:addFolder'](file)).toMatchObject({ ok: false })
    update.mockRestore()
    expect(s.grants.hasFolder(p.id, join(s.root, 'cartella'))).toBe(false)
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
    // Il file del progetto si registra accanto all'archivio: serve a riconoscere gli archivi orfani.
    expect(readFileSync(join(projectDir(s.userData, p.id), 'progetto'), 'utf8').trim()).toBe(join(s.dir, file))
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
    // Nella lingua dell'app: in inglese con l'app in inglese.
    const en = setup({ hostFails: '*', lang: 'en' })
    const { file: f2 } = await en.store.create(emptyProject('Two'))
    expect(await en.handlers['documents:status'](f2)).toMatchObject({ ok: false, message: texts.en.documentsUnavailable })
    expect(await en.handlers['documents:removeUpload'](f2, '../x')).toEqual({ ok: false, message: texts.en.documentsUploadMissing })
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
    // Scollegata l'ultima cartella, l'impronta torna quella di prima.
    await s.handlers['documents:removeFolder'](file, join(s.root, 'cartella'))
    expect(fingerprint()).toBe(before)
  })
})

describe('i file caricati', () => {
  it('upload rifiuta nomi con separatori o ..', () => {
    const reserved = ['CON', 'prn.txt', 'Aux.pdf', 'nul', 'COM1', 'com9.tar.gz', 'LPT1.doc', 'lpt9']
    // Windows toglie i punti e gli spazi in fondo, e tratta «CON .txt» come CON.
    const windows = ['nota.', 'nota ', 'nota.pdf.', 'nota.pdf ', 'CON .txt', 'nul..pdf', 'aux .', 'Com1 .tar.gz']
    for (const bad of ['', 'a/b.pdf', 'a\\b.pdf', '..', '.', '../a.pdf', 'a..b/c', 'nul\0.pdf', '..\\x', 'C:a.pdf', 'a:b', ...reserved, ...windows]) expect(validUploadName(bad), bad).toBe(false)
    // «..» dentro un nome non fa danni: i separatori sono già esclusi.
    for (const good of ['nota.pdf', 'Fattura 2026.PDF', 'a.b.txt', '.nascosto', 'console.txt', 'COM10.txt', 'conto.pdf', 'lpt.txt', 'a..b.txt', 'bilancio..2025.pdf', 'connessione .txt']) expect(validUploadName(good), good).toBe(true)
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

  it('una copia non riuscita non lascia mezzo file, e i nomi sempre occupati lo dicono', async () => {
    const userData = cartellaTemporanea('arnia-documenti-copia-')
    const source = join(userData, 'nota.txt')
    writeFileSync(source, 'x')
    // Una copia che si interrompe a metà: il file di destinazione resta scritto in parte.
    copyMock.impl = async (_from, to) => {
      writeFileSync(String(to), 'mez')
      throw Object.assign(new Error('disco pieno'), { code: 'ENOSPC' })
    }
    const failed = await addUploads(userData, 'progetto', [source])
    expect(failed).toEqual({ added: [], refused: [{ name: 'nota.txt', reason: 'copy-failed' }] })
    expect(readdirSync(join(projectDir(userData, 'progetto'), 'caricati'))).toEqual([])
    // Ogni nome provato è già preso (un altro processo li crea nel frattempo): si dice, e non si cancella nulla.
    copyMock.impl = async (_from, to) => {
      writeFileSync(String(to), 'di un altro')
      throw Object.assign(new Error('esiste'), { code: 'EEXIST' })
    }
    const taken = await addUploads(userData, 'progetto', [source])
    expect(taken).toEqual({ added: [], refused: [{ name: 'nota.txt', reason: 'name-taken' }] })
    expect(readdirSync(join(projectDir(userData, 'progetto'), 'caricati'))).toHaveLength(5)
    copyMock.impl = null
  })

  it('il codice del progetto non esce dalla cartella dei documenti', () => {
    expect(projectDir('/dati', 'abc-1')).toBe(join('/dati', 'documenti', 'abc-1'))
    expect(() => projectDir('/dati', '../fuori')).toThrow()
    expect(() => projectDir('/dati', '')).toThrow()
  })
})

describe('gli archivi dei progetti eliminati', () => {
  const archive = (userData: string, id: string, recorded?: string) => {
    const dir = projectDir(userData, id)
    mkdirSync(join(dir, 'caricati'), { recursive: true })
    writeFileSync(join(dir, 'archivio.sqlite'), 'x')
    if (recorded) writeFileSync(join(dir, 'progetto'), recorded)
    return dir
  }
  const projectFile = (path: string, id: string) => {
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, JSON.stringify({ ...emptyProject('P'), id }))
  }

  it('un archivio orfano si cancella dopo 30 giorni, e non se il progetto torna', async () => {
    const root = cartellaTemporanea('arnia-documenti-orfani-')
    const userData = join(root, 'dati')
    const t0 = Date.UTC(2026, 11, 1)
    mkdirSync(join(root, 'progetti'), { recursive: true })
    const live = archive(userData, 'vivo')
    const gone = archive(userData, 'andato', join(root, 'progetti', 'andato.arnia.json'))
    const backFile = join(root, 'progetti', 'tornato.arnia.json')
    const back = archive(userData, 'tornato', backFile)
    // Prima volta: i file dei progetti non ci sono, si scrive la data, nulla si cancella.
    expect(await sweepOrphans(userData, new Set(['vivo']), t0)).toEqual([])
    expect(existsSync(join(gone, 'orfano')) && existsSync(join(back, 'orfano'))).toBe(true)
    expect(existsSync(join(live, 'orfano'))).toBe(false)
    // Il progetto torna dal cestino al suo posto: la data si toglie, anche se non è nella cartella dei progetti.
    projectFile(backFile, 'tornato')
    expect(await sweepOrphans(userData, new Set(['vivo']), t0 + 10 * DAY)).toEqual([])
    expect(existsSync(join(back, 'orfano'))).toBe(false)
    // Prima dei 30 giorni resta.
    expect(await sweepOrphans(userData, new Set(['vivo']), t0 + 29 * DAY)).toEqual([])
    expect(existsSync(gone)).toBe(true)
    // Passati 30 giorni si chiude nel processo e si cancella; il resto non si tocca.
    const closed: string[] = []
    expect(await sweepOrphans(userData, new Set(['vivo']), t0 + 30 * DAY, async (id) => void closed.push(id))).toEqual(['andato'])
    expect(closed).toEqual(['andato'])
    expect(existsSync(gone)).toBe(false)
    expect(existsSync(join(live, 'archivio.sqlite'))).toBe(true)
    expect(existsSync(back)).toBe(true)
  })

  it('cambiare la cartella dei progetti non rende orfani gli archivi i cui file ci sono ancora', async () => {
    const root = cartellaTemporanea('arnia-documenti-altra-cartella-')
    const userData = join(root, 'dati')
    const t0 = Date.UTC(2026, 11, 1)
    const old = join(root, 'vecchia', 'progetto.arnia.json')
    projectFile(old, 'lontano')
    const dir = archive(userData, 'lontano', old)
    // Nessun progetto vivo nella cartella nuova, ma il file registrato c'è: non è orfano, mai.
    for (const days of [0, 31, 200]) expect(await sweepOrphans(userData, new Set(), t0 + days * DAY)).toEqual([])
    expect(existsSync(join(dir, 'orfano'))).toBe(false)
    expect(existsSync(join(dir, 'archivio.sqlite'))).toBe(true)
  })

  it('un file al posto di quello registrato ma di un altro progetto non lo tiene in vita', async () => {
    const root = cartellaTemporanea('arnia-documenti-altro-id-')
    const userData = join(root, 'dati')
    const t0 = Date.UTC(2026, 11, 1)
    const path = join(root, 'progetti', 'prova.arnia.json')
    projectFile(path, 'nuovo')
    const dir = archive(userData, 'vecchio', path)
    expect(await sweepOrphans(userData, new Set(['nuovo']), t0)).toEqual([])
    expect(await sweepOrphans(userData, new Set(['nuovo']), t0 + 30 * DAY)).toEqual(['vecchio'])
    expect(existsSync(dir)).toBe(false)
  })

  it('senza il file del progetto registrato, o con la sua cartella sparita, si aspettano 90 giorni', async () => {
    const root = cartellaTemporanea('arnia-documenti-orfani-90-')
    const userData = join(root, 'dati')
    const t0 = Date.UTC(2026, 11, 1)
    const unknown = archive(userData, 'ignoto')
    // La cartella del file registrato non c'è più (un disco staccato, una cartella spostata): non si sa.
    const unplugged = archive(userData, 'staccato', join(root, 'disco', 'p.arnia.json'))
    expect(await sweepOrphans(userData, new Set(), t0)).toEqual([])
    expect(await sweepOrphans(userData, new Set(), t0 + 89 * DAY)).toEqual([])
    expect(existsSync(unknown) && existsSync(unplugged)).toBe(true)
    expect((await sweepOrphans(userData, new Set(), t0 + 90 * DAY)).sort()).toEqual(['ignoto', 'staccato'])
  })

  it('una data illeggibile si riscrive; le cartelle con nomi che non sono codici non si toccano', async () => {
    const userData = cartellaTemporanea('arnia-documenti-orfani-2-')
    const t0 = Date.UTC(2026, 11, 1)
    const dir = archive(userData, 'rotto', join(userData, 'manca.arnia.json'))
    writeFileSync(join(dir, 'orfano'), 'non una data')
    mkdirSync(join(userData, 'documenti', 'Strana Cartella'))
    expect(await sweepOrphans(userData, new Set(), t0 + 100 * DAY)).toEqual([])
    expect(existsSync(dir)).toBe(true)
    expect(await sweepOrphans(userData, new Set(), t0 + 130 * DAY)).toEqual(['rotto'])
    expect(existsSync(join(userData, 'documenti', 'Strana Cartella'))).toBe(true)
    // Senza la cartella dei documenti non c'è nulla da fare.
    expect(await sweepOrphans(cartellaTemporanea('arnia-documenti-vuota-'), new Set(), t0)).toEqual([])
  })

  it('il file del progetto si registra se l’archivio c’è già, o quando lo si chiede; il testo di un progetto sempre', async () => {
    const userData = cartellaTemporanea('arnia-documenti-registro-')
    const text = JSON.stringify({ ...emptyProject('P'), id: 'reg' })
    await recordProjectFile(userData, 'reg', '/progetti/p.arnia.json')
    expect(existsSync(projectDir(userData, 'reg'))).toBe(false)
    // Il registro dei codici vale per ogni progetto aperto o salvato, anche senza Documenti (project-identity.ts).
    await recordProjectText(userData, '/progetti/p.arnia.json', text)
    const recorded = () => readFileSync(join(projectDir(userData, 'reg'), 'progetto'), 'utf8').split('\n').filter(Boolean)
    expect(recorded()).toEqual(['/progetti/p.arnia.json'])
    // Tutti i percorsi visti, il più recente per primo, senza doppioni.
    await recordProjectText(userData, '/altrove/p.arnia.json', text)
    await recordProjectText(userData, '/progetti/p.arnia.json', text)
    expect(recorded()).toEqual(['/progetti/p.arnia.json', '/altrove/p.arnia.json'])
    // Testi che non sono progetti e percorsi relativi non si registrano.
    await recordProjectText(userData, '/x.json', 'non json')
    await recordProjectFile(userData, 'reg', 'relativo.arnia.json', true)
    expect(recorded()).toEqual(['/progetti/p.arnia.json', '/altrove/p.arnia.json'])
    // Al massimo 20: i più vecchi escono.
    for (let i = 0; i < 25; i++) await recordProjectFile(userData, 'reg', `/copie/${i}.arnia.json`)
    expect(recorded()).toHaveLength(20)
    expect(recorded()[0]).toBe('/copie/24.arnia.json')
  })

  it('una copia aperta altrove e poi cancellata non rende orfano il progetto vero', async () => {
    const root = cartellaTemporanea('arnia-documenti-copia-cancellata-')
    const userData = join(root, 'dati')
    const t0 = Date.UTC(2026, 11, 1)
    const real = join(root, 'progetti', 'p.arnia.json')
    const copy = join(root, 'altrove', 'p.arnia.json')
    projectFile(real, 'vero')
    const dir = archive(userData, 'vero')
    // Il progetto si apre dalla cartella dei progetti, poi una sua copia (stesso codice) si apre altrove.
    await recordProjectFile(userData, 'vero', real)
    projectFile(copy, 'vero')
    await recordProjectFile(userData, 'vero', copy)
    // La copia si cancella (la sua cartella resta) e la cartella dei progetti cambia: il codice non è più vivo.
    rmSync(copy)
    for (const days of [0, 31, 200]) expect(await sweepOrphans(userData, new Set(), t0 + days * DAY)).toEqual([])
    expect(existsSync(join(dir, 'caricati'))).toBe(true)
    expect(existsSync(join(dir, 'orfano'))).toBe(false)
    // Cancellato anche il file vero: ora è orfano, 30 giorni.
    rmSync(real)
    expect(await sweepOrphans(userData, new Set(), t0 + 300 * DAY)).toEqual([])
    expect(await sweepOrphans(userData, new Set(), t0 + 330 * DAY)).toEqual(['vero'])
  })

  it('se una delle cartelle registrate manca, si aspettano 90 giorni', async () => {
    const root = cartellaTemporanea('arnia-documenti-una-manca-')
    const userData = join(root, 'dati')
    const t0 = Date.UTC(2026, 11, 1)
    mkdirSync(join(root, 'progetti'))
    const dir = archive(userData, 'misto', [join(root, 'progetti', 'p.arnia.json'), join(root, 'disco', 'p.arnia.json')].join('\n'))
    expect(await sweepOrphans(userData, new Set(), t0)).toEqual([])
    expect(await sweepOrphans(userData, new Set(), t0 + 60 * DAY)).toEqual([])
    expect(existsSync(dir)).toBe(true)
    expect(await sweepOrphans(userData, new Set(), t0 + 90 * DAY)).toEqual(['misto'])
  })

  it('un file registrato troppo grande per essere un progetto non si legge e non lo tiene in vita', async () => {
    const root = cartellaTemporanea('arnia-documenti-grande-')
    const userData = join(root, 'dati')
    const t0 = Date.UTC(2026, 11, 1)
    const big = join(root, 'progetti', 'grande.arnia.json')
    mkdirSync(join(root, 'progetti'))
    writeFileSync(big, `{"id":"grosso","x":"${'a'.repeat(5 * 1024 * 1024)}"}`)
    archive(userData, 'grosso', big)
    expect(await sweepOrphans(userData, new Set(), t0)).toEqual([])
    expect(await sweepOrphans(userData, new Set(), t0 + 30 * DAY)).toEqual(['grosso'])
  })

  describe('un progetto spostato nel cestino', () => {
    /** Il cestino finto: una cartella in cui il file arriva, magari con un altro nome. */
    const trashed = (root: string, id: string, name = 'p.arnia.json') => {
      const original = join(root, 'progetti', 'p.arnia.json')
      mkdirSync(join(root, 'progetti'), { recursive: true })
      const bin = join(root, 'cestino')
      projectFile(join(bin, name), id)
      // Nel cestino anche un altro progetto con un nome simile: non va confuso.
      projectFile(join(bin, 'p 2.arnia.json'), 'estraneo')
      return { original, bin, inBin: join(bin, name) }
    }

    it('tiene caricati e archivio finché il file è nel cestino; ripristinato, li ritrova', async () => {
      const root = cartellaTemporanea('arnia-documenti-cestino-')
      const userData = join(root, 'dati')
      const t0 = Date.UTC(2026, 11, 1)
      const dir = archive(userData, 'cestinato', join(root, 'progetti', 'p.arnia.json'))
      writeFileSync(join(dir, 'caricati', 'unica-copia.pdf'), 'x')
      const { original, bin, inBin } = trashed(root, 'cestinato')
      await markTrashed(userData, 'cestinato', original, [bin])
      // Il file nel cestino è registrato: il progetto vale vivo, per mesi.
      for (const days of [0, 31, 200]) expect(await sweepOrphans(userData, new Set(), t0 + days * DAY)).toEqual([])
      expect(existsSync(join(dir, 'caricati', 'unica-copia.pdf'))).toBe(true)
      expect(existsSync(join(dir, 'orfano'))).toBe(false)
      // Ripristinato: torna nella cartella dei progetti (vivo), il segno del cestino si toglie.
      projectFile(original, 'cestinato')
      rmSync(inBin)
      expect(await sweepOrphans(userData, new Set(['cestinato']), t0 + 300 * DAY)).toEqual([])
      expect(existsSync(join(dir, 'cestino'))).toBe(false)
      expect(existsSync(join(dir, 'caricati', 'unica-copia.pdf'))).toBe(true)
    })

    it('svuotato il cestino, dopo 30 giorni si cancella tutto', async () => {
      const root = cartellaTemporanea('arnia-documenti-cestino-vuoto-')
      const userData = join(root, 'dati')
      const t0 = Date.UTC(2026, 11, 1)
      const dir = archive(userData, 'cestinato', join(root, 'progetti', 'p.arnia.json'))
      const { original, bin, inBin } = trashed(root, 'cestinato', 'p 14.03.22.arnia.json')
      await markTrashed(userData, 'cestinato', original, [bin])
      expect(await sweepOrphans(userData, new Set(), t0)).toEqual([])
      rmSync(inBin)
      expect(await sweepOrphans(userData, new Set(), t0 + 10 * DAY)).toEqual([])
      expect(await sweepOrphans(userData, new Set(), t0 + 39 * DAY)).toEqual([])
      expect(await sweepOrphans(userData, new Set(), t0 + 40 * DAY)).toEqual(['cestinato'])
      expect(existsSync(dir)).toBe(false)
    })

    it('se il file nel cestino non si trova, i caricati restano: dopo 90 giorni si toglie solo l’archivio', async () => {
      const root = cartellaTemporanea('arnia-documenti-cestino-ignoto-')
      const userData = join(root, 'dati')
      const t0 = Date.UTC(2026, 11, 1)
      mkdirSync(join(root, 'progetti'), { recursive: true })
      const dir = archive(userData, 'perso', join(root, 'progetti', 'p.arnia.json'))
      writeFileSync(join(dir, 'archivio.sqlite-wal'), 'x')
      writeFileSync(join(dir, 'caricati', 'unica-copia.pdf'), 'x')
      // Un cestino che non si legge (sul Mac serve un permesso), o in cui il file non c'è.
      await markTrashed(userData, 'perso', join(root, 'progetti', 'p.arnia.json'), [join(root, 'non-esiste')])
      expect(existsSync(join(dir, 'cestino'))).toBe(true)
      expect(await sweepOrphans(userData, new Set(), t0)).toEqual([])
      expect(await sweepOrphans(userData, new Set(), t0 + 89 * DAY)).toEqual([])
      expect(await sweepOrphans(userData, new Set(), t0 + 400 * DAY)).toEqual([])
      expect(existsSync(join(dir, 'archivio.sqlite'))).toBe(false)
      expect(existsSync(join(dir, 'archivio.sqlite-wal'))).toBe(false)
      expect(existsSync(join(dir, 'caricati', 'unica-copia.pdf'))).toBe(true)
    })

    it('il cestino del sistema: quello dell’utente sul Mac, quello del disco del file su Windows', () => {
      expect(systemTrashDirs('/Users/io/Documents/Arnia/p.arnia.json', 'darwin', '/Users/io')).toEqual(['/Users/io/.Trash'])
      expect(systemTrashDirs('D:\\Progetti\\p.arnia.json', 'win32', 'C:\\Users\\io')).toEqual(['D:\\$Recycle.Bin'])
      expect(systemTrashDirs('/home/io/p.arnia.json', 'linux', '/home/io')).toEqual(['/home/io/.local/share/Trash/files'])
    })

    it('projectGone: cancellato senza Documenti sì; nel cestino, vivo o con Documenti no', async () => {
      const userData = cartellaTemporanea('arnia-documenti-gone-')
      const live = new Set(['vivo'])
      const isLive = async (id: string) => live.has(id)
      // Un progetto mai passato dai Documenti e sparito.
      expect(await projectGone(userData, 'perso', isLive)).toBe(true)
      // Nel cestino: Arnia gli ha dato la sua cartella.
      await recordProjectFile(userData, 'cestino', '/progetti/c.arnia.json', true)
      expect(await projectGone(userData, 'cestino', isLive)).toBe(false)
      expect(await projectGone(userData, 'vivo', isLive)).toBe(false)
      // Svuotato il cestino e passati i giorni, la cartella se ne va (sweepOrphans) e il progetto è andato.
      rmSync(projectDir(userData, 'cestino'), { recursive: true })
      expect(await projectGone(userData, 'cestino', isLive)).toBe(true)
      // Un codice che non è di un progetto non vale mai.
      expect(await projectGone(userData, '../x', isLive)).toBe(false)
    })

    it('recordTrashed: anche chi non usa i Documenti riceve la cartella, con il file registrato e il segno del cestino', async () => {
      const root = cartellaTemporanea('arnia-documenti-cestino-hook-')
      const userData = join(root, 'dati')
      const original = join(root, 'progetti', 'p.arnia.json')
      await recordTrashed(userData, 'senza-doc', original, [join(root, 'cestino')])
      expect(readFileSync(join(projectDir(userData, 'senza-doc'), 'progetto'), 'utf8').trim()).toBe(original)
      expect(existsSync(join(projectDir(userData, 'senza-doc'), 'cestino'))).toBe(true)
    })

    it('una cartella che è solo un\'àncora non cambia lo stato dei Documenti di un progetto che non li ha mai usati', async () => {
      const s = setup()
      const p = emptyProject('Senza')
      const { file } = await s.store.create(p)
      const before = await s.handlers['documents:status'](file)
      const callsBefore = s.calls.length
      // Due àncore: con il file registrato (recordProjectFile) e senza (ensureProjectDir su un altro progetto).
      await recordProjectFile(s.userData, p.id, join(s.dir, file), true)
      await ensureProjectDir(s.userData, 'altro-progetto')
      expect(await listUploads(s.userData, 'altro-progetto')).toEqual([])
      const after = await s.handlers['documents:status'](file)
      expect(after).toEqual(before)
      expect(s.calls.slice(callsBefore)).toEqual(s.calls.slice(0, callsBefore))
    })

    it('un progetto senza cartella dei Documenti non ne riceve una', async () => {
      const root = cartellaTemporanea('arnia-documenti-cestino-senza-')
      const userData = join(root, 'dati')
      await markTrashed(userData, 'senza', join(root, 'progetti', 'p.arnia.json'), [join(root, 'cestino')])
      expect(existsSync(projectDir(userData, 'senza'))).toBe(false)
    })
  })

  it('il file dei percorsi registrati si scrive tutto o niente', async () => {
    const userData = cartellaTemporanea('arnia-documenti-registro-atomico-')
    await recordProjectFile(userData, 'reg', '/progetti/p.arnia.json', true)
    await recordProjectFile(userData, 'reg', '/altrove/p.arnia.json')
    // Nessun file temporaneo resta accanto all'archivio.
    expect(readdirSync(projectDir(userData, 'reg')).sort()).toEqual(['progetto'])
  })

  it('subito prima di cancellare, una cartella dei progetti letta solo in parte vale come «vivo»', async () => {
    expect(await liveAtDeletion(async () => ({ ids: new Set(['a']), complete: true }), 'a')).toBe(true)
    expect(await liveAtDeletion(async () => ({ ids: new Set(['a']), complete: true }), 'b')).toBe(false)
    expect(await liveAtDeletion(async () => ({ ids: new Set(), complete: false }), 'b')).toBe(true)
    expect(await liveAtDeletion(async () => Promise.reject(new Error('illeggibile')), 'b')).toBe(true)
  })

  it('un progetto tornato vivo durante la pulizia non si cancella', async () => {
    const root = cartellaTemporanea('arnia-documenti-ricontrollo-')
    const userData = join(root, 'dati')
    const t0 = Date.UTC(2026, 11, 1)
    const dir = archive(userData, 'ritorno')
    expect(await sweepOrphans(userData, new Set(), t0)).toEqual([])
    const closed: string[] = []
    const result = await sweepOrphans(userData, new Set(), t0 + 90 * DAY, async (id) => void closed.push(id), async () => true)
    expect(result).toEqual([])
    expect(existsSync(dir)).toBe(true)
  })
})
