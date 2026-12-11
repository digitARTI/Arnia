// Il diario degli effetti (docs/tappa-3.md, 4.2). Ogni strumento e ogni Conoscenza passa di qui con la
// chiave (esecuzione, punto). Per un'azione con effetti esterni l'intento va su disco prima di eseguirla;
// dopo, l'esito. Un esito registrato si restituisce senza rifare nulla. Un effetto di cui non si sa l'esito
// ("sconosciuto") non si ritenta mai da solo: si chiede alla persona.
import { createHash, randomUUID } from 'node:crypto'
import { isAbsolute, relative, resolve } from 'node:path'
import type { ToolRequest } from '../shared/engine'
import { toolDef } from '../shared/tools'
import type { UnknownEffectAnswer } from './pending'
import { moveTarget } from './tools'
import type { RunPorts } from './runner'
import type { EffectRow, Store } from './store'

/**
 * Ciò che serve per controllare dopo un arresto se l'effetto è avvenuto: per una scrittura il file con
 * quell'impronta, per uno spostamento (Sposta file) il file arrivato e sparito da dov'era, per una bozza (Salva bozza
 * email) il suo Message-ID nella cartella Bozze. La bozza si controlla in rete: lo fa il diario alla ripresa, non
 * `fileVerifier` all'avvio.
 */
export type Verify = { kind: 'file'; path: string; sha256: string } | { kind: 'move'; from: string; to: string } | { kind: 'draft'; id: string }

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

/** Vero se lo strumento agisce fuori dall'app: ogni strumento di un server, e gli integrati che lo dichiarano. */
export function hasSideEffects(request: Pick<ToolRequest, 'name' | 'server'>): boolean {
  if (request.server) return true
  if (request.name === 'knowledge') return false
  return toolDef(request.name)?.sideEffects === true
}

/** L'impronta della richiesta: alla ripresa la stessa chiamata deve avere gli stessi argomenti. */
export function argsHash(request: ToolRequest): string {
  return sha256(JSON.stringify({ name: request.name, server: request.server ?? null, folder: request.folder, args: request.args }))
}

/** Per `write_file`: il percorso e l'impronta del contenuto che dovrà avere. Per `move_file`: da dove e dove. Solo dentro la cartella. */
export function verifyOf(request: ToolRequest): Verify | null {
  // La bozza riceve qui il suo Message-ID, nuovo a ogni intento (anche dopo "Rifalla"): lo strumento lo usa (`draftIdOf`).
  if (!request.server && request.name === 'save_draft') return { kind: 'draft', id: randomUUID() }
  if (request.server || !request.folder || !isAbsolute(request.folder)) return null
  if (request.name === 'move_file') {
    const { path, to } = request.args
    if (typeof path !== 'string' || typeof to !== 'string' || !path.trim() || !to.trim()) return null
    const target = moveTarget(request.folder, path.trim(), to.trim())
    const within = (p: string) => {
      const rel = relative(request.folder, p)
      return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
    }
    return within(target.from) && within(target.to) ? { kind: 'move', ...target } : null
  }
  if (request.name !== 'write_file') return null
  const { path, content } = request.args
  if (typeof path !== 'string' || typeof content !== 'string') return null
  const target = resolve(request.folder, path)
  const inside = relative(request.folder, target)
  if (!inside || inside.startsWith('..') || isAbsolute(inside)) return null
  return { kind: 'file', path: target, sha256: sha256(content) }
}

export interface JournalDeps {
  store: Store
  runId: string
  now: () => number
  /**
   * Un effetto sconosciuto: chiede alla persona (Rifalla, Considerala fatta, Ferma l'esecuzione).
   * null se l'esecuzione è stata fermata o la domanda è scaduta.
   */
  askUnknown(row: EffectRow, signal: AbortSignal): Promise<UnknownEffectAnswer | null>
  /** Ferma l'esecuzione (la persona ha scelto "Ferma l'esecuzione"). */
  stop(): void
  /**
   * Il controllo che chiede la rete (la bozza nella cartella Bozze), alla ripresa e prima di chiedere alla persona.
   * 'done' se l'effetto risulta avvenuto. Senza, l'effetto resta da chiedere.
   */
  check?(verify: Verify, signal: AbortSignal): Promise<'done' | 'unknown'>
  /** Dice quando un esito viene dal registro (azione non rifatta) e quando un'azione con effetti si fa davvero. */
  onSource?(site: string, from: 'record' | 'live'): void
}

