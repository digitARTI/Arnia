// @vitest-environment node
// Lo strumento della prova di una settimana (tools/prova-settimana, docs/tappa-3.md 9.5): il confronto tra la regola
// dell'orario e la cronologia, tra i file depositati e le esecuzioni, la memoria, il verdetto, e la lettura in sola
// lettura di un archivio di esempio creato con lo schema vero del motore.
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { MIGRATIONS } from '../src/engine/migrations'
import { leggiArchivio } from '../tools/prova-settimana/archivio'
import { deposita, leggiDepositi, scegliTipo, testiDepositati } from '../tools/prova-settimana/deposito'
import { avviaFintoModello, risposta } from '../tools/prova-settimana/finto-modello'
import { daPs, daWindows, misura } from '../tools/prova-settimana/memoria'
import {
  analizza,
  analizzaCartella,
  analizzaMemoria,
  analizzaOrario,
  componi,
  GIORNO,
  inHtml,
  inTesto,
  istanteDi,
  MINUTO,
  occorrenze,
  ORA,
  type Automazione,
  type Campione,
  type Dati,
  type Esecuzione,
  sistemaMotore,
} from '../tools/prova-settimana/rapporto'

const ROMA = 'Europe/Rome'
const INIZIO = Date.UTC(2027, 0, 4, 8, 0) // lunedì 4 gennaio 2027, 9:00 a Roma
const CARTELLA = '/Users/prova/Arnia/Prova settimana/In arrivo'

const orario = (over: Partial<Automazione> = {}): Automazione => ({
  id: 'orario',
  name: 'Prova settimana, orario',
  trigger_kind: 'schedule',
  trigger: { repeat: 'hours', every: 1, anchor: INIZIO },
  missed: 'catch-up',
  enabled: 1,
  state: 'ok',
  state_detail: null,
  created_at: INIZIO - MINUTO,
  ...over,
})

const cartella = (over: Partial<Automazione> = {}): Automazione => ({
  id: 'cartella',
  name: 'Prova settimana, cartella',
  trigger_kind: 'file',
  trigger: { folder: CARTELLA, recursive: true, when: 'new-or-changed', types: 'all', extensions: [], existing: 'ignore' },
  missed: 'catch-up',
  enabled: 1,
  state: 'ok',
  state_detail: null,
  created_at: INIZIO - MINUTO,
  ...over,
})

let n = 0
const run = (over: Partial<Esecuzione>): Esecuzione => ({
  id: `r${++n}`,
  automation_id: 'orario',
  dedup_key: null,
  status: 'done',
  detail: null,
  queued_at: INIZIO,
  started_at: null,
  ended_at: null,
  recoveries: 0,
  trigger: { fields: {} },
  ...over,
})

/** Un'esecuzione a orario per l'occorrenza `due`, partita `ritardo` dopo. */
const alle = (due: number, ritardo = 2000, recuperata = false): Esecuzione =>
  run({ dedup_key: `schedule:${due}`, queued_at: due + ritardo, trigger: { fields: { quando: 'x', recuperata: recuperata ? 'sì' : 'no' } } })

const perFile = (relativo: string, evento: 'nuovo' | 'cambiato', at: number, recuperata = false): Esecuzione =>
  run({
    automation_id: 'cartella',
    dedup_key: `file:${relativo}|${at}`,
    queued_at: at + 3000,
    trigger: { fields: { percorso: `${CARTELLA}/${relativo}`, nome: relativo.split('/').at(-1)!, evento, recuperata: recuperata ? 'sì' : 'no' } },
  })

const dati = (over: Partial<Dati> = {}): Dati => ({
  ora: INIZIO + 10 * ORA,
  inizio: INIZIO,
  fuso: ROMA,
  nomi: { orario: 'Prova settimana, orario', cartella: 'Prova settimana, cartella' },
  cartella: CARTELLA,
  automazioni: [orario(), cartella()],
  esecuzioni: [],
  effetti: [],
  domande: [],
  depositi: [],
  eventi: [],
  memoria: [],
  ...over,
})

