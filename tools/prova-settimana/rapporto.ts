// Il rapporto della prova di una settimana (docs/tappa-3.md, 9.5): funzioni pure, senza file né orologio.
// Riceve ciò che è stato letto dall'archivio e dai registri dello strumento, confronta la regola dell'orario
// con la cronologia e l'elenco dei file depositati con le esecuzioni, e scrive un rapporto da leggere con lo
// screen reader: frasi intere, una cosa per riga, il verdetto in cima.
//
// Questo file non importa altri file dello strumento: lo importano le prove (tests/prova-settimana.test.ts) e il
// controllo dei tipi del progetto lo legge. Gli altri file lo importano con l'estensione .ts, come vuole Node 24.
import { createHash } from 'node:crypto'

export const MINUTO = 60_000
export const ORA = 60 * MINUTO
export const GIORNO = 24 * ORA

/** Un'occorrenza dell'orario o un file depositato più recenti di così non si giudicano ancora. */
export const ATTESA_ORARIO = 5 * MINUTO
export const ATTESA_FILE = 15 * MINUTO
/** Un'esecuzione in fila, in corso o in attesa da più di così è bloccata. */
export const BLOCCATA_DOPO = 6 * ORA
/** La durata della prova. */
export const DURATA = 7 * GIORNO
/** Crescita massima della memoria dopo il primo giorno. */
export const CRESCITA_MASSIMA = 0.2

// --- I dati letti --------------------------------------------------------------------------------------------

export interface Automazione {
  id: string
  name: string
  trigger_kind: string
  trigger: unknown
  missed: string
  enabled: number
  state: string
  state_detail: string | null
  created_at: number
}

export interface Esecuzione {
  id: string
  automation_id: string | null
  dedup_key: string | null
  status: string
  detail: string | null
  queued_at: number
  started_at: number | null
  ended_at: number | null
  recoveries: number
  /**
   * `trigger_json` letto: `{ fields, untrusted }`, e per le righe saltate anche `due`, `count`, `text`. Dalle
   * rifiniture del motore, per l'orario anche `due` (l'istante previsto) e `rule` (SHA-256 della regola com'era).
   */
  trigger: { fields?: Record<string, string>; due?: number; count?: number; text?: string; rule?: string } | null
}

export interface Effetto {
  run_id: string
  site: string
  tool: string
  args_hash: string | null
  status: string
}

export interface Domanda {
  run_id: string
  automation_id: string | null
  kind: string
  status: string
  created_at: number
  answered_at: number | null
}

/** Una riga di `depositi.jsonl`: che cosa ha fatto lo strumento nella cartella. */
export interface Deposito {
  at: number
  /** Il percorso relativo alla cartella osservata, con `/`. */
  relativo: string
  /** "ignorato": un file temporaneo o nascosto, che non deve far partire niente. */
  evento: 'nuovo' | 'cambiato' | 'ignorato'
  tipo: string
  byte: number
}

/** Una riga di `eventi.jsonl`. */
export interface EventoSistema {
  tipo: 'avvio' | 'arresto' | 'sospensione' | 'orologio' | 'fermo'
  da: number
  a: number
  nota?: string
}

/** Una riga di `system_events` dell'archivio (voce 15 delle rifiniture del motore). */
export interface RigaSistema {
  at: number
  /** suspend, resume, timezone, start, stop. */
  evento: string
  dettaglio: string | null
}

/** Ciò che il motore ha scritto nell'archivio sulle sospensioni, i risvegli, i fusi e i suoi avvii. */
export interface SistemaMotore {
  /** Ogni sospensione con il suo risveglio; `a` null se il risveglio non è registrato (Arnia chiusa nel frattempo). */
  sospensioni: { da: number; a: number | null }[]
  fusi: { at: number; zona: string }[]
  avvii: number
  chiusure: { at: number; motivo: string }[]
}

/** Accoppia ogni `suspend` al `resume` che lo segue; un avvio o una chiusura in mezzo lascia la sospensione senza risveglio. */
export function sistemaMotore(righe: readonly RigaSistema[]): SistemaMotore {
  const fuori: SistemaMotore = { sospensioni: [], fusi: [], avvii: 0, chiusure: [] }
  let aperta: { da: number; a: number | null } | null = null
  for (const r of [...righe].sort((x, y) => x.at - y.at)) {
    if (r.evento === 'suspend') {
      aperta = { da: r.at, a: null }
      fuori.sospensioni.push(aperta)
    } else if (r.evento === 'resume') {
      if (aperta) aperta.a = r.at
      aperta = null
    } else {
      aperta = null
      if (r.evento === 'timezone') fuori.fusi.push({ at: r.at, zona: r.dettaglio ?? '' })
      else if (r.evento === 'start') fuori.avvii++
      else if (r.evento === 'stop') fuori.chiusure.push({ at: r.at, motivo: r.dettaglio ?? '' })
    }
  }
  return fuori
}

/** Vero se il motore ha registrato una sospensione che si sovrappone a quella vista dallo strumento. */
export function confermataDalMotore(e: EventoSistema, motore: SistemaMotore): boolean {
  return motore.sospensioni.some((s) => s.da <= e.a && (s.a ?? Number.POSITIVE_INFINITY) >= e.da)
}

/** Un campione di `memoria.jsonl`, in MB. `null` se il processo non c'era. */
export interface Campione {
  at: number
  principale: number | null
  motore: number | null
  totale: number | null
  pidPrincipale: number | null
  pidMotore: number | null
  /** Byte di archivio.db più il WAL. */
  archivio: number | null
}

