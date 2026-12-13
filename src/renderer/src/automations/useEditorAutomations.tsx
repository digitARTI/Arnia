// Le automazioni viste dalla finestra del progetto (docs/tappa-3.md, 7.1): i comandi del menu Automazioni,
// il modulo per una nuova automazione dal progetto aperto, e l'avviso quando un'approvazione aspetta.
// Il pannello vero è un'altra finestra: qui si chiede solo al principale di aprirla.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Lang } from '../../../shared/modules'
import type { Project } from '../../../shared/project'
import type { Settings } from '../../../shared/settings'
import { templates } from '../../../shared/templates'
import type { Translate } from '../i18n'
import type { AutomationServices } from './api'
import { AutomationForm } from './AutomationForm'
import { stoppedText } from './words'

/** Un progetto nato da un template di automazione (3.15) porta con sé l'innesco e gli Ingressi da proporre. */
function presetOf(project: Project, lang: Lang) {
  const preset = templates(lang).find((x) => x.id === project.template)?.automation
  return preset ? { preset } : {}
}

export type EditorAutomationCommand = 'automations' | 'history' | 'approvals' | 'newAutomation' | 'pauseAutomations' | 'stopAll'

export function useEditorAutomations(ctx: {
  automations: AutomationServices | undefined
  t: Translate
  lang: Lang
  settings: Settings
  project: Project
  path: string | null
  /** L'annunciatore della finestra: testo, se resta nel registro, se è urgente. */
  announce: (text: string, keep?: boolean, urgent?: boolean) => void
  /** Il tasto che apre la coda, scritto come lo legge la persona. */
  approvalsKeys: string
  /** Vero se il servizio è su questo computer, `undefined` se non si sa. */
  localProfile?: (id: string) => boolean | undefined
}): { actions: Record<EditorAutomationCommand, () => void>; form: ReactNode } {
  const { automations, t, announce } = ctx
  const [form, setForm] = useState<{ firstActive: boolean } | null>(null)
  const live = useRef(ctx)
  useLayoutEffect(() => {
    live.current = ctx
  })

  // Un'approvazione nuova di un'automazione si dice una volta, con il tasto per raggiungerla; un conteggio che scende
  // tace. Le domande delle esecuzioni a mano contano nel numero ma non si annunciano: sono già aperte nella finestra.
  // Ciò che aspettava già quando si apre il progetto non è nuovo: lo si legge in silenzio all'inizio. Una conferma
  // la tiene anche il motore fra le sue domande (kind "confirm"): si conta una volta sola, come nella coda del pannello.
  // Una lettura che non riesce lascia le cose come stavano, invece di far riannunciare tutto alla prossima.
  useEffect(() => {
    if (!automations) return
    let seen: Set<string> | null = null
    let latest = 0
    let alive = true
    const read = async (): Promise<string[] | null> => {
      try {
        const [pending, confirms] = await Promise.all([automations.listPending(), automations.listConfirms()])
        return [...pending.filter((item) => item.kind !== 'confirm'), ...confirms].filter((item) => item.automationId).map((item) => item.id)
      } catch {
        return null
      }
    }
    const check = async (quiet: boolean) => {
      const asked = ++latest
      const away = await read()
      // Solo l'ultima lettura conta: due conteggi vicini non si annunciano due volte.
      if (!alive || asked !== latest || away === null) return
      const fresh = seen !== null && away.some((id) => !seen!.has(id))
      seen = new Set(away)
      if (quiet || !fresh) return
      const { t: tr, announce: say, approvalsKeys } = live.current
      const n = away.length
      say(n === 1 ? tr('auto.app.approvalWaiting', { keys: approvalsKeys }) : tr('auto.app.approvalsWaiting', { n: String(n), keys: approvalsKeys }), true)
    }
    void check(true)
    const stop = automations.onPendingCount(() => void check(false))
    return () => {
      alive = false
      stop()
    }
  }, [automations])

  const unavailable = () => announce(t('auto.panel.unavailable'), false)
  const actions: Record<EditorAutomationCommand, () => void> = {
    automations: () => (automations ? automations.openPanel({ view: 'automations' }) : unavailable()),
    history: () => (automations ? automations.openPanel({ view: 'history' }) : unavailable()),
    approvals: () => (automations ? automations.openPanel({ view: 'pending' }) : unavailable()),
    newAutomation: () => {
      if (!automations) return unavailable()
      void automations.list().then((list) => setForm({ firstActive: !list.items.some((item) => item.enabled) }))
    },
    pauseAutomations: () => {
      if (!automations) return unavailable()
      void (async () => {
        const paused = !(await automations.list()).paused
        await automations.pause(paused)
        announce(t(paused ? 'auto.panel.pausedNow' : 'auto.panel.resumedNow'))
      })()
    },
    stopAll: () => {
      if (!automations) return unavailable()
      void automations.stopAll().then(({ stopped }) => announce(stoppedText(stopped, t), true, true))
    },
  }

  const shown =
    form && automations ? (
      <AutomationForm
        t={t}
        lang={ctx.lang}
        now={Date.now}
        timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}
        automations={automations}
        mode={{ kind: 'new', project: ctx.project, sourcePath: ctx.path, ...presetOf(ctx.project, ctx.lang) }}
        notifyDefaults={ctx.settings.notify}
        webhookPort={ctx.settings.webhookPort}
        firstActive={form.firstActive}
        {...(ctx.localProfile ? { localProfile: ctx.localProfile } : {})}
        readProject={async () => (ctx.path ? { project: ctx.project, path: ctx.path } : null)}
        announce={(text) => announce(text)}
        onDone={() => {
          setForm(null)
          automations.openPanel({ view: 'automations' })
        }}
        onClose={() => setForm(null)}
      />
    ) : null

  return { actions, form: shown }
}
