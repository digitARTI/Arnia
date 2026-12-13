// Modulo Conoscenza: sceglie, tra i documenti di una cartella, i brani che riguardano una domanda. Con `source:
// 'project'` cerca invece nei Documenti del progetto, nel processo dei documenti (src/documents/search.ts).
// Qui c'è solo la scelta, che non tocca il disco: i file li legge il processo principale (src/main/knowledge.ts).
// La ricerca è per parole, senza modelli: funziona su qualsiasi computer e non manda nulla fuori.

export interface KnowledgeRequest {
  /** 'project': i Documenti del progetto in esecuzione (quello esterno), `folder` vuota. 'folder': la cartella. */
  source: 'project' | 'folder'
  folder: string
  query: string
  /** 'search': solo i brani che riguardano la domanda. 'all': tutti i documenti, finché ci stanno. */
  mode: 'search' | 'all'
  /** Quanto testo passare al massimo, in caratteri. */
  maxChars: number
  /** Il modulo Conoscenza che chiede, preceduto dai moduli esterni se sta in un progetto incluso. */
  path?: string[]
  /** Identificativo deterministico della chiamata (vedi ToolRequest in engine.ts). */
  site?: string
}

export interface KnowledgeResult {
  text: string
  /** Quanti documenti di testo sono stati letti. */
  files: number
  /** Quanti brani sono stati passati. */
  passages: number
  /** I documenti da cui vengono i brani passati. */
  used: string[]
  /** I primi nomi dei documenti saltati perché troppo grandi, e quanti sono in tutto. */
  tooLarge: string[]
  tooLargeCount: number
  /** I primi nomi dei documenti saltati perché non sono file di testo, e quanti sono in tutto. */
  notText: string[]
  notTextCount: number
  /** Vero se la cartella ha più documenti di quanti se ne possano leggere. */
  truncated: boolean
  /** Vero se non tutto il testo utile è entrato nel limite. */
  cut: boolean
  /** Documenti di un progetto ancora in lettura: la ricerca non li vede ancora (solo i Documenti del progetto). */
  reading?: number
  /** Come si è cercato per significato: con sqlite-vec, in memoria (il ripiego) o per niente (solo parole). */
  vectors?: 'sqlite-vec' | 'memoria' | 'assenti'
  /**
   * Solo i Documenti del progetto: i primi documenti non letti per un altro motivo (protetto, rovinato, senza testo…)
   * o letti solo in parte (`partial`), con il motivo come codice; e quanti sono in tutto.
   */
  unread?: { name: string; reason: string; partial?: true }[]
  unreadCount?: number
}

/** La fonte di un modulo Conoscenza: senza `source` (i progetti di prima) vale una cartella. */
export const knowledgeSource = (config: Record<string, unknown>): 'project' | 'folder' => (config.source === 'project' ? 'project' : 'folder')

/** Ciò che il Registro racconta di una ricerca: tutto tranne il testo. */
export type KnowledgeSummary = Omit<KnowledgeResult, 'text'> & { mode: 'search' | 'all'; maxChars: number }

export interface Doc {
  name: string
  text: string
}

export const PASSAGE_CHARS = 800
const MAX_PASSAGES = 12

/** Divide un testo in brani di circa `size` caratteri, senza spezzare i paragrafi quando ci stanno. */
export function passagesOf(text: string, size = PASSAGE_CHARS): string[] {
  const pieces: string[] = []
  for (const paragraph of text.split(/\r?\n\s*\r?\n/)) {
    const clean = paragraph.trim()
    if (!clean) continue
    if (clean.length <= size) {
      pieces.push(clean)
      continue
    }
    // Un paragrafo troppo lungo si divide per righe, e una riga troppo lunga a misura.
    let current = ''
    for (const line of clean.split(/\r?\n/)) {
      for (let rest = line.trim(); rest; rest = rest.slice(size)) {
        const part = rest.slice(0, size)
        if (current && current.length + part.length + 1 > size) {
          pieces.push(current)
          current = ''
        }
        current = current ? `${current}\n${part}` : part
      }
    }
    if (current) pieces.push(current)
  }
  // I pezzi piccoli che stanno insieme formano un solo brano.
  const merged: string[] = []
  for (const piece of pieces) {
    const last = merged[merged.length - 1]
    if (last !== undefined && last.length + piece.length + 2 <= size) merged[merged.length - 1] = `${last}\n\n${piece}`
    else merged.push(piece)
  }
  return merged
}

