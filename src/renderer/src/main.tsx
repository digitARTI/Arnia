import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { detectLang } from './i18n'
import { bridgeServices } from './services'
import './style.css'

const lang = detectLang(navigator.language)
// Le impostazioni si leggono prima di disegnare: l'app parte subito nella lingua scelta.
const bridge = bridgeServices()
const settings = await bridge?.getSettings().catch(() => undefined)
const draft = await bridge?.getDraft().catch(() => null)
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App lang={lang} settings={settings} draft={draft ?? undefined} />
  </StrictMode>,
)
