import { relativeDate } from '../src/renderer/src/pages/relative-date'

const now = new Date(2026, 11, 12, 20, 0).getTime()

describe('la data relativa', () => {
  it('in italiano', () => {
    expect(relativeDate(new Date(2026, 11, 12, 18, 40).getTime(), now, 'it')).toBe('oggi 18:40')
    expect(relativeDate(new Date(2026, 11, 11, 9, 5).getTime(), now, 'it')).toBe('ieri')
    expect(relativeDate(new Date(2026, 11, 3, 9, 5).getTime(), now, 'it')).toBe('3 dic')
    expect(relativeDate(new Date(2025, 11, 3, 9, 5).getTime(), now, 'it')).toBe('3 dic 2025')
  })
  it('in inglese', () => {
    expect(relativeDate(new Date(2026, 11, 12, 18, 40).getTime(), now, 'en')).toMatch(/^today 6:40\sPM$/)
    expect(relativeDate(new Date(2026, 11, 11, 9, 5).getTime(), now, 'en')).toBe('yesterday')
    expect(relativeDate(new Date(2026, 11, 3, 9, 5).getTime(), now, 'en')).toBe('Dec 3')
  })
})