const STOP = new Set(
  (
    'il lo la gli le un uno una di da in con su per tra fra ma se che chi cui non come dove quando quale quali del dello della dei degli delle ' +
    'al allo alla ai agli alle dal dalla dai nel nella nei sul sulla sono ha hanno era mi ti si ci vi ne più anche questo questa quello quella cosa ' +
    'the an of to on for and or but is are was were be it this that with as at by from what which who how'
  ).split(' '),
)

/** Le parole che contano di un testo, ridotte alla radice: "fatture" e "fattura" diventano la stessa. */
export function stems(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((word) => (/\d/.test(word) ? word.length > 0 : word.length >= 3) && !STOP.has(word))
    .map((word) => (word.length <= 4 || /\d/.test(word) ? word : word.slice(0, Math.max(4, word.length - 2))))
}

// Il testo di un file non deve poter chiudere il suo involucro né aprirne un altro: i segni "<document" e
// "</document" dentro il testo perdono il "<". Il nome non può contenere virgolette né parentesi angolari.
export const wrapDocument = (name: string, body: string, part?: string): string =>
  `<document name="${name.replace(/"/g, "'").replace(/[<>]/g, '_')}"${part ? ` part="${part}"` : ''}>\n${body.replace(/<(\/?\s*document)/gi, '‹$1')}\n</document>`

/** Sceglie che cosa passare: i brani più vicini alla domanda, oppure tutti i documenti finché ci stanno. */
export function select(
  docs: Doc[],
  query: string,
  mode: 'search' | 'all',
  maxChars: number,
): Pick<KnowledgeResult, 'text' | 'passages' | 'used' | 'cut'> {
  const sorted = [...docs].sort((a, b) => a.name.localeCompare(b.name))
  if (mode === 'all') {
    const blocks: string[] = []
    const used: string[] = []
    let room = maxChars
    let cut = false
    for (const doc of sorted) {
      const body = doc.text.trim()
      if (!body) continue
      if (room <= 0) {
        cut = true
        break
      }
      if (body.length > room) cut = true
      blocks.push(wrapDocument(doc.name, body.slice(0, room)))
      used.push(doc.name)
      room -= body.length
    }
    return { text: blocks.join('\n\n'), passages: blocks.length, used, cut }
  }

  const wanted = [...new Set(stems(query))]
  const passages = sorted.flatMap((doc) => {
    const parts = passagesOf(doc.text)
    // Anche il nome del documento conta: "listino.txt" risponde a una domanda sul listino.
    const title = stems(doc.name.replace(/\.[^.]+$/, ''))
    return parts.map((body, index) => ({ doc: doc.name, body, part: `${index + 1}/${parts.length}`, words: [...stems(body), ...title] }))
  })
  if (wanted.length === 0 || passages.length === 0) return { text: '', passages: 0, used: [], cut: false }
  const frequency = new Map<string, number>()
  for (const passage of passages) for (const word of new Set(passage.words)) frequency.set(word, (frequency.get(word) ?? 0) + 1)
  const average = passages.reduce((sum, p) => sum + p.words.length, 0) / passages.length || 1
  const scored = passages
    .map((passage) => {
      let score = 0
      for (const word of wanted) {
        const count = passage.words.filter((w) => w === word).length
        if (count === 0) continue
        const df = frequency.get(word) ?? 0
        const rarity = Math.log(1 + (passages.length - df + 0.5) / (df + 0.5))
        score += (rarity * count * 2.5) / (count + 1.5 * (0.25 + (0.75 * passage.words.length) / average))
      }
      return { ...passage, score }
    })
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score)
  const blocks: string[] = []
  const used: string[] = []
  let room = maxChars
  for (const passage of scored) {
    if (blocks.length >= MAX_PASSAGES || (blocks.length > 0 && passage.body.length > room) || room <= 0) break
    blocks.push(wrapDocument(passage.doc, passage.body.slice(0, room), passage.part))
    if (!used.includes(passage.doc)) used.push(passage.doc)
    room -= passage.body.length
  }
  return { text: blocks.join('\n\n'), passages: blocks.length, used, cut: blocks.length < scored.length || room < 0 }
}
