// La guida: come si lavora nell'editor, in cinque parti.
import type { ReactNode } from 'react'
import { Dialog } from '../Dialog'
import type { Translate } from '../i18n'

export function helpDialog(ctx: { t: Translate; close: () => void }): ReactNode {
  const { t, close } = ctx
  return (
    <Dialog title={t('help.title')} onClose={close}>
      <div className="guide" role="document" aria-label={t('help.title')} tabIndex={0} data-autofocus>
        {([1, 2, 3, 4, 5] as const).map((n) => (
          <div key={n} className="guide-part">
            <h3>{t(`help.${n}.h`)}</h3>
            <p>{t(`help.${n}.p`)}</p>
          </div>
        ))}
      </div>
      <div className="dialog-actions">
        <button type="button" onClick={close}>
          {t('help.close')}
        </button>
      </div>
    </Dialog>
  )
}
