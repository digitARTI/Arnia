// La configurazione guidata al primo avvio.
import type { Translate } from '../i18n'
import type { OpenedFile } from '../services'
import { PageTitle } from './PageTitle'

export function WelcomePage(props: { t: Translate; onDone: (opened: OpenedFile) => void }) {
  return (
    <main className="page page-welcome">
      <PageTitle>{props.t('page.welcome')}</PageTitle>
    </main>
  )
}
