// Lettura delle risposte di rete con un limite: un servizio guasto o ostile non deve poter
// riempire la memoria mandando un corpo senza fine.

/** Legge il corpo di una risposta fino a `maxBytes`, poi smette e chiude il collegamento. */
export async function readLimited(response: Response, maxBytes: number): Promise<{ bytes: Uint8Array; cut: boolean }> {
  if (!response.body) return { bytes: new Uint8Array(0), cut: false }
  const reader = response.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  let cut = false
  try {
    while (size < maxBytes) {
      const { done, value } = await reader.read()
      if (done) break
      const room = maxBytes - size
      if (value.length > room) {
        parts.push(value.subarray(0, room))
        size = maxBytes
        cut = true
        break
      }
      parts.push(value)
      size += value.length
    }
    if (!cut && size >= maxBytes) {
      // Il limite è stato raggiunto esattamente: c'è dell'altro solo se il flusso non è finito.
      cut = !(await reader.read()).done
    }
  } finally {
    if (cut) await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const part of parts) {
    bytes.set(part, at)
    at += part.length
  }
  return { bytes, cut }
}

/** Il testo di una risposta, al massimo `maxBytes`. */
export async function textLimited(response: Response, maxBytes: number): Promise<{ text: string; cut: boolean }> {
  const { bytes, cut } = await readLimited(response, maxBytes)
  return { text: new TextDecoder().decode(bytes), cut }
}
