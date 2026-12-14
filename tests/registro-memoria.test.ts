// La memoria nel Registro: un passo di Ricordi dice quanti ricordi sono entrati e da quale quaderno, e se si è cercato
// solo per parole; un passo di Salva nella memoria dice dove è stato salvato e se il testo è stato tagliato.
import type { RunEvent } from '../src/shared/engine'
import { translator } from '../src/renderer/src/i18n'
import { followRun } from '../src/renderer/src/run/events'
import { memoryText } from '../src/renderer/src/run/words'
import type { RunStep } from '../src/renderer/src/run/session'
import { emptyProject } from '../src/renderer/src/util'

const project = {
  ...emptyProject('Assistente'),
  modules: [
    { id: 'ricordi', type: 'memoryRecall', name: 'Ricordi', config: {} },
    { id: 'salva', type: 'memorySave', name: 'Salva', config: {} },
  ],
} as ReturnType<typeof emptyProject>

function follow(lang: 'it' | 'en' = 'it') {
  let steps: RunStep[] = []
  const run = followRun({
    t: translator(lang),
    lang,
    project,
    profiles: [],
    chat: false,
    speakStream: false,
    portLabel: (_m, p) => p,
    announce: () => undefined,
    conclude: () => undefined,
    say: () => undefined,
    signal: () => undefined,
    setSteps: (next) => {
      steps = typeof next === 'function' ? next(steps) : next
    },
    setResult: () => undefined,
    hint: () => undefined,
  })
  return { handle: (e: Record<string, unknown>) => run.handle(e as unknown as RunEvent), steps: () => steps }
}

const it_ = translator('it')
const en = translator('en')

describe('la memoria nel Registro', () => {
  it('Ricordi: quanti ricordi dal quaderno', () => {
    expect(memoryText({ notebook: 'clienti', recalled: 3, vectors: 'sqlite-vec' }, it_)).toBe('3 ricordi dal quaderno clienti.')
    expect(memoryText({ notebook: 'clienti', recalled: 1, vectors: 'sqlite-vec' }, it_)).toBe('1 ricordo dal quaderno clienti.')
    expect(memoryText({ notebook: 'clienti', recalled: 0 }, it_)).toBe('Nessun ricordo dal quaderno clienti.')
    expect(memoryText({ notebook: 'clienti', recalled: 3 }, en)).toBe('3 memories from the notebook clienti.')
    expect(memoryText({ notebook: 'clienti', recalled: 1 }, en)).toBe('1 memory from the notebook clienti.')
  })

  it('«solo per parole» solo quando i vettori sono assenti', () => {
    expect(memoryText({ notebook: 'principale', recalled: 2, vectors: 'assenti' }, it_)).toBe(
      '2 ricordi dal quaderno principale. Cercati solo per parole: la ricerca per significato ora non è disponibile. Torna da sola; se continua, riavvia Arnia.',
    )
    expect(memoryText({ notebook: 'principale', recalled: 2, vectors: 'assenti' }, en)).toMatch(/only by words/)
    // Senza vettori (domanda vuota) o con i vettori nella memoria non si dice nulla della ricerca.
    expect(memoryText({ notebook: 'principale', recalled: 2 }, it_)).not.toContain('parole')
    expect(memoryText({ notebook: 'principale', recalled: 2, vectors: 'memoria' }, it_)).not.toContain('parole')
  })

  it('Salva nella memoria: dove, se tagliato, se non c’era niente da salvare', () => {
    expect(memoryText({ notebook: 'principale', saved: true }, it_)).toBe('Salvato nel quaderno principale.')
    expect(memoryText({ notebook: 'principale', saved: true, cut: true }, it_)).toBe('Salvato nel quaderno principale. Tagliato a 8000 caratteri.')
    expect(memoryText({ notebook: 'principale', saved: false }, it_)).toBe('Niente salvato nel quaderno principale: il testo era vuoto.')
    expect(memoryText({ notebook: 'principale', saved: true, cut: true }, en)).toBe('Saved in the notebook principale. Cut to 8000 characters.')
  })

  it('la nota del passo lo dice', () => {
    const f = follow()
    f.handle({ type: 'step', moduleId: 'ricordi', received: ['Chi è Anna?'], produced: '…', memory: { notebook: 'principale', recalled: 2, vectors: 'assenti' } })
    f.handle({ type: 'step', moduleId: 'salva', received: ['Anna è la sorella'], produced: '', memory: { notebook: 'principale', saved: true } })
    expect(f.steps().map((s) => s.note)).toEqual([
      '2 ricordi dal quaderno principale. Cercati solo per parole: la ricerca per significato ora non è disponibile. Torna da sola; se continua, riavvia Arnia.',
      'Salvato nel quaderno principale.',
    ])
  })
})