export interface Dati {
  ora: number
  inizio: number
  fuso: string
  /** I nomi scelti da `prepara`, per trovare le due automazioni. */
  nomi: { orario: string; cartella: string }
  /** La cartella osservata, assoluta. */
  cartella: string
  automazioni: Automazione[]
  esecuzioni: Esecuzione[]
  effetti: Effetto[]
  domande: Domanda[]
  depositi: Deposito[]
  eventi: EventoSistema[]
  /** Le righe di sistema dell'archivio: mancano con un archivio più vecchio della versione 2. */
  sistema?: RigaSistema[]
  memoria: Campione[]
  /** Vero se l'archivio non si è potuto leggere: il rapporto lo dice in cima. */
  archivioMancante?: string
}

// --- Ore locali senza librerie --------------------------------------------------------------------------------

interface Muro {
  y: number
  mo: number
  d: number
  h: number
  mi: number
}

const formatiMuro = new Map<string, Intl.DateTimeFormat>()

/** L'ora sull'orologio nel fuso dato. */
export function muroDi(t: number, fuso: string): Muro {
  let f = formatiMuro.get(fuso)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: fuso, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
    formatiMuro.set(fuso, f)
  }
  const p: Record<string, number> = {}
  for (const part of f.formatToParts(t)) if (part.type !== 'literal') p[part.type] = Number(part.value)
  return { y: p.year, mo: p.month, d: p.day, h: p.hour, mi: p.minute }
}

const chiave = (m: Muro) => (((m.y * 100 + m.mo) * 100 + m.d) * 100 + m.h) * 100 + m.mi

/** Lo scarto del fuso in quell'istante, in millisecondi (positivo a est di Greenwich). */
function scarto(t: number, fuso: string): number {
  const m = muroDi(t, fuso)
  return Date.UTC(m.y, m.mo - 1, m.d, m.h, m.mi) - Math.floor(t / MINUTO) * MINUTO
}

/**
 * L'istante di un'ora locale. Un'ora che esiste due volte (autunno) vale la prima volta; un'ora che non esiste
 * (primavera) vale il primo istante valido dopo, come fa il motore (docs/tappa-3.md, 5.1).
 */
export function istanteDi(m: Muro, fuso: string): number {
  const ipotesi = Date.UTC(m.y, m.mo - 1, m.d, m.h, m.mi)
  const scarti = new Set([scarto(ipotesi - GIORNO, fuso), scarto(ipotesi, fuso), scarto(ipotesi + GIORNO, fuso)])
  const voluto = chiave(m)
  const giusti = [...scarti].map((s) => ipotesi - s).filter((t) => chiave(muroDi(t, fuso)) === voluto)
  if (giusti.length > 0) return Math.min(...giusti)
  // Un'ora che non c'è: il primo minuto dopo, tra le due ipotesi (in quel tratto l'orologio cresce sempre).
  const estremi = [...scarti].map((s) => ipotesi - s)
  let basso = Math.min(...estremi)
  let alto = Math.max(...estremi)
  while (alto - basso > MINUTO) {
    const mezzo = basso + Math.floor((alto - basso) / 2 / MINUTO) * MINUTO
    if (chiave(muroDi(mezzo, fuso)) >= voluto) alto = mezzo
    else basso = mezzo
  }
  return alto
}

function giorniDelMese(y: number, mo: number): number {
  return new Date(Date.UTC(y, mo, 0)).getUTCDate()
}

function oraDi(testo: string): { h: number; mi: number } {
  const [h, mi] = testo.split(':').map(Number)
  return { h, mi }
}

/** La regola salvata dal pacchetto O (`automations.trigger_json`). */
export type Regola =
  | { repeat: 'daily' | 'weekdays'; times: string[] }
  | { repeat: 'days'; days: number[]; times: string[] }
  | { repeat: 'monthly'; day: number | 'last'; time: string }
  | { repeat: 'hours' | 'minutes'; every: number; anchor: number }

export function regolaValida(r: unknown): r is Regola {
  if (!r || typeof r !== 'object') return false
  const x = r as Record<string, unknown>
  switch (x.repeat) {
    case 'daily':
    case 'weekdays':
      return Array.isArray(x.times) && x.times.length > 0
    case 'days':
      return Array.isArray(x.times) && x.times.length > 0 && Array.isArray(x.days)
    case 'monthly':
      return typeof x.time === 'string' && (x.day === 'last' || typeof x.day === 'number')
    case 'hours':
    case 'minutes':
      return typeof x.every === 'number' && x.every > 0 && typeof x.anchor === 'number'
    default:
      return false
  }
}

/**
 * Tutte le occorrenze della regola in [da, a], calcolate qui in modo indipendente dal motore:
 * è il confronto automatico tra la regola e la cronologia che chiede la sezione 9.5.
 */
export function occorrenze(regola: Regola, da: number, a: number, fuso: string): number[] {
  if (a < da) return []
  if (regola.repeat === 'hours' || regola.repeat === 'minutes') {
    const passo = regola.every * (regola.repeat === 'hours' ? ORA : MINUTO)
    const primo = regola.anchor >= da ? regola.anchor : regola.anchor + Math.ceil((da - regola.anchor) / passo) * passo
    const fuori: number[] = []
    for (let t = primo; t <= a; t += passo) fuori.push(t)
    return fuori
  }
  const fuori = new Set<number>()
  const inizio = muroDi(da - GIORNO, fuso)
  const fine = da + (a - da) + 2 * GIORNO
  if (regola.repeat === 'monthly') {
    for (let k = 0; ; k++) {
      const y = inizio.y + Math.floor((inizio.mo - 1 + k) / 12)
      const mo = ((inizio.mo - 1 + k) % 12) + 1
      const ultimo = giorniDelMese(y, mo)
      const d = regola.day === 'last' ? ultimo : Math.min(regola.day, ultimo)
      const t = istanteDi({ y, mo, d, ...oraDi(regola.time) }, fuso)
      if (t >= da && t <= a) fuori.add(t)
      if (Date.UTC(y, mo - 1, 1) > fine) break
    }
  } else {
    const r = regola as Extract<Regola, { times: string[] }>
    const giorni = r.repeat === 'daily' ? null : r.repeat === 'weekdays' ? [1, 2, 3, 4, 5] : 'days' in r ? r.days : null
    for (let g = Date.UTC(inizio.y, inizio.mo - 1, inizio.d); g <= fine; g += GIORNO) {
      const giorno = new Date(g)
      if (giorni && !giorni.includes(giorno.getUTCDay())) continue
      for (const t of r.times) {
        const istante = istanteDi({ y: giorno.getUTCFullYear(), mo: giorno.getUTCMonth() + 1, d: giorno.getUTCDate(), ...oraDi(t) }, fuso)
        if (istante >= da && istante <= a) fuori.add(istante)
      }
    }
  }
  return [...fuori].sort((x, y) => x - y)
}

