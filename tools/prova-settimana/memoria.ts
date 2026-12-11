// La memoria dei processi di Arnia: il processo principale e il motore ("Arnia motore", un utilityProcess).
// Sul Mac si legge `ps`, su Windows Get-CimInstance con PowerShell. Nessuna dipendenza.
//
// Il principale è il processo dell'app (Arnia.app o Arnia.exe installata, oppure l'Electron di node_modules in
// sviluppo) senza `--type=`. Il motore è il suo figlio con `--title=arnia-motore` nella riga di comando (il principale
// lo avvia così, src/main/engine-args.ts). Per le versioni di prima: il figlio `--type=utility` con
// `node.mojom.NodeService`, il tipo che Electron dà ai processi creati con utilityProcess.fork.
import { execFile } from 'node:child_process'

export interface Processo {
  pid: number
  ppid: number
  /** Memoria residente, in byte. */
  byte: number
  comando: string
}

export interface MisuraMemoria {
  pidPrincipale: number | null
  pidMotore: number | null
  /** In MB. */
  principale: number | null
  motore: number | null
  totale: number | null
}

/** L'argomento con cui il principale avvia il motore. */
export const MOTORE = '--title=arnia-motore'

const PRINCIPALE = [
  /[/\\]Arnia\.app[/\\]Contents[/\\]MacOS[/\\]Arnia(\s|$)/,
  /[/\\]Arnia\.exe"?(\s|$)/i,
  /node_modules[/\\]electron[/\\]dist[/\\](Electron\.app[/\\]Contents[/\\]MacOS[/\\]Electron|electron\.exe)"?(\s|$)/i,
]

/** Le righe di `ps -axo pid=,ppid=,rss=,command=` (rss in KB). */
export function daPs(testo: string): Processo[] {
  const fuori: Processo[] = []
  for (const riga of testo.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(riga)
    if (m) fuori.push({ pid: Number(m[1]), ppid: Number(m[2]), byte: Number(m[3]) * 1024, comando: m[4] })
  }
  return fuori
}

/** Il JSON di `Get-CimInstance Win32_Process | Select ProcessId,ParentProcessId,WorkingSetSize,CommandLine | ConvertTo-Json`. */
export function daWindows(testo: string): Processo[] {
  if (!testo.trim()) return []
  const dati = JSON.parse(testo) as unknown
  const righe = (Array.isArray(dati) ? dati : [dati]) as Record<string, unknown>[]
  return righe.map((r) => ({
    pid: Number(r.ProcessId),
    ppid: Number(r.ParentProcessId),
    byte: Number(r.WorkingSetSize ?? 0),
    comando: String(r.CommandLine ?? ''),
  }))
}

/**
 * Sceglie il principale e il motore tra i processi. Se ci sono più Arnia (per esempio l'app installata e una in
 * sviluppo), vale quello con il motore; a parità, quello con più memoria. `filtro`, se c'è, deve stare nel comando.
 */
export function misura(processi: Processo[], filtro?: string): MisuraMemoria {
  const principali = processi.filter((p) => !p.comando.includes('--type=') && PRINCIPALE.some((r) => r.test(p.comando)) && (!filtro || p.comando.includes(filtro)))
  const figli = (pid: number) => processi.filter((p) => p.ppid === pid)
  const motoreDi = (pid: number) =>
    figli(pid).find((p) => p.comando.includes(MOTORE)) ??
    figli(pid).find((p) => p.comando.includes('--type=utility') && p.comando.includes('node.mojom.NodeService')) ??
    null
  const scelto = [...principali].sort((a, b) => Number(!!motoreDi(b.pid)) - Number(!!motoreDi(a.pid)) || b.byte - a.byte)[0]
  if (!scelto) return { pidPrincipale: null, pidMotore: null, principale: null, motore: null, totale: null }
  const motore = motoreDi(scelto.pid)
  // Il totale: il principale e tutti i suoi discendenti.
  let totale = 0
  const visti = new Set<number>()
  const coda = [scelto]
  while (coda.length) {
    const p = coda.pop()!
    if (visti.has(p.pid)) continue
    visti.add(p.pid)
    totale += p.byte
    coda.push(...figli(p.pid))
  }
  const inMb = (b: number) => Math.round((b / 1024 / 1024) * 10) / 10
  return {
    pidPrincipale: scelto.pid,
    pidMotore: motore?.pid ?? null,
    principale: inMb(scelto.byte),
    motore: motore ? inMb(motore.byte) : null,
    totale: inMb(totale),
  }
}

function esegui(comando: string, argomenti: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(comando, argomenti, { maxBuffer: 32 * 1024 * 1024, windowsHide: true, timeout: 60_000 }, (errore, uscita) => {
      if (errore) reject(errore)
      else resolve(uscita)
    })
  })
}

/** Legge i processi del sistema. */
export async function processi(): Promise<Processo[]> {
  if (process.platform === 'win32') {
    const comando =
      "Get-CimInstance Win32_Process -Filter \"Name='Arnia.exe' OR Name='electron.exe'\" | Select-Object ProcessId,ParentProcessId,WorkingSetSize,CommandLine | ConvertTo-Json -Compress"
    return daWindows(await esegui('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', comando]))
  }
  return daPs(await esegui('ps', ['-axww', '-o', 'pid=,ppid=,rss=,command=']))
}
