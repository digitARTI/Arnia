import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { DEFAULT_SETTINGS } from '../../shared/settings'
import { detectLang } from './i18n'
import { Panel, type PanelServices } from './panel/Panel'
import { Shell } from './Shell'
import { panelTargetOf } from './panel/target'
import { bridgeServices } from './services'
import './style.css'

const lang = detectLang(navigator.language)
// Le impostazioni si leggono prima di disegnare: l'app parte subito nella lingua scelta.
const bridge = bridgeServices()
const settings = await bridge?.getSettings().catch(() => undefined)
// La stessa pagina fa da pannello Automazioni quando il principale la apre con ?view=panel.
const target = panelTargetOf(location.search)
const root = createRoot(document.getElementById('root')!)
if (target) {
  const services = bridge?.automations ? ({ ...bridge, automations: bridge.automations } as PanelServices) : null
  root.render(
    <StrictMode>
      <Panel lang={lang} settings={settings ?? DEFAULT_SETTINGS} services={services} target={target} />
    </StrictMode>,
  )
} else {
  const draft = await bridge?.getDraft().catch(() => null)
  root.render(
    <StrictMode>
      <Shell lang={lang} settings={settings} draft={draft ?? undefined} />
    </StrictMode>,
  )
}
