// Il modello dell'innesco a orario (docs/tappa-3.md, 5.1): funzioni pure, fusi passati espliciti.
import { describe as group, expect, it } from 'vitest'
import {
  describe,
  describeInstant,
  localDay,
  nextAfter,
  parseRule,
  parseTime,
  summary,
  withAnchor,
  type ScheduleRule,
} from '../src/shared/schedule'

const at = (iso: string) => Date.parse(iso)
const next = (rule: ScheduleRule, afterIso: string, tz: string) => new Date(nextAfter(rule, at(afterIso), tz)).toISOString()

group('parseTime', () => {
  it('legge le forme comuni', () => {
    expect(parseTime('8')).toBe('08:00')
    expect(parseTime('8:30')).toBe('08:30')
    expect(parseTime('08.30')).toBe('08:30')
    expect(parseTime(' 20:05 ')).toBe('20:05')
    expect(parseTime('0')).toBe('00:00')
    expect(parseTime('23.59')).toBe('23:59')
  })
  it('rifiuta ciò che non è un’ora', () => {
    for (const bad of ['', '24', '8:60', '8:3', 'otto', '8:30:00', '-1', '8,30 e mezza', '123'])
      expect(parseTime(bad), bad).toBeNull()
  })
})

group('parseRule', () => {
  it('accetta le regole valide e mette in ordine le ore', () => {
    expect(parseRule({ repeat: 'daily', times: ['18:00', '08:30', '08:30'] })).toEqual({ repeat: 'daily', times: ['08:30', '18:00'] })
    expect(parseRule({ repeat: 'minutes', every: 15, anchor: 0 })).toEqual({ repeat: 'minutes', every: 15, anchor: 0 })
  })
  it('rifiuta le regole sbagliate', () => {
    expect(parseRule(null)).toBeNull()
    expect(parseRule({ repeat: 'cron', expr: '* * * * *' })).toBeNull()
    expect(parseRule({ repeat: 'daily', times: [] })).toBeNull()
    expect(parseRule({ repeat: 'daily', times: ['8'] })).toBeNull()
    expect(parseRule({ repeat: 'days', days: [], times: ['08:00'] })).toBeNull()
    expect(parseRule({ repeat: 'days', days: [7], times: ['08:00'] })).toBeNull()
    expect(parseRule({ repeat: 'monthly', day: 32, time: '08:00' })).toBeNull()
    expect(parseRule({ repeat: 'hours', every: 25, from: '08:00', anchor: 0 })).toBeNull()
    expect(parseRule({ repeat: 'minutes', every: 4, anchor: 0 })).toBeNull()
    expect(parseRule({ repeat: 'minutes', every: 61, anchor: 0 })).toBeNull()
    expect(parseRule({ repeat: 'daily', times: ['08:00'], extra: 1 })).toBeNull()
  })
})

