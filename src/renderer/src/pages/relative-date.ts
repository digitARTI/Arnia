// "oggi 18:40", "ieri", "3 dic": quando è stato cambiato un progetto, in parole brevi.
import type { Lang } from '../../../shared/modules'

const dayStart = (ms: number) => {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export function relativeDate(ms: number, now: number, lang: Lang): string {
  const locale = lang === 'it' ? 'it-IT' : 'en-US'
  const days = Math.round((dayStart(now) - dayStart(ms)) / 86_400_000)
  if (days === 0) {
    const time = new Date(ms).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })
    return lang === 'it' ? `oggi ${time}` : `today ${time}`
  }
  if (days === 1) return lang === 'it' ? 'ieri' : 'yesterday'
  const sameYear = new Date(ms).getFullYear() === new Date(now).getFullYear()
  return new Date(ms)
    .toLocaleDateString(locale, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })
    .replace(/\.$/, '')
}
