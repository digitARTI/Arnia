// La zona Problemi: ciò che manca prima di poter eseguire; ogni voce porta al campo da sistemare.
import type { Problem } from '../../../shared/graph'
import type { Translate } from '../i18n'

export function Problems(props: {
  t: Translate
  problems: Problem[]
  text: (p: Problem) => string
  onGo: (request: { moduleId: string; fieldId?: string }) => void
}) {
  const { t, problems } = props
  return problems.length === 0 ? (
    <p>{t('problems.none')}</p>
  ) : (
    <>
      <p className="hint">{t('problems.hint')}</p>
      <ul className="problems">
        {problems.map((p, i) => (
          <li key={i}>
            <button
              type="button"
              // aria-disabled, non disabled: anche un problema senza modulo si raggiunge con Tab e si legge.
              aria-disabled={!p.moduleId || undefined}
              onClick={() => p.moduleId && props.onGo({ moduleId: p.moduleId, fieldId: p.fieldId })}
            >
              {props.text(p)}
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}