group('nextAfter, ogni giorno', () => {
  const daily = (...times: string[]): ScheduleRule => ({ repeat: 'daily', times })
  it('la prossima ora dello stesso giorno o del giorno dopo', () => {
    expect(next(daily('08:30'), '2026-12-11T10:00:00Z', 'Europe/Rome')).toBe('2026-12-12T07:30:00.000Z')
    expect(next(daily('08:30', '18:00'), '2026-12-11T10:00:00Z', 'Europe/Rome')).toBe('2026-12-11T17:00:00.000Z')
  })
  it('è strettamente dopo', () => {
    expect(next(daily('08:30'), '2026-12-12T07:30:00Z', 'Europe/Rome')).toBe('2026-12-13T07:30:00.000Z')
  })
  it('Roma, marzo 2027: le 2:30 non esistono, si parte alle 3:00', () => {
    expect(next(daily('02:30'), '2027-03-27T12:00:00Z', 'Europe/Rome')).toBe('2027-03-28T01:00:00.000Z')
    // e il giorno dopo di nuovo alle 2:30, ora legale
    expect(next(daily('02:30'), '2027-03-28T01:00:00Z', 'Europe/Rome')).toBe('2027-03-29T00:30:00.000Z')
  })
  it('Roma, marzo 2027: le 8:00 restano le 8:00 sull’orologio', () => {
    expect(next(daily('08:00'), '2027-03-27T00:00:00Z', 'Europe/Rome')).toBe('2027-03-27T07:00:00.000Z')
    expect(next(daily('08:00'), '2027-03-27T07:00:00Z', 'Europe/Rome')).toBe('2027-03-28T06:00:00.000Z')
  })
  it('Roma, ottobre 2027: le 2:30 esistono due volte, si parte solo la prima', () => {
    expect(next(daily('02:30'), '2027-10-30T12:00:00Z', 'Europe/Rome')).toBe('2027-10-31T00:30:00.000Z')
    expect(next(daily('02:30'), '2027-10-31T00:30:00Z', 'Europe/Rome')).toBe('2027-11-01T01:30:00.000Z')
  })
  it('New York, marzo e novembre 2027', () => {
    expect(next(daily('02:30'), '2027-03-13T12:00:00Z', 'America/New_York')).toBe('2027-03-14T07:00:00.000Z')
    expect(next(daily('01:30'), '2027-11-06T12:00:00Z', 'America/New_York')).toBe('2027-11-07T05:30:00.000Z')
    expect(next(daily('01:30'), '2027-11-07T05:30:00Z', 'America/New_York')).toBe('2027-11-08T06:30:00.000Z')
  })
  it('Lord Howe, cambio di mezz’ora', () => {
    // 3 ottobre 2027: dalle 2:00 si salta alle 2:30 (+11)
    expect(next(daily('02:15'), '2027-10-02T00:00:00Z', 'Australia/Lord_Howe')).toBe('2027-10-02T15:30:00.000Z')
    // 4 aprile 2027: 1:30–1:59 due volte, si parte la prima (+11)
    expect(next(daily('01:45'), '2027-04-03T00:00:00Z', 'Australia/Lord_Howe')).toBe('2027-04-03T14:45:00.000Z')
    expect(next(daily('01:45'), '2027-04-03T14:45:00Z', 'Australia/Lord_Howe')).toBe('2027-04-04T15:15:00.000Z')
  })
  it('Calcutta, senza cambio', () => {
    expect(next(daily('09:00'), '2027-03-28T00:00:00Z', 'Asia/Kolkata')).toBe('2027-03-28T03:30:00.000Z')
    expect(next(daily('09:00'), '2027-10-31T03:30:00Z', 'Asia/Kolkata')).toBe('2027-11-01T03:30:00.000Z')
  })
})

group('nextAfter, giorni della settimana', () => {
  it('feriali: dal venerdì sera al lunedì', () => {
    // venerdì 11 dicembre 2026, 20:00 a Roma
    expect(next({ repeat: 'weekdays', times: ['08:30'] }, '2026-12-11T19:00:00Z', 'Europe/Rome')).toBe('2026-12-14T07:30:00.000Z')
  })
  it('giorni scelti', () => {
    const rule: ScheduleRule = { repeat: 'days', days: [1, 3, 5], times: ['07:00'] }
    expect(next(rule, '2026-12-14T07:00:00Z', 'Europe/Rome')).toBe('2026-12-16T06:00:00.000Z')
    expect(next(rule, '2026-12-18T06:00:00Z', 'Europe/Rome')).toBe('2026-12-21T06:00:00.000Z')
    // solo la domenica, a New York, attraverso il cambio di novembre
    expect(next({ repeat: 'days', days: [0], times: ['09:00'] }, '2027-11-01T00:00:00Z', 'America/New_York')).toBe('2027-11-07T14:00:00.000Z')
  })
})

group('nextAfter, ogni mese', () => {
  it('il giorno 31 nei mesi più corti vale l’ultimo giorno', () => {
    const rule: ScheduleRule = { repeat: 'monthly', day: 31, time: '09:00' }
    expect(next(rule, '2027-02-01T00:00:00Z', 'Europe/Rome')).toBe('2027-02-28T08:00:00.000Z')
    expect(next(rule, '2027-04-01T00:00:00Z', 'Europe/Rome')).toBe('2027-04-30T07:00:00.000Z')
    expect(next(rule, '2027-05-01T00:00:00Z', 'Europe/Rome')).toBe('2027-05-31T07:00:00.000Z')
  })
  it('29 febbraio negli anni bisestili', () => {
    const rule: ScheduleRule = { repeat: 'monthly', day: 29, time: '09:00' }
    expect(next(rule, '2028-02-01T00:00:00Z', 'Europe/Rome')).toBe('2028-02-29T08:00:00.000Z')
    expect(next(rule, '2027-02-01T00:00:00Z', 'Europe/Rome')).toBe('2027-02-28T08:00:00.000Z')
  })
  it('l’ultimo giorno, anche a cavallo dell’anno', () => {
    const rule: ScheduleRule = { repeat: 'monthly', day: 'last', time: '23:30' }
    expect(next(rule, '2026-12-31T22:30:00Z', 'Europe/Rome')).toBe('2027-01-31T22:30:00.000Z')
    expect(next(rule, '2026-12-11T00:00:00Z', 'Europe/Rome')).toBe('2026-12-31T22:30:00.000Z')
  })
})