// --- L'analisi ------------------------------------------------------------------------------------------------

const SI = new Set(['sì', 'si', 'yes'])
const FINITE_BENE = new Set(['done'])
const IN_SOSPESO = new Set(['queued', 'running', 'waiting', 'interrupted'])

export interface Esiti {
  riuscite: number
  errori: { quando: number; motivo: string }[]
  rifiutate: { quando: number; motivo: string }[]
  fermate: number
  bloccate: { quando: number; stato: string }[]
  riprese: number
}

function esitiDi(esecuzioni: Esecuzione[], ora: number): Esiti {
  const e: Esiti = { riuscite: 0, errori: [], rifiutate: [], fermate: 0, bloccate: [], riprese: 0 }
  for (const r of esecuzioni) {
    if (r.recoveries > 0) e.riprese++
    if (FINITE_BENE.has(r.status)) e.riuscite++
    else if (r.status === 'error') e.errori.push({ quando: r.queued_at, motivo: r.detail ?? 'senza motivo' })
    else if (r.status === 'refused') e.rifiutate.push({ quando: r.queued_at, motivo: r.detail ?? 'senza motivo' })
    else if (r.status === 'stopped') e.fermate++
    else if (IN_SOSPESO.has(r.status) && ora - r.queued_at > BLOCCATA_DOPO) e.bloccate.push({ quando: r.queued_at, stato: r.status })
  }
  return e
}

export interface AnalisiOrario {
  automazione: Automazione | null
  regola: Regola | null
  attese: number
  puntuali: number
  inRitardo: { previsto: number; partita: number }[]
  recuperate: number[]
  saltate: number[]
  perse: number[]
  doppioni: { previsto: number; volte: number }[]
  fuoriRegola: number[]
  /** Partite con un'altra regola (cambiata durante la prova, `rule` diversa): non si giudicano con quella di adesso. */
  altraRegola: number[]
  /** Occorrenze troppo recenti per giudicarle. */
  inAttesa: number
  esiti: Esiti
}

/** Il ritardo oltre cui un'esecuzione non è più "puntuale" (il motore considera persa un'occorrenza dopo 2 minuti). */
const PUNTUALE = 2 * MINUTO

export function analizzaOrario(dati: Dati, a: Automazione | null): AnalisiOrario {
  const vuota: AnalisiOrario = {
    automazione: a,
    regola: null,
    attese: 0,
    puntuali: 0,
    inRitardo: [],
    recuperate: [],
    saltate: [],
    perse: [],
    doppioni: [],
    fuoriRegola: [],
    altraRegola: [],
    inAttesa: 0,
    esiti: esitiDi([], dati.ora),
  }
  if (!a || !regolaValida(a.trigger)) return vuota
  const regola = a.trigger
  const da = Math.max(dati.inizio, a.created_at)
  const limite = dati.ora - ATTESA_ORARIO
  const previste = occorrenze(regola, da, limite, dati.fuso)
  const recenti = occorrenze(regola, limite + 1, dati.ora, dati.fuso).length
  const sue = dati.esecuzioni.filter((r) => r.automation_id === a.id && r.queued_at >= da)

  const perPrevisto = new Map<number, Esecuzione[]>()
  const saltate = new Set<number>()
  const fuoriRegola: number[] = []
  const altraRegola: number[] = []
  const insieme = new Set(previste)
  // L'impronta della regola di adesso, come la calcola il motore su `automations.trigger_json`.
  const impronta = createHash('sha256').update(JSON.stringify(regola)).digest('hex')
  for (const r of sue) {
    const k = r.dedup_key ?? ''
    if (k.startsWith('schedule:')) {
      const previsto = typeof r.trigger?.due === 'number' ? r.trigger.due : Number(k.slice('schedule:'.length))
      if (typeof r.trigger?.rule === 'string' && r.trigger.rule !== impronta) {
        if (previsto <= limite) altraRegola.push(previsto)
        continue
      }
      if (!insieme.has(previsto)) {
        if (previsto <= limite) fuoriRegola.push(previsto)
        continue
      }
      perPrevisto.set(previsto, [...(perPrevisto.get(previsto) ?? []), r])
    } else if (k.startsWith('skipped:') && r.status === 'skipped') {
      // Una riga "Saltata": dalla prima occorrenza persa, per `count` occorrenze.
      const primo = Number(r.trigger?.due ?? k.slice('skipped:'.length))
      const quante = Math.max(1, Number(r.trigger?.count ?? 1))
      const i = previste.indexOf(primo)
      if (i >= 0) for (const t of previste.slice(i, i + quante)) saltate.add(t)
    }
  }

  const fuori: AnalisiOrario = { ...vuota, regola, attese: previste.length, inAttesa: recenti, fuoriRegola, altraRegola, esiti: esitiDi(sue, dati.ora) }
  let senza: number[] = []
  for (const t of previste) {
    const sueQui = perPrevisto.get(t)
    if (!sueQui) {
      if (saltate.has(t)) fuori.saltate.push(t)
      else senza.push(t)
      continue
    }
    if (sueQui.length > 1) fuori.doppioni.push({ previsto: t, volte: sueQui.length })
    const prima = sueQui.reduce((x, y) => (y.queued_at < x.queued_at ? y : x))
    const recuperata = SI.has(prima.trigger?.fields?.recuperata ?? '')
    if (recuperata) {
      // Un recupero copre tutte le occorrenze perse prima di lui (il motore ne fa partire una sola).
      fuori.recuperate.push(...senza, t)
      senza = []
    } else {
      fuori.perse.push(...senza)
      senza = []
      if (prima.queued_at - t <= PUNTUALE) fuori.puntuali++
      else fuori.inRitardo.push({ previsto: t, partita: prima.queued_at })
    }
  }
  // Le ultime occorrenze senza esecuzione: perse, a meno che un recupero non sia ancora possibile (Arnia spenta).
  fuori.perse.push(...senza)
  return fuori
}

