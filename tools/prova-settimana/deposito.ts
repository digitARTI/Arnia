// I file che lo strumento deposita nella cartella osservata, come li farebbe arrivare una persona o un programma
// (docs/tappa-3.md, 9.5): piccoli, grandi scritti lentamente, scaricati con un nome temporaneo e poi rinominati,
// copie identiche con un nome nuovo, file cambiati, file temporanei da ignorare, file in una sottocartella.
// Ogni azione finita si annota in depositi.jsonl, che il rapporto confronta con le esecuzioni.
import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import type { Deposito } from './rapporto.ts'

export type Tipo = 'piccolo' | 'grande' | 'scaricato' | 'duplicato' | 'cambiato' | 'temporaneo' | 'sottocartella'

const PESI: [Tipo, number][] = [
  ['piccolo', 35],
  ['grande', 8],
  ['scaricato', 12],
  ['duplicato', 12],
  ['cambiato', 15],
  ['temporaneo', 10],
  ['sottocartella', 8],
]

/** Sceglie il tipo del prossimo deposito con un numero tra 0 e 1. Senza sottocartelle osservate, niente sottocartella. */
export function scegliTipo(caso: number, sottocartelle: boolean): Tipo {
  const pesi = PESI.filter(([t]) => sottocartelle || t !== 'sottocartella')
  const somma = pesi.reduce((s, [, p]) => s + p, 0)
  let x = caso * somma
  for (const [t, p] of pesi) {
    if (x < p) return t
    x -= p
  }
  return pesi.at(-1)![0]
}

/** Il prossimo intervallo, tra `min` e `max` millisecondi. */
export function intervallo(caso: number, min: number, max: number): number {
  return Math.round(min + caso * (max - min))
}

const attendi = (ms: number) => new Promise((r) => setTimeout(r, ms))

function testo(n: number): string {
  const righe = [`Nota di prova numero ${n}.`, `Scritta il ${new Date().toISOString()}.`]
  const frasi = ['Le api vivono in colonie.', 'Il miele si conserva a lungo.', "L'arnia ha molti telaini.", 'Ogni ape ha un compito.']
  const quante = 20 + Math.floor(Math.random() * 80)
  for (let i = 0; i < quante; i++) righe.push(frasi[i % frasi.length])
  return `${righe.join('\n')}\n`
}

/** Scrive un file a pezzi, con una pausa tra un pezzo e l'altro (più breve dei 2 secondi di stabilità dell'innesco). */
async function scriviLento(percorso: string, pezzi: number, grandezza: number, pausa: number, inizio = Buffer.alloc(0)): Promise<number> {
  const f = await open(percorso, 'w')
  let byte = 0
  try {
    if (inizio.length) {
      await f.write(inizio)
      byte += inizio.length
    }
    for (let i = 0; i < pezzi; i++) {
      const pezzo = randomBytes(grandezza)
      await f.write(pezzo)
      byte += pezzo.length
      await f.sync()
      await attendi(pausa)
    }
  } finally {
    await f.close()
  }
  return byte
}

export interface Depositario {
  cartella: string
  registro: string
  /** Il numero del prossimo file: cresce sempre, anche dopo un riavvio dello strumento. */
  numero: () => number
  /** I file di testo già depositati, per le copie e i cambiamenti. */
  testi: () => string[]
  now?: () => number
}

/** Legge depositi.jsonl. Le righe rovinate (per esempio da uno spegnimento a metà) si saltano. */
export function leggiDepositi(registro: string): Deposito[] {
  if (!existsSync(registro)) return []
  const fuori: Deposito[] = []
  for (const riga of readFileSync(registro, 'utf8').split('\n')) {
    if (!riga.trim()) continue
    try {
      fuori.push(JSON.parse(riga) as Deposito)
    } catch {
      // una riga a metà
    }
  }
  return fuori
}

function annota(d: Depositario, voce: Omit<Deposito, 'at'>): Deposito {
  const completa = { at: (d.now ?? Date.now)(), ...voce }
  appendFileSync(d.registro, `${JSON.stringify(completa)}\n`)
  return completa
}

