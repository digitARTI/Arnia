// Il titolo di una pagina: riceve il focus quando si arriva, così lo screen reader dice dove si è.
import type { ReactNode, Ref } from 'react'

export function PageTitle({ children, id, ref }: { children: ReactNode; id?: string; ref?: Ref<HTMLHeadingElement> }) {
  return (
    <h1 ref={ref} id={id} className="page-title" data-page-title tabIndex={-1}>
      {children}
    </h1>
  )
}
