// La pagina Progetti: i progetti della cartella di Arnia.
import type { Translate } from '../i18n'
import type { OpenedFile } from '../services'
import { PageTitle } from './PageTitle'

export function ProjectsPage(props: { t: Translate; onOpen: (opened: OpenedFile) => void; initialAction?: 'new' }) {
  return (
    <main className="page page-projects">
      <PageTitle>{props.t('page.projects')}</PageTitle>
    </main>
  )
}
