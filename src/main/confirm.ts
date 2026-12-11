// Le finestre di sistema del processo principale: le conferme di sicurezza e la domanda sulle modifiche
// non salvate. Uno script dell'interfaccia non può simularle né rispondere al posto della persona.
import { dialog, type BrowserWindow } from 'electron'
import type { Confirmation } from './gate'
import { devEnv } from './dev'
import { fill, type Texts } from './texts'
import { notifyIfAway } from './notify'

/** Quanto testo mostrare in una conferma. */
const clip = (text: string, max = 1500) => (text.length > max ? `${text.slice(0, max)}…` : text)

const bullets = (lines: string[]) => lines.map((line) => `- ${line}`).join('\n')

/** I testi delle conferme delle automazioni (pacchetto S): attivare, spegnere le domande, "Approvato". */
function automationMessage(texts: Texts, q: Extract<Confirmation, { kind: 'automation' | 'automation-effects' | 'review' }>): [string, string] {
  if (q.kind === 'automation') {
    return [
      fill(texts.automation, q),
      fill(texts.automationDetail, { trigger: bullets(q.trigger), lines: bullets(q.lines), effects: q.effects ? texts.automationAsks : texts.automationFree }) +
        (q.cycle && q.cycle.length > 0 ? `\n\n${fill(texts.automationCycle, { folders: bullets(q.cycle) })}` : ''),
    ]
  }
  if (q.kind === 'automation-effects') return [fill(texts.automationEffects, q), texts.automationEffectsDetail]
  return [texts.review, fill(texts.reviewDetail, { text: clip(q.text, 600) })]
}

/**
 * Chiede con una finestra di sistema. `parent`: la finestra sopra cui aprirla; senza (nessuna finestra aperta)
 * la finestra di sistema si apre da sola. Solo in sviluppo, ARNIA_CONFERME=si oppure =no risponde da sé.
 */
export function createConfirm(t: () => Texts, parent: () => BrowserWindow | null) {
  const fixedAnswer = devEnv('ARNIA_CONFERME')
  return async (q: Confirmation): Promise<boolean> => {
    const texts = t()
    // Una richiesta di uno strumento con la finestra in secondo piano: lo dice una notifica (prima lo faceva l'interfaccia).
    const win = parent()
    if (q.kind === 'write' || q.kind === 'server-tool' || q.kind === 'site' || q.kind === 'move' || q.kind === 'draft') {
      const target = q.kind === 'write' ? q.path : q.kind === 'server-tool' ? q.tool : q.kind === 'site' ? q.site : q.kind === 'move' ? q.from : q.to
      notifyIfAway(win, fill(texts.askNotify, q), target)
    }
    if (fixedAnswer === 'si' || fixedAnswer === 'no') {
      console.log(`[prova] conferma ${q.kind}: ${fixedAnswer}`)
      return fixedAnswer === 'si'
    }
    const [message, detail] =
      q.kind === 'write'
        ? [fill(texts.write, q), fill(texts.writeDetail, { content: clip(q.content) })]
        : q.kind === 'move'
          ? [fill(texts.move, q), fill(texts.moveDetail, q)]
          : q.kind === 'draft'
            ? [fill(texts.draft, q), fill(texts.draftDetail, { subject: q.subject, text: clip(q.text) })]
            : q.kind === 'server-tool'
          ? [fill(texts.serverTool, q), fill(texts.serverToolDetail, { args: clip(JSON.stringify(q.args, null, 2)) })]
          : q.kind === 'site'
            ? [fill(texts.site, q), fill(texts.siteDetail, { url: clip(q.url) })]
            : q.kind === 'server-command'
              ? [fill(texts.serverCommand, q), fill(texts.serverCommandDetail, { command: clip(q.command) })]
              : q.kind === 'server-always'
                ? [fill(texts.serverAlways, q), fill(texts.serverAlwaysDetail, q)]
                : q.kind === 'consent'
                  ? [fill(texts.consent, q), fill(texts.consentDetail, { lines: bullets(q.lines) })]
                  : automationMessage(texts, q)
    if (win && !win.isFocused()) win.flashFrame(true)
    const options = {
      type: ['server-command', 'consent', 'automation', 'automation-effects'].includes(q.kind) ? ('warning' as const) : ('question' as const),
      message,
      detail,
      buttons: [texts.allow, texts.refuse],
      // Invio e Esc scelgono "Rifiuta": consentire richiede una scelta esplicita.
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    }
    const { response } = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)
    if (win && !win.isDestroyed()) win.flashFrame(false)
    return response === 0
  }
}

/** Salvare, non salvare o annullare: 0, 1 o 2. */
export function askUnsaved(win: BrowserWindow | null, t: Texts, name: string): number {
  const options = {
    type: 'warning' as const,
    message: t.unsaved.replace('{name}', name),
    detail: t.unsavedDetail,
    buttons: [t.save, t.discard, t.cancel],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  }
  return win ? dialog.showMessageBoxSync(win, options) : dialog.showMessageBoxSync(options)
}
