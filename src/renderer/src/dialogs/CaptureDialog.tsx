import { useId } from 'react'
import { keysFromEvent } from '../../../shared/commands'
import { Dialog } from '../Dialog'
import type { Translate } from '../i18n'

// Aspetta la nuova combinazione di tasti per un comando. Tab ed Esc restano liberi,
// così dalla finestra si esce sempre.
export function CaptureDialog(props: {
  t: Translate
  title: string
  current: string
  canReset: boolean
  onKeys: (keys: string | null) => void
  onReset: () => void
  onClose: () => void
}) {
  const { t } = props
  const id = useId()
  return (
    <Dialog title={props.title} onClose={props.onClose}>
      <label htmlFor={id}>{t('keys.capture.label')}</label>
      <input
        id={id}
        data-autofocus
        readOnly
        value={props.current}
        aria-describedby={`${id}-help`}
        onKeyDown={(event) => {
          if (event.key === 'Tab' || event.key === 'Escape') return
          if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return
          event.preventDefault()
          event.stopPropagation()
          props.onKeys(keysFromEvent(event))
        }}
      />
      <p className="help" id={`${id}-help`}>
        {t('keys.capture.help')}
      </p>
      <div className="dialog-actions">
        {props.canReset && (
          <button type="button" onClick={props.onReset}>
            {t('keys.capture.reset')}
          </button>
        )}
        <button type="button" onClick={props.onClose}>
          {t('dialog.cancel')}
        </button>
      </div>
    </Dialog>
  )
}
