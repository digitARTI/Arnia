// La prova di una settimana del criterio di uscita della tappa 3 (docs/tappa-3.md, 9.5).
// Si avvia con Node 24, senza installare niente: node tools/prova-settimana/prova.ts <comando>
// Istruzioni in tools/prova-settimana/README.md.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { cartellaDatiPredefinita, dimensioneArchivio, leggiArchivio } from './archivio.ts'
import { deposita, intervallo, leggiDepositi, scegliTipo, testiDepositati } from './deposito.ts'
import { avviaFintoModello, modelliOllama, NOME_FINTO } from './finto-modello.ts'
import { misura, processi } from './memoria.ts'
import { analizza, componi, DURATA, GIORNO, inHtml, inTesto, MINUTO, ORA, type Campione, type Dati, type EventoSistema } from './rapporto.ts'

interface Stato {
  versione: 1
  creata: number
  /** Quando è partito `avvia` la prima volta: da qui si contano i sette giorni. */
  inizio: number | null
  finita: number | null
  base: string
  cartella: string
  dati: string
  nomi: { orario: string; cartella: string }
  modello: { tipo: 'ollama' | 'finto' | 'nessuno'; nome: string | null }
  /** Minuti tra un deposito e l'altro. */
  depositi: { min: number; max: number }
}

const NOMI = { orario: 'Prova settimana, orario', cartella: 'Prova settimana, cartella' }
const BATTITO = 30_000
/** Un battito in ritardo di più di così vuol dire una sospensione, un salto dell'orologio o lo strumento fermo. */
const SALTO = 3 * MINUTO
const MEMORIA_OGNI = 10 * MINUTO
const RAPPORTO_OGNI = ORA
/** L'ora locale dopo cui si scrive il rapporto del giorno. */
const ORA_DEL_RAPPORTO = 7
/** I depositi si fermano un po' prima della fine, così l'ultimo file fa in tempo a partire. */
const FINE_DEPOSITI = 30 * MINUTO

// --- Argomenti -------------------------------------------------------------------------------------------------

const [comando, ...resto] = process.argv.slice(2)
const opzioni = new Map<string, string | true>()
for (let i = 0; i < resto.length; i++) {
  const a = resto[i]
  if (!a.startsWith('--')) continue
  const prossimo = resto[i + 1]
  if (prossimo !== undefined && !prossimo.startsWith('--')) {
    opzioni.set(a.slice(2), prossimo)
    i++
  } else opzioni.set(a.slice(2), true)
}
const opzione = (nome: string) => {
  const v = opzioni.get(nome)
  return typeof v === 'string' ? v : undefined
}
const parole = resto.filter((a, i) => !a.startsWith('--') && !(i > 0 && resto[i - 1].startsWith('--') && opzioni.get(resto[i - 1].slice(2)) === a))

const base = resolve(opzione('base') ?? join(homedir(), 'Arnia', 'Prova settimana'))
const P = {
  stato: join(base, 'stato.json'),
  registri: join(base, 'registri'),
  rapporti: join(base, 'rapporti'),
  depositi: join(base, 'registri', 'depositi.jsonl'),
  eventi: join(base, 'registri', 'eventi.jsonl'),
  memoria: join(base, 'registri', 'memoria.jsonl'),
  battito: join(base, 'registri', 'battito.json'),
  pid: join(base, 'registri', 'strumento.pid'),
  ferma: join(base, 'registri', 'ferma'),
  spento: join(base, 'modello-spento'),
}

const dici = (...righe: string[]) => console.log(righe.join('\n'))
const fuso = () => Intl.DateTimeFormat().resolvedOptions().timeZone

function leggiStato(): Stato {
  if (!existsSync(P.stato)) {
    dici(`La prova non è preparata in ${base}.`, 'Prima: node tools/prova-settimana/prova.ts prepara')
    process.exit(1)
  }
  return JSON.parse(readFileSync(P.stato, 'utf8')) as Stato
}
const salvaStato = (s: Stato) => writeFileSync(P.stato, `${JSON.stringify(s, null, 2)}\n`)

function leggiJsonl<T>(file: string): T[] {
  if (!existsSync(file)) return []
  const fuori: T[] = []
  for (const riga of readFileSync(file, 'utf8').split('\n')) {
    if (!riga.trim()) continue
    try {
      fuori.push(JSON.parse(riga) as T)
    } catch {
      // una riga scritta a metà da uno spegnimento
    }
  }
  return fuori
}
const aggiungi = (file: string, x: unknown) => appendFileSync(file, `${JSON.stringify(x)}\n`)

