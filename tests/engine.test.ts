import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { matchesCommand, menuHandles, shortcutText } from '../src/shared/commands'
import { executionOrder, runProject, type ModelCall, type RunEvent, type RunHost } from '../src/shared/engine'
import { listModels, LlmError, streamChat } from '../src/shared/openai'
import { loadProject, type Project } from '../src/shared/project'

const example = (): Project => {
  const raw = JSON.parse(readFileSync(join(__dirname, '..', 'examples', 'assistente.arnia.json'), 'utf8'))
  const loaded = loadProject(raw)
  if (!loaded.ok) throw new Error('esempio non valido')
  return loaded.project
}

function host(overrides: Partial<RunHost> = {}) {
  const events: RunEvent[] = []
  const calls: ModelCall[] = []
  const h: RunHost = {
    askInput: async () => 'Ciao',
    chat: async (call, onDelta) => {
      calls.push(call)
      onDelta('Buon')
      onDelta('giorno')
      return { text: 'Buongiorno' }
    },
    emit: (event) => events.push(event),
    ...overrides,
  }
  return { h, events, calls, types: () => events.map((e) => e.type) }
}

describe('motore di esecuzione', () => {
  it('esegue i moduli nell’ordine del flusso, non in quello del file', () => {
    const p = example()
    p.modules.reverse()
    expect(executionOrder(p)!.map((m) => m.id)).toEqual(['istruzioni', 'domanda', 'modello', 'risposta'])
    p.connections.push({ from: { module: 'risposta', port: 'text' }, to: { module: 'domanda', port: 'x' } })
    expect(executionOrder(p)).toBeNull()
  })

  it('passa domanda e istruzioni al modello e la risposta all’uscita', async () => {
    const { h, events, calls } = host()
    expect(await runProject(example(), h)).toBe('done')
    expect(calls).toEqual([
      {
        profile: 'ollama',
        model: 'llama3.2',
        temperature: 0.7,
        messages: [
          { role: 'system', content: 'Sei un assistente cortese. Rispondi in modo chiaro e breve.' },
          { role: 'user', content: 'Ciao' },
        ],
        site: 'modello#1',
      },
    ])
    expect(events.filter((e) => e.type === 'delta').map((e) => e.type === 'delta' && e.text)).toEqual(['Buon', 'giorno'])
    expect(events.at(-3)).toEqual({ type: 'module-end', moduleId: 'risposta' })
    // Il servizio di prova non dice i token: sono stimati, e senza prezzo la spesa non si conosce.
    expect(events.at(-2)).toEqual({
      type: 'usage',
      total: { calls: 1, inputTokens: 16, outputTokens: 3, cost: null, measured: false },
      maxCostUsd: null,
    })
    expect(events.find((e) => e.type === 'output')).toEqual({ type: 'output', moduleId: 'risposta', text: 'Buongiorno' })
    expect(events.at(-1)).toEqual({ type: 'done' })
  })

  it('unisce le istruzioni alla richiesta quando il servizio lo preferisce o il modulo lo chiede', async () => {
    const messagesWith = async (how: string | undefined, joins: boolean) => {
      const p = example()
      if (how) p.modules.find((m) => m.id === 'modello')!.config.instructionsAs = how
      const { h, calls } = host({ joinsInstructions: () => joins })
      await runProject(p, h)
      return calls[0].messages.map((m) => m.role)
    }
    expect(await messagesWith(undefined, true)).toEqual(['user'])
    expect(await messagesWith('auto', false)).toEqual(['system', 'user'])
    expect(await messagesWith('system', true)).toEqual(['system', 'user'])
    expect(await messagesWith('prompt', false)).toEqual(['user'])
  })

  it('si ferma se la persona rinuncia a rispondere', async () => {
    const { h, calls, types } = host({ askInput: async () => null })
    expect(await runProject(example(), h)).toBe('stopped')
    expect(calls).toEqual([])
    expect(types().at(-1)).toBe('stopped')
  })

  it('si ferma a metà risposta quando viene interrotto', async () => {
    const controller = new AbortController()
    const { h, types } = host({
      chat: (_call, _onDelta, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('interrotto')))
          controller.abort()
        }),
    })
    expect(await runProject(example(), h, controller.signal)).toBe('stopped')
    expect(types()).not.toContain('error')
    expect(types()).not.toContain('output')
  })

  it('riporta l’errore del modello con il modulo in cui è avvenuto', async () => {
    const cause = { code: 'unreachable', message: 'connessione rifiutata' }
    const { h, events } = host({ chat: async () => Promise.reject(cause) })
    expect(await runProject(example(), h)).toBe('error')
    expect(events.at(-1)).toEqual({ type: 'error', code: 'module', moduleId: 'modello', cause })
  })

  it('rispetta il limite di passi', async () => {
    const p = example()
    p.permissions.maxSteps = 0
    const { h, events, calls } = host()
    expect(await runProject(p, h)).toBe('error')
    expect(calls).toEqual([])
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'max-steps', moduleId: 'modello' })
  })
})

function sse(lines: string[], status = 200): typeof fetch {
  return (async () => {
    const encoder = new TextEncoder()
    // Frammenti spezzati a metà riga, come può succedere in rete.
    const text = lines.join('\n') + '\n'
    const parts = [text.slice(0, 25), text.slice(25)]
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const part of parts) controller.enqueue(encoder.encode(part))
        controller.close()
      },
    })
    return new Response(body, { status })
  }) as unknown as typeof fetch
}

