// I comandi: l'elenco per cercarli ed eseguirli, le scorciatoie e la scelta di una nuova combinazione.
import type { ReactNode } from 'react'
import { COMMANDS, conflictOf, keysOf, keysText, shortcutText, type CommandId } from '../../../shared/commands'
import type { Lang } from '../../../shared/modules'
import type { Settings } from '../../../shared/settings'
import { ChoiceDialog } from '../Dialog'
import type { Translate } from '../i18n'
import { COMMAND_IDS, isMac } from '../util'
import { CaptureDialog } from './CaptureDialog'
import type { Announce, DialogCommon, DialogKind } from './common'

type Overrides = Settings['shortcuts']

export function paletteDialog(ctx: {
  t: Translate
  lang: Lang
  common: DialogCommon
  overrides: Overrides
  close: () => void
  actions: Record<CommandId, () => void>
}): ReactNode {
  const { t, lang, common, overrides, close, actions } = ctx
  const choices = COMMAND_IDS.filter((id) => id !== 'palette').map((id) => ({
    id,
    label: [COMMANDS[id].label[lang], shortcutText(id, lang, isMac, overrides)].filter(Boolean).join(', '),
  }))
  return (
    <ChoiceDialog
      key="palette"
      {...common}
      title={t('palette.title')}
      hint={t('dialog.listHint')}
      filterLabel={t('dialog.filter')}
      emptyText={t('palette.empty')}
      choices={choices}
      onChoose={(id) => {
        close()
        actions[id as CommandId]()
      }}
    />
  )
}

export function shortcutsDialog(ctx: {
  t: Translate
  lang: Lang
  common: DialogCommon
  overrides: Overrides
  close: () => void
  changeSettings: (patch: Partial<Settings>) => void
  announce: Announce
  setCapture: (id: CommandId) => void
  setDialog: (kind: DialogKind) => void
}): ReactNode {
  const { t, lang, common, overrides, close, changeSettings, announce, setCapture, setDialog } = ctx
  const changed = Object.keys(overrides).length > 0
  return (
    <ChoiceDialog
      key="shortcuts"
      {...common}
      title={t('keys.title')}
      hint={t('dialog.listHint')}
      filterLabel={t('dialog.filter')}
      emptyText={t('palette.empty')}
      choices={[
        ...COMMAND_IDS.map((id) => ({
          id,
          label: t(overrides[id] ? 'keys.itemChanged' : 'keys.item', {
            command: COMMANDS[id].label[lang],
            keys: shortcutText(id, lang, isMac, overrides) || t('keys.none'),
          }),
        })),
        ...(changed ? [{ id: '*', label: t('keys.resetAll') }] : []),
      ]}
      onChoose={(id) => {
        if (id === '*') {
          close()
          changeSettings({ shortcuts: {} })
          announce(t('keys.resetDone'))
        } else {
          setCapture(id as CommandId)
          setDialog('capture')
        }
      }}
    />
  )
}

export function captureDialog(ctx: {
  t: Translate
  lang: Lang
  capture: CommandId
  overrides: Overrides
  changeSettings: (patch: Partial<Settings>) => void
  announce: Announce
  setDialog: (kind: DialogKind) => void
}): ReactNode {
  const { t, lang, capture, overrides, changeSettings, announce, setDialog } = ctx
  const command = COMMANDS[capture].label[lang]
  const without = Object.fromEntries(Object.entries(overrides).filter(([id]) => id !== capture))
  return (
    <CaptureDialog
      t={t}
      title={t('keys.capture.title', { command })}
      current={shortcutText(capture, lang, isMac, overrides) || t('keys.none')}
      canReset={capture in overrides}
      onClose={() => setDialog('shortcuts')}
      onReset={() => {
        changeSettings({ shortcuts: without })
        announce(t('keys.reset', { command, keys: shortcutText(capture, lang, isMac) || t('keys.none') }))
        setDialog('shortcuts')
      }}
      onKeys={(keys) => {
        if (!keys) return announce(t('keys.invalid'), false)
        const text = keysText(keys, lang, isMac)
        const other = conflictOf(capture, keys, overrides, isMac)
        if (other) return announce(t('keys.conflict', { keys: text, command: COMMANDS[other].label[lang] }), false)
        // Riassegnare la combinazione predefinita equivale a ripristinarla.
        const isDefault = keysOf(capture, undefined, isMac)[0]?.toLowerCase() === keys.toLowerCase()
        changeSettings({ shortcuts: isDefault ? without : { ...without, [capture]: keys } })
        announce(t('keys.set', { command, keys: text }))
        setDialog('shortcuts')
      }}
    />
  )
}
