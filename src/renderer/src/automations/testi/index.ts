// I testi delle automazioni, un file per pacchetto, uniti qui e agganciati a i18n.ts:
// così nessun pacchetto della tappa 3 tocca lo stesso file.
import { cartella } from './cartella'
import { email } from './email'
import { orario } from './orario'
import { schermate } from './schermate'
import { webhook } from './webhook'

export const automationTexts = {
  it: { ...orario.it, ...cartella.it, ...webhook.it, ...email.it, ...schermate.it },
  en: { ...orario.en, ...cartella.en, ...webhook.en, ...email.en, ...schermate.en },
} as const
