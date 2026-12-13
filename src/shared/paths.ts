// I percorsi assoluti, per tutto src/shared (che gira anche senza Node, quindi senza node:path): il rischio di ciclo
// delle automazioni su cartella e le fonti del protocollo dei documenti usano questo stesso controllo.

/**
 * Un percorso assoluto del Mac (/…) o di Windows (C:\… o C:/…, \\server\…), qualunque sia il sistema che lo legge.
 * Non lo sono i relativi, `C:relativo` (relativo alla cartella corrente di quel disco), `\cartella` e `\\` da solo.
 */
export function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path) || /^\\\\[^\\/]/.test(path)
}

/**
 * I pezzi di un percorso assoluto, con `.` e `..` risolti; in minuscolo se le maiuscole non contano. `..` non risale
 * oltre la radice: il disco (`C:`) o la cartella di rete (`\\server\condivisa`) restano.
 */
function pathParts(path: string, ignoreCase: boolean): string[] {
  const root = path.startsWith('/') ? 0 : /^[\\/]{2}/.test(path) ? 2 : 1
  const out: string[] = []
  for (const part of path.split(path.startsWith('/') ? /\/+/ : /[\\/]+/)) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (out.length > root) out.pop()
    } else out.push(ignoreCase ? part.toLowerCase() : part)
  }
  return out
}

/**
 * Vero se `inner` è `outer` o sta dentro `outer`, confrontando i pezzi del percorso (così `/a/bc` non sta in `/a/b`).
 * Due percorsi assoluti dello stesso tipo, altrimenti falso. Sui percorsi di Windows le maiuscole non contano mai; su
 * quelli del Mac e di Linux solo con `ignoreCase` (il disco del Mac di solito non le distingue, Linux sì).
 */
export function isInsideFolder(outer: string, inner: string, ignoreCase = false): boolean {
  if (!isAbsolutePath(outer) || !isAbsolutePath(inner) || outer.startsWith('/') !== inner.startsWith('/')) return false
  const fold = ignoreCase || !outer.startsWith('/')
  const a = pathParts(outer, fold)
  const b = pathParts(inner, fold)
  return b.length >= a.length && a.every((part, i) => part === b[i])
}