export interface AnalisiCartella {
  automazione: Automazione | null
  quando: 'new' | 'new-or-changed' | null
  attesi: number
  avvenuti: number
  recuperati: number
  perse: { relativo: string; evento: string; at: number }[]
  doppioni: { relativo: string; evento: string; volte: number }[]
  inattese: { nome: string; at: number }[]
  saltati: number
  inAttesa: number
  esiti: Esiti
}

const normale = (p: string) => p.replace(/\\/g, '/')
const eventoDi = (e: string | undefined) => (e === 'cambiato' || e === 'changed' ? 'cambiato' : e === 'nuovo' || e === 'new' ? 'nuovo' : (e ?? ''))

export function analizzaCartella(dati: Dati, a: Automazione | null): AnalisiCartella {
  const fuori: AnalisiCartella = {
    automazione: a,
    quando: null,
    attesi: 0,
    avvenuti: 0,
    recuperati: 0,
    perse: [],
    doppioni: [],
    inattese: [],
    saltati: 0,
    inAttesa: 0,
    esiti: esitiDi([], dati.ora),
  }
  if (!a) return fuori
  const config = (a.trigger ?? {}) as { when?: string }
  const quando = config.when === 'new-or-changed' ? 'new-or-changed' : 'new'
  fuori.quando = quando
  const da = Math.max(dati.inizio, a.created_at)
  const limite = dati.ora - ATTESA_FILE
  const sue = dati.esecuzioni.filter((r) => r.automation_id === a.id && r.queued_at >= da)
  fuori.esiti = esitiDi(sue, dati.ora)

  // Le esecuzioni nate da un file (anche se poi rifiutate per un limite): hanno il percorso tra i campi.
  const partite = sue.filter((r) => !!r.trigger?.fields?.percorso)
  // Le righe "Saltati N file arrivati mentre Arnia era spenta" (regola "Salta").
  for (const r of sue) if (r.status === 'skipped' && r.trigger?.count) fuori.saltati += Number(r.trigger.count)
  const usate = new Set<string>()

  // Quante esecuzioni ci si aspetta per ogni (file, evento): "cambiato" solo se l'automazione parte anche sui cambi.
  const attese = new Map<string, { relativo: string; evento: string; volte: number; at: number }>()
  for (const d of dati.depositi) {
    if (d.at < da || d.evento === 'ignorato') continue
    if (d.at > limite) {
      fuori.inAttesa++
      continue
    }
    if (d.evento === 'cambiato' && quando === 'new') continue
    const k = `${d.relativo}\u0000${d.evento}`
    const prima = attese.get(k)
    attese.set(k, { relativo: d.relativo, evento: d.evento, volte: (prima?.volte ?? 0) + 1, at: prima?.at ?? d.at })
  }
  for (const x of attese.values()) {
    fuori.attesi += x.volte
    const trovate = partite.filter((r) => {
      if (!r.trigger?.fields) return false
      const percorso = normale(r.trigger.fields.percorso ?? '')
      return (percorso === x.relativo || percorso.endsWith(`/${x.relativo}`)) && eventoDi(r.trigger.fields.evento) === x.evento
    })
    for (const r of trovate) usate.add(r.id)
    fuori.avvenuti += Math.min(trovate.length, x.volte)
    fuori.recuperati += trovate.filter((r) => SI.has(r.trigger?.fields?.recuperata ?? '')).length
    if (trovate.length > x.volte) fuori.doppioni.push({ relativo: x.relativo, evento: x.evento, volte: trovate.length })
    for (let i = trovate.length; i < x.volte; i++) fuori.perse.push({ relativo: x.relativo, evento: x.evento, at: x.at })
  }
  // Esecuzioni che non corrispondono a nessun file depositato prima del limite: un file temporaneo, un evento in più.
  const depositatiTardi = new Set(dati.depositi.filter((d) => d.at > limite).map((d) => d.relativo))
  for (const r of partite) {
    if (usate.has(r.id) || !r.trigger?.fields?.percorso) continue
    const percorso = normale(r.trigger.fields.percorso)
    if ([...depositatiTardi].some((rel) => percorso === rel || percorso.endsWith(`/${rel}`))) continue
    fuori.inattese.push({ nome: r.trigger.fields.nome ?? percorso, at: r.queued_at })
  }
  return fuori
}

export interface AnalisiMemoria {
  campioni: number
  base: { principale: number | null; motore: number | null }
  ultima: { principale: number | null; motore: number | null }
  crescita: { principale: number | null; motore: number | null }
  massimo: { principale: number | null; motore: number | null }
  riavviiArnia: number
  riavviiMotore: number
  archivio: { primo: number | null; ultimo: number | null }
  /** Vero se si può giudicare: almeno un giorno di campioni dopo il primo. */
  misurabile: boolean
}