describe('le occorrenze della regola, calcolate dallo strumento', () => {
  it('ogni N ore e ogni N minuti contano dall’ancora, estremi compresi', () => {
    expect(occorrenze({ repeat: 'hours', every: 1, anchor: INIZIO }, INIZIO, INIZIO + 3 * ORA, ROMA)).toEqual([0, 1, 2, 3].map((k) => INIZIO + k * ORA))
    expect(occorrenze({ repeat: 'minutes', every: 15, anchor: INIZIO - 7 * MINUTO }, INIZIO, INIZIO + 30 * MINUTO, ROMA)).toEqual([
      INIZIO + 8 * MINUTO,
      INIZIO + 23 * MINUTO,
    ])
  })

  it('nei giorni feriali alle 8:30, ora di Roma: niente sabato e domenica', () => {
    const lun = Date.UTC(2027, 0, 4, 0, 0)
    const t = occorrenze({ repeat: 'weekdays', times: ['08:30'] }, lun, lun + 7 * GIORNO, ROMA)
    expect(t).toHaveLength(5)
    expect(t[0]).toBe(Date.UTC(2027, 0, 4, 7, 30))
    expect(t[4]).toBe(Date.UTC(2027, 0, 8, 7, 30))
  })

  it('il cambio dell’ora: un’ora che non esiste parte alle 3:00, una che esiste due volte parte una volta sola', () => {
    // 28 marzo 2027: a Roma le 2:30 non esistono, si parte al primo istante valido dopo (le 3:00, cioè l'1:00 UTC).
    expect(istanteDi({ y: 2027, mo: 3, d: 28, h: 2, mi: 30 }, ROMA)).toBe(Date.UTC(2027, 2, 28, 1, 0))
    // 31 ottobre 2027: le 2:30 esistono due volte, vale la prima (ancora con l'ora legale, 0:30 UTC).
    const giorno = Date.UTC(2027, 9, 31, 0, 0)
    expect(occorrenze({ repeat: 'daily', times: ['02:30'] }, giorno - ORA, giorno + GIORNO, ROMA)).toEqual([Date.UTC(2027, 9, 31, 0, 30)])
  })

  it('ogni mese l’ultimo giorno, e il 31 nei mesi corti', () => {
    const da = Date.UTC(2027, 0, 1)
    const ultimo = occorrenze({ repeat: 'monthly', day: 'last', time: '09:00' }, da, Date.UTC(2027, 3, 1), ROMA)
    expect(ultimo).toEqual([Date.UTC(2027, 0, 31, 8), Date.UTC(2027, 1, 28, 8), Date.UTC(2027, 2, 31, 7)])
    expect(occorrenze({ repeat: 'monthly', day: 31, time: '09:00' }, Date.UTC(2027, 1, 1), Date.UTC(2027, 2, 1), ROMA)).toEqual([Date.UTC(2027, 1, 28, 8)])
  })
})

describe("l'automazione a orario contro la cronologia", () => {
  it('conta puntuali, in ritardo, recuperate, saltate, perse, doppie e fuori regola', () => {
    const h = (k: number) => INIZIO + k * ORA
    const esecuzioni = [
      alle(h(0)),
      alle(h(1), 5 * MINUTO), // in ritardo
      // h(2), h(3) perse con il computer sospeso; al risveglio un recupero, con la chiave di h(4)
      alle(h(4), 40 * MINUTO, true),
      alle(h(5)),
      alle(h(5), 3000), // doppia
      // h(6) persa davvero: la successiva è normale
      alle(h(7)),
      // h(8), h(9) saltate per regola: una riga "Saltata" con count 2
      run({ dedup_key: `skipped:${h(8)}`, status: 'skipped', detail: 'missed', queued_at: h(9) + 20 * MINUTO, trigger: { fields: {}, due: h(8), count: 2 } }),
      alle(h(10)),
      run({ dedup_key: `schedule:${h(3) + 17 * MINUTO}`, queued_at: h(3) + 17 * MINUTO }), // fuori regola
    ]
    const a = analizzaOrario(dati({ ora: h(10) + 10 * MINUTO, esecuzioni }), orario())
    expect(a.attese).toBe(11)
    expect(a.puntuali).toBe(4) // h0, h5, h7, h10
    expect(a.inRitardo.map((x) => x.previsto)).toEqual([h(1)])
    expect(a.recuperate).toEqual([h(2), h(3), h(4)])
    expect(a.saltate).toEqual([h(8), h(9)])
    expect(a.perse).toEqual([h(6)])
    expect(a.doppioni).toEqual([{ previsto: h(5), volte: 2 }])
    expect(a.fuoriRegola).toEqual([h(3) + 17 * MINUTO])
    expect(a.esiti.riuscite).toBe(8)
  })

  it('voce 16: con `rule` nella cronologia, un’esecuzione con un’altra regola non è fuori regola, e `due` vale come previsto', () => {
    const h = (k: number) => INIZIO + k * ORA
    const regola = orario().trigger
    const giusta = createHash('sha256').update(JSON.stringify(regola)).digest('hex')
    const esecuzioni = [
      run({ dedup_key: `schedule:${h(0)}`, queued_at: h(0), trigger: { fields: { recuperata: 'no' }, due: h(0), rule: giusta } }),
      // Prima che la persona cambiasse la regola: un'altra impronta.
      run({ dedup_key: `schedule:${h(0) + 20 * MINUTO}`, queued_at: h(0) + 20 * MINUTO, trigger: { fields: { recuperata: 'no' }, due: h(0) + 20 * MINUTO, rule: 'f'.repeat(64) } }),
      alle(h(1)),
    ]
    const a = analizzaOrario(dati({ ora: h(1) + 10 * MINUTO, esecuzioni }), orario())
    expect(a.fuoriRegola).toEqual([])
    expect(a.altraRegola).toEqual([h(0) + 20 * MINUTO])
    expect(a.puntuali).toBe(2)
  })

  it('un’occorrenza di pochi minuti fa non è ancora persa, e niente prima della creazione', () => {
    const a = analizzaOrario(dati({ ora: INIZIO + 2 * ORA + 3 * MINUTO, esecuzioni: [alle(INIZIO + ORA)] }), orario({ created_at: INIZIO + 30 * MINUTO }))
    expect(a.attese).toBe(1)
    expect(a.perse).toEqual([])
    expect(a.inAttesa).toBe(1)
  })

  it('errori, rifiuti e esecuzioni bloccate', () => {
    const esecuzioni = [
      run({ ...alle(INIZIO), status: 'error', detail: 'Il servizio non risponde' }),
      run({ ...alle(INIZIO + ORA), status: 'refused', detail: 'day-cap' }),
      run({ ...alle(INIZIO + 2 * ORA), status: 'waiting' }),
    ]
    const a = analizzaOrario(dati({ ora: INIZIO + 9 * ORA, esecuzioni }), orario())
    expect(a.esiti.errori).toEqual([{ quando: INIZIO + 2000, motivo: 'Il servizio non risponde' }])
    expect(a.esiti.rifiutate).toHaveLength(1)
    expect(a.esiti.bloccate).toEqual([{ quando: INIZIO + 2 * ORA + 2000, stato: 'waiting' }])
  })
})

