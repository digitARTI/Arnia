// La zona Moduli: i moduli da aggiungere, divisi per famiglia, con la scheda di quello scelto.
import type { Lang, ModuleDefinition } from '../../../shared/modules'
import type { Translate } from '../i18n'
import { ModuleChooser } from './ModuleChooser'

export function Library({ lang, t, onAdd }: { lang: Lang; t: Translate; onAdd: (def: ModuleDefinition) => void }) {
  return <ModuleChooser lang={lang} t={t} label={t('zone.library')} searchLabel={t('library.search')} onAdd={onAdd} />
}
