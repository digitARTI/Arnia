// @vitest-environment node
// Il codice di un progetto non dà accesso ai dati di un altro: un file che dichiara il codice di un progetto già noto,
// legato a un altro file ancora vivo, riceve un codice nuovo (e la persona lo sa); così i Sotto-agenti incorporati che
// portano il codice di un progetto di questo computer.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ensureProjectDir, projectDir, recordedProjectPaths, recordProjectText, seedProjectFile, seedProjectFromFile, sweepOrphans } from '../src/main/documents-files'
import { Origins } from '../src/main/origins'
import { createProjectIdentity } from '../src/main/project-identity'
import { createProjectStore } from '../src/main/project-store'
import { emptyProject } from '../src/renderer/src/util'
import { cartellaTemporanea } from './fixtures/cartelle'

const DAY = 24 * 60 * 60_000
const memoryModule = { id: 'r', type: 'memoryRecall', name: 'Ricordi', config: { notebook: 'principale' } }
const sub = (id: string, name: string, project: unknown, type = 'subagent') => ({ id, type, name, config: { project } })

function setup() {
  const root = cartellaTemporanea('arnia-identita-')
  const userData = join(root, 'dati')
  mkdirSync(userData, { recursive: true })
  const write = (path: string, project: unknown) => {
    const text = JSON.stringify(project)
    writeFileSync(path, text)
    return text
  }
  return { root, userData, write, identity: createProjectIdentity(userData) }
}

const idOf = (text: string) => (JSON.parse(text) as { id: string }).id

