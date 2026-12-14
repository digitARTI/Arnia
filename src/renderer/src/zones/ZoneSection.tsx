// Una zona dell'editor: una sezione con il suo titolo, raggiungibile con F6.
import { useId, type MutableRefObject, type ReactNode } from 'react'
import type { Translate } from '../i18n'

export const ZONES = ['library', 'structure', 'documents', 'memory', 'properties', 'problems', 'log', 'diagram'] as const
export type Zone = (typeof ZONES)[number]
export type ZoneRefs = MutableRefObject<Partial<Record<Zone, HTMLElement | null>>>

export function ZoneSection(props: {
  zone: Zone
  t: Translate
  /** Ricorda la sezione per la zona, per portarci il fuoco con F6. */
  register: (zone: Zone, el: HTMLElement | null) => void
  wide?: boolean
  /** La zona dove sta il focus: nell'esperienza visiva si illumina. */
  current?: boolean
  children: ReactNode
}) {
  const headingId = useId()
  return (
    <section
      aria-labelledby={headingId}
      className={props.wide ? 'zone-wide' : undefined}
      data-zone={props.zone}
      data-current={props.current || undefined}
      tabIndex={-1}
      ref={(el) => props.register(props.zone, el)}
    >
      <h2 id={headingId}>{props.t(`zone.${props.zone}`)}</h2>
      {props.children}
    </section>
  )
}
