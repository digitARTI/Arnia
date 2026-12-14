// Ciò che accade durante un'esecuzione, detto a parole: spesa, conoscenza trovata, memoria, errori, esito dei casi.
import type { Verdict } from '../../../shared/cases'
import type { Plan } from '../../../shared/describe'
import type { MemorySummary, RunEvent, Usage } from '../../../shared/engine'
import type { KnowledgeSummary } from '../../../shared/knowledge'
import { reasonText } from '../zones/Documents'
import type { ModelTestResult } from '../../../shared/modeltest'
import type { Lang } from '../../../shared/modules'
import { MEMORY_MAX_CHARS } from '../../../shared/memory'
import type { Project } from '../../../shared/project'
import type { Translate } from '../i18n'
import type { LlmFailure } from '../services'
import { money } from '../util'
import type { RunReport } from './session'

type ErrorEvent = Extract<RunEvent, { type: 'error' }>
/** Il modulo del progetto eseguito, cercato per identificativo. */
type ModuleOf = (id?: string) => { name: string; type: string } | undefined

/** Quanto è stato usato un modello, in parole: richieste, token e spesa. */
export const spentText = (u: Usage, t: Translate, lang: Lang): string => {
  const n = (value: number) => value.toLocaleString(lang, { useGrouping: 'always' as unknown as boolean })
  const cost =
    u.cost === null
      ? t('usage.cost.unknown')
      : u.cost === 0
        ? t('usage.cost.none')
        : t('usage.cost', { amount: money(u.cost, lang) })
  return t(u.calls === 1 ? 'usage.step.one' : 'usage.step', {
    calls: n(u.calls),
    input: n(u.inputTokens),
    output: n(u.outputTokens),
    estimated: u.measured ? '' : t('usage.estimated'),
    cost,
  })
}

/** Che cosa ha trovato un modulo Conoscenza, con i limiti incontrati. Senza nome è la nota del passo. */
export const knowledgeText = (k: KnowledgeSummary, name: string, t: Translate): string => {
  const n = (value: number) => String(value)
  const names = (list: string[], count: number) => [...list, ...(count > list.length ? [t('knowledge.more')] : [])].join(', ')
  const head =
    k.files === 0
      ? t('knowledge.empty', { name })
      : k.mode === 'all'
        ? t('knowledge.all', { name, docs: n(k.used.length), files: n(k.files) })
        : k.passages === 0
          ? t('knowledge.none', { name, files: n(k.files) })
          : t('knowledge.search', { name, files: n(k.files), passages: n(k.passages), docs: k.used.join(', ') })
  return [
    name ? head : head.replace(/^: /, '').replace(/^./, (c) => c.toUpperCase()),
    k.tooLargeCount > 0 ? t('knowledge.tooLarge', { n: n(k.tooLargeCount), names: names(k.tooLarge, k.tooLargeCount) }) : '',
    k.notTextCount > 0 ? t('knowledge.notText', { n: n(k.notTextCount), names: names(k.notText, k.notTextCount) }) : '',
    // Solo i Documenti del progetto: gli altri motivi, e i documenti letti solo in parte.
    k.unreadCount
      ? t('knowledge.unread', {
          n: n(k.unreadCount),
          names: names(
            (k.unread ?? []).map((u) => {
              const why = reasonText(t, u.reason)
              return `${u.name} (${u.partial ? t('documents.partial', { reason: why }) : why})`
            }),
            k.unreadCount,
          ),
        })
      : '',
    k.truncated ? t('knowledge.truncated') : '',
    k.cut ? t('knowledge.cut', { max: n(k.maxChars) }) : '',
    // Solo i Documenti del progetto: l'archivio ancora in lettura, e come si è cercato per significato.
    k.reading ? t('knowledge.reading', { ready: n(k.files), total: n(k.files + k.reading) }) : '',
    k.vectors === 'memoria' ? t('knowledge.vectors.memoria') : '',
    k.vectors === 'assenti' ? t('knowledge.vectors.assenti') : '',
  ]
    .filter(Boolean)
    .join(' ')
}

/**
 * Che cosa ha fatto un passo di Ricordi (quanti ricordi, da quale quaderno) o di Salva nella memoria (dove, se tagliato).
 * «Solo per parole» si dice solo quando i vettori mancavano: senza `vectors` la ricerca per significato non serviva.
 */
export const memoryText = (m: MemorySummary, t: Translate): string => {
  const notebook = m.notebook
  if (m.recalled !== undefined) {
    const key = m.recalled === 0 ? 'none' : m.recalled === 1 ? 'one' : 'other'
    return [t(`memory.step.recalled.${key}`, { n: String(m.recalled), notebook }), m.vectors === 'assenti' ? t('memory.step.words') : '']
      .filter(Boolean)
      .join(' ')
  }
  if (m.held) return t('memory.step.held', { notebook })
  if (!m.saved) return t('memory.step.empty', { notebook })
  return [t('memory.step.saved', { notebook }), m.cut ? t('memory.step.cut', { max: String(MEMORY_MAX_CHARS) }) : ''].filter(Boolean).join(' ')
}

/** Perché un modulo si è fermato, con i tentativi fatti. */
export const errorReason = (event: ErrorEvent, moduleOf: ModuleOf, t: Translate): string =>
  [errorWhy(event, moduleOf, t), event.attempts ? t('run.error.attempts', { n: String(event.attempts) }) : ''].filter(Boolean).join(' ')

