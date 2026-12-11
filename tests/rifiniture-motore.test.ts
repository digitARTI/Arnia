// @vitest-environment node
// Le rifiniture del motore della tappa 3 (docs/tappa-3-rifiniture-motore.md) che non hanno una prova più vicina:
// memoria delle Conversazioni nell'archivio, eventi del sistema, fuso orario a motore acceso.
import { createHash } from 'node:crypto'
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

describe('eventi del sistema nell’archivio (voce 15) e fuso a motore acceso (voce 4)', () => {
  const events = async (r: Rig) => ((await r.request({ type: 'system.events' })) as { items: { at: number; event: string; detail: string | null }[] }).items

  it('avvio, sospensione, risveglio e chiusura lasciano una riga; lo sblocco dello schermo no', async () => {
    const archive = archiveFile()
    const clock = new FakeClock()
    const r = new Rig(archive, clock, () => ({ text: 'ok' }), writer(workFolder(), new Map()))
    await r.hello()
    clock.at += 1000
    r.send({ type: 'system', event: 'suspend' })
    clock.at += 60_000
    r.send({ type: 'system', event: 'resume' })
    r.send({ type: 'system', event: 'unlock' })
    await new Promise((resolve) => setImmediate(resolve))
    expect((await events(r)).map((e) => e.event)).toEqual(['resume', 'suspend', 'start'])
    await r.request({ type: 'shutdown', reason: 'quit' })
    const again = new Rig(archive, clock, () => ({ text: 'ok' }), writer(workFolder(), new Map()))
    await again.hello()
    const all = await events(again)
    expect(all.map((e) => [e.event, e.detail])).toEqual([['start', null], ['stop', 'quit'], ['resume', null], ['suspend', null], ['start', null]])
    expect(all[2].at - all[3].at).toBe(60_000)
    again.engine.shutdown()
  })

  it('il fuso nuovo del principale vale subito: l’orario si ricalcola, il processo lo riceve, l’archivio lo annota', async () => {
    const applied: string[] = []
    const clock = new FakeClock()
    const r = new Rig(archiveFile(), clock, () => ({ text: 'ok' }), writer(workFolder(), new Map()), { applyZone: (zone) => applied.push(zone) })
    await r.hello()
    // Prima del cambio il motore usa il fuso del processo; si fissa Roma per partire da un fuso noto.
    r.send({ type: 'system', event: 'timezone', zone: 'Europe/Rome' })
    const saved = (await r.request({
      type: 'automation.save',
      definition: { name: 'Mattino', trigger: { kind: 'schedule', config: { repeat: 'daily', times: ['08:00'] } }, enabled: true },
      snapshot: assistant(),
      ledger: 'firma',
    })) as { ok: boolean; id: string }
    expect(saved.ok).toBe(true)
    await new Promise((resolve) => setImmediate(resolve))
    const due = async () => ((await r.request({ type: 'automations.list' })) as { items: { nextDue: number }[] }).items[0].nextDue
    // Le 8 di Roma del giorno dopo (alle 9 UTC dell'11 dicembre sono già passate).
    expect(await due()).toBe(Date.UTC(2026, 11, 12, 7, 0))
    r.send({ type: 'system', event: 'timezone', zone: 'Asia/Tokyo' })
    await new Promise((resolve) => setImmediate(resolve))
    // Le 8 di Tokyo (UTC+9) dopo le 18 di Tokyo dell'11 dicembre: il 12 alle 23 UTC dell'11.
    expect(await due()).toBe(Date.UTC(2026, 11, 11, 23, 0))
    expect(applied).toEqual(['Europe/Rome', 'Asia/Tokyo'])
    expect((await events(r)).filter((e) => e.event === 'timezone').map((e) => e.detail)).toContain('Asia/Tokyo')
    expect(r.received.some((m) => m.type === 'log' && String(m.text).includes('Fuso orario cambiato da Europe/Rome a Asia/Tokyo'))).toBe(true)
    // Un fuso che non esiste non cambia niente.
    r.send({ type: 'system', event: 'timezone', zone: 'Marte/Base' })
    await new Promise((resolve) => setImmediate(resolve))
    expect(applied).toEqual(['Europe/Rome', 'Asia/Tokyo'])
    r.engine.shutdown()
  })
})

describe('l’orario nella cronologia (voce 16)', () => {
  it('runs.trigger_json ha l’istante previsto e l’impronta della regola salvata', async () => {
    const clock = new FakeClock()
    const r = new Rig(archiveFile(), clock, () => ({ text: 'ok' }), writer(workFolder(), new Map()))
    await r.hello()
    r.send({ type: 'system', event: 'timezone', zone: 'Europe/Rome' })
    const saved = (await r.request({
      type: 'automation.save',
      definition: { name: 'Ogni ora', trigger: { kind: 'schedule', config: { repeat: 'hours', every: 1, from: '10:00', anchor: Date.UTC(2026, 11, 11, 9, 0) } }, enabled: true },
      snapshot: assistant(),
      ledger: 'firma',
    })) as { ok: boolean; id: string }
    expect(saved.ok).toBe(true)
    await new Promise((resolve) => setImmediate(resolve))
    clock.advance(3_600_000 + 1_000)
    await new Promise((resolve) => setImmediate(resolve))
    const page = (await r.request({ type: 'history.query', filter: { automationId: saved.id } })) as { rows: { trigger_json: string }[] }
    expect(page.rows.length).toBeGreaterThan(0)
    const trigger = JSON.parse(page.rows[0].trigger_json) as { due: number; rule: string; fields: Record<string, string> }
    const row = (r.engine as unknown as { store: { automationOf(id: string): { trigger_json: string } } }).store.automationOf(saved.id)
    expect(trigger.due).toBe(Date.UTC(2026, 11, 11, 10, 0))
    expect(trigger.rule).toBe(createHash('sha256').update(row.trigger_json).digest('hex'))
    expect(trigger.fields.recuperata).toBe('no')
    r.engine.shutdown()
  })
})

describe('il modulo di un punto (replayed)', () => {
  it('il modulo del progetto, anche per i punti dei progetti inclusi e dei cicli', async () => {
    const { moduleOfSite } = await import('../src/engine/engine')
    expect(moduleOfSite('agente#3')).toBe('agente')
    expect(moduleOfSite('ciclo[2]/agente#3')).toBe('ciclo')
    expect(moduleOfSite('sotto/interno[1]/modello#1')).toBe('sotto')
  })
})
