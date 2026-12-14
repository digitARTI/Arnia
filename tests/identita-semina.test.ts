// @vitest-environment node
// La semina del registro all'avvio e la migrazione una tantum degli inclusi: si conclude solo se ha letto davvero la
// cartella dei progetti e i recenti; un file che non risponde (un disco di rete appeso) non blocca chi apre.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ensureProjectDir, recordedProjectPaths } from '../src/main/documents-files'
import { createProjectIdentity, seedKnownProjects } from '../src/main/project-identity'
import { emptyProject } from '../src/renderer/src/util'
import { cartellaTemporanea } from './fixtures/cartelle'

// Un file su un disco che non risponde: stat e lettura restano appese.
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  const hang = <T,>(path: unknown, real: () => Promise<T>): Promise<T> => (String(path).includes('lento') ? new Promise<T>(() => {}) : real())
  return {
    ...actual,
    stat: ((...args: Parameters<typeof actual.stat>) => hang(args[0], () => actual.stat(...args))) as typeof actual.stat,
    readFile: ((...args: Parameters<typeof actual.readFile>) => hang(args[0], () => actual.readFile(...args))) as typeof actual.readFile,
  }
})

const sub = (project: unknown) => ({ id: 's', type: 'subagent', name: 'Esperto', config: { project } })

function setup() {
  const root = cartellaTemporanea('arnia-semina-')
  const userData = join(root, 'dati')
  mkdirSync(userData, { recursive: true })
  const write = (path: string, project: unknown) => {
    const text = JSON.stringify(project)
    writeFileSync(path, text)
    return text
  }
  return { root, userData, write, mark: join(userData, 'inclusi-migrati') }
}

/** Un progetto proprio, già presente prima dell'aggiornamento, che include un altro progetto proprio (`mio`). */
async function ownWithInclude(s: ReturnType<typeof setup>) {
  await ensureProjectDir(s.userData, 'mio')
  const path = join(s.root, 'esterno.arnia.json')
  return { path, text: s.write(path, { ...emptyProject('Esterno'), id: 'esterno', modules: [sub({ ...emptyProject('Mio'), id: 'mio' })] }) }
}
const innerId = (text: string) => JSON.parse(text).modules[0].config.project.id as string

describe('la migrazione degli inclusi al primo avvio', () => {
  it('con la cartella dei progetti illeggibile non si chiude: si riprova all’avvio dopo', async () => {
    const s = setup()
    const own = await ownWithInclude(s)
    await seedKnownProjects(createProjectIdentity(s.userData), s.userData, [], async () => {
      throw new Error('cartella staccata')
    })
    expect(existsSync(s.mark)).toBe(false)
    const identity = createProjectIdentity(s.userData)
    await seedKnownProjects(identity, s.userData, [], async () => [{ path: own.path, id: 'esterno' }])
    expect(existsSync(s.mark)).toBe(true)
    expect(await identity.claim(own.path, own.text)).toEqual({ text: own.text })
  })

  it('con un recente su un disco staccato (manca la sua cartella) non si chiude', async () => {
    const s = setup()
    await seedKnownProjects(createProjectIdentity(s.userData), s.userData, [join(s.root, 'staccato', 'p.arnia.json')], async () => [])
    expect(existsSync(s.mark)).toBe(false)
    // Un recente cancellato (la cartella c'è, il file no) invece è solo un file che non c'è più.
    await seedKnownProjects(createProjectIdentity(s.userData), s.userData, [join(s.root, 'cancellato.arnia.json')], async () => [])
    expect(existsSync(s.mark)).toBe(true)
  })

  it('un file che non risponde si salta dopo il tempo massimo: chi apre non resta bloccato, e la migrazione si riprova', async () => {
    const s = setup()
    const own = await ownWithInclude(s)
    const slow = join(s.root, 'lento.arnia.json')
    const identity = createProjectIdentity(s.userData)
    const seeding = seedKnownProjects(identity, s.userData, [slow, own.path], async () => [], { timeoutMs: 50 })
    const claimed = await identity.claim(own.path, own.text)
    await seeding
    expect(await recordedProjectPaths(s.userData, 'esterno')).toEqual([own.path])
    expect(existsSync(s.mark)).toBe(false)
    // Il file che ha risposto è approvato comunque: i suoi inclusi restano.
    expect(claimed).toEqual({ text: own.text })
  })
})

describe('gli inclusi approvati', () => {
  it('aprire o salvare un file lo rimette in fondo alla fila: non esce dopo altri file', async () => {
    const s = setup()
    const own = await ownWithInclude(s)
    const identity = createProjectIdentity(s.userData, { maxApproved: 3 })
    identity.saved(own.path, own.text)
    for (const name of ['b', 'c']) identity.saved(join(s.root, `${name}.arnia.json`), own.text)
    // Riaperto: torna il più recente.
    expect(await identity.claim(own.path, own.text)).toEqual({ text: own.text })
    identity.saved(join(s.root, 'd.arnia.json'), own.text)
    const later = createProjectIdentity(s.userData, { maxApproved: 3 })
    expect(innerId((await later.claim(own.path, own.text)).text)).toBe('mio')
  })
})