group('nextAfter, ogni N ore e minuti: ore reali', () => {
  it('ogni ora attraverso il cambio di marzo: nessun buco e nessun doppio', () => {
    const rule = withAnchor({ repeat: 'hours', every: 1, from: '00:00' }, at('2027-03-27T12:00:00Z'), 'Europe/Rome')
    expect(next(rule, '2027-03-28T00:30:00Z', 'Europe/Rome')).toBe('2027-03-28T01:00:00.000Z')
    expect(next(rule, '2027-03-28T01:00:00Z', 'Europe/Rome')).toBe('2027-03-28T02:00:00.000Z')
  })
  it('ogni 24 ore dalle 8: dopo il cambio sull’orologio sono le 9', () => {
    const rule = withAnchor({ repeat: 'hours', every: 24, from: '08:00' }, at('2027-03-20T12:00:00Z'), 'Europe/Rome')
    expect(next(rule, '2027-03-27T12:00:00Z', 'Europe/Rome')).toBe('2027-03-28T07:00:00.000Z')
  })
  it('ogni 3 ore dalle 8', () => {
    const rule = withAnchor({ repeat: 'hours', every: 3, from: '08:00' }, at('2026-12-11T06:00:00Z'), 'Europe/Rome')
    expect(next(rule, '2026-12-11T06:00:00Z', 'Europe/Rome')).toBe('2026-12-11T07:00:00.000Z')
    expect(next(rule, '2026-12-11T07:00:00Z', 'Europe/Rome')).toBe('2026-12-11T10:00:00.000Z')
    // prima dell'ora di partenza non parte
    expect(next(rule, '2026-12-11T03:30:00Z', 'Europe/Rome')).toBe('2026-12-11T07:00:00.000Z')
  })
  it('ogni 15 minuti, allineati all’ora', () => {
    const rule = withAnchor({ repeat: 'minutes', every: 15 }, at('2026-12-11T10:07:00Z'), 'Europe/Rome')
    expect(next(rule, '2026-12-11T10:07:00Z', 'Europe/Rome')).toBe('2026-12-11T10:15:00.000Z')
    expect(next(rule, '2026-12-11T10:15:00Z', 'Europe/Rome')).toBe('2026-12-11T10:30:00.000Z')
    expect(next(rule, '2027-10-31T00:59:30Z', 'Europe/Rome')).toBe('2027-10-31T01:00:00.000Z')
  })
})

