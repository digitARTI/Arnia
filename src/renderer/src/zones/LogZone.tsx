// La zona Registro: il risultato dell'ultima esecuzione, i suoi passi e gli annunci fatti.
import { familyLabel, familyOf } from '../../../shared/families'
import type { Lang } from '../../../shared/modules'
import type { Settings } from '../../../shared/settings'
import { FamilyIcon } from '../experience/Icons'
import type { Translate } from '../i18n'
import type { RunStep } from '../run/session'
import { clip } from '../util'

export function LogZone(props: {
  t: Translate
  lang: Lang
  verbosity: Settings['verbosity']
  result: string
  steps: RunStep[]
  log: string[]
}) {
  const { t, lang, result, steps, log } = props
  return (
    <>
      {result && (
        <div className="result-box">
          <h3>{t('result.title')}</h3>
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- il risultato si raggiunge con Tab per leggerlo e copiarlo. */}
          <p className="result" tabIndex={0}>
            {result}
          </p>
        </div>
      )}
      {steps.length > 0 && (
        <>
          <h3>{t('steps.title')}</h3>
          <ol className="steps">
            {steps.map((s, i) => {
              // Con il dettaglio massimo il passo dice anche la famiglia del modulo.
              const head = s.type && props.verbosity === 'detailed' ? `${s.name}, ${familyLabel(s.type, lang).toLowerCase()}` : s.name
              return (
                <li key={i} data-state={s.state}>
                  <div className="step-head">
                    {s.type && <FamilyIcon family={familyOf(s.type)} />}
                    <strong>{head}.</strong>
                    {/* Lo stato a parole è solo da vedere: il testo del passo dice già com'è andato. */}
                    {s.state && (
                      <span className="step-state" aria-hidden="true" data-label={t(`stamp.${s.state}`)}>
                        <span className="step-dot" />
                      </span>
                    )}
                  </div>{' '}
                  <p className="step-body">
                    {[
                      ...s.received.filter(Boolean).map((text) => t('steps.received', { text: clip(text, 300) })),
                      s.produced ? t('steps.produced', { text: clip(s.produced, 300) }) : '',
                      s.note ?? '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  </p>
                </li>
              )
            })}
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
