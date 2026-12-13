// I percorsi assoluti, per tutto src/shared (che gira anche senza Node, quindi senza node:path): il rischio di ciclo
// delle automazioni su cartella e le fonti del protocollo dei documenti usano questo stesso controllo.

/**
 * Un percorso assoluto del Mac (/…) o di Windows (C:\… o C:/…, \\server\…), qualunque sia il sistema che lo legge.
 * Non lo sono i relativi, `C:relativo` (relativo alla cartella corrente di quel disco), `\cartella` e `\\` da solo.
 */
export function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path) || /^\\\\[^\\/]/.test(path)
}