/** Fa un deposito del tipo dato e lo annota. Restituisce ciò che ha annotato. */
export async function deposita(d: Depositario, tipo: Tipo): Promise<Deposito[]> {
  const n = d.numero()
  const testi = d.testi()
  if ((tipo === 'duplicato' || tipo === 'cambiato') && testi.length === 0) tipo = 'piccolo'
  switch (tipo) {
    case 'piccolo': {
      const nome = `nota-${n}.txt`
      const contenuto = testo(n)
      writeFileSync(join(d.cartella, nome), contenuto)
      return [annota(d, { relativo: nome, evento: 'nuovo', tipo, byte: Buffer.byteLength(contenuto) })]
    }
    case 'sottocartella': {
      mkdirSync(join(d.cartella, 'sotto'), { recursive: true })
      const nome = `sotto/nota-${n}.txt`
      const contenuto = testo(n)
      writeFileSync(join(d.cartella, 'sotto', `nota-${n}.txt`), contenuto)
      return [annota(d, { relativo: nome, evento: 'nuovo', tipo, byte: Buffer.byteLength(contenuto) })]
    }
    case 'grande': {
      // 16 MB in pezzi da 1 MB ogni 0,5 secondi: circa 8 secondi di scrittura, mai fermo per 2 secondi.
      const nome = `grande-${n}.bin`
      const byte = await scriviLento(join(d.cartella, nome), 16, 1024 * 1024, 500)
      return [annota(d, { relativo: nome, evento: 'nuovo', tipo, byte })]
    }
    case 'scaricato': {
      // Come un browser: un file .crdownload scritto a pezzi, poi rinominato con il nome vero.
      const nome = `scaricato-${n}.pdf`
      const temporaneo = join(d.cartella, `${nome}.crdownload`)
      const byte = await scriviLento(temporaneo, 6, 512 * 1024, 400, Buffer.from('%PDF-1.4\n'))
      renameSync(temporaneo, join(d.cartella, nome))
      return [annota(d, { relativo: nome, evento: 'nuovo', tipo, byte })]
    }
    case 'duplicato': {
      // Una copia identica di un file già depositato, con un nome nuovo: è un file nuovo, parte una volta.
      const sorgente = testi[Math.floor(Math.random() * testi.length)]
      const nome = `copia-${n}.txt`
      const contenuto = readFileSync(join(d.cartella, sorgente))
      writeFileSync(join(d.cartella, nome), contenuto)
      return [annota(d, { relativo: nome, evento: 'nuovo', tipo, byte: contenuto.length })]
    }
    case 'cambiato': {
      const nome = testi[Math.floor(Math.random() * testi.length)]
      const aggiunta = `Riga aggiunta dal deposito ${n}.\n`
      appendFileSync(join(d.cartella, nome), aggiunta)
      return [annota(d, { relativo: nome, evento: 'cambiato', tipo, byte: Buffer.byteLength(aggiunta) })]
    }
    case 'temporaneo': {
      // File che l'innesco deve ignorare: il blocco di Word, un .tmp, un file nascosto. Restano 30 secondi, poi spariscono.
      const nomi = [`~$bozza-${n}.docx`, `lavoro-${n}.tmp`, `.nascosto-${n}.txt`]
      for (const nome of nomi) writeFileSync(join(d.cartella, nome), testo(n))
      await attendi(30_000)
      for (const nome of nomi) rmSync(join(d.cartella, nome), { force: true })
      return nomi.map((nome) => annota(d, { relativo: nome, evento: 'ignorato', tipo, byte: 0 }))
    }
  }
}

/** I file di testo depositati che esistono ancora, per le copie e i cambiamenti. */
export function testiDepositati(depositi: Deposito[], cartella: string): string[] {
  const nomi = new Set(depositi.filter((x) => x.evento === 'nuovo' && x.relativo.endsWith('.txt') && !x.relativo.includes('/')).map((x) => x.relativo))
  return [...nomi].filter((nome) => existsSync(join(cartella, nome)))
}
