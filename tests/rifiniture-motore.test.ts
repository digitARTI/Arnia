// @vitest-environment node
// Le rifiniture del motore della tappa 3 (docs/tappa-3-rifiniture-motore.md) che non hanno una prova più vicina:
// memoria delle Conversazioni nell'archivio, eventi del sistema, fuso orario a motore acceso.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { archiveFile, FakeClock, Rig, writer, workFolder, type Script } from './fixtures/motore-r'

const assistant = () => JSON.parse(readFileSync(join(__dirname, '..', 'examples', 'assistente.arnia.json'), 'utf8')) as Record<string, unknown>

describe('memoria delle Conversazioni (voce 9)', () => {
  it('resta nell’archivio: dopo un riavvio del motore il turno seguente riceve i messaggi di prima', async () => {
    const archive = archiveFile()
    const seen: string[][] = []
    const script: Script = (req) => {
      seen.push(req.messages.map((m) => `${m.role}: ${m.content}`))
      return { text: `Risposta ${seen.length}` }
    }
    const turn = async (r: Rig, runId: string, message: string, conversationId: string) => {
      await r.request({ type: 'run.start', runId, project: assistant(), kind: 'chat', mode: { step: false, resume: false }, message, conversationId })
      return r.ended(runId)
    }
    const first = new Rig(archive, new FakeClock(), script, writer(workFolder(), new Map()))
    await first.hello()
    expect((await turn(first, 'r1', 'Mi chiamo Anna', 'c1')).outcome).toBe('done')
    first.engine.shutdown()

    const second = new Rig(archive, new FakeClock(), script, writer(workFolder(), new Map()))
    await second.hello()
    expect((await turn(second, 'r2', 'Come mi chiamo?', 'c1')).outcome).toBe('done')
    // Il servizio è sul computer: le istruzioni sono unite all'ultima richiesta.
    const rules = 'Sei un assistente cortese. Rispondi in modo chiaro e breve.'
    expect(seen[1]).toEqual(['user: Mi chiamo Anna', 'assistant: Risposta 1', `user: ${rules}\n\nCome mi chiamo?`])
    // Un'altra conversazione parte da capo.
    await turn(second, 'r3', 'Ciao', 'c2')
    expect(seen[2]).toEqual([`user: ${rules}\n\nCiao`])
    second.engine.shutdown()
  })
})