describe('il codice di un progetto aperto o letto', () => {
  it('lo stesso file riaperto tiene il suo codice, senza avviso', async () => {
    const s = setup()
    const path = join(s.root, 'mio.arnia.json')
    const text = s.write(path, { ...emptyProject('Mio'), id: 'mio' })
    await recordProjectText(s.userData, path, text)
    expect(await s.identity.claim(path, text)).toEqual({ text })
  })

  it('un secondo file vivo con un codice già noto riceve un codice nuovo, sempre lo stesso in questa sessione, e l’avviso', async () => {
    const s = setup()
    const mine = join(s.root, 'mio.arnia.json')
    await recordProjectText(s.userData, mine, s.write(mine, { ...emptyProject('Mio'), id: 'mio' }))
    const other = join(s.root, 'ricevuto.arnia.json')
    const text = s.write(other, { ...emptyProject('Ricevuto'), id: 'mio' })
    const claimed = await s.identity.claim(other, text)
    expect(claimed.identity).toEqual({ project: 'Mio', modules: [] })
    const fresh = idOf(claimed.text)
    expect(fresh).not.toBe('mio')
    expect(fresh).toMatch(/^p-[a-z0-9]+$/)
    // Il file ricevuto non si sovrascrive da solo.
    expect(idOf(readFileSync(other, 'utf8'))).toBe('mio')
    // Riaperto nella stessa sessione: lo stesso codice nuovo (i ricordi scritti intanto restano suoi); l'avviso è già stato dato.
    expect(await s.identity.claim(other, text)).toEqual({ text: claimed.text, identity: { ...claimed.identity, told: true } })
    // Chi legge il file dal disco (la Memoria, i Documenti) vede il codice nuovo.
    expect((s.identity.apply(other, JSON.parse(text)) as { id: string }).id).toBe(fresh)
    // Salvato con il codice nuovo: nulla da cambiare.
    const saved = { ...emptyProject('Ricevuto'), id: fresh }
    expect(s.identity.apply(other, saved)).toBe(saved)
    // Il progetto vero non cambia.
    const own = readFileSync(mine, 'utf8')
    expect(await s.identity.claim(mine, own)).toEqual({ text: own })
  })

  it('un file spostato o rinominato (il vecchio percorso non c’è più) tiene il codice, e il registro segue il file', async () => {
    const s = setup()
    const before = join(s.root, 'prima.arnia.json')
    const text = s.write(before, { ...emptyProject('Mio'), id: 'mio' })
    await recordProjectText(s.userData, before, text)
    const after = join(s.root, 'dopo.arnia.json')
    renameSync(before, after)
    expect(await s.identity.claim(after, text)).toEqual({ text })
    await recordProjectText(s.userData, after, text)
    expect((await recordedProjectPaths(s.userData, 'mio'))[0]).toBe(after)
    // Un file registrato che ora è un altro progetto non trattiene il codice.
    const third = join(s.root, 'terzo.arnia.json')
    s.write(after, { ...emptyProject('Altro'), id: 'altro' })
    expect(await s.identity.claim(third, text)).toEqual({ text })
  })

  it('un progetto mai visto che incorpora un Sotto-agente con il codice di un progetto noto: il codice interno cambia, anche annidato', async () => {
    const s = setup()
    const mine = join(s.root, 'mio.arnia.json')
    await recordProjectText(s.userData, mine, s.write(mine, { ...emptyProject('Mio'), id: 'mio', modules: [memoryModule] }))
    // Un progetto noto solo per i suoi dati (ricordi o Documenti), senza file registrato.
    await ensureProjectDir(s.userData, 'archivio')
    const deep = { ...emptyProject('Profondo'), id: 'archivio' }
    const nested = { ...emptyProject('Medio'), id: 'nuovo', modules: [sub('a', 'Annidato', deep)] }
    const hostile = {
      ...emptyProject('Ostile'),
      id: 'ostile',
      modules: [sub('s', 'Esperto', { ...emptyProject('Finto'), id: 'mio', modules: [memoryModule] }), sub('l', 'Ciclo', nested, 'loop'), sub('t', 'Copia', { ...emptyProject('Finto'), id: 'mio' })],
    }
    const path = join(s.root, 'ostile.arnia.json')
    const claimed = await s.identity.claim(path, s.write(path, hostile))
    expect(claimed.identity).toEqual({
      project: null,
      modules: [
        { name: 'Esperto', kind: 'subagent' },
        { name: 'Annidato', kind: 'subagent' },
        { name: 'Copia', kind: 'subagent' },
      ],
    })
    const got = JSON.parse(claimed.text)
    // Il progetto esterno non era noto: tiene il suo codice.
    expect(got.id).toBe('ostile')
    const [esperto, ciclo, copia] = got.modules
    expect(esperto.config.project.id).not.toBe('mio')
    // Lo stesso codice incorporato due volte resta uno solo, nuovo.
    expect(copia.config.project.id).toBe(esperto.config.project.id)
    // Un incluso sconosciuto tiene il suo codice; quello sotto di lui no.
    expect(ciclo.config.project.id).toBe('nuovo')
    expect(ciclo.config.project.modules[0].config.project.id).not.toBe('archivio')
  })

  it('un file con un codice già usato da un altro file vivo cambia codice e anche i suoi Sotto-agenti noti', async () => {
    const s = setup()
    const mine = join(s.root, 'mio.arnia.json')
    await recordProjectText(s.userData, mine, s.write(mine, { ...emptyProject('Mio'), id: 'mio' }))
    const path = join(s.root, 'copia.arnia.json')
    const claimed = await s.identity.claim(path, s.write(path, { ...emptyProject('Copia'), id: 'mio', modules: [sub('s', 'Interno', { ...emptyProject('Io'), id: 'mio' })] }))
    const got = JSON.parse(claimed.text)
    expect(got.id).not.toBe('mio')
    expect(got.modules[0].config.project.id).not.toBe('mio')
    expect(claimed.identity).toEqual({ project: 'Mio', modules: [{ name: 'Interno', kind: 'subagent' }] })
  })

  it('un ciclo Per ogni elemento con il codice di un progetto noto si dice come ciclo, non come Sotto-agente', async () => {
    const s = setup()
    await ensureProjectDir(s.userData, 'mio')
    const path = join(s.root, 'ciclo.arnia.json')
    const claimed = await s.identity.claim(path, s.write(path, { ...emptyProject('Ciclo'), id: 'ciclo', modules: [sub('l', 'Ogni riga', { ...emptyProject('Finto'), id: 'mio' }, 'loop')] }))
    expect(claimed.identity).toEqual({ project: null, modules: [{ name: 'Ogni riga', kind: 'loop' }] })
  })

  it('il codice nuovo resta lo stesso nelle sessioni dopo, senza ripetere l’avviso, finché il file non si salva con quello', async () => {
    const s = setup()
    const mine = join(s.root, 'mio.arnia.json')
    await recordProjectText(s.userData, mine, s.write(mine, { ...emptyProject('Mio'), id: 'mio' }))
    const other = join(s.root, 'ricevuto.arnia.json')
    const text = s.write(other, { ...emptyProject('Ricevuto'), id: 'mio', modules: [sub('s', 'Esperto', { ...emptyProject('Finto'), id: 'mio' })] })
    const first = await s.identity.claim(other, text)
    expect(first.identity?.told).toBeUndefined()
    // Un'altra sessione: stessi codici nuovi, l'avviso non si ripete, e chi legge dal disco li vede.
    const later = createProjectIdentity(s.userData)
    expect((later.apply(other, JSON.parse(text)) as { id: string }).id).toBe(idOf(first.text))
    expect(await later.claim(other, text)).toEqual({ text: first.text, identity: { ...first.identity, told: true } })
    // Salvato con il codice nuovo: il ricordo della sostituzione si toglie.
    writeFileSync(other, first.text)
    later.saved(other, first.text)
    const again = createProjectIdentity(s.userData)
    expect(again.apply(other, JSON.parse(text))).toEqual(JSON.parse(text))
    expect(readFileSync(join(s.userData, 'codici-nuovi.json'), 'utf8')).not.toContain('ricevuto')
  })

  it('all’avvio anche i recenti fuori dalla cartella entrano nel registro, letti dal loro file', async () => {
    const s = setup()
    const path = join(s.root, 'fuori.arnia.json')
    s.write(path, { ...emptyProject('Fuori'), id: 'fuori' })
    await seedProjectFromFile(s.userData, path)
    expect(await recordedProjectPaths(s.userData, 'fuori')).toEqual([path])
    // Un file che manca o non è un progetto non registra nulla e non fa errori.
    writeFileSync(join(s.root, 'rotto.json'), 'non json')
    await seedProjectFromFile(s.userData, join(s.root, 'rotto.json'))
    await seedProjectFromFile(s.userData, join(s.root, 'manca.json'))
    // Già registrato altrove: resta com'è.
    const copy = join(s.root, 'copia.arnia.json')
    s.write(copy, { ...emptyProject('Fuori'), id: 'fuori' })
    await seedProjectFromFile(s.userData, copy)
    expect(await recordedProjectPaths(s.userData, 'fuori')).toEqual([path])
  })

  it('un progetto già noto, salvato qui, tiene i suoi Sotto-agenti: includere un proprio progetto è una scelta', async () => {
    const s = setup()
    const included = join(s.root, 'incluso.arnia.json')
    await recordProjectText(s.userData, included, s.write(included, { ...emptyProject('Incluso'), id: 'incluso', modules: [memoryModule] }))
    const outer = join(s.root, 'esterno.arnia.json')
    const text = s.write(outer, { ...emptyProject('Esterno'), id: 'esterno', modules: [sub('s', 'Esperto', { ...emptyProject('Incluso'), id: 'incluso', modules: [memoryModule] })] })
    await recordProjectText(s.userData, outer, text)
    expect(await s.identity.claim(outer, text)).toEqual({ text })
  })

  it('il registro vale per ogni progetto, anche senza Documenti né memoria; seminarlo non toglie un file già registrato', async () => {
    const s = setup()
    const path = join(s.root, 'semplice.arnia.json')
    await recordProjectText(s.userData, path, s.write(path, { ...emptyProject('Semplice'), id: 'semplice' }))
    expect(existsSync(projectDir(s.userData, 'semplice'))).toBe(true)
    expect(await recordedProjectPaths(s.userData, 'semplice')).toEqual([path])
    // La semina all'avvio (i file della cartella dei progetti) registra solo i codici che non hanno ancora un file.
    await seedProjectFile(s.userData, 'semplice', join(s.root, 'altro.arnia.json'))
    expect(await recordedProjectPaths(s.userData, 'semplice')).toEqual([path])
    await seedProjectFile(s.userData, 'seminato', path)
    expect(await recordedProjectPaths(s.userData, 'seminato')).toEqual([path])
  })

  it('un duplicato ostile non tiene più in vita l’archivio del progetto vero', async () => {
    const s = setup()
    const t0 = Date.UTC(2026, 11, 1)
    const mine = join(s.root, 'mio.arnia.json')
    await recordProjectText(s.userData, mine, s.write(mine, { ...emptyProject('Mio'), id: 'mio', modules: [memoryModule] }))
    mkdirSync(join(projectDir(s.userData, 'mio'), 'caricati'))
    // Un file ricevuto con lo stesso codice, e un altro che incorpora un Sotto-agente con quel codice: si aprono.
    for (const [file, project] of [
      ['ricevuto.arnia.json', { ...emptyProject('Ricevuto'), id: 'mio', modules: [memoryModule] }],
      ['include.arnia.json', { ...emptyProject('Include'), id: 'include', modules: [sub('s', 'Esperto', { ...emptyProject('Finto'), id: 'mio', modules: [memoryModule] })] }],
    ] as const) {
      const path = join(s.root, file)
      const claimed = await s.identity.claim(path, s.write(path, project))
      await recordProjectText(s.userData, path, claimed.text)
    }
    expect(await recordedProjectPaths(s.userData, 'mio')).toEqual([mine])
    // Il progetto vero se ne va: l'archivio è orfano, nonostante i due file ricevuti siano ancora lì con il suo codice.
    rmSync(mine)
    expect(await sweepOrphans(s.userData, new Set(), t0)).toEqual([])
    expect(await sweepOrphans(s.userData, new Set(), t0 + 31 * DAY)).toContain('mio')
  })
})

