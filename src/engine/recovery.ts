// L'algoritmo di ripresa (docs/tappa-3.md, 4.3), all'avvio del motore e dopo ogni riavvio. Qui i passi
// 2-6 e 8: che cosa fare di ogni esecuzione rimasta a metà e di ogni effetto senza esito. I passi 7, 9 e
// 10 (gate.begin, runProject con ripresa, evento `recovered`) li fa il motore con il distributore.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { loadProject, type Project } from '../shared/project'
import { keepable, keptValues, type Checkpoint } from '../shared/resume'
import type { Verify } from './journal'
import type { EffectRow, RunRow, Store } from './store'

/** Oltre questo numero di riprese un'esecuzione diventa errore, per non entrare in un ciclo di arresti. */
export const MAX_RECOVERIES = 3

const MANUAL = new Set(['manual', 'chat', 'case', 'rerun'])

/** Il controllo dopo un arresto: 'done' se l'effetto risulta avvenuto, altrimenti 'unknown'. */
export type Verifier = (verify: Verify) => 'done' | 'unknown'

/** Il controllo vero: il file c'è e ha l'impronta del contenuto che doveva avere. */
export const fileVerifier: Verifier = (verify) => {
  // Uno spostamento è avvenuto se il file è arrivato e non è più dov'era.
  if (verify.kind === 'move') return existsSync(verify.to) && !existsSync(verify.from) ? 'done' : 'unknown'
  // La bozza si cerca in rete alla ripresa (il diario, `check`): qui resta sconosciuta.
  if (verify.kind !== 'file') return 'unknown'
  try {
    return createHash('sha256').update(readFileSync(verify.path, 'utf8')).digest('hex') === verify.sha256 ? 'done' : 'unknown'
  } catch {
    return 'unknown'
  }
}

/**
 * Passo 5: gli intenti senza esito. Senza effetti esterni si cancellano (si rifaranno); verificabili e trovati
 * fatti diventano `done`; tutti gli altri `unknown`. Restituisce gli effetti sconosciuti dell'esecuzione.
 */
export function settleIntents(store: Store, runId: string, verifier: Verifier, at: number): EffectRow[] {
  for (const effect of store.effectsOf(runId)) {
    if (effect.status !== 'intent') continue
    // Un'azione che aspettava una conferma mai consentita non è partita: il principale la esegue solo dopo il sì.
    // Si toglie l'intento, e alla ripresa si richiede (con una conferma nuova) invece di chiedere se è avvenuta.
    const confirm = store.pendingAt(runId, effect.site, 'confirm')
    const neverAllowed = confirm !== null && !(confirm.status === 'answered' && confirm.answer_json === 'true')
    if (!effect.side_effect || neverAllowed) {
      store.deleteEffect(runId, effect.site)
      continue
    }
    const verify = effect.verify_json ? (JSON.parse(effect.verify_json) as Verify) : null
    const found = verify ? verifier(verify) : 'unknown'
    if (found === 'done') store.effectDecide(runId, effect.site, 'done', 'verify', at, 'Done.')
    else store.effectDecide(runId, effect.site, 'unknown', verify ? 'verify' : 'engine', at)
  }
  return store.effectsOf(runId).filter((e) => e.status === 'unknown')
}

export interface RecoveryPlan {
  /** Esecuzioni di automazioni da riprendere (passi 7-10). */
  resume: RunRow[]
  /** Esecuzioni di automazioni ancora in fila: tornano al distributore. */
  queued: RunRow[]
  /** Esecuzioni di automazioni fermate per troppe riprese: va mandata una notifica. */
  failed: RunRow[]
  /** Esecuzioni a mano diventate interrotte (decisione 11.5). */
  interrupted: RunRow[]
  /** Gli effetti sconosciuti per esecuzione da riprendere: ognuno diventa una domanda (passo 6). */
  unknown: Map<string, EffectRow[]>
}

/** Passi 2-6. */
export function planRecovery(store: Store, verifier: Verifier, at: number): RecoveryPlan {
  const plan: RecoveryPlan = { resume: [], queued: [], failed: [], interrupted: [], unknown: new Map() }
  for (const run of store.unfinishedRuns()) {
    if (MANUAL.has(run.kind)) {
      // Passo 3: le esecuzioni a mano non riprendono da sole. I loro effetti si decidono ora, così
      // "Riprendi l'esecuzione" ritrova gli esiti e chiede per quelli sconosciuti.
      store.setRunStatus(run.id, 'interrupted', 'engine-stopped', at)
      store.cancelPending(run.id, at)
      settleIntents(store, run.id, verifier, at)
      plan.interrupted.push(run)
      continue
    }
    if (run.status === 'queued') {
      plan.queued.push(run)
      continue
    }
    // Passo 4.
    const recoveries = store.addRecovery(run.id)
    if (recoveries > MAX_RECOVERIES) {
      store.setRunStatus(run.id, 'error', 'too-many-recoveries', at)
      store.cancelPending(run.id, at)
      plan.failed.push(run)
      continue
    }
    if (run.status !== 'interrupted') store.setRunStatus(run.id, 'interrupted', 'engine-stopped', null)
    plan.unknown.set(run.id, settleIntents(store, run.id, verifier, at))
    plan.resume.push(run)
  }
  return plan
}

/** Il punto di ripresa di un'esecuzione, dai suoi eventi `values`. */
export function checkpointOf(store: Store, runId: string, project: Project): Checkpoint {
  const checkpoint: Checkpoint = { project, done: [], values: {} }
  for (const event of store.eventsOf(runId)) {
    if (event.type !== 'values') continue
    const moduleId = String(event.moduleId)
    checkpoint.values[moduleId] = (event.values ?? {}) as Record<string, unknown>
    if (!checkpoint.done.includes(moduleId)) checkpoint.done.push(moduleId)
  }
  return checkpoint
}

/** Passo 8: i moduli finiti non si rifanno. La copia del progetto è la stessa: `keepable` la confronta con sé. */
export function resumePoint(store: Store, run: RunRow): { project: Project; resume: { done: string[]; values: Record<string, unknown> } | null } | null {
  if (!run.snapshot_hash) return null
  const loaded = loadProject(store.snapshotOf(run.snapshot_hash))
  if (!loaded.ok) return null
  const checkpoint = checkpointOf(store, run.id, loaded.project)
  const keep = keepable(checkpoint, loaded.project)
  return { project: loaded.project, resume: keep.length > 0 ? { done: keep, values: keptValues(checkpoint, keep) } : null }
}

/** Il testo della domanda su un effetto sconosciuto (passo 6). */
export function unknownQuestion(effect: EffectRow): { moduleId: string; tool: string; server: string | null; args: unknown } {
  const moduleId = effect.site.replace(/#\d+$/, '').split('/')[0].replace(/\[.*\]$/, '')
  let args: unknown = null
  try {
    args = effect.args_json ? (JSON.parse(effect.args_json) as unknown) : null
  } catch {
    args = null
  }
  return { moduleId, tool: effect.tool, server: effect.server, args }
}
