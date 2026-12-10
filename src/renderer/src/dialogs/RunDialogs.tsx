// Le domande che un'esecuzione fa alla persona: passo dopo passo, revisione, permesso, ingresso.
// E la conversazione con l'agente.
import type { Dispatch, MutableRefObject, ReactNode, SetStateAction } from 'react'
import { builtinModules, definitionOf, type Lang } from '../../../shared/modules'
import type { Project } from '../../../shared/project'
import { ChatDialog, type ChatLine } from '../Chat'
import { Dialog, PromptDialog, ReviewDialog, StepDialog } from '../Dialog'
import type { Translate } from '../i18n'
import type { Approval, InputRequest, ReviewAsk, RunSession, StepAsk } from '../run/session'
import { clip } from '../util'
import type { Announce } from './common'

/** Senza domande aperte restituisce undefined: decide chi chiama. */
export function runDialog(ctx: {
  t: Translate
  lang: Lang
  project: Project
  stepAsk: StepAsk | null
  review: ReviewAsk | null
  approval: Approval | null
  inputRequest: InputRequest | null
  runRef: MutableRefObject<RunSession | null>
  nameOf: (id: string) => string
  setInputRequest: (value: InputRequest | null) => void
}): ReactNode | undefined {
  const { t, lang, project, stepAsk, review, approval, inputRequest, runRef, nameOf, setInputRequest } = ctx
  if (stepAsk) {
    const module = project.modules.find((m) => m.id === stepAsk.moduleId)
    const told = { name: module?.name ?? stepAsk.moduleId, type: (module && definitionOf(builtinModules, module)?.label[lang]) || '' }
    const received = stepAsk.received.filter(Boolean).map((text) => clip(text, 300))
    return (
      <StepDialog
        key={`step-${stepAsk.turn}`}
        title={t('step.title', { name: told.name })}
        message={t(received.length > 0 ? 'step.next' : 'step.nothing', told)}
        received={received}
        receivedTitle={t('step.receives')}
        keysText={t('step.keys')}
        goText={t('step.go')}
        allText={t('step.all')}
        stopText={t('review.stop')}
        onAnswer={(answer) => {
          const session = runRef.current
          if (answer === 'stop') session?.controller.abort()
          if (answer === 'all' && session) session.stepping = false
          session?.resolveStep?.(answer !== 'stop')
        }}
      />
    )
  }
  if (review) {
    return (
      <ReviewDialog
        key={`review-${review.turn}`}
        title={t('review.title', { name: review.name })}
        message={review.message}
        label={t(review.allowEdit ? 'review.text.edit' : 'review.text')}
        text={review.text}
        allowEdit={review.allowEdit}
        keysText={t('review.keys')}
        yesText={t('review.yes')}
        noText={t('review.no')}
        stopText={t('review.stop')}
        onAnswer={(verdict) => {
          const session = runRef.current
          if (verdict === null) session?.controller.abort()
          session?.resolveReview?.(verdict)
        }}
      />
    )
  }
  if (approval) {
    const answer = (allowed: boolean) => runRef.current?.resolveApproval?.(allowed)
    return (
      <Dialog
        title={
          approval.tool
            ? t('mcp.approve.title', { name: nameOf(approval.moduleId), tool: approval.tool.name })
            : t('approve.title', { name: nameOf(approval.moduleId) })
        }
        onClose={() => answer(false)}
      >
        <p tabIndex={0} data-autofocus>
          {approval.tool
            ? t('mcp.approve.text', { tool: approval.tool.name, server: approval.tool.server })
            : t('approve.text', { path: approval.path, n: String(approval.content.length) })}
        </p>
        <h3>{t(approval.tool ? 'mcp.approve.args' : 'approve.content')}</h3>
        <pre className="preview" tabIndex={0}>
          {clip(approval.content, 2000)}
        </pre>
        <div className="dialog-actions">
          <button type="button" onClick={() => answer(true)}>
            {t('approve.yes')}
          </button>
          <button type="button" onClick={() => answer(false)}>
            {t('approve.no')}
          </button>
        </div>
      </Dialog>
    )
  }
  if (inputRequest) {
    const answer = (value: string | null) => {
      setInputRequest(null)
      runRef.current?.resolveInput?.(value)
    }
    return (
      <PromptDialog
        key="input"
        title={t('input.title', { name: nameOf(inputRequest.moduleId) })}
        label={inputRequest.question}
        initial=""
        okText={t('dialog.ok')}
        cancelText={t('dialog.cancel')}
        onClose={() => answer(null)}
        onSubmit={answer}
      />
    )
  }
  return undefined
}

export function chatDialog(ctx: {
  t: Translate
  project: Project
  chatLines: ChatLine[]
  running: boolean
  setChatLines: Dispatch<SetStateAction<ChatLine[]>>
  doRun: (message: string) => unknown
  doStop: () => void
  newChat: () => void
  announce: Announce
  close: () => void
}): ReactNode {
  const { t, project, chatLines, running, setChatLines, doRun, doStop, newChat, announce, close } = ctx
  return (
    <ChatDialog
      title={t('chat.title', { name: project.name })}
      lines={chatLines}
      running={running}
      labels={{
        messages: t('chat.messages'),
        empty: t('chat.empty'),
        you: t('chat.you'),
        agent: project.name,
        note: t('chat.note'),
        message: t('chat.message'),
        hint: t('chat.hint'),
        send: t('chat.send'),
        stop: t('chat.stop'),
        fresh: t('chat.new'),
        close: t('chat.close'),
      }}
      onSend={(text) => {
        setChatLines((lines) => [...lines, { role: 'user', text }])
        void doRun(text)
      }}
      onStop={doStop}
      onNew={() => {
        if (running) doStop()
        newChat()
        announce(t('chat.restarted'))
      }}
      onClose={close}
    />
  )
}