function mediana(xs: number[]): number | null {
  if (xs.length === 0) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/**
 * La memoria: la base è la mediana del secondo giorno di prova (il primo serve a scaldarsi), l'ultima è la
 * mediana delle ultime 24 ore. La crescita è la differenza in proporzione.
 */
export function analizzaMemoria(dati: Dati): AnalisiMemoria {
  const c = [...dati.memoria].sort((a, b) => a.at - b.at)
  const tra = (da: number, a: number, k: 'principale' | 'motore') =>
    c.filter((x) => x.at >= da && x.at < a && x[k] !== null).map((x) => x[k] as number)
  const fineBase = dati.inizio + 2 * GIORNO
  const misurabile = dati.ora >= fineBase + GIORNO / 2
  const base = { principale: mediana(tra(dati.inizio + GIORNO, fineBase, 'principale')), motore: mediana(tra(dati.inizio + GIORNO, fineBase, 'motore')) }
  const ultima = { principale: mediana(tra(dati.ora - GIORNO, dati.ora + 1, 'principale')), motore: mediana(tra(dati.ora - GIORNO, dati.ora + 1, 'motore')) }
  const crescita = (k: 'principale' | 'motore') => (base[k] && ultima[k] !== null ? (ultima[k] - base[k]) / base[k] : null)
  const massimo = (k: 'principale' | 'motore') => {
    const xs = c.map((x) => x[k]).filter((x): x is number => x !== null)
    return xs.length ? Math.max(...xs) : null
  }
  let riavviiArnia = 0
  let riavviiMotore = 0
  let pidA: number | null = null
  let pidM: number | null = null
  for (const x of c) {
    if (x.pidPrincipale !== null) {
      if (pidA !== null && x.pidPrincipale !== pidA) riavviiArnia++
      pidA = x.pidPrincipale
    }
    if (x.pidMotore !== null) {
      if (pidM !== null && x.pidMotore !== pidM) riavviiMotore++
      pidM = x.pidMotore
    }
  }
  const archivi = c.map((x) => x.archivio).filter((x): x is number => x !== null)
  return {
    campioni: c.length,
    base,
    ultima,
    crescita: { principale: crescita('principale'), motore: crescita('motore') },
    massimo: { principale: massimo('principale'), motore: massimo('motore') },
    riavviiArnia,
    riavviiMotore,
    archivio: { primo: archivi[0] ?? null, ultimo: archivi.at(-1) ?? null },
    misurabile: misurabile && base.motore !== null && base.principale !== null,
  }
}

export interface Analisi {
  dati: Dati
  orario: AnalisiOrario
  cartella: AnalisiCartella
  memoria: AnalisiMemoria
  effettiDoppi: { run: string; tool: string; volte: number }[]
  effettiSconosciuti: number
  domande: { risposte: number; aperte: number; scadute: number; annullate: number; piuVecchiaAperta: number | null }
  automazioniInErrore: { nome: string; motivo: string }[]
  sospensioni: EventoSistema[]
  salti: EventoSistema[]
  fermi: EventoSistema[]
  motore: SistemaMotore
  giorno: number
  problemi: string[]
  verdetto: 'superato' | 'non-superato' | 'in-corso'
}

/** Trova le due automazioni della prova: per nome, oppure l'unica del tipo giusto (per la cartella, sulla cartella giusta). */
export function trovaAutomazioni(dati: Dati): { orario: Automazione | null; cartella: Automazione | null } {
  const per = (kind: string, nome: string, filtro: (a: Automazione) => boolean = () => true) => {
    const tipo = dati.automazioni.filter((a) => a.trigger_kind === kind)
    return tipo.find((a) => a.name === nome) ?? (tipo.filter(filtro).length === 1 ? tipo.filter(filtro)[0] : null)
  }
  const stessa = (a: Automazione) => normale(String((a.trigger as { folder?: unknown } | null)?.folder ?? '')).replace(/\/$/, '') === normale(dati.cartella).replace(/\/$/, '')
  return { orario: per('schedule', dati.nomi.orario), cartella: per('file', dati.nomi.cartella, stessa) }
}

export function analizza(dati: Dati): Analisi {
  const { orario: ao, cartella: ac } = trovaAutomazioni(dati)
  const orario = analizzaOrario(dati, ao)
  const cartella = analizzaCartella(dati, ac)
  const memoria = analizzaMemoria(dati)
  // Azioni e approvazioni si controllano su tutte le automazioni della settimana: le scritture con approvazione
  // possono venire da un'automazione della persona (per esempio il template Riepilogo giornaliero).
  const runNostri = new Set(dati.esecuzioni.filter((r) => r.automation_id && r.queued_at >= dati.inizio).map((r) => r.id))

  // Un effetto doppio: la stessa azione, con gli stessi argomenti, fatta più volte nella stessa esecuzione.
  const conti = new Map<string, { run: string; tool: string; volte: number }>()
  for (const e of dati.effetti) {
    if (!runNostri.has(e.run_id) || e.status !== 'done' || !e.args_hash) continue
    const k = `${e.run_id}\u0000${e.tool}\u0000${e.args_hash}`
    const prima = conti.get(k)
    conti.set(k, { run: e.run_id, tool: e.tool, volte: (prima?.volte ?? 0) + 1 })
  }
  const effettiDoppi = [...conti.values()].filter((x) => x.volte > 1)
  const effettiSconosciuti = dati.effetti.filter((e) => runNostri.has(e.run_id) && (e.status === 'unknown' || e.status === 'intent')).length

  const domande = dati.domande.filter((d) => runNostri.has(d.run_id))
  const aperte = domande.filter((d) => d.status === 'open')
  const automazioniInErrore = [ao, ac]
    .filter((a): a is Automazione => !!a && a.state === 'error')
    .map((a) => ({ nome: a.name, motivo: a.state_detail ?? 'senza motivo' }))

  const giorno = Math.min(7, Math.floor((dati.ora - dati.inizio) / GIORNO) + 1)
  const fine = dati.ora - dati.inizio >= DURATA

  const problemi: string[] = []
  if (dati.archivioMancante) problemi.push(`L'archivio di Arnia non si legge: ${dati.archivioMancante}.`)
  if (!ao) problemi.push(`Non trovo l'automazione a orario "${dati.nomi.orario}".`)
  else if (!orario.regola) problemi.push(`L'automazione a orario "${ao.name}" ha una regola che non riconosco.`)
  if (!ac) problemi.push(`Non trovo l'automazione su cartella "${dati.nomi.cartella}".`)
  if (orario.perse.length) problemi.push(`Esecuzioni a orario perse: ${orario.perse.length}.`)
  if (orario.doppioni.length) problemi.push(`Esecuzioni a orario doppie: ${orario.doppioni.length}.`)
  if (orario.fuoriRegola.length) problemi.push(`Esecuzioni a orario fuori dalla regola: ${orario.fuoriRegola.length}.`)
  if (cartella.perse.length) problemi.push(`File depositati senza esecuzione: ${cartella.perse.length}.`)
  if (cartella.doppioni.length) problemi.push(`File con più esecuzioni del dovuto: ${cartella.doppioni.length}.`)
  if (cartella.inattese.length) problemi.push(`Esecuzioni su cartella che non corrispondono a un file depositato: ${cartella.inattese.length}.`)
  if (effettiDoppi.length) problemi.push(`Azioni ripetute nella stessa esecuzione: ${effettiDoppi.length}.`)
  if (effettiSconosciuti) problemi.push(`Azioni dall'esito sconosciuto o rimaste a metà: ${effettiSconosciuti}.`)
  const scadute = domande.filter((d) => d.status === 'expired').length
  if (scadute) problemi.push(`Approvazioni scadute senza risposta: ${scadute}.`)
  const bloccate = orario.esiti.bloccate.length + cartella.esiti.bloccate.length
  if (bloccate) problemi.push(`Esecuzioni bloccate da più di ${BLOCCATA_DOPO / ORA} ore: ${bloccate}.`)
  for (const a of automazioniInErrore) problemi.push(`L'automazione "${a.nome}" è in errore (${a.motivo}): serve un intervento.`)
  for (const k of ['principale', 'motore'] as const) {
    const c = memoria.crescita[k]
    if (memoria.misurabile && c !== null && c >= CRESCITA_MASSIMA)
      problemi.push(`La memoria ${k === 'motore' ? 'del motore' : 'del processo principale'} è cresciuta del ${percento(c)} dopo il primo giorno: il limite è il ${percento(CRESCITA_MASSIMA)}.`)
  }
  if (fine && !memoria.misurabile) problemi.push('La memoria non è stata misurata abbastanza a lungo per giudicarla.')
  if (fine && orario.attese === 0) problemi.push("Nessuna occorrenza dell'orario nella settimana.")
  if (fine && cartella.attesi === 0) problemi.push('Nessun file depositato nella settimana.')

  const verdetto = !fine ? 'in-corso' : problemi.length > 0 ? 'non-superato' : 'superato'
  return {
    dati,
    orario,
    cartella,
    memoria,
    effettiDoppi,
    effettiSconosciuti,
    domande: {
      risposte: domande.filter((d) => d.status === 'answered').length,
      aperte: aperte.length,
      scadute,
      annullate: domande.filter((d) => d.status === 'cancelled').length,
      piuVecchiaAperta: aperte.length ? Math.min(...aperte.map((d) => d.created_at)) : null,
    },
    automazioniInErrore,
    sospensioni: dati.eventi.filter((e) => e.tipo === 'sospensione'),
    salti: dati.eventi.filter((e) => e.tipo === 'orologio'),
    fermi: dati.eventi.filter((e) => e.tipo === 'fermo'),
    motore: sistemaMotore(dati.sistema ?? []),
    giorno,
    problemi,
    verdetto,
  }
}

// --- Le parole --------------------------------------------------------------------------------------------------

export function percento(x: number): string {
  return `${Math.round(x * 100)} per cento`
}

export function quando(t: number, fuso: string): string {
  return new Intl.DateTimeFormat('it-IT', { timeZone: fuso, weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }).format(t)
}

export function durata(ms: number): string {
  const minuti = Math.round(ms / MINUTO)
  if (minuti < 60) return minuti === 1 ? '1 minuto' : `${minuti} minuti`
  const ore = Math.floor(minuti / 60)
  const resto = minuti % 60
  const o = ore === 1 ? '1 ora' : `${ore} ore`
  return resto ? `${o} e ${resto === 1 ? '1 minuto' : `${resto} minuti`}` : o
}

function mb(x: number | null): string {
  return x === null ? 'non misurata' : `${Math.round(x)} MB`
}

function byteInMb(x: number | null): string {
  return x === null ? 'non misurato' : `${(x / 1024 / 1024).toFixed(1).replace('.', ',')} MB`
}

/** Al massimo tante righe di un elenco, poi "e altre N". */
function elenco(righe: string[], quante = 10): string[] {
  return righe.length <= quante ? righe : [...righe.slice(0, quante), `E altre ${righe.length - quante}.`]
}

export interface Sezione {
  titolo: string
  righe: string[]
}

export interface Rapporto {
  titolo: string
  verdetto: string
  sezioni: Sezione[]
}

export function verdettoInParole(an: Analisi): string {
  if (an.verdetto === 'superato')
    return "Criterio di uscita superato per la parte automatica. Resta da fare a mano: leggere la cronologia per intero con lo screen reader e mettere le osservazioni in elenco."
  if (an.verdetto === 'non-superato') return `Criterio di uscita non superato. Problemi: ${an.problemi.length}. Sono elencati qui sotto, nella prima sezione.`
  return an.problemi.length === 0
    ? `Prova in corso, giorno ${an.giorno} di 7. Finora nessun problema.`
    : `Prova in corso, giorno ${an.giorno} di 7. Problemi finora: ${an.problemi.length}. Sono elencati qui sotto, nella prima sezione.`
}

export function componi(an: Analisi): Rapporto {
  const { dati, orario: o, cartella: c, memoria: m } = an
  const f = dati.fuso
  const q = (t: number) => quando(t, f)
  const sezioni: Sezione[] = []

  sezioni.push({ titolo: 'Problemi', righe: an.problemi.length ? an.problemi : ['Nessuno.'] })

  sezioni.push({
    titolo: 'La prova',
    righe: [
      `Cominciata ${q(dati.inizio)}. Rapporto scritto ${q(dati.ora)}.`,
      `Durata finora: ${durata(dati.ora - dati.inizio)}. La prova dura 7 giorni.`,
      `Fuso orario: ${f}. Cartella osservata: ${dati.cartella}.`,
    ],
  })

  const ro: string[] = []
  if (!o.automazione) ro.push(`Automazione non trovata: "${dati.nomi.orario}".`)
  else {
    ro.push(`Automazione "${o.automazione.name}", ${o.automazione.enabled ? 'attiva' : 'spenta'}${o.automazione.state === 'error' ? `, in errore: ${o.automazione.state_detail ?? ''}` : ''}.`)
    ro.push(`Occorrenze previste dalla regola: ${o.attese}.`)
    ro.push(`Partite in orario: ${o.puntuali}. Partite in ritardo: ${o.inRitardo.length}. Recuperate dopo una sospensione o con Arnia spenta: ${o.recuperate.length}. Saltate per regola: ${o.saltate.length}.`)
    ro.push(`Perse: ${o.perse.length}. Doppie: ${o.doppioni.length}. Fuori dalla regola: ${o.fuoriRegola.length}.`)
    if (o.altraRegola.length) ro.push(`Partite con una regola diversa da quella di adesso (cambiata durante la prova): ${o.altraRegola.length}. Non si giudicano.`)
    if (o.inAttesa) ro.push(`Troppo recenti per giudicarle: ${o.inAttesa}.`)
    ro.push(...elenco(o.perse.map((t) => `Persa: ${q(t)}.`)))
    ro.push(...elenco(o.doppioni.map((d) => `Doppia: ${q(d.previsto)}, partita ${d.volte} volte.`)))
    ro.push(...elenco(o.fuoriRegola.map((t) => `Fuori dalla regola: ${q(t)}.`)))
    ro.push(...elenco(o.inRitardo.map((d) => `In ritardo: prevista ${q(d.previsto)}, partita dopo ${durata(d.partita - d.previsto)}.`), 5))
  }
  sezioni.push({ titolo: 'Automazione a orario', righe: ro })

  const rc: string[] = []
  if (!c.automazione) rc.push(`Automazione non trovata: "${dati.nomi.cartella}".`)
  else {
    rc.push(`Automazione "${c.automazione.name}", ${c.automazione.enabled ? 'attiva' : 'spenta'}${c.automazione.state === 'error' ? `, in errore: ${c.automazione.state_detail ?? ''}` : ''}. Parte ${c.quando === 'new-or-changed' ? 'per i file nuovi e cambiati' : 'solo per i file nuovi'}.`)
    rc.push(`Esecuzioni attese per i file depositati: ${c.attesi}. Avvenute: ${c.avvenuti}, di cui recuperate: ${c.recuperati}.`)
    rc.push(`Perse: ${c.perse.length}. Doppie: ${c.doppioni.length}. Senza un file depositato: ${c.inattese.length}.`)
    if (c.saltati) rc.push(`File saltati per regola con Arnia spenta: ${c.saltati}.`)
    if (c.inAttesa) rc.push(`File depositati da poco, ancora da giudicare: ${c.inAttesa}.`)
    rc.push(...elenco(c.perse.map((p) => `Senza esecuzione: ${p.relativo}, ${p.evento}, depositato ${q(p.at)}.`)))
    rc.push(...elenco(c.doppioni.map((p) => `Doppio: ${p.relativo}, ${p.evento}, ${p.volte} esecuzioni.`)))
    rc.push(...elenco(c.inattese.map((p) => `Senza file depositato: ${p.nome}, ${q(p.at)}.`)))
  }
  sezioni.push({ titolo: 'Automazione su cartella', righe: rc })

  const tutte = [o.esiti, c.esiti]
  const errori = tutte.flatMap((e) => e.errori)
  const rifiutate = tutte.flatMap((e) => e.rifiutate)
  sezioni.push({
    titolo: 'Esiti delle esecuzioni',
    righe: [
      `Riuscite: ${o.esiti.riuscite + c.esiti.riuscite}. Non riuscite: ${errori.length}. Rifiutate: ${rifiutate.length}. Fermate: ${o.esiti.fermate + c.esiti.fermate}.`,
      `Riprese dopo un arresto: ${o.esiti.riprese + c.esiti.riprese}. Bloccate: ${o.esiti.bloccate.length + c.esiti.bloccate.length}.`,
      ...elenco(errori.map((e) => `Non riuscita ${q(e.quando)}: ${e.motivo}.`)),
      ...elenco(rifiutate.map((e) => `Rifiutata ${q(e.quando)}: ${e.motivo}.`)),
      ...elenco([...o.esiti.bloccate, ...c.esiti.bloccate].map((e) => `Bloccata dal ${q(e.quando)}, stato ${e.stato}.`)),
    ],
  })

  sezioni.push({
    titolo: 'Azioni e approvazioni, di tutte le automazioni',
    righe: [
      `Azioni ripetute nella stessa esecuzione: ${an.effettiDoppi.length}. Azioni dall'esito sconosciuto o rimaste a metà: ${an.effettiSconosciuti}.`,
      `Approvazioni con risposta: ${an.domande.risposte}. Aperte: ${an.domande.aperte}${an.domande.piuVecchiaAperta ? `, la più vecchia da ${durata(dati.ora - an.domande.piuVecchiaAperta)}` : ''}. Scadute: ${an.domande.scadute}. Annullate: ${an.domande.annullate}.`,
    ],
  })

  const durataDi = (e: EventoSistema) => durata(e.a - e.da)
  sezioni.push({
    titolo: 'Sospensioni e risvegli',
    righe: [
      `Sospensioni viste: ${an.sospensioni.length}. Salti dell'orologio: ${an.salti.length}. Periodi con lo strumento fermo: ${an.fermi.length}.`,
      ...elenco(
        an.sospensioni.map((e) => {
          // Su Windows lo strumento da solo non distingue sempre una sospensione da un orologio spostato: il motore sì.
          const quale = confermataDalMotore(e, an.motore) ? ' Confermata dal motore.' : e.nota ? ` Forse: ${e.nota}.` : ''
          return `Sospensione dalle ${q(e.da)} per ${durataDi(e)}, risveglio ${q(e.a)}.${quale}`
        }),
        14,
      ),
      ...elenco(an.salti.map((e) => `Orologio spostato ${e.a > e.da ? 'avanti' : 'indietro'} di ${durata(Math.abs(e.a - e.da))}, ${e.nota ?? ''}.`.replace(', .', '.'))),
      ...elenco(an.fermi.map((e) => `Strumento fermo dalle ${q(e.da)} per ${durataDi(e)}.`)),
      `Riavvii di Arnia visti dalla memoria: ${m.riavviiArnia}. Riavvii del motore: ${m.riavviiMotore}.`,
      ...(dati.sistema === undefined
        ? []
        : [
            `Dal registro del motore nell'archivio: sospensioni ${an.motore.sospensioni.length}, avvii del motore ${an.motore.avvii}, chiusure ${an.motore.chiusure.length}, cambi di fuso ${an.motore.fusi.length}.`,
            ...elenco(
              an.motore.sospensioni.map((s) =>
                s.a === null ? `Il motore: sospensione dalle ${q(s.da)}, senza risveglio registrato.` : `Il motore: sospensione dalle ${q(s.da)} per ${durata(s.a - s.da)}, risveglio ${q(s.a)}.`,
              ),
              14,
            ),
            ...elenco(an.motore.fusi.map((f) => `Il motore: fuso orario cambiato in ${f.zona} alle ${q(f.at)}.`)),
            ...elenco(an.motore.chiusure.map((c) => `Il motore: chiuso alle ${q(c.at)}${c.motivo ? ` (${c.motivo})` : ''}.`), 14),
          ]),
    ],
  })

  const crescita = (x: number | null) => (x === null ? 'non ancora misurabile' : `${x >= 0 ? 'più' : 'meno'} ${percento(Math.abs(x))}`)
  sezioni.push({
    titolo: "Memoria e archivio",
    righe: [
      `Campioni: ${m.campioni}.`,
      `Motore: ora ${mb(m.ultima.motore)}, nel secondo giorno ${mb(m.base.motore)}, crescita ${crescita(m.crescita.motore)}, massimo ${mb(m.massimo.motore)}.`,
      `Processo principale: ora ${mb(m.ultima.principale)}, nel secondo giorno ${mb(m.base.principale)}, crescita ${crescita(m.crescita.principale)}, massimo ${mb(m.massimo.principale)}.`,
      `Archivio: all'inizio ${byteInMb(m.archivio.primo)}, ora ${byteInMb(m.archivio.ultimo)}.`,
    ],
  })

  sezioni.push({
    titolo: 'Da fare a mano',
    righe: [
      "Ogni giorno: almeno una scrittura passa dalla coda delle approvazioni, con un'automazione tua che scrive un file (per esempio il template Riepilogo giornaliero), e rispondi con lo screen reader.",
      "Nella settimana: sospensione ogni notte; un riavvio del computer a metà settimana; una volta il motore terminato a forza; una volta l'app terminata a forza; una giornata con il modello spento; su Windows l'ora di sistema spostata di un'ora.",
      'Alla fine: la cronologia letta per intero con lo screen reader, con le osservazioni in elenco.',
    ],
  })

  const data = new Intl.DateTimeFormat('it-IT', { timeZone: f, day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(dati.ora)
  return { titolo: `Prova di una settimana. Rapporto: ${data}`, verdetto: verdettoInParole(an), sezioni }
}

/** Testo semplice: il titolo, il verdetto, poi le sezioni con il titolo su una riga e una cosa per riga. */
export function inTesto(r: Rapporto): string {
  const parti = [r.titolo, '', r.verdetto]
  for (const s of r.sezioni) parti.push('', `${s.titolo}.`, ...s.righe)
  return `${parti.join('\n')}\n`
}

const sfuggi = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Una pagina con titoli veri, per saltare tra le sezioni con H nel browser. */
export function inHtml(r: Rapporto): string {
  const corpo = r.sezioni
    .map((s) => `<section aria-labelledby="s-${slug(s.titolo)}">\n<h2 id="s-${slug(s.titolo)}">${sfuggi(s.titolo)}</h2>\n<ul>\n${s.righe.map((x) => `<li>${sfuggi(x)}</li>`).join('\n')}\n</ul>\n</section>`)
    .join('\n')
  return `<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${sfuggi(r.titolo)}</title>
<style>body{font:1.1rem/1.5 system-ui,sans-serif;max-width:50rem;margin:2rem auto;padding:0 1rem}li{margin:.3rem 0}</style>
</head>
<body>
<main>
<h1>${sfuggi(r.titolo)}</h1>
<p><strong>${sfuggi(r.verdetto)}</strong></p>
${corpo}
</main>
</body>
</html>
`
}

function slug(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}
