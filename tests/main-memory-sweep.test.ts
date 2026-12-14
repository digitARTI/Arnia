// @vitest-environment node
// La pulizia della memoria con l'attesa dei Documenti: cambiare cartella dei progetti o spostare il file non perde nulla.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hasProjectDir, projectDir, recordProjectFile, recordProjectText, recordTrashed } from '../src/main/documents-files'
import { sweepMemoryAndDocuments } from '../src/main/memory-sweep'
import { emptyProject } from '../src/renderer/src/util'
import { cartellaTemporanea } from './fixtures/cartelle'

const DAY = 24 * 60 * 60_000
const T0 = Date.UTC(2026, 11, 14)

function setup() {
  const userData = cartellaTemporanea('arnia-mem-sweep-')
  const engine = { up: true, projects: new Set<string>(), purged: [] as string[] }
  const memory = {
    projects: async () => {
      if (!engine.up) throw { code: 'engine-stopped' }
      return [...engine.projects]
    },
    purge: async (id: string) => {
      if (!engine.up) throw { code: 'engine-stopped' }
      engine.projects.delete(id)
      engine.purged.push(id)
      for (const suffix of ['', '-wal']) rmQuiet(join(userData, 'memoria-vettori', `${id}.sqlite${suffix}`))
    },
    sweepVectors: async (isGone: (id: string) => Promise<boolean>) => {
      const names = existsSync(join(userData, 'memoria-vettori')) ? readdirSync(join(userData, 'memoria-vettori')) : []
      for (const n of names) if (await isGone(n.replace('.sqlite', ''))) rmQuiet(join(userData, 'memoria-vettori', n))
      return []
    },
  }
  const more: { ids: string[] | null } = { ids: [] }
  const sweep = (now: number, live: string[] = []) =>
    sweepMemoryAndDocuments({
      userData,
      now,
      liveIds: new Set(live),
      memory,
      moreLive: async () => {
        if (more.ids === null) throw { code: 'engine-stopped' }
        return more.ids
      },
    })
  return { userData, engine, sweep, more }
}
const rmQuiet = (path: string) => rmSync(path, { force: true })
const vectors = (userData: string, id: string) => {
  mkdirSync(join(userData, 'memoria-vettori'), { recursive: true })
  const file = join(userData, 'memoria-vettori', `${id}.sqlite`)
  writeFileSync(file, 'x')
  return file
}

describe('la memoria aspetta come i file caricati', () => {
  it('un progetto con ricordi e senza cartella riceve la cartella e il segno, non è purgato', async () => {
    const s = setup()
    s.engine.projects.add('cambiato')
    const file = vectors(s.userData, 'cambiato')
    // Cartella dei progetti cambiata o file spostato: non è tra i vivi.
    await s.sweep(T0)
    expect(await hasProjectDir(s.userData, 'cambiato')).toBe(true)
    expect(readFileSync(join(projectDir(s.userData, 'cambiato'), 'orfano'), 'utf8')).toBe(new Date(T0).toISOString())
    expect(s.engine.purged).toEqual([])
    expect(existsSync(file)).toBe(true)
    // Dopo 89 giorni ancora tutto.
    await s.sweep(T0 + 89 * DAY)
    expect(s.engine.purged).toEqual([])
    expect(existsSync(file)).toBe(true)
  })

  it('passata l\'attesa (90 giorni, percorso ignoto) la memoria e i vettori vanno insieme alla cartella', async () => {
    const s = setup()
    s.engine.projects.add('perso')
    const file = vectors(s.userData, 'perso')
    await s.sweep(T0)
    await s.sweep(T0 + 91 * DAY)
    expect(s.engine.purged).toEqual(['perso'])
    expect(existsSync(file)).toBe(false)
    expect(await hasProjectDir(s.userData, 'perso')).toBe(false)
  })

  it('il progetto torna prima dell\'attesa: il segno si toglie e nulla si perde', async () => {
    const s = setup()
    s.engine.projects.add('torna')
    await s.sweep(T0)
    await s.sweep(T0 + 50 * DAY, ['torna'])
    expect(existsSync(join(projectDir(s.userData, 'torna'), 'orfano'))).toBe(false)
    await s.sweep(T0 + 200 * DAY, ['torna'])
    expect(s.engine.purged).toEqual([])
  })

  it('file registrato che non c\'è più: 30 giorni; un progetto nel cestino tiene la memoria', async () => {
    const s = setup()
    s.engine.projects.add('spostato')
    s.engine.projects.add('cestinato')
    const root = cartellaTemporanea('arnia-mem-sweep-file-')
    await recordProjectFile(s.userData, 'spostato', join(root, 'sparito.arnia.json'), true)
    // Nel cestino: la cartella c'è e il file nel cestino si trova (resta lì).
    const bin = join(root, 'cestino')
    mkdirSync(bin)
    writeFileSync(join(bin, 'c.arnia.json'), JSON.stringify({ id: 'cestinato' }))
    await recordTrashed(s.userData, 'cestinato', join(root, 'c.arnia.json'), [bin])
    await s.sweep(T0)
    await s.sweep(T0 + 31 * DAY)
    expect(s.engine.purged).toEqual(['spostato'])
    await s.sweep(T0 + 400 * DAY)
    expect(s.engine.purged).toEqual(['spostato'])
    expect(await hasProjectDir(s.userData, 'cestinato')).toBe(true)
  })

  it('motore fermo alla pulizia: la cartella resta e la memoria va alla pulizia dopo', async () => {
    const s = setup()
    s.engine.projects.add('perso')
    await s.sweep(T0)
    s.engine.up = false
    await s.sweep(T0 + 100 * DAY)
    expect(await hasProjectDir(s.userData, 'perso')).toBe(true)
    s.engine.up = true
    s.engine.projects.add('perso')
    await s.sweep(T0 + 101 * DAY)
    expect(s.engine.purged).toEqual(['perso'])
    expect(await hasProjectDir(s.userData, 'perso')).toBe(false)
  })

  it('i vettori di un progetto senza ricordi, senza cartella e fuori dai vivi si tolgono; quelli di un vivo no', async () => {
    const s = setup()
    const orphan = vectors(s.userData, 'orfano')
    const alive = vectors(s.userData, 'vivo')
    await s.sweep(T0, ['vivo'])
    expect(existsSync(orphan)).toBe(false)
    expect(existsSync(alive)).toBe(true)
  })

  it('un progetto incluso in una copia approvata di un\'automazione resta vivo; automazioni che non si leggono: nulla si cancella', async () => {
    const s = setup()
    s.engine.projects.add('incluso')
    s.more.ids = ['automazione', 'incluso']
    await s.sweep(T0)
    await s.sweep(T0 + 400 * DAY)
    expect(s.engine.purged).toEqual([])
    s.engine.projects.add('perso')
    s.more.ids = null
    await s.sweep(T0 + 401 * DAY)
    await s.sweep(T0 + 900 * DAY)
    expect(s.engine.purged).toEqual([])
  })
})