describe("l'automazione su cartella contro i file depositati", () => {
  const t = (m: number) => INIZIO + m * MINUTO
  const depositi = [
    { at: t(10), relativo: 'nota-1.txt', evento: 'nuovo' as const, tipo: 'piccolo', byte: 100 },
    { at: t(20), relativo: 'scaricato-2.pdf', evento: 'nuovo' as const, tipo: 'scaricato', byte: 100 },
    { at: t(30), relativo: 'nota-1.txt', evento: 'cambiato' as const, tipo: 'cambiato', byte: 10 },
    { at: t(40), relativo: 'sotto/nota-4.txt', evento: 'nuovo' as const, tipo: 'sottocartella', byte: 100 },
    { at: t(50), relativo: '~$bozza-5.docx', evento: 'ignorato' as const, tipo: 'temporaneo', byte: 0 },
    { at: t(60), relativo: 'copia-6.txt', evento: 'nuovo' as const, tipo: 'duplicato', byte: 100 },
    { at: t(595), relativo: 'nota-7.txt', evento: 'nuovo' as const, tipo: 'piccolo', byte: 100 }, // troppo recente
  ]

  it('una esecuzione per file e per cambiamento; i temporanei non contano', () => {
    const esecuzioni = [
      perFile('nota-1.txt', 'nuovo', t(10)),
      perFile('scaricato-2.pdf', 'nuovo', t(20)),
      perFile('scaricato-2.pdf', 'nuovo', t(21)), // doppia
      perFile('nota-1.txt', 'cambiato', t(30)),
      perFile('sotto/nota-4.txt', 'nuovo', t(40), true),
      // copia-6.txt persa
      perFile('scaricato-2.pdf.crdownload', 'nuovo', t(19)), // un temporaneo partito: non doveva
    ]
    const a = analizzaCartella(dati({ ora: t(600), esecuzioni, depositi }), cartella())
    expect(a.attesi).toBe(5)
    expect(a.avvenuti).toBe(4)
    expect(a.recuperati).toBe(1)
    expect(a.perse).toEqual([{ relativo: 'copia-6.txt', evento: 'nuovo', at: t(60) }])
    expect(a.doppioni).toEqual([{ relativo: 'scaricato-2.pdf', evento: 'nuovo', volte: 2 }])
    expect(a.inattese).toEqual([{ nome: 'scaricato-2.pdf.crdownload', at: t(19) + 3000 }])
    expect(a.inAttesa).toBe(1)
  })

  it('se parte solo per i file nuovi, un cambiamento non deve far partire niente', () => {
    const esecuzioni = [perFile('nota-1.txt', 'nuovo', t(10))]
    const a = analizzaCartella(dati({ ora: t(100), esecuzioni, depositi: depositi.slice(0, 3).filter((d) => d.relativo === 'nota-1.txt') }), cartella({ trigger: { folder: CARTELLA, when: 'new' } }))
    expect(a.attesi).toBe(1)
    expect(a.perse).toEqual([])
  })

  it('i percorsi di Windows si confrontano con le barre giuste', () => {
    const r = perFile('sotto/nota-4.txt', 'nuovo', t(40))
    r.trigger!.fields!.percorso = 'C:\\Users\\prova\\Arnia\\Prova settimana\\In arrivo\\sotto\\nota-4.txt'
    const a = analizzaCartella(dati({ ora: t(100), esecuzioni: [r], depositi: [depositi[3]] }), cartella())
    expect(a.avvenuti).toBe(1)
    expect(a.inattese).toEqual([])
  })
})

