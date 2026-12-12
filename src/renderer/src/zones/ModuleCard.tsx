// La scheda del modulo: famiglia, riceve → fa → consegna, e i segni. La stessa in Libreria,
// in Aggiungi modulo e in cima alle Proprietà. Allo screen reader arriva come una frase sola.
import { familyLabel, familyOf } from '../../../shared/families'
import { cardOf, type Sign } from '../../../shared/module-card'
import { builtinModules, type Lang } from '../../../shared/modules'
import { FamilyIcon, IconSign } from '../experience/Icons'
import type { Translate } from '../i18n'

export function ModuleCard(props: {
  t: Translate
  lang: Lang
  type: string
  /** Il nome dato al modulo nel progetto; senza, il titolo è il tipo. */
  name?: string
  signs: Sign[]
  /** Vero nella Libreria: i segni valgono per il tipo e si dicono al condizionale. */
  conditional: boolean
  /** L'id della frase per lo screen reader, quando un'altra parte la usa come descrizione. */
  spokenId?: string
}) {
  const { t, lang, type } = props
  const card = cardOf(type)
  const typeLabel = builtinModules.get(type)?.label[lang] ?? type
  const family = familyLabel(type, lang)
  const named = !!props.name && props.name !== typeLabel
  const title = named ? props.name! : typeLabel
  const signText = (sign: Sign) => t(sign !== 'local' && props.conditional ? `sign.${sign}.maybe` : `sign.${sign}`)
  const parts = { title, type: typeLabel, family: family.toLowerCase(), receives: card.receives[lang], does: card.detail ? `${card.does[lang]}. ${card.detail[lang].replace(/\.$/, '')}` : card.does[lang], delivers: card.delivers[lang] }
  const spoken = [t(named ? 'card.spokenNamed' : 'card.spoken', parts), ...props.signs.map((s) => `${signText(s)}.`)].join(' ')
  return (
    <div className="module-card" data-family={familyOf(type)}>
      <p className="visually-hidden" id={props.spokenId}>
        {spoken}
      </p>
      <div className="card-rows" aria-hidden="true">
        <div className="card-head">
          <FamilyIcon family={familyOf(type)} />
          <div>
            <div className="card-name">{title}</div>
            <div className="card-kind">{named ? t('card.kind', { type: typeLabel, family }) : family}</div>
          </div>
        </div>
        <dl className="card-rfc">
          <dt>{t('card.receives')}</dt>
          <dd>{card.receives[lang]}</dd>
          <dt>{t('card.does')}</dt>
          <dd>
            {card.does[lang]}
            {card.detail && <span className="card-detail">{card.detail[lang]}</span>}
          </dd>
          <dt>{t('card.delivers')}</dt>
          <dd>{card.delivers[lang]}</dd>
        </dl>
        {props.signs.length > 0 && (
          <ul className="card-signs">
            {props.signs.map((sign) => (
              <li key={sign} className="card-sign" data-sign={sign}>
                <IconSign sign={sign} />
                {signText(sign)}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