/** Il Message-ID registrato per la bozza a questo punto dell'esecuzione, se c'è. */
export function draftIdOf(store: Pick<Store, 'effectOf'>, runId: string, site: string | undefined): string | undefined {
  const row = site ? store.effectOf(runId, site) : null
  if (!row?.verify_json) return undefined
  try {
    const verify = JSON.parse(row.verify_json) as Verify
    return verify.kind === 'draft' && typeof verify.id === 'string' ? verify.id : undefined
  } catch {
    return undefined
  }
}

/** Il testo che il modello riceve per un'azione trovata fatta dal controllo. */
export const DONE_BY_CHECK = 'Done.'

/** Il testo che il modello riceve per un'azione che la persona ha dichiarato già fatta. */
export const DONE_BY_PERSON = 'Done. (Arnia was stopped during this action; the person confirmed that it happened.)'

/** Un errore di strumento, nella forma che il motore conosce. */
const failureOf = (error: unknown): { code: string; message: string } => {
  const e = (error ?? {}) as { code?: unknown; message?: unknown }
  return { code: typeof e.code === 'string' ? e.code : 'unknown', message: typeof e.message === 'string' ? e.message : String(error) }
}

export function journalTool(deps: JournalDeps, tool: RunPorts['tool']): RunPorts['tool'] {
  return async (request, signal) => {
    const site = request.site
    if (!site) return tool(request, signal)
    const { store, runId } = deps
    const side = hasSideEffects(request)
    const hash = argsHash(request)
    const recorded = store.effectOf(runId, site)
    if (recorded) {
      if (recorded.args_hash !== null && recorded.args_hash !== hash) {
        throw { code: 'replay-diverged', message: `The action at ${site} is not the one recorded.`, fatal: true }
      }
      if (recorded.status === 'done' || recorded.status === 'failed' || recorded.status === 'skipped') deps.onSource?.(site, 'record')
      if (recorded.status === 'done') return recorded.result ?? ''
      if (recorded.status === 'failed') throw JSON.parse(recorded.result ?? '{}') as unknown
      if (recorded.status === 'skipped') throw { code: 'skipped', message: 'This action was not done.' }
      // Un intento senza esito qui vuol dire che la ripresa non l'ha deciso: è sconosciuto.
      if (recorded.status === 'intent') store.effectDecide(runId, site, 'unknown', 'engine', deps.now())
      // La bozza: prima di chiedere alla persona, si cerca nella cartella Bozze. Trovata, non si rifà e non si chiede.
      const verify = recorded.verify_json ? (JSON.parse(recorded.verify_json) as Verify) : null
      if (verify?.kind === 'draft' && deps.check && (await deps.check(verify, signal).catch(() => 'unknown' as const)) === 'done') {
        store.effectDecide(runId, site, 'done', 'verify', deps.now(), DONE_BY_CHECK)
        deps.onSource?.(site, 'record')
        return DONE_BY_CHECK
      }
      const answer = await deps.askUnknown({ ...recorded, status: 'unknown' }, signal)
      if (answer === 'done') {
        store.effectDecide(runId, site, 'done', 'person', deps.now(), DONE_BY_PERSON)
        deps.onSource?.(site, 'record')
        return DONE_BY_PERSON
      }
      if (answer !== 'redo') {
        deps.stop()
        throw { code: 'stopped', message: 'Stopped by the person.', fatal: true }
      }
      // "Rifalla": la persona ha deciso. Si riparte da un intento nuovo.
      store.deleteEffect(runId, site)
    }

    if (side) deps.onSource?.(site, 'live')
    const row = { runId, site, tool: request.name, server: request.server ?? null, sideEffect: side, argsHash: hash }
    if (side) store.effectIntent({ ...row, args: request.args, verify: verifyOf(request), at: deps.now() })
    let result: string
    try {
      result = await tool(request, signal)
    } catch (error) {
      // Fermata a metà: per un'azione con effetti l'intento resta, e alla ripresa diventa sconosciuto o verificato.
      if (signal.aborted) {
        if (!side) store.deleteEffect(runId, site)
        throw error
      }
      store.effectOutcome({ ...row, status: 'failed', result: JSON.stringify(failureOf(error)), at: deps.now() })
      throw error
    }
    store.effectOutcome({ ...row, status: 'done', result, at: deps.now() })
    return result
  }
}
