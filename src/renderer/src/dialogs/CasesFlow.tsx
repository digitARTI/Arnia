// I casi di prova: elenco, menu di un caso, modifica ed esiti dell'ultima esecuzione.
import type { Dispatch, ReactNode, SetStateAction } from 'react'
import type { TestCase } from '../../../shared/cases'
import type { Project } from '../../../shared/project'
import { ChoiceDialog, Dialog, FormDialog } from '../Dialog'
import type { Translate } from '../i18n'
import { clip } from '../util'
import type { Announce, DialogCommon } from './common'

export type CaseStep = { step: 'list' } | { step: 'menu'; index: number } | { step: 'edit'; index: number | null } | { step: 'results' }
export type CaseResult = { name: string; passed: boolean; why: string; output: string }

/** Senza una finestra da mostrare (un caso che non c'è più) restituisce undefined: decide chi chiama. */
export function casesFlow(
  caseStep: CaseStep,
  ctx: {
    t: Translate
    common: DialogCommon
    project: Project
    cases: TestCase[]
    caseResults: CaseResult[]
    /** Ciò che è stato scritto agli Ingressi l'ultima volta. */
    lastAnswers: Record<string, string>
    setCaseStep: (step: CaseStep | null) => void
    setCases: (next: TestCase[]) => void
    setCaseResults: Dispatch<SetStateAction<CaseResult[]>>
    runCases: (only?: number) => Promise<void>
    announce: Announce
  },
): ReactNode | undefined {
  const { t, common, project, cases, caseResults, lastAnswers, setCaseStep, setCases, setCaseResults, runCases, announce } = ctx
  const shut = () => setCaseStep(null)
  if (caseStep.step === 'results') {
    return (
      <Dialog title={t('cases.results.title')} onClose={shut}>
        <div className="guide" role="document" aria-label={t('cases.results.title')} tabIndex={0} data-autofocus>
          <ul className="case-results">
            {caseResults.map((r) => (
              <li key={r.name} data-passed={r.passed}>
                <strong>
                  {r.name}. {t(r.passed ? 'cases.passed' : 'cases.failed')}
                </strong>{' '}
                {r.why} {r.output ? t('cases.results.answer', { text: clip(r.output, 300) }) : t('cases.results.noAnswer')}
              </li>
            ))}
          </ul>
        </div>
      </Dialog>
    )
  }
  if (caseStep.step === 'list') {
    const outcome = (name: string) => {
      const last = caseResults.find((r) => r.name === name)
      return last ? `${t(last.passed ? 'cases.passed' : 'cases.failed')} ${last.why}`.trim() : t('cases.never')
    }
    return (
      <ChoiceDialog
        key="cases-list"
        {...common}
        onClose={shut}
        title={t('cases.title', { name: project.name })}
        hint={t('dialog.listHint')}
        emptyText=""
        choices={[
          ...(cases.length > 0 ? [{ id: 'all', label: t('cases.runAll') }] : []),
          { id: 'new', label: t('cases.new') },
          ...cases.map((c, i) => ({ id: `case-${i}`, label: t('cases.item', { name: c.name, result: outcome(c.name) }) })),
        ]}
        onChoose={(id) => {
          if (id === 'all') {
            shut()
            void runCases()
          } else if (id === 'new') setCaseStep({ step: 'edit', index: null })
          else setCaseStep({ step: 'menu', index: Number(id.slice(5)) })
        }}
      />
    )
  }
  const current = caseStep.index === null ? undefined : cases[caseStep.index]
  if (caseStep.step === 'menu' && current) {
    const index = caseStep.index
    return (
      <ChoiceDialog
        key="cases-menu"
        {...common}
        onClose={() => setCaseStep({ step: 'list' })}
        title={t('cases.menu.title', { name: current.name })}
        hint={t('dialog.listHint')}
        emptyText=""
        choices={[
          { id: 'run', label: t('cases.menu.run') },
          { id: 'edit', label: t('cases.menu.edit') },
          { id: 'delete', label: t('cases.menu.delete') },
        ]}
        onChoose={(id) => {
          if (id === 'run') {
            shut()
            void runCases(index)
          } else if (id === 'edit') setCaseStep({ step: 'edit', index })
          else {
            setCases(cases.filter((_, i) => i !== index))
            setCaseResults((old) => old.filter((r) => r.name !== current.name))
            announce(t('cases.deleted', { name: current.name }))
            setCaseStep({ step: 'list' })
          }
        }}
      />
    )
  }
  if (caseStep.step === 'edit') {
    const index = caseStep.index
    const entries = project.modules.filter((m) => m.type === 'input')
    return (
      <FormDialog
        key="cases-edit"
        title={current ? t('cases.form.edit', { name: current.name }) : t('cases.form.new')}
        fields={[
          { id: 'name', label: t('cases.form.name'), type: 'text', required: true },
          ...entries.map((m) => ({ id: `in-${m.id}`, label: t('cases.form.input', { module: m.name }), type: 'text' as const })),
          { id: 'contains', label: t('cases.form.contains'), help: t('cases.form.containsHelp'), type: 'text' },
          { id: 'excludes', label: t('cases.form.excludes'), help: t('cases.form.excludesHelp'), type: 'text' },
        ]}
        initial={{
          name: current?.name ?? '',
          contains: current?.contains ?? '',
          excludes: current?.excludes ?? '',
          // Un caso nuovo parte da ciò che è stato scritto nell'ultima esecuzione.
          ...Object.fromEntries(entries.map((m) => [`in-${m.id}`, (current ? current.inputs[m.id] : lastAnswers[m.id]) ?? ''])),
        }}
        okText={t('dialog.ok')}
        cancelText={t('dialog.cancel')}
        onClose={() => setCaseStep({ step: 'list' })}
        onSubmit={(v) => {
          // Due casi non hanno lo stesso nome: l'esito si riconosce dal nome.
          let name = v.name.trim()
          for (let k = 2; cases.some((c, i) => i !== index && c.name === name); k++) name = `${v.name.trim()} ${k}`
          const made: TestCase = {
            name,
            inputs: Object.fromEntries(entries.map((m) => [m.id, v[`in-${m.id}`] ?? ''])),
            contains: (v.contains ?? '').trim(),
            excludes: (v.excludes ?? '').trim(),
          }
          const next = index === null ? [...cases, made] : cases.map((c, i) => (i === index ? made : c))
          setCases(next)
          announce(t('cases.saved', { name, n: String(next.length) }))
          setCaseStep({ step: 'list' })
        }}
      />
    )
  }
  return undefined
}
