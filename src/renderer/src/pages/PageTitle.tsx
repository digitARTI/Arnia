// Il titolo di una pagina: riceve il focus quando si arriva, così lo screen reader dice dove si è.
import type { ReactNode } from 'react'

export function PageTitle(props: { children: ReactNode; id?: string }) {
  return (
    <h1 id={props.id} className="page-title" data-page-title tabIndex={-1}>
      {props.children}
    </h1>
  )
}