describe('connettore compatibile OpenAI', () => {
  const req = { baseUrl: 'http://x/v1', model: 'm', messages: [{ role: 'user' as const, content: 'ciao' }] }

  it('ricompone la risposta dai frammenti e legge l’utilizzo', async () => {
    const deltas: string[] = []
    const result = await streamChat(
      req,
      (d) => deltas.push(d),
      undefined,
      sse([
        'data: {"choices":[{"delta":{"role":"assistant","content":""}}]}',
        'data: {"choices":[{"delta":{"content":"Buon"}}]}',
        '',
        'data: {"choices":[{"delta":{"content":"giorno"}}]}',
        'data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":3}}',
        'data: [DONE]',
      ]),
    )
    expect(deltas).toEqual(['Buon', 'giorno'])
    expect(result).toEqual({ text: 'Buongiorno', usage: { inputTokens: 12, outputTokens: 3 } })
  })

  it('distingue servizio irraggiungibile ed errore del servizio', async () => {
    const down = (async () => {
      throw new TypeError('fetch failed')
    }) as unknown as typeof fetch
    await expect(streamChat(req, () => {}, undefined, down)).rejects.toMatchObject({ code: 'unreachable' })
    const notFound = (async () =>
      new Response('{"error":{"message":"model \\"m\\" not found"}}', { status: 404 })) as unknown as typeof fetch
    const error = await streamChat(req, () => {}, undefined, notFound).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(LlmError)
    expect(error).toMatchObject({ code: 'http', status: 404, message: 'model "m" not found' })
  })

  it('elenca i modelli', async () => {
    const ok = (async () => new Response('{"data":[{"id":"a"},{"id":"b"}]}')) as unknown as typeof fetch
    expect(await listModels('http://x/v1', undefined, undefined, ok)).toEqual(['a', 'b'])
  })
})

describe('scorciatoie', () => {
  const key = (k: string, mods: Partial<Record<'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey', boolean>> & { code?: string } = {}) => ({
    key: k,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...mods,
  })

  it('distingue i comandi che differiscono solo per Maiusc', () => {
    expect(matchesCommand('run', key('F5'))).toBe(true)
    expect(matchesCommand('run', key('F5', { shiftKey: true }))).toBe(false)
    expect(matchesCommand('stop', key('F5', { shiftKey: true }))).toBe(true)
    expect(matchesCommand('save', key('s', { ctrlKey: true }))).toBe(true)
    expect(matchesCommand('save', key('S', { ctrlKey: true, shiftKey: true }))).toBe(false)
    expect(matchesCommand('saveAs', key('S', { metaKey: true, shiftKey: true }), undefined, true)).toBe(true)
    expect(matchesCommand('redo', key('z', { ctrlKey: true, shiftKey: true }))).toBe(true)
  })

  it('su Mac Mod è solo Cmd, e niente Cmd+F5 che accende VoiceOver', () => {
    // Ctrl su Mac resta allo screen reader; il tasto Windows altrove non vale come Ctrl.
    expect(matchesCommand('save', key('s', { ctrlKey: true }), undefined, true)).toBe(false)
    expect(matchesCommand('save', key('s', { metaKey: true }))).toBe(false)
    expect(matchesCommand('resume', key('F5', { metaKey: true }), undefined, true)).toBe(false)
    expect(matchesCommand('resume', key('r', { metaKey: true, altKey: true, code: 'KeyR' }), undefined, true)).toBe(true)
    expect(shortcutText('resume', 'it', true)).toBe('Cmd+Option+R')
    expect(shortcutText('run', 'it', true)).toBe('Cmd+R')
    expect(shortcutText('run', 'it', false)).toBe('F5')
    expect(matchesCommand('delete', key('Backspace', { metaKey: true }), undefined, true)).toBe(true)
    expect(matchesCommand('stop', key('.', { metaKey: true }), undefined, true)).toBe(true)
  })

  it('su Mac il menu riceve solo la prima combinazione; F5 resta all’interfaccia', () => {
    expect(menuHandles('run', key('r', { metaKey: true }))).toBe(true)
    expect(menuHandles('run', key('F5'))).toBe(false)
    // I comandi che valgono solo fuori dai campi restano all'interfaccia: Cmd+Z nel testo annulla il testo.
    expect(menuHandles('undo', key('z', { metaKey: true }))).toBe(false)
  })

  it('riconosce il tasto fisico quando il carattere cambia', () => {
    // Option su Mac trasforma R in ®; una tastiera russa dà к al posto di R.
    expect(matchesCommand('resume', key('®', { metaKey: true, altKey: true, code: 'KeyR' }), undefined, true)).toBe(true)
    expect(matchesCommand('save', key('ы', { ctrlKey: true, code: 'KeyS' }))).toBe(true)
  })

  it('scrive le scorciatoie nella lingua e per il sistema giusti', () => {
    expect(shortcutText('saveAs', 'it', false)).toBe('Ctrl+Maiusc+S')
    expect(shortcutText('saveAs', 'en', true)).toBe('Cmd+Shift+S')
    expect(shortcutText('delete', 'it', false)).toBe('Canc')
  })
})
