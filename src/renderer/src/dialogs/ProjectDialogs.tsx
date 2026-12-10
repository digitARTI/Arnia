// Le finestre del progetto: creazione da descrizione o da modello, recenti, variabili e limiti.
import type { ReactNode } from 'react'
import type { Lang } from '../../../shared/modules'
import type { Project } from '../../../shared/project'
import { templates, type Template } from '../../../shared/templates'
import { formatVariables, parseVariables } from '../../../shared/variables'
import { ChoiceDialog, FormDialog } from '../Dialog'
import type { Translate } from '../i18n'
import { fileName, money } from '../util'
import type { Announce, Commit, DialogCommon } from './common'

/** Il modello che leggerà la descrizione del nuovo progetto. */
export type DescribeWith = { profile: string; service: string; model: string; local: boolean }

export function describeDialog(ctx: {
  t: Translate
  describeWith: DescribeWith
  setDescribeWith: (value: DescribeWith | null) => void
  doDescribe: (description: string, using: DescribeWith) => Promise<void>
}): ReactNode {
  const { t, describeWith, setDescribeWith, doDescribe } = ctx
  const using = describeWith
  return (
    <FormDialog
      key="describe"
      title={t('describe.title')}
      fields={[
        {
          id: 'text',
          label: t('describe.label'),
          help: t(using.local ? 'describe.help.local' : 'describe.help.remote', { model: using.model, service: using.service }),
          type: 'text',
          multiline: true,
        },
      ]}
      initial={{ text: '' }}
      okText={t('dialog.ok')}
      cancelText={t('dialog.cancel')}
      onClose={() => setDescribeWith(null)}
      onSubmit={(v) => {
        setDescribeWith(null)
        void doDescribe(v.text ?? '', using)
      }}
    />
  )
}

export function variablesDialog(ctx: { t: Translate; project: Project; close: () => void; commit: Commit; announce: Announce }): ReactNode {
  const { t, project, close, commit, announce } = ctx
  return (
    <FormDialog
      key="variables"
      title={t('variables.title', { name: project.name })}
      fields={[{ id: 'text', label: t('variables.label'), help: t('variables.help'), type: 'text', multiline: true }]}
      initial={{ text: formatVariables(project.variables ?? {}) }}
      okText={t('dialog.ok')}
      cancelText={t('dialog.cancel')}
      onClose={close}
      onSubmit={(v) => {
        const parsed = parseVariables(v.text ?? '')
        close()
        if (!parsed.ok) return announce(t('variables.invalid', { line: String(parsed.line) }), false)
        const names = Object.keys(parsed.variables)
        const { variables: _old, ...rest } = project
        commit(names.length > 0 ? { ...rest, variables: parsed.variables } : rest, t('action.variables'))
        announce(
          t(names.length === 0 ? 'variables.saved.none' : names.length === 1 ? 'variables.saved.one' : 'variables.saved.other', {
            n: String(names.length),
            names: names.join(', '),
          }),
        )
      }}
    />
  )
}

export function limitsDialog(ctx: {
  t: Translate
  lang: Lang
  project: Project
  close: () => void
  commit: Commit
  announce: Announce
}): ReactNode {
  const { t, lang, project, close, commit, announce } = ctx
  const now = project.permissions
  return (
    <FormDialog
      key="limits"
      title={t('limits.title', { name: project.name })}
      fields={[
        { id: 'steps', label: t('limits.steps'), type: 'text', required: true },
        { id: 'minutes', label: t('limits.minutes'), type: 'text', required: true },
        { id: 'cost', label: t('limits.cost'), help: t('limits.cost.help'), type: 'text' },
      ]}
      initial={{ steps: String(now.maxSteps), minutes: String(now.maxMinutes), cost: now.maxCostUsd === null ? '' : String(now.maxCostUsd) }}
      okText={t('dialog.ok')}
      cancelText={t('dialog.cancel')}
      onClose={close}
      onSubmit={(v) => {
        const number = (value: string) => Number(value.trim().replace(',', '.'))
        const [steps, minutes] = [number(v.steps), number(v.minutes)]
        const cost = (v.cost ?? '').trim() === '' ? null : number(v.cost)
        const good = Number.isInteger(steps) && steps > 0 && minutes > 0 && Number.isFinite(minutes) && (cost === null || (Number.isFinite(cost) && cost > 0))
        close()
        if (!good) return announce(t('limits.invalid'), false)
        commit({ ...project, permissions: { ...now, maxSteps: steps, maxMinutes: minutes, maxCostUsd: cost } }, t('action.limits'))
        announce(
          t('limits.saved', {
            steps: String(steps),
            minutes: String(minutes),
            cost: cost === null ? t('limits.saved.nocost') : t('limits.saved.cost', { max: money(cost, lang) }),
          }),
        )
      }}
    />
  )
}

export function recentDialog(ctx: {
  t: Translate
  common: DialogCommon
  recentList: string[]
  close: () => void
  openRecent: (path: string) => Promise<void>
}): ReactNode {
  const { t, common, recentList, close, openRecent } = ctx
  return (
    <ChoiceDialog
      key="recent"
      {...common}
      title={t('recent.title')}
      hint={t('dialog.listHint')}
      emptyText=""
      choices={recentList.map((path) => ({
        id: path,
        label: t('recent.item', { file: fileName(path), folder: fileName(path.replace(/[\\/][^\\/]*$/, '')) }),
      }))}
      onChoose={(path) => {
        close()
        void openRecent(path)
      }}
    />
  )
}

export function templateDialog(ctx: {
  t: Translate
  lang: Lang
  common: DialogCommon
  close: () => void
  doTemplate: (template: Template) => Promise<void>
}): ReactNode {
  const { t, lang, common, close, doTemplate } = ctx
  const list = templates(lang)
  return (
    <ChoiceDialog
      key="template"
      {...common}
      title={t('tpl.title')}
      hint={t('dialog.listHint')}
      emptyText=""
      choices={list.map((x) => ({ id: x.id, label: `${x.name}. ${x.description}` }))}
      onChoose={(id) => {
        close()
        const chosen = list.find((x) => x.id === id)
        if (chosen) void doTemplate(chosen)
      }}
    />
  )
}
