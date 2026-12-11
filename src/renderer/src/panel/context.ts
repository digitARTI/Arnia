// Ciò che le schede del pannello Automazioni hanno in comune.
import type { Lang } from '../../../shared/modules'
import { describeInstant } from '../../../shared/schedule'
import type { AutomationItem, AutomationServices } from '../automations/api'
import type { Translate } from '../i18n'

export type PanelTab = 'automations' | 'history' | 'pending'
export const PANEL_TABS: readonly PanelTab[] = ['automations', 'history', 'pending']

/** Un solo annunciatore, come nell'editor: cortese per tutto, urgente per ciò che ferma il lavoro. */
export type PanelAnnounce = (text: string, urgent?: boolean) => void

export interface PanelContext {
  t: Translate
  lang: Lang
  now: () => number
  timeZone: string
  announce: PanelAnnounce
  automations: AutomationServices
}

/** Un istante in parole nel fuso della persona: "lunedì 14 dicembre alle 8:30". */
export const when = (ctx: Pick<PanelContext, 'lang' | 'now' | 'timeZone'>, utc: number): string => describeInstant(utc, ctx.timeZone, ctx.lang, ctx.now())

/** Il nome di un'automazione dal suo codice; un'esecuzione senza automazione è "a mano". */
export const automationName = (items: readonly AutomationItem[], id: string | null | undefined, fallback: string): string =>
  (id ? items.find((i) => i.id === id)?.name : undefined) ?? fallback