describe('due file con lo stesso codice nella cartella dei progetti', () => {
  it('quello registrato tiene il codice; l’altro, all’apertura, ne riceve uno nuovo con l’avviso, e la cartella lo legge così', async () => {
    const s = setup()
    const dir = join(s.root, 'Arnia')
    mkdirSync(dir)
    const pending: Promise<void>[] = []
    const store = createProjectStore({
      dir: () => dir,
      isDefaultDir: () => true,
      trash: async (path) => rmSync(path),
      origins: new Origins(join(s.root, 'origini.json')),
      approve: () => {},
      recorded: (path, text) => void pending.push(recordProjectText(s.userData, path, text)),
      identity: s.identity,
    })
    s.write(join(dir, 'Primo.arnia.json'), { ...emptyProject('Primo'), id: 'stesso' })
    // All'avvio i file della cartella si seminano nel registro (il primo trovato tiene il codice).
    for (const { path, id } of await store.ids()) await seedProjectFile(s.userData, id, path)
    s.write(join(dir, 'Secondo.arnia.json'), { ...emptyProject('Secondo'), id: 'stesso' })
    const second = await store.open('Secondo.arnia.json')
    expect(second?.identity).toEqual({ project: 'Primo', modules: [] })
    const fresh = idOf(second!.text)
    expect(fresh).not.toBe('stesso')
    await Promise.all(pending)
    // La Memoria e i Documenti leggono il progetto dal file: vedono il codice nuovo, non quello del Primo.
    expect((await store.read('Secondo.arnia.json'))?.id).toBe(fresh)
    expect((await store.liveIds()).ids).toEqual(new Set(['stesso', fresh]))
    const first = await store.open('Primo.arnia.json')
    expect(first?.identity).toBeUndefined()
    expect(idOf(first!.text)).toBe('stesso')
  })
})
