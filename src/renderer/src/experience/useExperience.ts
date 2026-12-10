// Il template d'interfaccia scelto, applicato alla pagina, e la preferenza di sistema sul movimento.
// Il movimento c'è solo nell'esperienza visiva e solo se il sistema non chiede di ridurlo.
import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import type { Settings } from '../../../shared/settings'

const REDUCE = '(prefers-reduced-motion: reduce)'

function prefersReduced(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(REDUCE).matches
}

export function useExperience(ui: Settings['ui']): { motion: boolean } {
  const [reduced, setReduced] = useState(prefersReduced)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const query = window.matchMedia(REDUCE)
    const update = () => setReduced(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  useEffect(() => {
    document.documentElement.dataset.ui = ui
  }, [ui])
  return { motion: ui === 'visual' && !reduced }
}

/**
 * Cambia esperienza con una sola transizione continua tra le due pagine, quando il browser
 * la sa fare e il movimento è permesso; altrimenti il cambio è immediato.
 */
export function switchExperience(apply: () => void, motion: boolean): void {
  const doc = document as Document & { startViewTransition?: (update: () => void) => unknown }
  if (motion && typeof doc.startViewTransition === 'function') doc.startViewTransition(() => flushSync(apply))
  else apply()
}
