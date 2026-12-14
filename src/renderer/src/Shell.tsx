// La radice della finestra principale: sceglie la pagina — Benvenuto, Progetti o Editor — e passa dall'una all'altra.
// L'editor (App) si monta solo nella sua pagina, con una chiave nuova per ogni progetto aperto.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { COMMANDS, matchesCommand, menuHandles, type CommandId } from '../../shared/commands'
import type { Lang } from '../../shared/modules'
import { DEFAULT_SETTINGS, type Settings } from '../../shared/settings'
import { App } from './App'
import { switchExperience, useExperience } from './experience/useExperience'
import { translator } from './i18n'
import { ProjectsPage } from './pages/ProjectsPage'
import { WelcomePage } from './pages/WelcomePage'
import { PageStatus } from './pages/PageStatus'
import { settingsDialog } from './dialogs/SettingsDialog'
import { bridgeServices, type Draft, type OpenedFile, type Services } from './services'
import { startPage, type Page } from './start-page'
import { isMac, stopper } from './util'

/** I comandi che valgono anche fuori dall'editor. */
const OUTSIDE: CommandId[] = ['projects', 'new', 'open', 'experience', 'settings', 'automations', 'welcome']

export function Shell(props: { lang: Lang; settings?: Settings; draft?: Draft; services?: Services | null }) {
  const services = useMemo(() => (props.services === undefined ? bridgeServices() : props.services), [props.services])
  const [settings, setSettings] = useState<Settings>(() => props.settings ?? DEFAULT_SETTINGS)
  const lang = settings.lang === 'system' ? props.lang : settings.lang
  const t = useMemo(() => translator(lang, settings.verbosity === 'brief'), [lang, settings.verbosity])
  const [page, setPage] = useState<Page | 'loading'>('loading')
  const [opened, setOpened] = useState<OpenedFile | undefined>()
  const [startWith, setStartWith] = useState<'describe' | undefined>()
  const [draft, setDraft] = useState<Draft | undefined>(props.draft)
  const [editorKey, setEditorKey] = useState(0)
  const [projectsAction, setProjectsAction] = useState<'new' | 'import' | undefined>()
  // Cambia a ogni arrivo sulla pagina Progetti: la pagina si rilegge, e Nuovo o Apri partono da capo.
  const [projectsKey, setProjectsKey] = useState(0)
  const [settingsOpen, setSettingsOpen] = useState(false)
  // Cambia quando cambia la cartella dei progetti: la pagina Progetti rilegge l'elenco, senza perdere il focus.
  const [dirVersion, setDirVersion] = useState(0)
  // La configurazione guidata riaperta dal menu Aiuto non crea progetti.
  const [welcomeAgain, setWelcomeAgain] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const { motion } = useExperience(settings.ui)

  const announce = useCallback((text: string) => {
    setAnnouncement((previous) => {
      if (previous !== text) return text
      setTimeout(() => setAnnouncement(text), 30)
      return ''
    })
  }, [])

  // Le impostazioni cambiate altrove (l'editor, il pannello) arrivano qui già salvate.
  useEffect(() => stopper(services?.onSettingsChanged?.((next) => setSettings(next))), [services])
  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])
  useEffect(() => {
    const root = document.documentElement
    if (settings.theme === 'system') delete root.dataset.theme
    else root.dataset.theme = settings.theme
    root.style.fontSize = { normal: '', large: '125%', larger: '150%' }[settings.textSize]
  }, [settings.theme, settings.textSize])

  // All'avvio: quale pagina, e quale progetto riaprire.
  useEffect(() => {
    let alive = true
    void (async () => {
      const forced = services?.projects ? await services.forcedStart?.().catch(() => null) : 'editor'
      const last = !forced && settings.onboarded && !props.draft && settings.lastProject && services?.projects
        ? await services.projects.open(settings.lastProject).catch(() => null)
        : null
      if (!alive) return
      if (last) setOpened({ path: last.path, text: last.text, origin: last.origin ?? undefined, ...(last.identity ? { identity: last.identity } : {}) })
      setPage(startPage({ onboarded: settings.onboarded, hasDraft: !!props.draft, lastProjectOpens: !!last, forceEditor: forced === 'editor' }))
    })()
    return () => {
      alive = false
    }
    // Solo all'avvio.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // A ogni pagina nuova (non l'editor, che ha il suo focus) il focus va sul titolo. Anche quando la pagina Progetti
  // si ridisegna da capo (Progetti chiesto mentre ci si è già): il fuoco era su un elemento che non c'è più.
  const shownPage = useRef<Page | 'loading' | null>(null)
  useEffect(() => {
    const samePage = shownPage.current === page
    shownPage.current = page
    if (page === 'loading' || page === 'editor') return
    // Stessa pagina ridisegnata: il fuoco va sul titolo solo se si è perso, non se l'ha già preso una finestra.
    if (samePage && document.activeElement && document.activeElement !== document.body) return
    const title = document.querySelector<HTMLElement>('[data-page-title]')
    title?.focus()
    // Il titolo a fuoco lo legge già lo screen reader: lo si annuncia solo se il fuoco non ci è arrivato,
    // altrimenti si sentirebbe due volte.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- l'annuncio del titolo segue il cambio di pagina, come il focus.
    if (title?.textContent && document.activeElement !== title) announce(title.textContent)
  }, [page, projectsKey, announce])

  const goProjects = useCallback(
    async (action?: 'new' | 'import' | 'welcome') => {
      // L'editor può aver cambiato le impostazioni: si rileggono.
      const fresh = await services?.getSettings().catch(() => null)
      if (fresh) setSettings(fresh)
      setDraft(undefined)
      if (action === 'welcome') {
        setWelcomeAgain(true)
        setPage('welcome')
        return
      }
      setProjectsAction(action)
      setProjectsKey((k) => k + 1)
      setPage('projects')
    },
    [services],
  )
  const openInEditor = useCallback((file: OpenedFile, how?: 'describe') => {
    setOpened(file)
    setStartWith(how)
    setDraft(undefined)
    setEditorKey((k) => k + 1)
    setPage('editor')
  }, [])

  const switchUi = () => {
    const ui = live.current.settings.ui === 'visual' ? 'essential' : 'visual'
    switchExperience(() => setSettings((s) => ({ ...s, ui })), live.current.motion)
    void services?.setSettings({ ui })
    announce(t(`settings.changed.ui.${ui}`))
  }
  const automations = typeof services?.automations?.onPendingCount === 'function' ? services.automations : undefined
  const openAutomations = () => (automations ? automations.openPanel({ view: 'automations' }) : announce(t('auto.panel.unavailable')))
  const changeSettings = (patch: Partial<Settings>) => {
    setSettings((s) => ({ ...s, ...patch }))
    void services?.setSettings(patch).then((next) => next && setSettings(next))
  }

  // Fuori dall'editor valgono solo alcuni comandi: Progetti, Nuovo, Apri, esperienza, impostazioni, automazioni.
  const live = useRef({ page, settings, motion, switchUi, openAutomations })
  useEffect(() => {
    live.current = { page, settings, motion, switchUi, openAutomations }
  })
  useEffect(() => {
    const run = (id: CommandId) => {
      if (live.current.page === 'editor' || live.current.page === 'loading') return
      if (id === 'new') void goProjects('new')
      else if (id === 'projects') void goProjects()
      else if (id === 'open') void goProjects(live.current.page === 'projects' ? 'import' : undefined)
      else if (id === 'experience') live.current.switchUi()
      else if (id === 'settings') setSettingsOpen(true)
      else if (id === 'welcome') void goProjects('welcome')
      else if (id === 'automations') live.current.openAutomations()
    }
    const onKey = (event: KeyboardEvent) => {
      const id = OUTSIDE.find((candidate) => matchesCommand(candidate, event, live.current.settings.shortcuts, isMac))
      if (!id || (isMac && menuHandles(id, event, live.current.settings.shortcuts))) return
      if (live.current.page === 'editor') return
      event.preventDefault()
      run(id)
    }
    window.addEventListener('keydown', onKey)
    const stopMenu = stopper(services?.onMenuCommand((id) => {
      if (id in COMMANDS && OUTSIDE.includes(id as CommandId)) run(id as CommandId)
    }))
    return () => {
      window.removeEventListener('keydown', onKey)
      stopMenu?.()
    }
  }, [services, goProjects, announce, t])

  if (page === 'loading') return <p className="visually-hidden">{t('page.loading')}</p>
  if (page === 'editor') {
    return <App key={editorKey} lang={props.lang} settings={settings} services={services} draft={draft} opened={opened} startWith={startWith} onProjects={services?.projects ? (action) => void goProjects(action) : undefined} />
  }
  return (
    <>
      {page === 'welcome' ? (
        <WelcomePage
          t={t}
          lang={lang}
          settings={settings}
          services={services}
          announce={announce}
          onChange={changeSettings}
          again={welcomeAgain}
          onDone={(file) => (file ? openInEditor(file) : void goProjects())}
        />
      ) : (
        <ProjectsPage
          key={projectsKey}
          t={t}
          lang={lang}
          services={services}
          announce={announce}
          onOpen={openInEditor}
          initialAction={projectsAction}
          busy={settingsOpen}
          refresh={dirVersion}
          footer={<PageStatus t={t} ui={settings.ui} onExperience={switchUi} onAutomations={openAutomations} onSettings={() => setSettingsOpen(true)} />}
        />
      )}
      {settingsOpen &&
        settingsDialog({
          t,
          settings,
          systemLang: props.lang,
          close: () => setSettingsOpen(false),
          changeSettings,
          announce: (text) => announce(text),
          automations: automations ? { services: automations } : undefined,
          projects: services?.projects,
          onProjectsDir: () => setDirVersion((v) => v + 1),
        })}
      <div className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>
    </>
  )
}
