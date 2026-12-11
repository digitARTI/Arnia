// La domanda su un effetto di cui Arnia non sa l'esito, dopo un arresto (docs/tappa-3.md 4.3, punto 6): Rifalla,
// Considerala fatta, Ferma. La usano il pannello (coda delle approvazioni) e la finestra del progetto (a mano).
import { useId, type ReactNode } from 'react'
import { Dialog } from '../Dialog'
import type { Translate } from '../i18n'

/** Un effetto di cui Arnia non sa l'esito (4.3): la persona sceglie. Il fuoco parte da "Ferma", la scelta che non rifà niente. */
export function UnknownEffectDialog(props: {
  t: Translate
  module: string
  tool: string
  args: unknown
  onAnswer(choice: 'redo' | 'done' | 'stop'): void
  onClose(): void
}): ReactNode {
  const { t } = props
  const textId = useId()
  const args = props.args === undefined || props.args === null ? '' : JSON.stringify(props.args, null, 2)
  return (
    <Dialog title={t('auto.unknown.title')} onClose={props.onClose}>
      <p id={textId}>{t('auto.unknown.text', { module: props.module, tool: props.tool })}</p>
      {args && (
        <>
          <h3>{t('auto.unknown.args')}</h3>
          <pre className="unknown-args">{args.length > 2000 ? `${args.slice(0, 1999)}…` : args}</pre>
        </>
      )}
      <div className="dialog-actions">
        <button type="button" aria-describedby={textId} onClick={() => props.onAnswer('redo')}>
          {t('auto.unknown.redo')}
        </button>
        <button type="button" aria-describedby={textId} onClick={() => props.onAnswer('done')}>
          {t('auto.unknown.done')}
        </button>
        <button type="button" data-autofocus aria-describedby={textId} onClick={() => props.onAnswer('stop')}>
          {t('auto.unknown.stop')}
        </button>
      </div>
    </Dialog>
  )
}