const errorWhy = (event: ErrorEvent, moduleOf: ModuleOf, t: Translate): string => {
  const module = [moduleOf(event.moduleId)?.name ?? '', event.via].filter(Boolean).join(' › ')
  // Il limite di spesa ferma prima della richiesta un modulo che usa un servizio in rete senza prezzo.
  if (event.code === 'max-cost' && event.cause === 'no-price') return t('run.error.no-price', { module })
  if (event.code !== 'module') return t(`run.error.${event.code}`, { module, message: event.code === 'missing-data' ? String(event.cause) : '' })
  const cause = event.cause as Partial<LlmFailure> | undefined
  const message = cause?.message ?? String(event.cause)
  if (cause?.code === 'folder-not-approved') return t('run.error.folder', { module })
  // Errori di programma del processo principale: non devono succedere.
  if (cause?.code === 'unknown-run' || cause?.code === 'bad-request' || cause?.code === 'unknown-module') {
    return t('run.error.internal', { module, code: cause.code })
  }
  if (cause?.code === 'not-found' && moduleOf(event.moduleId)?.type === 'knowledge') return t('run.error.folderGone', { module })
  // I Documenti del progetto (Conoscenza): il processo fermo, arreso, o un progetto ancora senza archivio.
  if (cause?.code === 'documents-stopped') return t('run.error.documentsStopped', { module })
  if (cause?.code === 'documents-unavailable') return t('run.error.documentsUnavailable', { module })
  if (cause?.code === 'not-available') return t('run.error.documentsMissing', { module })
  // La memoria: un nome di quaderno che non si può usare (lo dicono anche i Problemi), l'archivio che ora non c'è.
  if (cause?.code === 'bad-notebook') return t('run.error.badNotebook', { module })
  if (cause?.code === 'memory-unavailable') return t('run.error.memoryUnavailable', { module })
  const server = String((cause as { server?: unknown } | undefined)?.server ?? '')
  if (cause?.code === 'server-missing') return t('run.error.serverMissing', { module, server })
  if (cause?.code === 'server-failed') return t('run.error.serverFailed', { module, server, message })
  if (cause?.code === 'http' && /tool/i.test(message) && /support/i.test(message)) return t('run.error.noTools', { module })
  if (cause?.code === 'unreachable') return t('run.error.unreachable', { module })
  if (cause?.code === 'unknown-profile') return t('run.error.unknown-profile', { module })
  if (cause?.status === 401 || cause?.status === 403) return t('run.error.auth', { module })
  if (cause?.code === 'http') return t('run.error.http', { module, message })
  return t('run.error.other', { module, message })
}

/** Perché un caso di prova non è riuscito; vuoto se è riuscito. */
export const caseWhy = (run: RunReport, verdict: Verdict, t: Translate): string =>
  run.outcome === 'stopped'
    ? t('cases.why.stopped')
    : run.outcome === 'error'
      ? t('cases.why.error', { reason: run.reason ?? '' })
      : [
          verdict.empty ? t('cases.why.empty') : '',
          verdict.missing.length > 0 ? t('cases.why.missing', { list: verdict.missing.join(', ') }) : '',
          verdict.unwanted.length > 0 ? t('cases.why.unwanted', { list: verdict.unwanted.join(', ') }) : '',
        ]
          .filter(Boolean)
          .join(' ')

/** L'annuncio di un progetto creato da una descrizione: che cosa sa fare e quanto resta da sistemare. */
export const describedText = (plan: Plan, next: Project, todo: number, t: Translate): string => {
  const parts = [
    plan.readFiles || plan.writeFiles ? t('describe.part.readFiles') : '',
    plan.writeFiles ? t('describe.part.writeFiles') : '',
    plan.web ? t('describe.part.web') : '',
    plan.documents ? t('describe.part.documents') : '',
    plan.conditionWords ? t('describe.part.condition', { words: plan.conditionWords }) : '',
    plan.approval ? t('describe.part.approval') : '',
  ].filter(Boolean)
  return [
    t('describe.created', {
      name: next.name,
      modules: String(next.modules.length),
      what: parts.length > 0 ? t('describe.what', { parts: parts.join('; ') }) : t('describe.what.plain'),
    }),
    todo === 0 ? '' : t(todo === 1 ? 'describe.todo.one' : 'describe.todo.other', { n: String(todo) }),
    t('describe.check'),
  ]
    .filter(Boolean)
    .join(' ')
}

/** L'esito della prova di un modello: che cosa sa fare e se va bene per un agente. */
export const modelTestText = (r: ModelTestResult, model: string, t: Translate): string => {
  const yesNo = (value: boolean) => t(value ? 'mt.yes' : 'mt.no')
  const verdict = [
    !r.answers ? t('mt.silent') : r.followsInstructions ? t('mt.fit') : t('mt.unfit'),
    r.answers ? t(r.tools ? 'mt.tools.yes' : 'mt.tools.no') : '',
  ]
    .filter(Boolean)
    .join(' ')
  return `${t('mt.result', {
    model,
    seconds: String(r.seconds),
    instructions: yesNo(r.followsInstructions),
    structured: yesNo(r.structured),
    tools: yesNo(r.tools),
  })} ${verdict}`
}

/** Perché la prova di un modello non è riuscita. */
export const modelTestFailure = (error: unknown, module: { name: string }, t: Translate): string => {
  const cause = error as Partial<LlmFailure>
  return cause?.code === 'unreachable'
    ? t('run.error.unreachable', { module: module.name })
    : cause?.status === 401 || cause?.status === 403
      ? t('run.error.auth', { module: module.name })
      : t('run.error.other', { module: module.name, message: cause?.message ?? String(error) })
}
