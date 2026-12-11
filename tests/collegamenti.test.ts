// @vitest-environment node
// I collegamenti della tappa 3 nel motore (docs/tappa-3-collegamenti.md): l'innesco a orario (O) nel
// distributore (R), le sue note nella cronologia, il risveglio; le conferme del cancello (S) nella coda (R);
// le notifiche e i conteggi per l'icona (Y).
import { agentProject, archiveFile, FakeClock, Rig, saveAutomation, settle, workFolder, writer, writeThenAnswer, type Message } from './fixtures/motore-r'

const MINUTE = 60_000

async function rig(options: { onTool?: ConstructorParameters<typeof Rig>[3]; archive?: string; clock?: FakeClock } = {}) {
  const folder = workFolder()
  const counts = new Map<string, number>()
  const r = new Rig(options.archive ?? archiveFile(), options.clock ?? new FakeClock(), writeThenAnswer(), options.onTool ?? writer(folder, counts))
  await r.hello()
  return { r, folder, counts }
}

/** Un'automazione "ogni 5 minuti" che parte la prima volta all'istante `first`. */
function everyFive(first: number, definition: Record<string, unknown> = {}): Record<string, unknown> {
  return { trigger: { kind: 'schedule', config: { repeat: 'minutes', every: 5, anchor: first } }, inputs: { domanda: 'quando' }, ...definition }
}

type HistoryRow = { id: string; status: string; detail: string | null; trigger_json: string }
const history = async (r: Rig, automationId: string) =>
  ((await r.request({ type: 'history.query', filter: { automationId } })) as { rows: HistoryRow[] }).rows

describe('orario nel distributore (O → R)', () => {
  it('un’automazione a orario parte all’ora giusta, con i dati dell’orario, e finisce in archivio', async () => {
    const { r, folder, counts } = await rig()
    const first = r.clock.at + 2 * MINUTE
    const id = await saveAutomation(r, agentProject(folder), everyFive(first))
    await settle()
    const list = (await r.request({ type: 'automations.list' })) as { items: { nextDue: number | null; triggerText: string; nextDueText: string }[] }
    expect(list.items[0]).toMatchObject({ nextDue: first, triggerText: 'Ogni 5 minuti' })
    expect(list.items[0].nextDueText).toMatch(/\d/)
    r.clock.advance(2 * MINUTE)
    const begun = await r.until((m) => m.type === 'gate.begin')
    expect(await r.ended(begun.runId as string)).toMatchObject({ outcome: 'done' })
    expect(counts.get('uscita.txt')).toBe(1)
    const rows = await history(r, id)
    expect(rows).toEqual([expect.objectContaining({ id: begun.runId, status: 'done' })])
    // Il dato `quando` dell'orario è arrivato all'Ingresso collegato.
    expect(JSON.parse(rows[0].trigger_json)).toMatchObject({ fields: { recuperata: 'no' }, untrusted: false })
  })

  it('"Salta": le occorrenze perse durante la sospensione diventano una riga "saltata" nella cronologia; il risveglio controlla subito', async () => {
    const { r, folder } = await rig()
    const first = r.clock.at + MINUTE
    const id = await saveAutomation(r, agentProject(folder), everyFive(first, { missed: 'skip' }))
    await settle()
    // Il computer dorme 20 minuti: nessun timer parte. Al risveglio il principale manda system resume.
    r.clock.at += 21 * MINUTE
    r.send({ type: 'system', event: 'resume' })
    await settle()
    const rows = await history(r, id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ status: 'skipped', detail: 'missed' })
    const trigger = JSON.parse(rows[0].trigger_json) as { due: number; count: number; text: string }
    expect(trigger).toMatchObject({ due: first, count: 5 })
    expect(trigger.text).toMatch(/^Saltata .* e altre 4 volte: computer spento o in sospensione\.$/)
    expect(r.received.some((m) => m.type === 'gate.begin')).toBe(false)
  })

  it('"Recupera una volta": al risveglio parte una sola esecuzione, recuperata', async () => {
    const { r, folder } = await rig()
    const first = r.clock.at + MINUTE
    const id = await saveAutomation(r, agentProject(folder), everyFive(first))
    await settle()
    r.clock.at += 21 * MINUTE
    r.send({ type: 'system', event: 'resume' })
    const begun = await r.until((m) => m.type === 'gate.begin')
    await r.ended(begun.runId as string)
    const rows = await history(r, id)
    expect(rows).toHaveLength(1)
    expect(JSON.parse(rows[0].trigger_json)).toMatchObject({ fields: { recuperata: 'sì' } })
  })

  it('dopo un arresto la stessa occorrenza non parte due volte', async () => {
    const archive = archiveFile()
    const clock = new FakeClock()
    const folder = workFolder()
    const counts = new Map<string, number>()
    let r = new Rig(archive, clock, writeThenAnswer(), writer(folder, counts))
    await r.hello()
    const first = clock.at + MINUTE
    const id = await saveAutomation(r, agentProject(folder), everyFive(first))
    await settle()
    clock.advance(MINUTE)
    await r.ended(((await r.until((m) => m.type === 'gate.begin')) as Message).runId as string)
    r.engine.abandon()
    r = new Rig(archive, clock, writeThenAnswer(), writer(folder, counts))
    await r.hello()
    await settle()
    expect((await history(r, id)).filter((row) => row.status !== 'skipped')).toHaveLength(1)
  })
})
