// La zona Registro: il risultato dell'ultima esecuzione, i suoi passi e gli annunci fatti.
import type { Translate } from '../i18n'
import type { RunStep } from '../run/session'
import { clip } from '../util'

export function LogZone(props: { t: Translate; result: string; steps: RunStep[]; log: string[] }) {
  const { t, result, steps, log } = props
  return (
    <>
      {result && (
        <>
          <h3>{t('result.title')}</h3>
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- il risultato si raggiunge con Tab per leggerlo e copiarlo. */}
          <p className="result" tabIndex={0}>
            {result}
          </p>
        </>
      )}
      {steps.length > 0 && (
        <>
          <h3>{t('steps.title')}</h3>
          <ol className="steps">
            {steps.map((s, i) => (
              <li key={i} data-state={s.state} data-stamp={s.state ? t(`stamp.${s.state}`) : undefined}>
                <strong>{s.name}.</strong>{' '}
                {[
                  ...s.received.filter(Boolean).map((text) => t('steps.received', { text: clip(text, 300) })),
                  s.produced ? t('steps.produced', { text: clip(s.produced, 300) }) : '',
                  s.note ?? '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              </li>
            ))}
          </ol>
        </>
      )}
      {log.length === 0 ? (
        <p>{t('log.empty')}</p>
      ) : (
        <ol className="log">
          {log.map((entry, i) => (
            <li key={i}>{entry}</li>
          ))}
        </ol>
      )}
    </>
  )
}
