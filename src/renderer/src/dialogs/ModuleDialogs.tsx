// Le finestre sui moduli: aggiungi, rinomina, vai a un modulo collegato, collega e scollega.
import type { ReactNode } from 'react'
import { connectionOptions, receivesFrom, sendsTo, type ConnectionOption } from '../../../shared/graph'
import { builtinModules, type Lang, type ModuleDefinition } from '../../../shared/modules'
import type { Project } from '../../../shared/project'
import { ChoiceDialog, Dialog, PromptDialog, type Choice } from '../Dialog'
import { ModuleChooser } from '../zones/ModuleChooser'
import type { Translate } from '../i18n'
import type { Announce, DialogCommon, DialogKind } from './common'

type Module = Project['modules'][number]

export function addDialog(ctx: {
  t: Translate
  lang: Lang
  common: DialogCommon
  close: () => void
  add: (def: ModuleDefinition) => void
}): ReactNode {
  const { t, lang, common, close, add } = ctx
  return (
    <Dialog key="add" title={t('add.title')} onClose={common.onClose}>
      <ModuleChooser
        lang={lang}
        t={t}
        label={t('add.title')}
        searchLabel={t('dialog.filter')}
        focusSearch
        onAdd={(def) => {
          close()
          add(def)
        }}
      />
      <div className="dialog-actions">
        <button type="button" onClick={common.onClose}>
          {common.cancelText}
        </button>
      </div>
    </Dialog>
  )
}

export function renameDialog(ctx: { t: Translate; selected: Module; close: () => void; doRename: (name: string) => void }): ReactNode {
  const { t, selected, close, doRename } = ctx
  return (
    <PromptDialog
      key="rename"
      title={t('rename.title', { name: selected.name })}
      label={t('rename.label')}
      initial={selected.name}
      okText={t('dialog.ok')}
      cancelText={t('dialog.cancel')}
      onClose={close}
      onSubmit={(name) => {
        close()
        doRename(name)
      }}
    />
  )
}

export function gotoDialog(ctx: {
  t: Translate
  common: DialogCommon
  project: Project
  selected: Module
  nameOf: (id: string) => string
  close: () => void
  announce: Announce
  setFocusRequest: (request: { moduleId: string }) => void
}): ReactNode {
  const { t, common, project, selected, nameOf, close, announce, setFocusRequest } = ctx
  const choices: Choice[] = [
    ...sendsTo(project, selected.id).map((id) => ({ id, label: t('goto.to', { module: nameOf(id) }) })),
    ...receivesFrom(project, selected.id).map((id) => ({ id, label: t('goto.from', { module: nameOf(id) }) })),
  ]
  return (
    <ChoiceDialog
      key="goto"
      {...common}
      title={t('goto.title', { name: selected.name })}
      hint={t('dialog.listHint')}
      emptyText={t('goto.empty')}
      choices={choices}
      onChoose={(id) => {
        close()
        announce(t('announce.moved', { name: nameOf(id) }), false)
        setFocusRequest({ moduleId: id })
      }}
    />
  )
}

/** Collega (con `dialog` uguale a 'connect') o scollega il modulo selezionato. */
export function linkDialog(ctx: {
  t: Translate
  dialog: DialogKind
  common: DialogCommon
  project: Project
  selected: Module
  nameOf: (id: string) => string
  defOf: (id: string) => ModuleDefinition | undefined
  portLabel: (id: string, portId: string, side: 'inputs' | 'outputs') => string
  close: () => void
  doConnect: (option: ConnectionOption) => void
  doDisconnect: (option: ConnectionOption) => void
}): ReactNode {
  const { t, dialog, common, project, selected, nameOf, defOf, portLabel, close, doConnect, doDisconnect } = ctx
  const outgoing = (o: ConnectionOption) => o.from.module === selected.id
  const options =
    dialog === 'connect'
      ? connectionOptions(project, builtinModules, selected.id)
      : project.connections.filter((c) => c.from.module === selected.id || c.to.module === selected.id)
  const label = (o: ConnectionOption): string => {
    const params = {
      module: nameOf(outgoing(o) ? o.to.module : o.from.module),
      fromPort: portLabel(o.from.module, o.from.port, 'outputs'),
      toPort: portLabel(o.to.module, o.to.port, 'inputs'),
    }
    if (dialog === 'connect') return t(outgoing(o) ? 'connect.out' : 'connect.in', params)
    const manyOutputs = (defOf(o.from.module)?.outputs.length ?? 0) > 1
    return t(outgoing(o) ? (manyOutputs ? 'disconnect.outPort' : 'disconnect.out') : 'disconnect.in', params)
  }
  return (
    <ChoiceDialog
      key={dialog}
      {...common}
      title={t(dialog === 'connect' ? 'connect.title' : 'disconnect.title', { name: selected.name })}
      hint={t('dialog.listHint')}
      emptyText={t(dialog === 'connect' ? 'connect.empty' : 'disconnect.empty')}
      choices={options.map((o, i) => ({ id: String(i), label: label(o) }))}
      onChoose={(id) => {
        close()
        const option = options[Number(id)]
        if (dialog === 'connect') doConnect(option)
        else doDisconnect(option)
      }}
    />
  )
}
