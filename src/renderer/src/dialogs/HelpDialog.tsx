// La guida: come si lavora nell'editor, in cinque parti, una per scheda.
import { useState, type ReactNode } from 'react'
import { Dialog } from '../Dialog'
import type { Translate } from '../i18n'
import { Tabs } from '../Tabs'

const PARTS = ['1', '2', '3', '4', '5'] as const
type Part = (typeof PARTS)[number]

function Guide(props: { t: Translate; close: () => void }): ReactNode {
  const { t, close } = props
  const [part, setPart] = useState<Part>('1')
  return (
    <Dialog title={t('help.title')} onClose={close}>
      <Tabs
        label={t('help.title')}
        orientation="horizontal"
        listClassName="tabs-row"
        panelClassName="tabs-panel guide"
        autofocus
        tabs={PARTS.map((n) => ({ id: n, label: t(`help.${n}.h`) }))}
        selected={part}
        onSelect={setPart}
      >
        {/* Un documento che prende il fuoco: lo screen reader passa da solo in modalità lettura, e il testo
            si scorre con le frecce. Il titolo resta dentro: si salta da un titolo all'altro. */}
        <div role="document" tabIndex={0} aria-label={t(`help.${part}.h`)} className="guide-part">
          <h3>{t(`help.${part}.h`)}</h3>
          <p>{t(`help.${part}.p`)}</p>
        </div>
      </Tabs>
      <div className="dialog-actions">
        <button type="button" onClick={close}>
          {t('help.close')}
        </button>
      </div>
    </Dialog>
  )
}

export function helpDialog(ctx: { t: Translate; close: () => void }): ReactNode {
  return <Guide t={ctx.t} close={ctx.close} />
}