describe('la memoria', () => {
  const campione = (at: number, motore: number, principale = 150, pidMotore = 2, pidPrincipale = 1): Campione => ({
    at,
    motore,
    principale,
    totale: motore + principale,
    pidMotore,
    pidPrincipale,
    archivio: 4096,
  })

  it('confronta l’ultimo giorno con il secondo, e conta i riavvii dai numeri dei processi', () => {
    const memoria: Campione[] = []
    for (let h = 0; h < 7 * 24; h++) memoria.push(campione(INIZIO + h * ORA, h < 24 ? 60 : h < 48 ? 80 : 80 + (h - 48) / 5, 150, h < 100 ? 2 : 3, h < 120 ? 1 : 4))
    const m = analizzaMemoria(dati({ ora: INIZIO + 7 * GIORNO, memoria }))
    expect(m.misurabile).toBe(true)
    expect(m.base.motore).toBe(80)
    expect(m.crescita.motore).toBeGreaterThan(0.2)
    expect(m.crescita.principale).toBe(0)
    expect(m.riavviiMotore).toBe(1)
    expect(m.riavviiArnia).toBe(1)
  })

  it('legge ps del Mac: principale e motore in sviluppo e nel pacchetto', () => {
    const ps = [
      '  501     1 204800 /Users/a/arnia/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron .',
      '  502   501  81920 /Users/a/arnia/node_modules/electron/dist/Electron.app/Contents/Frameworks/Electron Helper.app/Contents/MacOS/Electron Helper --type=utility --utility-sub-type=node.mojom.NodeService --lang=it',
      '  503   501  40960 /Users/a/arnia/node_modules/electron/dist/Electron.app/Contents/Frameworks/Electron Helper.app/Contents/MacOS/Electron Helper --type=utility --utility-sub-type=network.mojom.NetworkService',
      '  504   501 102400 /Users/a/arnia/node_modules/electron/dist/Electron.app/Contents/Frameworks/Electron Helper (Renderer).app/Contents/MacOS/Electron Helper (Renderer) --type=renderer',
      '  600     1 999999 /Applications/Visual Studio Code.app/Contents/MacOS/Electron',
    ].join('\n')
    expect(misura(daPs(ps))).toEqual({ pidPrincipale: 501, pidMotore: 502, principale: 200, motore: 80, totale: 420 })
    const pacchetto = '  700 1 102400 /Applications/Arnia.app/Contents/MacOS/Arnia --background\n  701 700 51200 /Applications/Arnia.app/Contents/Frameworks/Arnia Helper.app/Contents/MacOS/Arnia Helper --type=utility --utility-sub-type=node.mojom.NodeService'
    expect(misura(daPs(pacchetto))).toMatchObject({ pidPrincipale: 700, pidMotore: 701, principale: 100, motore: 50 })
    expect(misura(daPs('  1 0 10 /sbin/launchd'))).toEqual({ pidPrincipale: null, pidMotore: null, principale: null, motore: null, totale: null })
  })

  it('legge il JSON di PowerShell su Windows', () => {
    const json = JSON.stringify([
      { ProcessId: 10, ParentProcessId: 4, WorkingSetSize: 209715200, CommandLine: '"C:\\Users\\a\\AppData\\Local\\Programs\\Arnia\\Arnia.exe" --background' },
      { ProcessId: 11, ParentProcessId: 10, WorkingSetSize: 104857600, CommandLine: '"C:\\Users\\a\\AppData\\Local\\Programs\\Arnia\\Arnia.exe" --type=utility --utility-sub-type=node.mojom.NodeService' },
    ])
    expect(misura(daWindows(json))).toEqual({ pidPrincipale: 10, pidMotore: 11, principale: 200, motore: 100, totale: 300 })
    // Con --title=arnia-motore il motore si riconosce anche se un altro processo di servizio Node avesse lo stesso tipo.
    const conTitolo = JSON.stringify([
      { ProcessId: 10, ParentProcessId: 4, WorkingSetSize: 209715200, CommandLine: '"C:\\Arnia\\Arnia.exe"' },
      { ProcessId: 12, ParentProcessId: 10, WorkingSetSize: 1048576, CommandLine: '"C:\\Arnia\\Arnia.exe" --type=utility --utility-sub-type=node.mojom.NodeService' },
      { ProcessId: 13, ParentProcessId: 10, WorkingSetSize: 104857600, CommandLine: '"C:\\Arnia\\Arnia.exe" --type=utility --utility-sub-type=node.mojom.NodeService --title=arnia-motore' },
    ])
    expect(misura(daWindows(conTitolo))).toMatchObject({ pidPrincipale: 10, pidMotore: 13, motore: 100 })
    expect(daWindows(JSON.stringify({ ProcessId: 1, ParentProcessId: 0, WorkingSetSize: 1, CommandLine: null }))).toHaveLength(1)
  })
})

