// Icone disegnate a mano, tutte con lo stesso tratto. Sono sempre accanto a un testo
// e restano nascoste agli screen reader.
import type { ReactNode } from 'react'
import type { Family } from '../../../shared/families'

const Icon = ({ children }: { children: ReactNode }) => (
  <svg className="icon" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" focusable="false">
    {children}
  </svg>
)

export const IconCommands = () => (
  <Icon>
    <path d="M3 5h9M3 10h6M3 15h5" />
    <circle cx="14.5" cy="12.5" r="3" />
    <path d="M16.7 14.7 18.5 16.5" />
  </Icon>
)

export const IconProjects = () => (
  <Icon>
    <path d="M3 4.5h5l1.5 2H17v9H3Z" />
    <path d="M3 8.5h14" />
  </Icon>
)

export const IconAdd = () => (
  <Icon>
    <path d="M10 2.5 16.5 6.25v7.5L10 17.5 3.5 13.75v-7.5Z" />
    <path d="M10 7v6M7 10h6" />
  </Icon>
)

export const IconRun = () => (
  <Icon>
    <path className="icon-fill" d="M6 3.8v12.4a.6.6 0 0 0 .9.5l9.8-6.2a.6.6 0 0 0 0-1L6.9 3.3a.6.6 0 0 0-.9.5Z" />
  </Icon>
)

export const IconStop = () => (
  <Icon>
    <rect className="icon-fill" x="4.5" y="4.5" width="11" height="11" rx="1.5" />
  </Icon>
)

export const IconExperience = () => (
  <Icon>
    <path d="M10 2.5 16.5 6.25v7.5L10 17.5 3.5 13.75v-7.5Z" />
    <path d="M10 2.5v15M3.5 6.25 16.5 13.75" />
  </Icon>
)

export const IconSettings = () => (
  <Icon>
    <path d="M3 5.5h6M13 5.5h4M3 14.5h3M10 14.5h7" />
    <circle cx="11" cy="5.5" r="2" />
    <circle cx="8" cy="14.5" r="2" />
  </Icon>
)

/** I disegni delle sei famiglie di moduli, sullo stesso reticolo di 20 delle altre icone. */
export const FAMILY_PATHS: Record<Family, string[]> = {
  // Parte: una freccia che entra.
  starts: ['M3 10h9', 'M8.5 6l4 4-4 4', 'M16 3.5v13'],
  // Pensa: una scintilla.
  thinks: ['M10 2.5v2.5M10 15v2.5M2.5 10H5M15 10h2.5', 'M10 7l1 2 2 1-2 1-1 2-1-2-2-1 2-1Z'],
  // Decide la strada: un bivio.
  paths: ['M3 10h4.5', 'M7.5 10c2.5 0 3.5-4.5 7.5-4.5', 'M7.5 10c2.5 0 3.5 4.5 7.5 4.5', 'M13.5 3.8l1.7 1.7-1.7 1.7M13.5 12.8l1.7 1.7-1.7 1.7'],
  // Agisce: un documento con una freccia.
  acts: ['M11.5 2.5H6a1.5 1.5 0 0 0-1.5 1.5v12A1.5 1.5 0 0 0 6 17.5h8a1.5 1.5 0 0 0 1.5-1.5V6.5Z', 'M11.5 2.5v4h4', 'M7.5 12h5M10.5 9.5 13 12l-2.5 2.5'],
  // Risponde: una bandiera.
  answers: ['M5 17.5V3', 'M5 3.5h9l-1.8 3.5 1.8 3.5H5'],
  // Componi e riusa: due blocchi uniti.
  compose: ['M3 3h6.5v6.5H3Z', 'M10.5 10.5H17V17h-6.5Z', 'M9.5 6.25h2.25a2 2 0 0 1 2 2v2.25'],
}

/** L'icona della famiglia di un modulo: sempre accanto al nome, nascosta agli screen reader. */
export const FamilyIcon = ({ family }: { family: Family }) => (
  <svg className={`fam-icon fam-${family}`} viewBox="0 0 20 20" aria-hidden="true" focusable="false" data-family={family}>
    {FAMILY_PATHS[family].map((d) => (
      <path key={d} d={d} />
    ))}
  </svg>
)

/** Le icone dei segni della scheda: lucchetto, mondo, schermo. */
export const IconSign = ({ sign }: { sign: 'asks' | 'review' | 'network' | 'local' }) => (
  <Icon>
    {sign === 'asks' && (
      <>
        <rect x="4.5" y="9" width="11" height="8" rx="1.5" />
        <path d="M7 9V6.5a3 3 0 0 1 6 0V9" />
      </>
    )}
    {sign === 'review' && (
      <>
        <circle cx="10" cy="10" r="7" />
        <path d="M6.8 10.2l2.2 2.2 4.2-4.6" />
      </>
    )}
    {sign === 'network' && (
      <>
        <circle cx="10" cy="10" r="7" />
        <path d="M3 10h14M10 3c2.4 2.8 2.4 11.2 0 14M10 3c-2.4 2.8-2.4 11.2 0 14" />
      </>
    )}
    {sign === 'local' && (
      <>
        <rect x="2.5" y="4" width="15" height="10" rx="1.5" />
        <path d="M7 17h6M10 14v3" />
      </>
    )}
  </Icon>
)
