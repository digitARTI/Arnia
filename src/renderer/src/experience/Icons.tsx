// Icone disegnate a mano, tutte con lo stesso tratto. Sono sempre accanto a un testo
// e restano nascoste agli screen reader.
import type { ReactNode } from 'react'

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