describe('il verdetto', () => {
  /** Una settimana perfetta: ogni ora un'esecuzione, ogni file la sua, memoria piatta. */
  function settimana(): Dati {
    const fine = INIZIO + 7 * GIORNO
    const esecuzioni: Esecuzione[] = []
    for (const due of occorrenze({ repeat: 'hours', every: 1, anchor: INIZIO }, INIZIO, fine, ROMA)) esecuzioni.push(alle(due))
    const depositi = []
    for (let k = 1; k < 7 * 24; k += 2) {
      const at = INIZIO + k * ORA + 7 * MINUTO
      depositi.push({ at, relativo: `nota-${k}.txt`, evento: 'nuovo' as const, tipo: 'piccolo', byte: 10 })
      esecuzioni.push(perFile(`nota-${k}.txt`, 'nuovo', at))
    }
    const memoria: Campione[] = []
    for (let h = 0; h <= 7 * 24; h++) memoria.push({ at: INIZIO + h * ORA, motore: 70, principale: 150, totale: 400, pidMotore: 2, pidPrincipale: 1, archivio: 1e6 + h * 1000 })
    return dati({ ora: fine + MINUTO, esecuzioni, depositi, memoria, eventi: [{ tipo: 'sospensione', da: INIZIO + 14 * ORA, a: INIZIO + 14 * ORA + 30 * MINUTO }] })
  }

  it('una settimana senza problemi supera il criterio, e il rapporto lo dice in cima', () => {
    const an = analizza(settimana())
    expect(an.problemi).toEqual([])
    expect(an.verdetto).toBe('superato')
    const testo = inTesto(componi(an))
    expect(testo.split('\n')[2]).toMatch(/^Criterio di uscita superato per la parte automatica\./)
    expect(testo).toContain('Sospensioni viste: 1.')
  })

  it('un file perso non supera il criterio; prima della fine la prova è in corso', () => {
    const d = settimana()
    d.esecuzioni = d.esecuzioni.filter((r) => r.trigger?.fields?.nome !== 'nota-3.txt')
    const an = analizza(d)
    expect(an.verdetto).toBe('non-superato')
    expect(an.problemi).toEqual(['File depositati senza esecuzione: 1.'])
    expect(analizza({ ...d, ora: INIZIO + 3 * GIORNO }).verdetto).toBe('in-corso')
    expect(componi(analizza({ ...d, ora: INIZIO + 3 * GIORNO })).verdetto).toBe('Prova in corso, giorno 4 di 7. Problemi finora: 1. Sono elencati qui sotto, nella prima sezione.')
  })

  it('un’automazione in errore, un’approvazione scaduta e un effetto sconosciuto sono problemi', () => {
    const d = settimana()
    d.automazioni = [orario({ state: 'error', state_detail: 'trigger-failed' }), cartella()]
    const r = d.esecuzioni[5].id
    d.domande = [{ run_id: r, automation_id: 'orario', kind: 'confirm', status: 'expired', created_at: INIZIO, answered_at: null }]
    d.effetti = [
      { run_id: r, site: 'a', tool: 'write_file', args_hash: 'h', status: 'done' },
      { run_id: r, site: 'b', tool: 'write_file', args_hash: 'h', status: 'done' },
      { run_id: r, site: 'c', tool: 'write_file', args_hash: 'k', status: 'unknown' },
    ]
    const an = analizza(d)
    expect(an.problemi).toEqual([
      'Azioni ripetute nella stessa esecuzione: 1.',
      "Azioni dall'esito sconosciuto o rimaste a metà: 1.",
      'Approvazioni scadute senza risposta: 1.',
      'L\'automazione "Prova settimana, orario" è in errore (trigger-failed): serve un intervento.',
    ])
  })

  it('la pagina HTML ha la lingua, i titoli e il testo protetto', () => {
    const r = componi(analizza(dati({ archivioMancante: 'il file <a> non c’è' })))
    const html = inHtml(r)
    expect(html).toContain('<html lang="it">')
    expect(html).toMatch(/<h1>Prova di una settimana\. Rapporto: /)
    expect(html).toContain('<h2 id="s-problemi">Problemi</h2>')
    expect(html).toContain('il file &lt;a&gt; non c’è')
    expect(html).not.toContain('<a>')
  })
})