// --- prepara ---------------------------------------------------------------------------------------------------

function progetto(id: string, nome: string, ingresso: string, domanda: string, modello: string | null, istruzioni: string) {
  const moduli: unknown[] = [{ id: 'ingresso', type: 'input', name: ingresso, config: { question: domanda } }]
  const collegamenti: unknown[] = []
  if (modello) {
    moduli.push(
      { id: 'istruzioni', type: 'instructions', name: 'Istruzioni', config: { text: istruzioni } },
      { id: 'modello', type: 'model', name: 'Modello', config: { profile: 'ollama', model: modello, temperature: 0 } },
    )
    collegamenti.push(
      { from: { module: 'ingresso', port: 'text' }, to: { module: 'modello', port: 'prompt' } },
      { from: { module: 'istruzioni', port: 'text' }, to: { module: 'modello', port: 'instructions' } },
      { from: { module: 'modello', port: 'text' }, to: { module: 'risposta', port: 'text' } },
    )
  } else collegamenti.push({ from: { module: 'ingresso', port: 'text' }, to: { module: 'risposta', port: 'text' } })
  moduli.push({ id: 'risposta', type: 'output', name: 'Risposta', config: { format: 'plain' } })
  return {
    format: 'arnia.project',
    version: 1,
    id,
    name: nome,
    description: 'Progetto della prova di una settimana (tools/prova-settimana). Non spende: modello sul computer o finto.',
    modules: moduli,
    connections: collegamenti,
    permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
  }
}

async function prepara(): Promise<void> {
  if (existsSync(P.stato) && !opzioni.has('di-nuovo')) {
    dici(`La prova è già preparata in ${base}.`, 'Per ricominciare da capo cancella quella cartella, oppure aggiungi --di-nuovo (i registri restano).')
    process.exit(1)
  }
  const cartella = resolve(opzione('cartella') ?? join(base, 'In arrivo'))
  const dati = resolve(opzione('dati') ?? cartellaDatiPredefinita())
  for (const d of [base, cartella, P.registri, P.rapporti]) mkdirSync(d, { recursive: true })

  let modello: Stato['modello']
  const installati = opzioni.has('senza-modello') ? null : await modelliOllama()
  if (opzioni.has('senza-modello')) modello = { tipo: 'nessuno', nome: null }
  else if (installati && installati.length > 0 && !installati.includes(NOME_FINTO)) modello = { tipo: 'ollama', nome: opzione('modello') ?? installati[0] }
  else modello = { tipo: 'finto', nome: NOME_FINTO }

  const min = Number(opzione('min') ?? 20)
  const max = Number(opzione('max') ?? 70)
  if (!(min > 0 && max >= min)) {
    dici('--min e --max sono minuti: --min maggiore di zero, --max non minore di --min.')
    process.exit(1)
  }

  const scrivi = (file: string, x: unknown) => writeFileSync(join(base, file), `${JSON.stringify(x, null, 2)}\n`)
  scrivi('prova-orario.arnia.json', progetto('prova-settimana-orario', 'Prova settimana, orario', 'Quando', 'Quando è partita?', modello.nome, 'Rispondi con una sola frase breve che conferma l’ora ricevuta.'))
  scrivi('prova-cartella.arnia.json', progetto('prova-settimana-cartella', 'Prova settimana, cartella', 'File', 'Quale file è arrivato?', modello.nome, 'Rispondi con una sola frase breve che conferma il nome del file ricevuto.'))

  const stato: Stato = { versione: 1, creata: Date.now(), inizio: null, finita: null, base, cartella, dati, nomi: NOMI, modello, depositi: { min, max } }
  salvaStato(stato)

  const quale =
    modello.tipo === 'ollama'
      ? `Modello: ${modello.nome}, di Ollama, sul computer. Lascia Ollama acceso per tutta la settimana.`
      : modello.tipo === 'finto'
        ? `Ollama non risponde: i progetti usano il modello finto "${NOME_FINTO}", che lo strumento avvia al posto di Ollama con il comando avvia.`
        : 'Progetti senza modello: Ingresso e Uscita.'
  dici(
    `Prova preparata in ${base}.`,
    quale,
    `Cartella osservata: ${cartella}.`,
    `Archivio di Arnia: ${join(dati, 'archivio.db')}.`,
    '',
    'Adesso, nell’ordine:',
    '1. In un terminale: node tools/prova-settimana/prova.ts avvia. Lascialo aperto per tutta la settimana.',
    `2. In Arnia apri ${join(base, 'prova-orario.arnia.json')} e crea l’automazione "${NOMI.orario}": a orario, ogni 1 ora; se il computer era spento, recupera; l’Ingresso Quando riceve "quando".`,
    `3. Apri ${join(base, 'prova-cartella.arnia.json')} e crea l’automazione "${NOMI.cartella}": su cartella, ${cartella}, anche nelle sottocartelle, parte quando arriva o cambia un file; l’Ingresso File riceve "nome".`,
    '4. Ogni mattina leggi il rapporto in rapporti. I dettagli sono nel README.',
  )
}

