// Gli eventi di un'esecuzione, come li manda il motore, diventano ciò che la persona vede e sente:
// il disegno, i passi del Registro, gli annunci, il risultato. Qui non si esegue niente.
import { flushSync } from 'react-dom'
import type { Dispatch, SetStateAction } from 'react'
import type { RunEvent } from '../../../shared/engine'
import { builtinModules, ERROR_PORT, type Lang } from '../../../shared/modules'
import type { Project } from '../../../shared/project'
import { toolDef } from '../../../shared/tools'
import type { RunSignal } from '../experience/runView'
import type { Translate } from '../i18n'
import { clip, money, usesModel } from '../util'
import type { RunReport, RunStep } from './session'
import { errorReason, knowledgeText, memoryText, spentText } from './words'

export interface EventView {
  t: Translate
  lang: Lang
  project: Project
  /** I servizi AI noti all'interfaccia: nome e se sono sul computer. */
  profiles: { id: string; name: string; local: boolean }[]
  /** Un turno di conversazione: la risposta va nella conversazione. */
  chat: boolean
  /** Lettura frase per frase del testo che arriva. */
  speakStream: boolean
  portLabel(moduleId: string, portId: string, side: 'inputs' | 'outputs'): string
  announce(text: string, polite?: boolean, urgent?: boolean): void
  /** L'esito: in un caso di prova resta nel Registro senza essere annunciato. */
  conclude(text: string, urgent?: boolean): void
  /** Un messaggio nella conversazione, solo per un turno di conversazione. */
  say(role: 'agent' | 'note', text: string): void
  signal(next: RunSignal): void
  setSteps: Dispatch<SetStateAction<RunStep[]>>
  setResult: Dispatch<SetStateAction<string>>
  /** Dopo un'esecuzione fermata o interrotta, se ci sono moduli riusciti: si può riprendere. */
  hint(): void
}

