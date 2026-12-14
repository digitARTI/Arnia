// Le regole pure della memoria (quaderni, testo automatico, formato dei ricordi). Nessun import da Node:
// girano nel renderer, nel main e nel motore.
import { loadProject, type Project } from './project'

export const NOTEBOOK_DEFAULT = 'principale'
export const NOTEBOOK_MAX = 64
export const MEMORY_MAX_CHARS = 8000
export const RECALL_DEFAULT = 5
export const RECALL_MAX = 20
export const NOTEBOOK_WARN = 10_000

/** Il nome del quaderno senza spazi di troppo e in minuscolo. Vuoto → quello predefinito. Non valido → null. */
export function normalizeNotebook(name: unknown): string | null {
  const text = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('it') : ''
  if (text === '') return NOTEBOOK_DEFAULT
  if ([...text].length > NOTEBOOK_MAX) return null
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f]/.test(text)) return null
  return text
}

export function notebookOf(config: Record<string, unknown>): string | null {
  return normalizeNotebook(config.notebook)
}

/** I quaderni letti da un Ricorda del primo livello in cui nessun Ricordati dello stesso livello scrive. */
export function autoSaveNotebooks(project: Project): string[] {
  const read = new Set<string>()
  const written = new Set<string>()
  for (const m of project.modules) {
    if (m.type !== 'memoryRecall' && m.type !== 'memorySave') continue
    const nb = notebookOf(m.config)
    if (nb === null) continue
    ;(m.type === 'memoryRecall' ? read : written).add(nb)
  }
  return [...read].filter((nb) => !written.has(nb)).sort()
}

/** Quanto si scende nei progetti inclusi (come graph.ts e engine.ts). */
const MAX_DEPTH = 5

/** I progetti inclusi direttamente (Sotto-agente, Per ogni elemento), quelli che si leggono. */
function includedOf(project: Project): Project[] {
  return project.modules.flatMap((m) => {
    if (m.type !== 'subagent' && m.type !== 'loop') return []
    const loaded = loadProject(m.config.project)
    return loaded.ok ? [loaded.project] : []
  })
}

/** I codici dei progetti inclusi a ogni livello: i loro quaderni vivono finché vive chi li include (memory-sweep.ts). */
export function includedProjectIds(project: Project, depth = 0): string[] {
  if (depth >= MAX_DEPTH) return []
  const ids = new Set<string>()
  for (const inner of includedOf(project)) {
    ids.add(inner.id)
    for (const id of includedProjectIds(inner, depth + 1)) ids.add(id)
  }
  return [...ids]
}

/**
 * I codici dei progetti, questo e gli inclusi a ogni livello, che hanno moduli della memoria: i loro ricordi hanno quel
 * codice (scelta 7 della spec), e il file che li contiene si registra accanto (documents-files.ts, recordProjectText).
 */
export function memoryProjectIds(project: Project, depth = 0): string[] {
  const ids = new Set<string>()
  if (project.modules.some((m) => m.type === 'memoryRecall' || m.type === 'memorySave')) ids.add(project.id)
  if (depth < MAX_DEPTH) for (const inner of includedOf(project)) for (const id of memoryProjectIds(inner, depth + 1)) ids.add(id)
  return [...ids]
}

export function clampMemory(text: string): { text: string; cut: boolean } {
  const chars = [...text]
  if (chars.length <= MEMORY_MAX_CHARS) return { text, cut: false }
  return { text: chars.slice(0, MEMORY_MAX_CHARS - 1).join('') + '…', cut: true }
}

type Named = { name: string; text: string }

function block(items: Named[]): string {
  const filled = items.filter((i) => i.text.trim() !== '')
  if (filled.length === 0) return ''
  if (items.length <= 1) return filled[0].text.trim()
  return filled.map((i) => `${i.name}: ${i.text.trim()}`).join('\n')
}

export function autoMemoryText(request: Named[], answer: Named[], lang: 'it' | 'en'): string {
  const req = block(request)
  const ans = block(answer)
  const [reqLabel, ansLabel] = lang === 'it' ? ['Richiesta:', 'Risposta:'] : ['Request:', 'Answer:']
  const parts: string[] = []
  if (req) parts.push(`${reqLabel}\n${req}`)
  if (ans) parts.push(`${ansLabel}\n${ans}`)
  return parts.join('\n\n')
}

export type MemoryOrigin = 'automation' | 'chat' | 'editor' | 'case' | 'manual'

export type RecalledMemory = {
  id: string
  text: string
  createdAt: number
  origin: MemoryOrigin
  originName: string | null
  test: boolean
}

const ORIGIN_WORDS = {
  it: { automation: 'automazione', chat: 'Conversazione', editor: "esecuzione dall'editor", case: 'caso di prova', manual: 'scritto a mano', test: 'prova' },
  en: { automation: 'automation', chat: 'Conversation', editor: 'run from the editor', case: 'test case', manual: 'written by hand', test: 'test' },
} as const

function originText(m: RecalledMemory, lang: 'it' | 'en'): string {
  const w = ORIGIN_WORDS[lang]
  const base = m.origin === 'automation' ? `${w.automation} «${m.originName ?? ''}»` : w[m.origin]
  return m.test ? `${base}, ${w.test}` : base
}

export function formatRecalled(memories: RecalledMemory[], lang: 'it' | 'en', zone: string): string {
  const fmt = new Intl.DateTimeFormat(lang === 'it' ? 'it-IT' : 'en-US', { dateStyle: 'long', timeZone: zone })
  return memories.map((m) => `[${fmt.format(m.createdAt)}, ${originText(m, lang)}]\n${m.text}`).join('\n\n')
}