// --- rapporto --------------------------------------------------------------------------------------------------

async function rapporto(stato: Stato, nome: string, ora = Date.now()) {
  const inizio = stato.inizio ?? ora
  const archivio = join(stato.dati, 'archivio.db')
  let letto: Awaited<ReturnType<typeof leggiArchivio>> = { automazioni: [], esecuzioni: [], effetti: [], domande: [], sistema: [] }
  let archivioMancante: string | undefined
  try {
    letto = await leggiArchivio(archivio, inizio - GIORNO)
  } catch (e) {
    archivioMancante = e instanceof Error ? e.message : String(e)
  }
  const dati: Dati = {
    ora,
    inizio,
    fuso: fuso(),
    nomi: stato.nomi,
    cartella: stato.cartella,
    ...letto,
    depositi: leggiDepositi(P.depositi),
    eventi: leggiJsonl<EventoSistema>(P.eventi),
    memoria: leggiJsonl<Campione>(P.memoria),
    archivioMancante,
  }
  const analisi = analizza(dati)
  const r = componi(analisi)
  mkdirSync(P.rapporti, { recursive: true })
  const testo = join(P.rapporti, `${nome}.txt`)
  writeFileSync(testo, inTesto(r))
  writeFileSync(join(P.rapporti, `${nome}.html`), inHtml(r))
  return { analisi, rapporto: r, testo }
}