describe('le righe di sistema del motore (voce 15)', () => {
  it('accoppia sospensioni e risvegli; un avvio in mezzo lascia la sospensione senza risveglio', () => {
    const m = sistemaMotore([
      { at: INIZIO, evento: 'start', dettaglio: null },
      { at: INIZIO + ORA, evento: 'suspend', dettaglio: null },
      { at: INIZIO + 2 * ORA, evento: 'resume', dettaglio: null },
      { at: INIZIO + 3 * ORA, evento: 'timezone', dettaglio: 'Asia/Tokyo' },
      { at: INIZIO + 4 * ORA, evento: 'suspend', dettaglio: null },
      { at: INIZIO + 5 * ORA, evento: 'stop', dettaglio: 'quit' },
      { at: INIZIO + 6 * ORA, evento: 'start', dettaglio: null },
    ])
    expect(m.sospensioni).toEqual([
      { da: INIZIO + ORA, a: INIZIO + 2 * ORA },
      { da: INIZIO + 4 * ORA, a: null },
    ])
    expect(m.fusi).toEqual([{ at: INIZIO + 3 * ORA, zona: 'Asia/Tokyo' }])
    expect(m.avvii).toBe(2)
    expect(m.chiusure).toEqual([{ at: INIZIO + 5 * ORA, motivo: 'quit' }])
  })

  it('nel rapporto: le righe del motore, e la sospensione dubbia dello strumento confermata dal motore', () => {
    const dubbia = { tipo: 'sospensione' as const, da: INIZIO + ORA + MINUTO, a: INIZIO + 2 * ORA - MINUTO, nota: 'oppure orologio spostato avanti' }
    const sola = { tipo: 'sospensione' as const, da: INIZIO + 3 * ORA, a: INIZIO + 3 * ORA + 10 * MINUTO, nota: 'oppure orologio spostato avanti' }
    const sistema = [
      { at: INIZIO + ORA, evento: 'suspend', dettaglio: null },
      { at: INIZIO + 2 * ORA, evento: 'resume', dettaglio: null },
    ]
    const testo = inTesto(componi(analizza(dati({ ora: INIZIO + 4 * ORA, eventi: [dubbia, sola], sistema }))))
    expect(testo).toMatch(/Sospensione dalle .*Confermata dal motore\./)
    expect(testo).toMatch(/Forse: oppure orologio spostato avanti\./)
    expect(testo).toContain('Dal registro del motore nell’archivio'.replace('’', "'"))
    expect(testo).toMatch(/Il motore: sospensione dalle .* per 1 or/)
    // Senza le righe (un archivio vecchio) la sezione resta com'era.
    expect(inTesto(componi(analizza(dati({ ora: INIZIO + 4 * ORA, eventi: [dubbia] }))))).not.toContain('Dal registro del motore')
  })
})

