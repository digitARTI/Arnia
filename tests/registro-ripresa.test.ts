// La ripresa dopo un arresto nel Registro dell'editor (fonte R): l'evento `recovered` e gli eventi rigiocati dal
// registro compaiono con le stesse parole nell'editor (run/events.ts) e nel pannello (panel/replay.ts, che lo usa).
import type { RunEvent } from '../src/shared/engine'
import { translator } from '../src/renderer/src/i18n'
import { replayEvents } from '../src/renderer/src/panel/replay'
import { followRun } from '../src/renderer/src/run/events'
import type { RunStep } from '../src/renderer/src/run/session'
import { emptyProject } from '../src/renderer/src/util'

const project = { ...emptyProject('Smista'), modules: [{ id: 'agente', type: 'agent', name: 'Agente', config: {} }] } as ReturnType<typeof emptyProject>

function follow(lang: 'it' | 'en' = 'it') {
  let steps: RunStep[] = []
  const said: string[] = []
  const run = followRun({
    t: translator(lang),
    lang,
    project,
    profiles: [],
    chat: false,
    speakStream: false,
    portLabel: (_m, p) => p,
    announce: (text) => void said.push(text),
    conclude: (text) => void said.push(text),
    say: () => undefined,
    signal: () => undefined,
    setSteps: (next) => {
      steps = typeof next === 'function' ? next(steps) : next
    },
    setResult: () => undefined,
    hint: () => undefined,
  })
  return { handle: (e: Record<string, unknown>) => run.handle(e as unknown as RunEvent), steps: () => steps, said }
}

describe('ripresa nel Registro dell’editor', () => {
  it('l’evento recovered diventa una nota e un annuncio, con i moduli tenuti', () => {
    const f = follow()
    f.handle({ type: 'recovered', kept: ['agente'] })
    expect(f.steps()).toEqual([
      { name: 'Ripresa', state: 'note', received: [], produced: '', note: 'Ripresa dopo un arresto: i passi seguenti di Agente sono ricostruiti senza ripetere azioni.' },
    ])
    expect(f.said).toEqual(['Ripresa dopo un arresto: i passi seguenti di Agente sono ricostruiti senza ripetere azioni.'])
  })

  it('senza moduli tenuti nomina il progetto', () => {
    const f = follow('en')
    f.handle({ type: 'recovered', kept: 'rotto' })
    expect(f.steps()[0].note).toBe('Resumed after a crash: the next steps of Smista are rebuilt without repeating actions.')
  })

  it('un passo e uno strumento rigiocati sono segnati, e lo strumento non si annuncia di nuovo', () => {
    const f = follow()
    f.handle({ type: 'step', moduleId: 'agente', received: ['Ciao'], produced: 'Fatto', replayed: true })
    f.handle({ type: 'tool', moduleId: 'agente', name: 'write_file', args: { path: 'a.txt' }, ok: true, result: 'ok', replayed: true })
    f.handle({ type: 'tool', moduleId: 'agente', name: 'write_file', args: { path: 'b.txt' }, ok: true, result: 'ok' })
    expect(f.steps()[0].note).toBe('Rigiocato dal registro: nessuna azione è stata rifatta.')
    expect(f.steps()[1].note).toBe('Rigiocato dal registro: nessuna azione è stata rifatta.')
    expect(f.steps()[2].note).toBeUndefined()
    expect(f.said).toEqual(['Agente: file b.txt scritto.'])
  })

  it('il pannello usa le stesse parole', () => {
    const replayed = replayEvents(
      [
        { seq: 1, type: 'recovered', kept: ['agente'] },
        { seq: 2, type: 'step', moduleId: 'agente', received: [], produced: 'x', replayed: true },
      ],
      project,
      translator('it'),
      'it',
    )
    expect(replayed.steps.map((s) => s.note)).toEqual([
      'Ripresa dopo un arresto: i passi seguenti di Agente sono ricostruiti senza ripetere azioni.',
      'Rigiocato dal registro: nessuna azione è stata rifatta.',
    ])
  })
})