const giornoLocale = (t: number) => new Intl.DateTimeFormat('sv-SE', { timeZone: fuso(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(t)
const oraLocale = (t: number) => Number(new Intl.DateTimeFormat('en-US', { timeZone: fuso(), hour: 'numeric', hourCycle: 'h23' }).format(t))

// --- avvia -----------------------------------------------------------------------------------------------------

async function avvia(): Promise<void> {
  const stato = leggiStato()
  if (stato.finita) {
    dici(`La prova è finita il ${new Date(stato.finita).toLocaleString('it-IT')}. Il rapporto finale è in ${join(P.rapporti, 'rapporto-finale.txt')}.`)
    return
  }
  mkdirSync(P.registri, { recursive: true })
  rmSync(P.ferma, { force: true })
  const adesso = Date.now()
  if (!stato.inizio) {
    stato.inizio = adesso
    salvaStato(stato)
  }
  const inizio = stato.inizio
  writeFileSync(P.pid, String(process.pid))

  // Lo strumento era fermo (computer riavviato, terminale chiuso)? Si annota il buco dall'ultimo battito.
  if (existsSync(P.battito)) {
    const ultimo = (JSON.parse(readFileSync(P.battito, 'utf8')) as { at: number }).at
    if (adesso - ultimo > SALTO) aggiungi(P.eventi, { tipo: 'fermo', da: ultimo, a: adesso } satisfies EventoSistema)
  }
  aggiungi(P.eventi, { tipo: 'avvio', da: adesso, a: adesso } satisfies EventoSistema)

  let finto: Awaited<ReturnType<typeof avviaFintoModello>> = null
  if (stato.modello.tipo === 'finto') {
    finto = await avviaFintoModello(P.spento)
    dici(finto ? `Modello finto avviato al posto di Ollama, porta 11434.` : 'La porta 11434 è occupata: forse Ollama è acceso. Uso ciò che risponde lì.')
  }

  const fine = inizio + DURATA
  dici(
    `Prova avviata. Giorno ${Math.min(7, Math.floor((adesso - inizio) / GIORNO) + 1)} di 7; finisce ${new Date(fine).toLocaleString('it-IT')}.`,
    `Rapporti in ${P.rapporti}. Per fermare lo strumento: Ctrl+C qui, oppure node tools/prova-settimana/prova.ts ferma.`,
  )

  let prossimoDeposito = adesso + intervallo(Math.random(), stato.depositi.min * MINUTO, stato.depositi.max * MINUTO)
  let deposito: Promise<unknown> | null = null
  let ultimaMemoria = 0
  let ultimoRapporto = adesso
  let giornoScritto = existsSync(join(P.rapporti, `rapporto-${giornoLocale(adesso)}.txt`)) ? giornoLocale(adesso) : ''
  let muro = Date.now()
  let mono = performance.now()
  let chiusa = false

  const depositario = {
    cartella: stato.cartella,
    registro: P.depositi,
    numero: () => leggiDepositi(P.depositi).length + 1,
    testi: () => testiDepositati(leggiDepositi(P.depositi), stato.cartella),
  }

  const chiudi = async (motivo: string) => {
    if (chiusa) return
    chiusa = true
    aggiungi(P.eventi, { tipo: 'arresto', da: Date.now(), a: Date.now(), nota: motivo } satisfies EventoSistema)
    if (deposito) await deposito.catch(() => undefined)
    const { rapporto: r, testo } = await rapporto(stato, 'ultimo-rapporto')
    await finto?.chiudi()
    rmSync(P.pid, { force: true })
    dici(`Strumento fermato. ${r.verdetto}`, `Rapporto: ${testo}`)
    process.exit(0)
  }
  for (const segnale of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP'] as const) process.on(segnale, () => void chiudi(`segnale ${segnale}`))

  const campionaMemoria = async (at: number) => {
    let m: ReturnType<typeof misura> = { pidPrincipale: null, pidMotore: null, principale: null, motore: null, totale: null }
    try {
      m = misura(await processi(), opzione('processo'))
    } catch (e) {
      dici(`Memoria non letta: ${e instanceof Error ? e.message : String(e)}`)
    }
    aggiungi(P.memoria, { at, ...m, archivio: dimensioneArchivio(join(stato.dati, 'archivio.db')) } satisfies Campione)
  }

  const giro = async () => {
    const ora = Date.now()
    const ms = performance.now()
    const passatoMuro = ora - muro
    const passatoMono = ms - mono
    muro = ora
    mono = ms
    // Una sospensione ferma il programma: il battito arriva tardi. Sul Mac l'orologio monotono si ferma con il
    // computer, su Windows di solito no; se l'orologio del muro corre diverso da quello monotono, è stato spostato.
    if (passatoMuro - passatoMono < -SALTO) aggiungi(P.eventi, { tipo: 'orologio', da: ora - passatoMuro + passatoMono, a: ora, nota: 'indietro' } satisfies EventoSistema)
    else if (passatoMuro > BATTITO + SALTO) {
      const conMono = passatoMono > BATTITO + SALTO
      const nota = conMono || process.platform === 'darwin' ? undefined : 'oppure orologio spostato avanti'
      aggiungi(P.eventi, { tipo: 'sospensione', da: ora - passatoMuro, a: ora, ...(nota ? { nota } : {}) } satisfies EventoSistema)
    }
    writeFileSync(P.battito, JSON.stringify({ at: ora }))

    if (existsSync(P.ferma)) return chiudi('comando ferma')

    if (ora - ultimaMemoria >= MEMORIA_OGNI) {
      ultimaMemoria = ora
      await campionaMemoria(ora)
    }

    if (!deposito && ora >= prossimoDeposito && ora < fine - FINE_DEPOSITI) {
      const sotto = Boolean((await automazioneCartellaRicorsiva(stato)) ?? true)
      const tipo = scegliTipo(Math.random(), sotto)
      deposito = deposita(depositario, tipo)
        .catch((e: unknown) => dici(`Deposito non riuscito (${tipo}): ${e instanceof Error ? e.message : String(e)}`))
        .finally(() => {
          deposito = null
          prossimoDeposito = Date.now() + intervallo(Math.random(), stato.depositi.min * MINUTO, stato.depositi.max * MINUTO)
        })
    }

    if (ora >= fine) {
      if (deposito) await deposito
      const { analisi, rapporto: r, testo } = await rapporto(stato, 'rapporto-finale')
      stato.finita = ora
      salvaStato(stato)
      dici('', 'La settimana è finita.', r.verdetto, `Rapporto finale: ${testo}`)
      if (analisi.problemi.length) dici('Problemi:', ...analisi.problemi)
      chiusa = true
      await finto?.chiudi()
      rmSync(P.pid, { force: true })
      process.exit(analisi.verdetto === 'superato' ? 0 : 2)
    }

    const giorno = giornoLocale(ora)
    if (giorno !== giornoScritto && oraLocale(ora) >= ORA_DEL_RAPPORTO) {
      giornoScritto = giorno
      ultimoRapporto = ora
      const { rapporto: r, testo } = await rapporto(stato, `rapporto-${giorno}`)
      await rapporto(stato, 'ultimo-rapporto', ora)
      dici(`${new Date(ora).toLocaleString('it-IT')}. ${r.verdetto}`, `Rapporto: ${testo}`)
    } else if (ora - ultimoRapporto >= RAPPORTO_OGNI) {
      ultimoRapporto = ora
      await rapporto(stato, 'ultimo-rapporto', ora)
    }
  }

  await campionaMemoria(adesso)
  ultimaMemoria = adesso
  const ciclo = () => {
    giro()
      .catch((e: unknown) => dici(`Errore nel giro dello strumento: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => {
        if (!chiusa) setTimeout(ciclo, BATTITO)
      })
  }
  setTimeout(ciclo, BATTITO)
}

/** Vero se l'automazione su cartella osserva anche le sottocartelle; null se non si sa ancora. */
async function automazioneCartellaRicorsiva(stato: Stato): Promise<boolean | null> {
  try {
    const { automazioni } = await leggiArchivio(join(stato.dati, 'archivio.db'), Date.now())
    const a = automazioni.find((x) => x.trigger_kind === 'file' && x.name === stato.nomi.cartella)
    return a ? Boolean((a.trigger as { recursive?: boolean } | null)?.recursive) : null
  } catch {
    return null
  }
}

// --- gli altri comandi -----------------------------------------------------------------------------------------

async function main(): Promise<void> {
  switch (comando) {
    case 'prepara':
      return prepara()
    case 'avvia':
      return avvia()
    case 'rapporto': {
      const stato = leggiStato()
      const { analisi, testo } = await rapporto(stato, 'rapporto-adesso')
      dici(componi(analisi).verdetto, `Rapporto: ${testo}`, `Lo stesso rapporto, con i titoli per lo screen reader: ${testo.replace(/\.txt$/, '.html')}`)
      return
    }
    case 'ferma': {
      leggiStato()
      if (!existsSync(P.pid)) {
        dici('Lo strumento non è in funzione.')
        return
      }
      writeFileSync(P.ferma, String(Date.now()))
      dici('Ho chiesto allo strumento di fermarsi: lo fa entro 30 secondi, e scrive l’ultimo rapporto.')
      return
    }
    case 'modello': {
      leggiStato()
      const voce = parole[0]
      if (voce === 'spento') {
        writeFileSync(P.spento, String(Date.now()))
        dici('Modello finto spento: da adesso risponde con un errore. Per riaccenderlo: node tools/prova-settimana/prova.ts modello acceso')
      } else if (voce === 'acceso') {
        rmSync(P.spento, { force: true })
        dici('Modello finto acceso.')
      } else dici('Scrivi modello spento oppure modello acceso.')
      return
    }
    default:
      dici(
        'Prova di una settimana della tappa 3 di Arnia.',
        'Comandi:',
        'prepara: crea la cartella della prova, i due progetti e le istruzioni.',
        'avvia: deposita i file, misura la memoria e scrive un rapporto ogni giorno, fino alla fine della settimana.',
        'rapporto: scrive subito un rapporto.',
        'ferma: ferma lo strumento avviato in un altro terminale.',
        'modello spento, modello acceso: la giornata con il modello spento, se usi il modello finto.',
        'Opzioni: --base cartella della prova; --dati cartella dei dati di Arnia; --cartella cartella osservata; --min e --max minuti tra i depositi; --senza-modello; --modello nome; --processo testo che deve stare nel comando di Arnia.',
        'Istruzioni complete: tools/prova-settimana/README.md',
      )
  }
}

await main()