describe('un archivio di esempio, con lo schema vero del motore', () => {
  function archivio(): { file: string; db: DatabaseSync } {
    const file = join(mkdtempSync(join(tmpdir(), 'arnia-prova-settimana-')), 'archivio.db')
    const db = new DatabaseSync(file)
    db.exec('PRAGMA journal_mode = WAL')
    for (const m of MIGRATIONS) m(db)
    db.prepare("INSERT INTO snapshots (hash, project_id, name, json, created_at) VALUES ('s', 'p', 'Prova', '{}', 0)").run()
    const auto = db.prepare('INSERT INTO automations (id, name, project_id, snapshot_hash, trigger_kind, trigger_json, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)')
    auto.run('orario', 'Prova settimana, orario', 'p', 's', 'schedule', JSON.stringify(orario().trigger), INIZIO - MINUTO, INIZIO)
    auto.run('cartella', 'Prova settimana, cartella', 'p', 's', 'file', JSON.stringify(cartella().trigger), INIZIO - MINUTO, INIZIO)
    const r = db.prepare("INSERT INTO runs (id, kind, automation_id, snapshot_hash, trigger_json, dedup_key, status, queued_at) VALUES (?, 'automation', ?, 's', ?, ?, ?, ?)")
    for (let k = 0; k <= 3; k++) r.run(`o${k}`, 'orario', JSON.stringify({ fields: { recuperata: 'no' }, untrusted: false }), `schedule:${INIZIO + k * ORA}`, 'done', INIZIO + k * ORA + 1000)
    r.run('f1', 'cartella', JSON.stringify({ fields: { percorso: `${CARTELLA}/nota-1.txt`, nome: 'nota-1.txt', evento: 'nuovo', recuperata: 'no' }, untrusted: true }), 'file:nota-1.txt|1', 'done', INIZIO + 20 * MINUTO)
    db.prepare("INSERT INTO runs (id, kind, status, queued_at) VALUES ('m1', 'manual', 'done', ?)").run(INIZIO)
    db.prepare("INSERT INTO effects (run_id, site, tool, side_effect, args_hash, status) VALUES ('o1', 'agente#1', 'write_file', 1, 'h', 'done')").run()
    db.prepare("INSERT INTO pending (id, run_id, automation_id, site, kind, question_json, status, created_at) VALUES ('q1', 'o2', 'orario', 'agente#1', 'confirm', '{}', 'answered', ?)").run(INIZIO)
    const riga = db.prepare('INSERT INTO system_events (at, event, detail) VALUES (?, ?, ?)')
    riga.run(INIZIO - 2 * GIORNO, 'start', null) // prima del periodo: non si legge
    riga.run(INIZIO + ORA, 'suspend', null)
    riga.run(INIZIO + 2 * ORA, 'resume', null)
    return { file, db }
  }

  it('legge in sola lettura mentre il motore tiene aperto l’archivio, e non lo cambia', async () => {
    const { file, db } = archivio()
    const prima = readFileSync(file)
    const letto = await leggiArchivio(file, INIZIO - GIORNO)
    expect(letto.automazioni.map((a) => a.id).sort()).toEqual(['cartella', 'orario'])
    expect(letto.automazioni.find((a) => a.id === 'orario')!.trigger).toEqual(orario().trigger)
    expect(letto.esecuzioni).toHaveLength(5) // solo le automazioni, non l'esecuzione a mano
    expect(letto.esecuzioni[0].trigger).toEqual({ fields: { recuperata: 'no' }, untrusted: false })
    expect(letto.effetti).toEqual([{ run_id: 'o1', site: 'agente#1', tool: 'write_file', args_hash: 'h', status: 'done' }])
    expect(letto.domande).toEqual([{ run_id: 'o2', automation_id: 'orario', kind: 'confirm', status: 'answered', created_at: INIZIO, answered_at: null }])
    expect(letto.sistema).toEqual([
      { at: INIZIO + ORA, evento: 'suspend', dettaglio: null },
      { at: INIZIO + 2 * ORA, evento: 'resume', dettaglio: null },
    ])
    // Il motore scrive ancora mentre lo strumento legge.
    db.prepare("INSERT INTO runs (id, kind, automation_id, status, queued_at, dedup_key) VALUES ('o4', 'automation', 'orario', 'done', ?, ?)").run(INIZIO + 4 * ORA + 500, `schedule:${INIZIO + 4 * ORA}`)
    expect((await leggiArchivio(file, INIZIO)).esecuzioni).toHaveLength(6)
    expect(readFileSync(file).equals(prima)).toBe(true)
    db.close()

    const an = analizza({ ...dati({ ora: INIZIO + 4 * ORA + 10 * MINUTO }), ...(await leggiArchivio(file, INIZIO)), depositi: [{ at: INIZIO + 20 * MINUTO, relativo: 'nota-1.txt', evento: 'nuovo', tipo: 'piccolo', byte: 1 }] })
    expect(an.orario.puntuali).toBe(5)
    expect(an.cartella.avvenuti).toBe(1)
    expect(an.domande.risposte).toBe(1)
    expect(an.problemi).toEqual([])
  })

  it('legge anche ad Arnia chiusa, senza i file -wal e -shm, e dice quando il file non c’è', async () => {
    const { file, db } = archivio()
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    db.close()
    expect((await leggiArchivio(file, 0)).esecuzioni).toHaveLength(5)
    expect(readdirSync(join(file, '..')).filter((f) => f.startsWith('archivio.db'))).not.toContain('archivio.db-journal')
    await expect(leggiArchivio(join(file, '..', 'altro.db'), 0)).rejects.toThrow(/non c'è/)
  })

  it('un archivio della versione 1 non ha le righe di sistema: nessuna', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'arnia-prova-settimana-')), 'archivio.db')
    const db = new DatabaseSync(file)
    MIGRATIONS[0](db)
    db.close()
    expect((await leggiArchivio(file, 0)).sistema).toEqual([])
  })
})