describe('progetti fuori dalla cartella dei progetti', () => {
  const memoryModule = { id: 'r', type: 'memoryRecall', name: 'Ricordi', config: { notebook: 'principale' } }
  const write = (path: string, project: unknown) => {
    const text = JSON.stringify(project)
    writeFileSync(path, text)
    return text
  }

  it('aperto o salvato altrove con i moduli della memoria: la cartella e il file registrato, vivo finché il file c\'è', async () => {
    const s = setup()
    const root = cartellaTemporanea('arnia-mem-sweep-fuori-')
    const path = join(root, 'Scrivania.arnia.json')
    const text = write(path, { ...emptyProject('Fuori'), id: 'fuori', modules: [memoryModule] })
    await recordProjectText(s.userData, path, text)
    expect(readFileSync(join(projectDir(s.userData, 'fuori'), 'progetto'), 'utf8').trim()).toBe(path)
    s.engine.projects.add('fuori')
    await s.sweep(T0)
    await s.sweep(T0 + 400 * DAY)
    expect(s.engine.purged).toEqual([])
    // Il file sparisce: valgono i 30 giorni.
    rmSync(path)
    await s.sweep(T0 + 401 * DAY)
    await s.sweep(T0 + 432 * DAY)
    expect(s.engine.purged).toEqual(['fuori'])
  })

  it('anche senza moduli della memoria il progetto riceve la sua cartella, con il file registrato (il registro dei codici)', async () => {
    const s = setup()
    const root = cartellaTemporanea('arnia-mem-sweep-senza-')
    const path = join(root, 'p.arnia.json')
    await recordProjectText(s.userData, path, write(path, { ...emptyProject('Senza'), id: 'senza' }))
    expect(await hasProjectDir(s.userData, 'senza')).toBe(true)
    expect(readFileSync(join(projectDir(s.userData, 'senza'), 'progetto'), 'utf8').trim()).toBe(path)
  })

  it('un Sotto-agente con la memoria dentro un progetto tenuto altrove: i suoi ricordi vivono con il file che lo include', async () => {
    const s = setup()
    const root = cartellaTemporanea('arnia-mem-sweep-incluso-')
    const path = join(root, 'Esterno.arnia.json')
    const inner = { ...emptyProject('Incluso'), id: 'incluso', modules: [memoryModule] }
    const text = write(path, { ...emptyProject('Esterno'), id: 'esterno', modules: [{ id: 's', type: 'subagent', name: 'S', config: { project: inner } }] })
    await recordProjectText(s.userData, path, text)
    // L'esterno non ha moduli della memoria suoi: la sua cartella è solo il registro del suo file.
    expect(await hasProjectDir(s.userData, 'esterno')).toBe(true)
    s.engine.projects.add('incluso')
    await s.sweep(T0)
    await s.sweep(T0 + 400 * DAY)
    expect(s.engine.purged).toEqual([])
    // Il file che lo include ora è un altro progetto, senza Sotto-agente: dopo 30 giorni la memoria va.
    write(path, { ...emptyProject('Altro'), id: 'esterno' })
    await s.sweep(T0 + 401 * DAY)
    await s.sweep(T0 + 432 * DAY)
    expect(s.engine.purged).toEqual(['incluso'])
  })
})
