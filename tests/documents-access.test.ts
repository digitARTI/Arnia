// @vitest-environment node
// I Documenti visti dagli strumenti dei file e dall'automazione su cartella (src/main/documents-access.ts): quali file
// stanno nelle fonti del progetto, come si traducono i percorsi veri in quelli salvati nell'archivio, e quali file
// un'automazione su cartella può far leggere.
import { mkdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { documentTextFor, documentsTools, fileWatched, searchRoots, sourcesOf, TEXT_LIMIT } from '../src/main/documents-access'
import { uploadsDir } from '../src/main/documents-files'
import type { Project } from '../src/shared/project'
import { cartellaTemporanea } from './fixtures/cartelle'

const project = (folders: { path: string; recursive: boolean }[], id = 'p1'): Project => ({
  format: 'arnia.project',
  version: 2,
  id,
  name: 'Progetto',
  description: '',
  modules: [],
  connections: [],
  permissions: { folders: [], tools: [], maxSteps: 10, maxCostUsd: null, maxMinutes: 10 },
  documents: { folders },
})

function setup() {
  const base = cartellaTemporanea('arnia-accesso-documenti-')
  // Il percorso come la persona l'ha scelto (sul Mac /var/…), e quello vero che vedono gli strumenti (/private/var/…).
  const chosen = join(base, 'cartella')
  const other = join(base, 'non-autorizzata')
  const userData = join(base, 'dati')
  mkdirSync(join(chosen, 'sotto'), { recursive: true })
  mkdirSync(other)
  mkdirSync(uploadsDir(userData, 'p1'), { recursive: true })
  const real = realpathSync(chosen)
  const calls: { type: string; args: unknown[] }[] = []
  const answers: { text: string | null | Error } = { text: 'testo dall’archivio' }
  const host = {
    documentText: async (...args: unknown[]) => {
      calls.push({ type: 'documentText', args })
      if (answers.text instanceof Error) throw answers.text
      return answers.text
    },
    keywordIn: async (...args: unknown[]) => {
      calls.push({ type: 'keywordIn', args })
      return [{ path: join(chosen, 'sotto', 'a.pdf'), page: 3, text: 'il latte' }]
    },
    extractPages: async (...args: unknown[]) => {
      calls.push({ type: 'extractPages', args })
      return { text: 'estratto', unread: 2 }
    },
  }
  const grants = { hasFolder: (_project: string, folder: string) => folder === chosen }
  const p = project([
    { path: chosen, recursive: true },
    { path: other, recursive: true },
  ])
  const tools = documentsTools({ userData, grants, host }, p)
  return { chosen, other, userData, real, calls, answers, tools, grants, p }
}

describe('i Documenti per gli strumenti dei file', () => {
  it('le fonti: le cartelle autorizzate del progetto e i caricati', () => {
    const s = setup()
    expect(sourcesOf(s.p, s.grants)).toEqual([{ kind: 'folder', path: s.chosen, recursive: true }, { kind: 'uploads' }])
  })

  it('una cartella fuori dai limiti del progetto non è una fonte, anche se autorizzata', () => {
    const s = setup()
    const limited = { ...s.p, permissions: { ...s.p.permissions, folders: [s.other] } }
    const grants = { hasFolder: () => true }
    expect(sourcesOf(limited, grants)).toEqual([{ kind: 'folder', path: s.other, recursive: true }, { kind: 'uploads' }])
    const inside = { ...s.p, permissions: { ...s.p.permissions, folders: [join(s.chosen, '..')] } }
    expect(sourcesOf(inside, grants).filter((f) => f.kind === 'folder')).toHaveLength(2)
  })

  it('una cartella dentro un\'altra già letta con le sottocartelle non si legge due volte', () => {
    const all = { hasFolder: () => true }
    const sources = (folders: { path: string; recursive: boolean }[]) => sourcesOf(project(folders), all)
    // Dentro una cartella con le sottocartelle: basta quella esterna.
    expect(sources([{ path: '/a/b', recursive: true }, { path: '/a', recursive: true }])).toEqual([
      { kind: 'folder', path: '/a', recursive: true },
      { kind: 'uploads' },
    ])
    // La stessa cartella due volte: una sola, con le sottocartelle se una delle due le voleva.
    expect(sources([{ path: '/a', recursive: false }, { path: '/a', recursive: true }])).toEqual([
      { kind: 'folder', path: '/a', recursive: true },
      { kind: 'uploads' },
    ])
    // Dentro una cartella senza sottocartelle: restano tutte e due; /ab non sta in /a.
    expect(sources([{ path: '/a', recursive: false }, { path: '/a/b', recursive: true }, { path: '/ab', recursive: true }])).toHaveLength(4)
  })

  it('le radici in cui cerca la Conoscenza: le fonti della copia data, con la cartella dei caricati', () => {
    const s = setup()
    expect(searchRoots(s.p, s.grants, s.userData)).toEqual([s.chosen, uploadsDir(s.userData, 'p1')])
    // Una copia senza cartelle (approvata prima di collegarne una): solo i caricati.
    expect(searchRoots(project([]), { hasFolder: () => true }, s.userData)).toEqual([uploadsDir(s.userData, 'p1')])
  })

  it('il testo dall’archivio per un file nelle fonti, con il percorso com’è salvato e il segnale', async () => {
    const s = setup()
    const signal = new AbortController().signal
    expect(await s.tools.text(join(s.real, 'sotto', 'a.pdf'), signal)).toBe('testo dall’archivio')
    expect(s.calls).toEqual([{ type: 'documentText', args: ['p1', join(s.chosen, 'sotto', 'a.pdf'), signal] }])
    // Nei caricati.
    expect(await s.tools.text(join(realpathSync(uploadsDir(s.userData, 'p1')), 'b.docx'), signal)).toBe('testo dall’archivio')
    expect(s.calls[1].args[1]).toBe(join(uploadsDir(s.userData, 'p1'), 'b.docx'))
  })

  it('fuori dalle fonti, in una cartella non autorizzata o con un errore del processo: null', async () => {
    const s = setup()
    expect(await s.tools.text(join(realpathSync(s.other), 'a.pdf'))).toBeNull()
    expect(await s.tools.text('/altrove/a.pdf')).toBeNull()
    expect(s.calls).toEqual([])
    s.answers.text = Object.assign(new Error(''), { code: 'not-available' })
    expect(await s.tools.text(join(s.real, 'a.pdf'))).toBeNull()
  })

  it('le parole nei Documenti sotto la cartella di lavoro, con i percorsi veri', async () => {
    const s = setup()
    const signal = new AbortController().signal
    expect(await s.tools.keyword(join(s.real, 'sotto'), 'latte', 10, signal)).toEqual([{ path: join(s.real, 'sotto', 'a.pdf'), page: 3, text: 'il latte' }])
    expect(s.calls).toEqual([{ type: 'keywordIn', args: ['p1', { query: 'latte', pathPrefix: join(s.chosen, 'sotto'), limit: 10 }, signal] }])
    // Una cartella di lavoro che contiene la fonte: tutta la fonte.
    s.calls.length = 0
    await s.tools.keyword(realpathSync(join(s.chosen, '..')), 'latte', 10)
    expect(s.calls[0].args[1]).toMatchObject({ pathPrefix: s.chosen })
    // Una cartella che non tocca le fonti: niente.
    s.calls.length = 0
    expect(await s.tools.keyword(realpathSync(s.other), 'latte', 10)).toEqual([])
    expect(s.calls).toEqual([])
  })

  it('l’estrazione legge con l’OCR al massimo le prime 5 pagine, con il segnale', async () => {
    const s = setup()
    const signal = new AbortController().signal
    expect(await s.tools.extract('/altrove/a.pdf', signal)).toEqual({ text: 'estratto', unread: 2 })
    expect(s.calls).toEqual([{ type: 'extractPages', args: ['/altrove/a.pdf', 5, signal] }])
  })
})

describe('i file che un’automazione su cartella può far leggere', () => {
  const triggers: [string, Record<string, unknown>][] = [
    ['a1', { kind: 'file', folder: '/osservata', recursive: false }],
    ['a2', { kind: 'file', folder: '/profonda', recursive: true }],
    ['a3', { kind: 'schedule', folder: '/orario' }],
  ]
  it('solo dentro la cartella di un’automazione su cartella consentita e accesa', () => {
    expect(fileWatched(triggers, '/osservata/a.pdf')).toBe(true)
    expect(fileWatched(triggers, '/osservata/sotto/a.pdf')).toBe(false)
    expect(fileWatched(triggers, '/profonda/sotto/a.pdf')).toBe(true)
    expect(fileWatched(triggers, '/osservata/../segreti/a.pdf')).toBe(false)
    expect(fileWatched(triggers, '/orario/a.pdf')).toBe(false)
    expect(fileWatched(triggers, '/osservata')).toBe(false)
    expect(fileWatched(triggers, 'osservata/a.pdf')).toBe(false)
  })
})

describe('document.text nel principale', () => {
  const watched: [string, Record<string, unknown>][] = [['a1', { kind: 'file', folder: '/osservata', recursive: true }]]

  it('solo PDF e Word di una cartella osservata; il testo lungo si taglia e dice quanto ne resta', async () => {
    const asked: { path: string; pages: number; signal?: AbortSignal }[] = []
    const deps = {
      triggers: () => watched,
      extract: async (path: string, pages: number, signal?: AbortSignal) => {
        asked.push({ path, pages, signal })
        return path.endsWith('lungo.pdf') ? `${'a'.repeat(TEXT_LIMIT - 1)}😀${'b'.repeat(10)}` : 'Il contratto'
      },
    }
    expect(await documentTextFor(deps, '/osservata/a.pdf')).toEqual({ text: 'Il contratto', more: 0 })
    expect(await documentTextFor(deps, '/osservata/b.docx')).toEqual({ text: 'Il contratto', more: 0 })
    expect(await documentTextFor(deps, '/osservata/foto.png')).toBeNull()
    expect(await documentTextFor(deps, '/osservata/nota.txt')).toBeNull()
    expect(await documentTextFor(deps, '/altrove/a.pdf')).toBeNull()
    expect(asked.map((a) => [a.path, a.pages])).toEqual([
      ['/osservata/a.pdf', 5],
      ['/osservata/b.docx', 5],
    ])
    // Il taglio non spezza un carattere di due unità: si ferma prima.
    const long = await documentTextFor(deps, '/osservata/lungo.pdf')
    expect(long!.text).toBe('a'.repeat(TEXT_LIMIT - 1))
    expect(long!.more).toBe(12)
  })

  it('un’automazione spenta a metà ferma l’estrazione', async () => {
    let active = true
    let aborted = false
    const deps = {
      triggers: () => (active ? watched : []),
      extract: (_path: string, _pages: number, signal?: AbortSignal) =>
        new Promise<string | null>((resolve) => {
          signal?.addEventListener('abort', () => {
            aborted = true
            resolve('troppo tardi')
          })
        }),
      checkEvery: 5,
    }
    const pending = documentTextFor(deps, '/osservata/a.pdf')
    active = false
    expect(await pending).toBeNull()
    expect(aborted).toBe(true)
  })
})