/** Chi segue gli eventi di un'esecuzione: `handle` per ognuno, poi `report` dice com'è finita. */
export function followRun(view: EventView) {
  const { t, lang, project, announce, conclude, say, signal, setSteps, setResult } = view
  const moduleOf = (id?: string) => project.modules.find((m) => m.id === id)
  /** Il nome del modulo, seguito dal modulo del progetto incluso quando il passo viene da lì. */
  const fullName = (event: { moduleId: string; via?: string }): string =>
    [moduleOf(event.moduleId)?.name ?? event.moduleId, event.via].filter(Boolean).join(' › ')
  const reason = (event: Extract<RunEvent, { type: 'error' }>): string => errorReason(event, moduleOf, t)
  const report: RunReport = { outcome: 'none', outputs: [] }
  const final = { has: false, name: '', text: '' }
  /** I moduli riusciti in questa esecuzione (anche quelli tenuti da una ripresa). */
  let done = 0
  let warnedLocal = false
  // La lettura frase per frase: ciò che è arrivato ma non è ancora una frase intera.
  // Le frasi complete arrivate nello stesso momento si dicono insieme, così nessuna si perde;
  // Ferma o la fine della risposta cancellano ciò che non è ancora stato detto.
  const stream = {
    on: view.speakStream,
    pending: '',
    ready: '',
    spoke: false,
    timer: 0 as ReturnType<typeof setTimeout> | 0,
    cancel() {
      if (this.timer) clearTimeout(this.timer)
      this.timer = 0
      const unsaid = this.ready
      this.ready = ''
      return unsaid
    },
  }

  /** Un evento rigiocato dal registro dopo una ripresa (`replayed: true`): niente è stato rifatto. */
  const replayedNote = t('steps.replayed')

  const handle = (raw: RunEvent): void => {
    // `recovered` è un evento del motore (pacchetto R) che non sta in RunEvent: una ripresa dopo un arresto.
    const loose = raw as unknown as { type: string; kept?: unknown; replayed?: unknown }
    if (loose.type === 'recovered') {
      const kept = Array.isArray(loose.kept) ? loose.kept.filter((id): id is string => typeof id === 'string') : []
      const names = kept.map((id) => moduleOf(id)?.name ?? id).join(', ')
      const said = t('auto.detail.recovered', { name: names || project.name })
      setSteps((list) => [...list, { name: t('resume.title'), state: 'note', received: [], produced: '', note: said }])
      announce(said)
      return
    }
    if (loose.type === 'trimmed') {
      // Il testo di un file oltre il tetto è stato tagliato prima del modello: una riga, senza annuncio.
      const trimmed = raw as unknown as { moduleId: string; kept: number; total: number }
      const number = (n: number) => (Number.isFinite(n) ? n.toLocaleString(lang === 'it' ? 'it-IT' : 'en-GB') : '?')
      const note = t('auto.trimmed', { total: number(trimmed.total), kept: number(trimmed.kept) })
      setSteps((list) => [...list, { name: moduleOf(trimmed.moduleId)?.name ?? trimmed.moduleId, state: 'note', received: [], produced: '', note }])
      return
    }
    const replayed = loose.replayed === true
    const event = raw
    // Il disegno segue solo i moduli di questo progetto, non quelli di un progetto incluso.
    if (!(event as { via?: string }).via) {
      if (event.type === 'module-start') signal({ type: 'module', id: event.moduleId })
      else if (event.type === 'module-end') signal({ type: 'moduleEnd', id: event.moduleId })
      else if (event.type === 'step' && event.failure) signal({ type: 'failed', id: event.moduleId })
      else if (event.type === 'skipped') signal({ type: 'skipped', id: event.moduleId })
    }
    if (event.type === 'done') signal({ type: 'end', outcome: 'done' })
    else if (event.type === 'stopped') signal({ type: 'end', outcome: 'stopped' })
    else if (event.type === 'error') signal({ type: 'end', outcome: 'failed', at: event.moduleId })
    if (event.type === 'module-start') {
      const module = moduleOf(event.moduleId)
      if (module && (module.type === 'subagent' || module.type === 'loop')) announce(t('run.sub', { name: module.name }))
      if (!module || !usesModel(module)) return
      setResult('')
      const service = view.profiles.find((p) => p.id === module.config.profile)
      if (service && !service.local) {
        announce(t('run.modelRemote', { name: module.name, service: service.name }))
      } else {
        announce(t(service && !warnedLocal ? 'run.modelLocal' : 'run.model', { name: module.name }))
        warnedLocal = true
      }
    } else if (event.type === 'step') {
      const name = fullName(event)
      // Per un modulo di un progetto incluso il nome della strada si cerca tra i moduli che hanno strade.
      const innerRoute = (id: string) =>
        [ERROR_PORT, ...[...builtinModules.values()].flatMap((d) => d.outputs)].find((port) => port.id === id)?.label[lang] ?? id
      const route = !event.route ? '' : event.via ? innerRoute(event.route) : view.portLabel(event.moduleId, event.route, 'outputs')
      setSteps((list) => [
        ...list,
        {
          name,
          type: event.via ? undefined : moduleOf(event.moduleId)?.type,
          state: event.failure ? 'failed' : 'done',
          received: event.received,
          produced: event.produced,
          note:
            [
              event.failure ? t('steps.failed', { reason: reason(event.failure) }) : '',
              route ? t('steps.route', { port: route }) : '',
              event.edited ? t('steps.edited') : '',
              event.knowledge ? knowledgeText(event.knowledge, '', t) : '',
              event.memory ? memoryText(event.memory, t) : '',
              event.usage && event.usage.calls > 0 ? spentText(event.usage, t, lang) : '',
              replayed ? replayedNote : '',
            ]
              .filter(Boolean)
              .join(' ') || undefined,
        },
      ])
      if (event.knowledge) announce(knowledgeText(event.knowledge, name, t))
      if (event.failure) announce(t('failed.announce', { name, reason: reason(event.failure) }))
    } else if (event.type === 'values') {
      done++
    } else if (event.type === 'resumed') {
      const names = event.kept.map((id) => moduleOf(id)?.name ?? id).join(', ')
      setSteps((list) => [...list, { name: t('resume.title'), state: 'note', received: [], produced: '', note: t('resume.kept', { names }) }])
      announce(t('resume.announce', { names }))
    } else if (event.type === 'usage') {
      const limit = event.maxCostUsd === null ? '' : t('usage.limit', { max: money(event.maxCostUsd, lang) })
      setSteps((list) => [
        ...list,
        { name: t('usage.total'), state: 'note', received: [], produced: '', note: [spentText(event.total, t, lang), limit].filter(Boolean).join(' ') },
      ])
    } else if (event.type === 'retry') {
      setResult('')
      announce(t('retry.announce', { name: fullName(event), reason: reason(event.failure), attempt: String(event.attempt), of: String(event.of) }))
    } else if (event.type === 'fallback') {
      setResult('')
      const service = view.profiles.find((p) => p.id === event.profile)?.name ?? event.profile
      const values = { name: fullName(event), reason: reason(event.failure), service, model: event.model }
      const said = t(event.reason === 'cap' ? 'fallback.cap' : 'fallback.failed', values)
      setSteps((list) => [...list, { name: t('fallback.title'), state: 'note', received: [], produced: '', note: said }])
      announce(said)
    } else if (event.type === 'skipped') {
      setSteps((list) => [...list, { name: fullName(event), type: event.via ? undefined : moduleOf(event.moduleId)?.type, state: 'skipped', received: [], produced: '', note: t('steps.skipped') }])
    } else if (event.type === 'tool-start') {
      if (replayed) return void setResult('')
      const name = fullName(event)
      const arg = (key: string) => (typeof event.args[key] === 'string' ? clip(event.args[key], 120) : '')
      if (event.server) announce(t('tool.mcp', { name, tool: event.name, server: event.server }))
      else if (toolDef(event.name)) {
        announce(t(`tool.${toolDef(event.name)!.name}`, { name, path: arg('path') || '.', query: arg('query'), url: arg('url') }))
      }
      setResult('')
    } else if (event.type === 'tool') {
      const name = fullName(event)
      const tool = event.server ? `${event.name} (${event.server})` : (toolDef(event.name)?.label[lang] ?? event.name)
      const args = Object.entries(event.args)
        .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
        .join(', ')
      setSteps((list) => [
        ...list,
        { name: t('tool.step', { name, tool }), state: event.ok ? 'done' : 'failed', received: [args], produced: event.result, ...(replayed ? { note: replayedNote } : {}) },
      ])
      // Uno strumento rigiocato non è stato rifatto: non si annuncia di nuovo.
      if (replayed) return
      const write = event.name === 'write_file' && !event.server
      const owner = moduleOf(event.moduleId)?.name ?? event.moduleId
      if (event.ok && write) announce(t('approve.written', { name: owner, path: typeof event.args.path === 'string' ? event.args.path : '' }))
      else if (!event.ok && event.result.startsWith('Error: The user refused')) {
        // La persona ha rifiutato nella finestra di sistema del processo principale.
        announce(event.server ? t('mcp.refused', { name: owner, tool: event.name }) : write ? t('approve.refused', { name: owner }) : t('web.refused', { name: owner }))
      } else if (!event.ok && (event.server || toolDef(event.name))) {
        announce(t('tool.failed', { name, message: event.result.replace(/^Error: /, '') }))
      }
    } else if (event.type === 'delta') {
      // Il testo compare mentre arriva. Di solito si annuncia per intero alla fine;
      // con la lettura frase per frase si dice ogni frase appena è completa.
      setResult((text) => text + event.text)
      if (stream.on) {
        stream.pending += event.text
        const whole = /^[\s\S]*[.!?…:;](?=\s)|^[\s\S]*\n/.exec(stream.pending)
        if (whole && whole[0].trim()) {
          stream.ready = `${stream.ready} ${whole[0].trim()}`.trim()
          stream.pending = stream.pending.slice(whole[0].length)
          stream.spoke = true
          // La frase va sulla pagina subito: se la fine della risposta arrivasse prima del prossimo disegno,
          // il suo annuncio prenderebbe il posto di questo e lo screen reader non sentirebbe mai la frase.
          stream.timer ||= setTimeout(() => flushSync(() => announce(stream.cancel(), false)), 0)
        }
      }
    } else if (event.type === 'output') {
      Object.assign(final, { has: true, name: moduleOf(event.moduleId)?.name ?? '', text: event.text })
      report.outputs.push(event.text)
      setResult(event.text)
    } else if (event.type === 'done') {
      const hasOutput = project.modules.some((m) => m.type === 'output')
      if (view.chat) {
        say(final.has ? 'agent' : 'note', final.has ? final.text : t('chat.noAnswer'))
        announce(final.has ? t('chat.reply', { name: project.name, text: final.text }) : t('chat.noAnswer'))
      } else {
        conclude(
          final.has && stream.spoke
            ? t('run.doneSpoken', { name: final.name, rest: `${stream.cancel()} ${stream.pending.trim()}`.trim() }).trim()
            : final.has
              ? t('run.done', { name: final.name, text: final.text })
              : t(hasOutput ? 'run.doneNoOutput' : 'run.doneEmpty'),
        )
      }
      report.outcome = 'done'
    } else if (event.type === 'stopped') {
      stream.cancel()
      say('note', t('run.stopped'))
      if (done > 0) view.hint()
      conclude(t('run.stopped'))
      report.outcome = 'stopped'
    } else if (event.type === 'error') {
      stream.cancel()
      say('note', t('run.error', { reason: reason(event) }))
      if (done > 0) view.hint()
      conclude(t('run.error', { reason: reason(event) }), true)
      Object.assign(report, { outcome: 'error', reason: reason(event) })
    }
  }

  /** L'esecuzione è finita senza un evento finale: il motore si è fermato. */
  const lost = (): void => {
    if (report.outcome !== 'none') return
    stream.cancel()
    const text = t('run.engineStopped')
    signal({ type: 'end', outcome: 'failed' })
    say('note', text)
    if (done > 0) view.hint()
    conclude(text, true)
    Object.assign(report, { outcome: 'error', reason: text })
  }

  return { handle, lost, report, kept: (n: number) => void (done += n) }
}
