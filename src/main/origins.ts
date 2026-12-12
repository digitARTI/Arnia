// Da dove viene un file di progetto. Arnia ricorda l'impronta (SHA-256) di ogni file che salva o che la persona
// ha confermato: un file con un'impronta diversa, o mai visto, è "ricevuto" e alla prima esecuzione chiede conferma.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Origin } from '../shared/policy'

const MAX_ENTRIES = 500
const digest = (text: string | Buffer): string => createHash('sha256').update(text).digest('hex')

/** Il codice del progetto scritto in un testo, se si legge. */
const idOf = (text: string): string | null => {
  try {
    const data = JSON.parse(text) as { id?: unknown }
    return typeof data?.id === 'string' ? data.id : null
  } catch {
    return null
  }
}

export class Origins {
  private known = new Map<string, string>()
  /** I progetti aperti da un file ricevuto e non ancora confermati: salvarli non li rende di questo computer. */
  private pending = new Set<string>()

  constructor(private file: string) {
    try {
      const data: unknown = JSON.parse(readFileSync(file, 'utf8'))
      if (typeof data === 'object' && data !== null && !Array.isArray(data)) {
        for (const [path, hash] of Object.entries(data)) if (typeof hash === 'string') this.known.set(path, hash)
      }
    } catch {
      // Nessun file ancora.
    }
  }

  private write(): void {
    try {
      while (this.known.size > MAX_ENTRIES) this.known.delete(this.known.keys().next().value as string)
      mkdirSync(dirname(this.file), { recursive: true })
      const temporary = `${this.file}.tmp`
      writeFileSync(temporary, JSON.stringify(Object.fromEntries(this.known), null, 2), 'utf8')
      renameSync(temporary, this.file)
    } catch (error) {
      console.error('Provenienza dei progetti non salvata:', error)
    }
  }

  private remember(path: string, hash: string): void {
    this.known.delete(path)
    this.known.set(path, hash)
    this.write()
  }

  /** La provenienza del file così com'è ora sul disco; null se non si legge. */
  of(path: string): Origin | null {
    let content: Buffer
    try {
      content = readFileSync(path)
    } catch {
      return null
    }
    if (this.known.get(path) === digest(content)) return 'this-computer'
    const id = idOf(content.toString('utf8'))
    if (id) this.pending.add(id)
    return 'received'
  }

  /** Arnia ha appena scritto questo testo nel file. */
  saved(path: string, text: string): void {
    const id = idOf(text)
    if (id && this.pending.has(id)) return
    this.remember(path, digest(text))
  }

  /** `to` è una copia di `from` scritta da Arnia: è di questo computer solo se lo era l'originale. */
  copy(from: string, to: string): void {
    if (this.of(from) !== 'this-computer') return
    try {
      this.remember(to, digest(readFileSync(to)))
    } catch {
      // La copia non si legge: resta "ricevuta".
    }
  }

  /** La persona ha confermato il progetto in questo file: da ora è di questo computer. */
  trust(path: string): void {
    let content: Buffer
    try {
      content = readFileSync(path)
    } catch {
      return
    }
    const id = idOf(content.toString('utf8'))
    if (id) this.pending.delete(id)
    this.remember(path, digest(content))
  }
}
