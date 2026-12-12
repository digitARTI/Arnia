// Le domande che un'esecuzione fa alla persona: passo dopo passo, revisione, ingresso.
// I permessi per scrivere file e usare i server non sono qui: li chiede il processo principale con una finestra di sistema.
// E la conversazione con l'agente.
import type { Dispatch, ReactNode, SetStateAction } from 'react'
import { builtinModules, definitionOf, type Lang } from '../../../shared/modules'
import type { Project } from '../../../shared/project'
import { ChatDialog, type ChatLine } from '../Chat'
import { PromptDialog, ReviewDialog, StepDialog } from '../Dialog'
import type { Translate } from '../i18n'
import type { InputRequest, ReviewAsk, RunSession, StepAsk, UnknownAsk } from '../run/session'
import { UnknownEffectDialog } from '../automations/UnknownEffectDialog'
import { clip } from '../util'
import type { Announce } from './common'
import { moduleAsk, type AskingModule } from './ModuleHeader'

/** Senza domande aperte restituisce undefined: decide chi chiama. */
export function runDialog(ctx: {
  t: Translate
  lang: Lang
  project: Project
  stepAsk: StepAsk | null
  review: ReviewAsk | null
  inputRequest: InputRequest | null
  unknownAsk?: UnknownAsk | null
  /** L'esecuzione in corso, letta quando la persona risponde (non durante il disegno). */
  session: () => RunSession | null
  nameOf: (id: string) => string
  setInputRequest: (value: InputRequest | null) => void
}): ReactNode | undefined {
  const { t, lang, project, stepAsk, review, inputRequest, unknownAsk, session: current, nameOf, setInputRequest } = ctx
  /** Il modulo del progetto con questo id, come lo vede l'intestazione delle finestre. */
  const asking = (id: string): AskingModule | null => {
    const m = project.modules.find((x) => x.id === id)
    return m ? { name: m.name, type: m.type } : null
  }
  if (unknownAsk) {
    const answer = (choice: 'redo' | 'done' | 'stop') => {
      const session = current()
      if (choice === 'stop') (session?.stop ?? (() => session?.controller.abort()))()
      session?.resolveUnknown?.(choice)
    }
    return (
      <UnknownEffectDialog
        key={`unknown-${unknownAsk.turn}`}
        t={t}
        module={nameOf(unknownAsk.moduleId)}
        tool={[unknownAsk.server, unknownAsk.tool].filter(Boolean).join('/')}
        args={unknownAsk.args}
        onClose={() => answer('stop')}
        onAnswer={answer}
      />
    )
  }
  if (stepAsk) {
    const module = project.modules.find((m) => m.id === stepAsk.moduleId)
    const told = { name: module?.name ?? stepAsk.moduleId, type: (module && definitionOf(builtinModules, module)?.label[lang]) || '' }
    const received = stepAsk.received.filter(Boolean).map((text) => clip(text, 300))
    const who = asking(stepAsk.moduleId)
    return (
      <StepDialog
        key={`step-${stepAsk.turn}`}
        {...(who ? moduleAsk(t, lang, who) : {})}
        title={t('step.title', { name: told.name })}
        message={t(`${received.length > 0 ? 'step.next' : 'step.nothing'}${told.type === told.name || !told.type ? '.same' : ''}`, told)}
        received={received}
        receivedTitle={t('step.receives')}
        keysText={t('step.keys')}
        goText={t('step.go')}
        allText={t('step.all')}
        stopText={t('review.stop')}
        onAnswer={(answer) => {
          const session = current()
          if (answer === 'stop') (session?.stop ?? (() => session?.controller.abort()))()
          session?.resolveStep?.(answer === 'stop' ? false : answer === 'all' ? 'all' : true)
        }}
      />
    )
  }
  if (review) {
    // Da un progetto incluso l'intestazione è del modulo interno che chiede, "in" quello esterno.
    const outer = asking(review.moduleId)
    const who: AskingModule | null =
      outer && review.via
        ? { name: review.via.split(' › ').pop() ?? review.via, type: review.viaType ?? 'approval', inside: outer.name }
        : outer
    return (
      <ReviewDialog
        key={`review-${review.turn}`}
        {...(who ? moduleAsk(t, lang, who) : {})}
        title={who ? review.message : t('review.title', { name: review.name })}
        message={who ? '' : review.message}
        label={t(review.allowEdit ? 'review.text.edit' : 'review.text')}
        text={review.text}
        allowEdit={review.allowEdit}
        keysText={t('review.keys')}
        yesText={t('review.yes')}
        noText={t('review.no')}
        stopText={t('review.stop')}
        onAnswer={(verdict) => {
          const session = current()
          if (verdict === null) (session?.stop ?? (() => session?.controller.abort()))()
          session?.resolveReview?.(verdict)
        }}
      />
    )
  }
  if (inputRequest) {
    const answer = (value: string | null) => {
      setInputRequest(null)
      current()?.resolveInput?.(value)
    }
    const who = asking(inputRequest.moduleId)
    return (
      <PromptDialog
        key="input"
        {...(who ? moduleAsk(t, lang, who) : {})}
        title={who ? inputRequest.question || who.name : t('input.title', { name: nameOf(inputRequest.moduleId) })}
        label={who ? t('input.answer') : inputRequest.question}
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
