// Lettura del testo di un file e pulizia dell'HTML. Niente Node né Electron: serve anche alla finestra.

/**
 * Il testo di un file, o null se non è un file di testo. Riconosce UTF-8, UTF-16 con il segno iniziale
 * (il "Unicode" del Blocco note) e, per i file più vecchi di Windows, la codifica occidentale.
 */
export function decodeText(buffer: Uint8Array): string | null {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer)
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) return new TextDecoder('utf-16be').decode(buffer)
  if (buffer.includes(0)) return null
  try {
    // Senza il segno iniziale che alcuni programmi di Windows mettono in testa ai file.
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    return new TextDecoder('windows-1252').decode(buffer)
  }
}

const BLOCK = /<(script|style|noscript|svg|head)\b/gi

/** Toglie i blocchi di codice (script, stili…) fino alla loro chiusura. Un blocco mai chiuso resta: lo toglie poi il passo dei tag. */
function withoutBlocks(html: string): string {
  const lower = html.toLowerCase()
  const unclosed = new Set<string>()
  let out = ''
  let last = 0
  BLOCK.lastIndex = 0
  for (let match = BLOCK.exec(html); match; match = BLOCK.exec(html)) {
    const name = match[1].toLowerCase()
    if (unclosed.has(name)) continue
    const close = lower.indexOf(`</${name}>`, BLOCK.lastIndex)
    // Se manca la chiusura qui, manca anche per ogni apertura che segue: non si cerca più.
    if (close === -1) {
      unclosed.add(name)
      continue
    }
    out += `${html.slice(last, match.index)} `
    last = close + name.length + 3
    BLOCK.lastIndex = last
  }
  return out + html.slice(last)
}

/** Sostituisce con uno spazio ogni tratto da `open` a `close`. Un tratto aperto e mai chiuso resta com'è. */
function withoutSpans(text: string, open: string, close: string, minInside = 0): string {
  let out = ''
  let last = 0
  for (let start = text.indexOf(open); start !== -1; ) {
    const end = text.indexOf(close, start + open.length)
    if (end === -1) break
    if (end - start - open.length < minInside) {
      start = text.indexOf(open, start + 1)
      continue
    }
    out += `${text.slice(last, start)} `
    last = end + close.length
    start = text.indexOf(open, last)
  }
  return out + text.slice(last)
}

/**
 * Toglie i tag di una pagina e lascia il testo. Lavora in tempo lineare anche con tag non chiusi:
 * una pagina costruita apposta non deve poter bloccare il programma.
 */
export function pageText(html: string): string {
  const parts = withoutSpans(withoutBlocks(html), '<!--', '-->').replace(/<\/(p|div|li|h[1-6]|tr|section|article)>|<br\s*\/?>/gi, '\n')
  return withoutSpans(parts, '<', '>', 1)
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
