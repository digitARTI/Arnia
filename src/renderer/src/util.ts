// Piccoli aiuti dell'editor, senza stato: testi, numeri, file e progetti di partenza.
import assistente from '../../../examples/assistente.arnia.json'
import { COMMANDS, type CommandId } from '../../shared/commands'
import { loadProject, type Project } from '../../shared/project'
import { newProjectId, type IdentityNotice } from '../../shared/project-files'
import type { Translate } from './i18n'
import type { Lang } from '../../shared/modules'

/**
 * L'avviso dei codici nuovi dati a un file aperto o letto (src/main/project-identity.ts), in parole; vuoto se non ce
 * n'erano o se è già stato dato. `includedBy`: il file è un progetto da includere in quel modulo.
 */
export function identityText(identity: IdentityNotice | undefined, t: Translate, includedBy?: IdentityNotice['modules'][number]): string {
  if (!identity || identity.told) return ''
  const included = (m: IdentityNotice['modules'][number]) => t(m.kind === 'loop' ? 'file.identity.loop' : 'file.identity.module', { module: m.name })
  const parts: string[] = []
  if (identity.project !== null) parts.push(includedBy === undefined ? t('file.identity', { name: identity.project }) : included(includedBy))
  for (const module of identity.modules) parts.push(included(module))
  return parts.join(' ')
}

export const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path
export const isMac = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform)
export const isWindows = typeof navigator !== 'undefined' && /win/i.test(navigator.platform)

/** Con che cosa si elimina un file a mano su questo sistema: la chiave del testo da usare. */
export function fileManagerKey(platform: string): 'files.manager.mac' | 'files.manager.win' | 'files.manager.other' {
  if (/mac/i.test(platform)) return 'files.manager.mac'
  if (/win/i.test(platform)) return 'files.manager.win'
  return 'files.manager.other'
}
export const COMMAND_IDS = Object.keys(COMMANDS) as CommandId[]

export function emptyProject(name: string): Project {
  return {
    format: 'arnia.project',
    version: 2,
    id: newProjectId(),
    name,
    description: '',
    modules: [],
    connections: [],
    permissions: { folders: [], tools: [], maxSteps: 20, maxCostUsd: null, maxMinutes: 10 },
  }
}

/** Il progetto d'esempio, ogni volta con un codice nuovo: due progetti nati dall'esempio non condividono i dati. */
export function initialProject(): Project {
  const loaded = loadProject(assistente)
  if (!loaded.ok) throw new Error(`Esempio non valido: ${loaded.details.join('; ')}`)
  return { ...loaded.project, id: newProjectId(), template: 'assistente' }
}

/** Accorcia un testo lungo, con i puntini alla fine. */
export const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

/** Una cifra in dollari: fino a sei decimali, perché una richiesta costa spesso molto meno di un centesimo. */
export const money = (value: number, lang: Lang): string => value.toLocaleString(lang, { minimumFractionDigits: 2, maximumFractionDigits: 6 })

/** Vero per i moduli che interrogano un modello: hanno un servizio e un modello da scegliere. */
export const usesModel = (module: { type: string }): boolean => module.type === 'model' || module.type === 'agent'

/** Ciò che un ascoltatore restituisce per smettere: una funzione, oppure niente (un finto nelle prove). */
export const stopper = (stop: unknown): (() => void) | undefined => (typeof stop === 'function' ? (stop as () => void) : undefined)
