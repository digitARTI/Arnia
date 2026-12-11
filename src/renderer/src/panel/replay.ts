// Il Registro di un'esecuzione già finita, rifatto dagli eventi salvati nell'archivio con lo stesso codice
// dell'esecuzione in diretta (run/events.ts): così la cronologia usa le stesse parole. Niente si annuncia.
import type { RunEvent } from '../../../shared/engine'
import type { Lang } from '../../../shared/modules'
import { loadProject, type Project } from '../../../shared/project'
import type { Translate } from '../i18n'
import { followRun } from '../run/events'
import type { RunStep } from '../run/session'
import { emptyProject } from '../util'

export interface Replayed {
  steps: RunStep[]
  result: string
  /** Ciò che, in diretta, sarebbe stato annunciato: l'esito e le note. */
  log: string[]
}

/** Il progetto della copia, se il motore lo manda; altrimenti uno vuoto (i passi usano il codice del modulo). */
export function projectOf(snapshot: unknown, name: string): Project {
  if (snapshot !== undefined && snapshot !== null) {
    const loaded = loadProject(snapshot)
    if (loaded.ok) return loaded.project
  }
  return emptyProject(name)
}

export function replayEvents(events: Record<string, unknown>[], project: Project, t: Translate, lang: Lang): Replayed {
  let steps: RunStep[] = []
  let result = ''
  const log: string[] = []
  const keep = (text: string) => {
    if (text) log.push(text)
  }
  const follow = followRun({
    t,
    lang,
    project,
    profiles: [],
    chat: false,
    speakStream: false,
    portLabel: (_id, portId) => portId,
    announce: (text) => keep(text),
    conclude: (text) => keep(text),
    say: () => undefined,
    signal: () => undefined,
    setSteps: (next) => {
      steps = typeof next === 'function' ? next(steps) : next
    },
    setResult: (next) => {
      result = typeof next === 'function' ? next(result) : next
    },
    hint: () => undefined,
  })
  for (const raw of events) {
    const { seq: _seq, at: _at, ...event } = raw
    if (typeof event.type !== 'string') continue
    if (event.type === 'recovered') {
      // Ripresa dopo un arresto (pacchetto R): i moduli tenuti non si rifanno.
      const kept = Array.isArray(event.kept) ? event.kept.filter((id): id is string => typeof id === 'string') : []
      const names = kept.map((id) => project.modules.find((m) => m.id === id)?.name ?? id).join(', ')
      steps = [...steps, { name: t('resume.title'), state: 'note', received: [], produced: '', note: t('auto.detail.recovered', { name: names || project.name }) }]
      continue
    }
    try {
      follow.handle(event as unknown as RunEvent)
    } catch {
      // Un evento di una versione diversa non deve togliere il resto del Registro.
    }
  }
  return { steps, result, log }
}