describe('i depositi nella cartella', () => {
  it('sceglie il tipo dai pesi, senza sottocartella se non è osservata', () => {
    expect(scegliTipo(0, true)).toBe('piccolo')
    expect(scegliTipo(0.999, true)).toBe('sottocartella')
    expect(scegliTipo(0.999, false)).toBe('temporaneo')
  })

  it('scrive i file, rinomina gli scaricati, cambia e copia, e annota tutto', async () => {
    const cartellaVera = mkdtempSync(join(tmpdir(), 'arnia-depositi-'))
    const registro = join(cartellaVera, '..', `${Date.now()}-depositi.jsonl`)
    const d = { cartella: cartellaVera, registro, numero: () => leggiDepositi(registro).length + 1, testi: () => testiDepositati(leggiDepositi(registro), cartellaVera) }
    await deposita(d, 'piccolo')
    await deposita(d, 'scaricato')
    await deposita(d, 'cambiato')
    await deposita(d, 'duplicato')
    await deposita(d, 'sottocartella')
    const fatti = leggiDepositi(registro)
    expect(fatti.map((x) => [x.relativo, x.evento])).toEqual([
      ['nota-1.txt', 'nuovo'],
      ['scaricato-2.pdf', 'nuovo'],
      ['nota-1.txt', 'cambiato'],
      ['copia-4.txt', 'nuovo'],
      ['sotto/nota-5.txt', 'nuovo'],
    ])
    expect(readdirSync(cartellaVera).sort()).toEqual(['copia-4.txt', 'nota-1.txt', 'scaricato-2.pdf', 'sotto'])
    expect(readFileSync(join(cartellaVera, 'nota-1.txt'), 'utf8')).toMatch(/Riga aggiunta dal deposito 3\.\n$/)
    expect(statSync(join(cartellaVera, 'scaricato-2.pdf')).size).toBe(fatti[1].byte)
    // Una riga scritta a metà da uno spegnimento non rompe la lettura.
    writeFileSync(registro, `${readFileSync(registro, 'utf8')}{"at":1,"rel`)
    expect(leggiDepositi(registro)).toHaveLength(5)
  }, 20_000)
})

describe('il modello finto', () => {
  const portaLibera = () =>
    new Promise<number>((resolve) => {
      const s = createServer()
      s.listen(0, '127.0.0.1', () => {
        const { port } = s.address() as { port: number }
        s.close(() => resolve(port))
      })
    })

  it('risponde come un servizio compatibile OpenAI, anche in streaming, e si spegne con il file', async () => {
    expect(risposta([{ role: 'system', content: 'x' }, { role: 'user', content: '  Ciao\n mondo ' }])).toBe('Ricevuto: Ciao mondo')
    const spento = join(mkdtempSync(join(tmpdir(), 'arnia-finto-')), 'modello-spento')
    const porta = await portaLibera()
    const finto = await avviaFintoModello(spento, porta)
    expect(finto).not.toBeNull()
    try {
      expect(await avviaFintoModello(spento, porta)).toBeNull() // porta occupata
      const modelli = (await (await fetch(`http://127.0.0.1:${porta}/v1/models`)).json()) as { data: { id: string }[] }
      expect(modelli.data[0].id).toBe('prova-settimana')
      const r = await fetch(`http://127.0.0.1:${porta}/v1/chat/completions`, {
        method: 'POST',
        body: JSON.stringify({ stream: true, messages: [{ role: 'user', content: 'nota-1.txt' }] }),
      })
      const testo = await r.text()
      const pezzi = testo
        .split('\n\n')
        .filter((x) => x.startsWith('data: {'))
        .map((x) => (JSON.parse(x.slice(6)) as { choices: { delta?: { content?: string } }[] }).choices[0]?.delta?.content ?? '')
      expect(pezzi.join('')).toBe('Ricevuto: nota-1.txt')
      expect(testo.trim().endsWith('data: [DONE]')).toBe(true)
      writeFileSync(spento, '1')
      expect((await fetch(`http://127.0.0.1:${porta}/v1/models`)).status).toBe(503)
    } finally {
      await finto!.chiudi()
    }
    expect(existsSync(spento)).toBe(true)
  })
})