group('describe e summary', () => {
  const tz = 'Europe/Rome'
  it('in italiano', () => {
    expect(describe({ repeat: 'weekdays', times: ['08:30'] }, 'it')).toBe('Ogni giorno feriale alle 8:30')
    expect(describe({ repeat: 'daily', times: ['01:00', '13:00', '20:15'] }, 'it')).toBe('Ogni giorno all’1:00, alle 13:00 e alle 20:15')
    expect(describe({ repeat: 'daily', times: ['00:00'] }, 'it')).toBe('Ogni giorno a mezzanotte')
    expect(describe({ repeat: 'days', days: [5, 1, 3], times: ['07:00'] }, 'it')).toBe('Ogni lunedì, mercoledì e venerdì alle 7:00')
    expect(describe({ repeat: 'days', days: [1, 2, 3, 4, 5], times: ['07:00'] }, 'it')).toBe('Ogni giorno feriale alle 7:00')
    expect(describe({ repeat: 'monthly', day: 15, time: '09:00' }, 'it')).toBe('Ogni mese il giorno 15 alle 9:00')
    expect(describe({ repeat: 'monthly', day: 31, time: '09:00' }, 'it')).toBe('Ogni mese il giorno 31 alle 9:00, o l’ultimo giorno nei mesi più corti')
    expect(describe({ repeat: 'monthly', day: 'last', time: '09:00' }, 'it')).toBe('Ogni mese l’ultimo giorno alle 9:00')
    expect(describe({ repeat: 'hours', every: 1, from: '08:00', anchor: 0 }, 'it')).toBe('Ogni ora a partire dalle 8:00')
    expect(describe({ repeat: 'hours', every: 3, from: '08:00', anchor: 0 }, 'it')).toBe('Ogni 3 ore a partire dalle 8:00')
    expect(describe({ repeat: 'minutes', every: 15, anchor: 0 }, 'it')).toBe('Ogni 15 minuti')
  })
  it('in inglese', () => {
    expect(describe({ repeat: 'weekdays', times: ['08:30'] }, 'en')).toBe('Every weekday at 8:30')
    expect(describe({ repeat: 'days', days: [0, 6], times: ['10:00', '18:00'] }, 'en')).toBe('Every Saturday and Sunday at 10:00 and 18:00')
    expect(describe({ repeat: 'monthly', day: 'last', time: '09:00' }, 'en')).toBe('Every month on the last day at 9:00')
    expect(describe({ repeat: 'monthly', day: 30, time: '09:00' }, 'en')).toBe('Every month on day 30 at 9:00, or the last day in shorter months')
    expect(describe({ repeat: 'hours', every: 2, from: '06:30', anchor: 0 }, 'en')).toBe('Every 2 hours starting at 6:30')
    expect(describe({ repeat: 'minutes', every: 5, anchor: 0 }, 'en')).toBe('Every 5 minutes')
  })
  it('l’istante in parole e il giorno', () => {
    expect(describeInstant(at('2026-12-14T07:30:00Z'), tz, 'it')).toBe('lunedì 14 dicembre alle 8:30')
    expect(describeInstant(at('2026-12-14T07:30:00Z'), tz, 'en')).toBe('Monday 14 December at 8:30')
    expect(describeInstant(at('2027-01-04T07:30:00Z'), tz, 'it', at('2026-12-14T00:00:00Z'))).toBe('lunedì 4 gennaio 2027 alle 8:30')
    expect(localDay(at('2026-12-31T23:30:00Z'), tz)).toBe('2027-01-01')
  })
  it('il riepilogo dice la prossima esecuzione', () => {
    expect(summary({ repeat: 'weekdays', times: ['08:30'] }, at('2026-12-11T19:00:00Z'), tz, 'it')).toBe(
      'Ogni giorno feriale alle 8:30. Prossima: lunedì 14 dicembre alle 8:30.',
    )
    expect(summary({ repeat: 'weekdays', times: ['08:30'] }, at('2026-12-11T19:00:00Z'), tz, 'en')).toBe(
      'Every weekday at 8:30. Next: Monday 14 December at 8:30.',
    )
  })
  it('per le ore reali il riepilogo avverte del cambio dell’ora', () => {
    const rule = withAnchor({ repeat: 'hours', every: 6, from: '08:00' }, at('2026-12-11T06:00:00Z'), tz)
    expect(summary(rule, at('2026-12-11T06:00:00Z'), tz, 'it')).toBe(
      'Ogni 6 ore a partire dalle 8:00. Prossima: venerdì 11 dicembre alle 8:00. Conta le ore reali: con il cambio dell’ora legale l’orario si sposta di un’ora.',
    )
  })
  it('con N che non divide 24 il riepilogo dice che l’ora di partenza vale solo il primo giorno', () => {
    const rule = withAnchor({ repeat: 'hours', every: 5, from: '08:00' }, at('2026-12-11T06:00:00Z'), tz)
    expect(summary(rule, at('2026-12-11T06:00:00Z'), tz, 'it')).toBe(
      'Ogni 5 ore a partire dalle 8:00. Prossima: venerdì 11 dicembre alle 8:00. L’ora di partenza vale solo il primo giorno: poi gli orari scorrono (8:00, 13:00, 18:00, 23:00, 4:00…). Conta le ore reali: con il cambio dell’ora legale l’orario si sposta di un’ora.',
    )
    expect(summary(rule, at('2026-12-11T06:00:00Z'), tz, 'en')).toBe(
      'Every 5 hours starting at 8:00. Next: Friday 11 December at 8:00. The start time holds only on the first day: after that the times move along (8:00, 13:00, 18:00, 23:00, 4:00…). Counts real hours: when daylight saving time changes, the times shift by one hour.',
    )
    const twentyFour = withAnchor({ repeat: 'hours', every: 24, from: '08:00' }, at('2026-12-11T06:00:00Z'), tz)
    expect(summary(twentyFour, at('2026-12-11T06:00:00Z'), tz, 'it')).not.toContain('primo giorno')
    const minuteFrom = withAnchor({ repeat: 'hours', every: 7, from: '22:30' }, at('2026-12-11T06:00:00Z'), tz)
    expect(summary(minuteFrom, at('2026-12-11T06:00:00Z'), tz, 'en')).toContain('(22:30, 5:30, 12:30, 19:30, 2:30…)')
  })
})
