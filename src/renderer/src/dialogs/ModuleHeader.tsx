// L'intestazione delle finestre aperte da un modulo (Domanda, Approvazione, Passo per passo):
// l'icona della famiglia, il nome e il tipo, come nella scheda. A vista è nascosta allo screen reader,
// che sente il modulo una volta sola, nella descrizione della finestra ("Da Controllo, Approvazione umana.").
import type { ReactNode } from 'react'
import { familyLabel, familyOf } from '../../../shared/families'
import { builtinModules, type Lang } from '../../../shared/modules'
import { FamilyIcon } from '../experience/Icons'
import type { Translate } from '../i18n'

/** Il modulo che chiede. `inside`: il Sotto-agente che lo contiene, se viene da un progetto incluso. */
export type AskingModule = { name: string; type: string; inside?: string }

function kindOf(lang: Lang, module: AskingModule) {
  const typeLabel = builtinModules.get(module.type)?.label[lang] ?? module.type
  const family = familyLabel(module.type, lang)
  const named = module.name !== typeLabel
  return { typeLabel, family, named }
}

export function ModuleHeader(props: { t: Translate; lang: Lang; module: AskingModule }) {
  const { t, lang, module } = props
  const { typeLabel, family, named } = kindOf(lang, module)
  return (
    <div className="module-header" aria-hidden="true" data-family={familyOf(module.type)}>
      <FamilyIcon family={familyOf(module.type)} />
      <div>
        <div className="module-header-name">{module.name}</div>
        <div className="module-header-kind">
          {named ? t('card.kind', { type: typeLabel, family }) : family}
          {module.inside ? ` · ${t('dialog.in', { inside: module.inside })}` : ''}
        </div>
      </div>
    </div>
  )
}

/** La frase per lo screen reader: "Da Controllo, Approvazione umana." */
export function fromText(t: Translate, lang: Lang, module: AskingModule): string {
  const { typeLabel, family, named } = kindOf(lang, module)
  const kind = named ? typeLabel : family
  return module.inside ? t('dialog.from.inner', { name: module.name, kind, inside: module.inside }) : t('dialog.from', { name: module.name, kind })
}

/** L'intestazione e la descrizione da dare a una finestra aperta da questo modulo. */
export function moduleAsk(t: Translate, lang: Lang, module: AskingModule): { header: ReactNode; description: string } {
  return { header: <ModuleHeader t={t} lang={lang} module={module} />, description: fromText(t, lang, module) }
}
