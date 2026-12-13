// Gestione dei servizi AI: elenco, aggiunta, chiave, prova e rimozione, una finestra per passo.
import type { ReactNode } from 'react'
import type { Lang } from '../../../shared/modules'
import { PRESETS } from '../../../shared/openai'
import { ChoiceDialog, FormDialog } from '../Dialog'
import type { Translate } from '../i18n'
import type { ProfileInfo } from '../services'
import type { DialogCommon } from './common'

/** I passi della gestione dei servizi AI. */
export type ServiceStep =
  | { step: 'list' }
  | { step: 'actions'; id: string }
  | { step: 'preset' }
  | { step: 'form'; preset: string }
  | { step: 'key'; id: string }
  | { step: 'remove'; id: string }

export function servicesFlow(
  current: ServiceStep,
  ctx: {
    t: Translate
    lang: Lang
    common: DialogCommon
    profiles: ProfileInfo[]
    setServiceStep: (step: ServiceStep | null) => void
    saveService: (input: { id?: string; name?: string; baseUrl?: string; key?: string }) => Promise<void>
    removeService: (profile: ProfileInfo) => Promise<void>
    testService: (id: string, name: string) => Promise<void>
  },
): ReactNode {
  const { t, lang, common, profiles, setServiceStep, saveService, removeService, testService } = ctx
  const closeServices = () => setServiceStep(null)
  const base = { ...common, onClose: closeServices, hint: t('dialog.listHint') }
  const profile = 'id' in current ? profiles.find((p) => p.id === current.id) : undefined
  if (current.step === 'list') {
    const kind = (p: ProfileInfo) => t(p.local ? 'svc.local' : p.hasKey ? 'svc.keySaved' : 'svc.keyMissing')
    return (
      <ChoiceDialog
        key="svc-list"
        {...base}
        title={t('svc.title')}
        emptyText=""
        choices={[
          ...profiles.map((p) => ({ id: p.id, label: `${p.name}. ${kind(p)}` })),
          { id: '+', label: t('svc.add') },
        ]}
        onChoose={(id) => setServiceStep(id === '+' ? { step: 'preset' } : { step: 'actions', id })}
      />
    )
  }
  if (current.step === 'preset') {
    return (
      <ChoiceDialog
        key="svc-preset"
        {...base}
        title={t('svc.preset.title')}
        emptyText=""
        choices={PRESETS.map((p) => ({ id: p.id, label: p.name[lang] }))}
        onChoose={(preset) => setServiceStep({ step: 'form', preset })}
      />
    )
  }
  if (current.step === 'form') {
    const preset = PRESETS.find((p) => p.id === current.preset) ?? PRESETS[PRESETS.length - 1]
    const custom = preset.baseUrl === ''
    return (
      <FormDialog
        key="svc-form"
        title={t('svc.form.title', { name: preset.name[lang] })}
        fields={[
          { id: 'name', label: t('svc.form.name'), type: 'text', required: true },
          // Di un servizio noto l'indirizzo è già giusto: non si mostra, ma si può cambiare a richiesta.
          { id: 'baseUrl', label: t('svc.form.url'), help: t('svc.form.urlHelp'), type: 'text', required: true, ...(custom ? {} : { askFirst: t('svc.form.otherUrl') }) },
          { id: 'key', label: t('svc.form.key'), help: t('svc.form.keyHelp'), type: 'password', required: !custom },
        ]}
        initial={{ name: custom ? '' : preset.name[lang], baseUrl: preset.baseUrl, key: '' }}
        okText={t('dialog.ok')}
        cancelText={t('dialog.cancel')}
        onClose={closeServices}
        onSubmit={(v) => void saveService({ name: v.name, baseUrl: v.baseUrl, key: v.key })}
      />
    )
  }
  if (!profile) return null
  if (current.step === 'key') {
    return (
      <FormDialog
        key="svc-key"
        title={t('svc.key.title', { name: profile.name })}
        fields={[{ id: 'key', label: t('svc.form.key'), help: t('svc.form.keyHelp'), type: 'password', required: true }]}
        initial={{ key: '' }}
        okText={t('dialog.ok')}
        cancelText={t('dialog.cancel')}
        onClose={closeServices}
        onSubmit={(v) => void saveService({ id: profile.id, key: v.key })}
      />
    )
  }
  if (current.step === 'remove') {
    return (
      <ChoiceDialog
        key="svc-remove"
        {...base}
        title={t('svc.remove.title', { name: profile.name })}
        hint={t('svc.remove.hint')}
        emptyText=""
        choices={[{ id: 'yes', label: t('svc.remove.confirm') }]}
        onChoose={() => void removeService(profile)}
      />
    )
  }
  return (
    <ChoiceDialog
      key="svc-actions"
      {...base}
      title={t('svc.actions', { name: profile.name })}
      emptyText=""
      choices={[
        { id: 'test', label: t('svc.test') },
        ...(profile.builtin
          ? []
          : [
              { id: 'key', label: t('svc.changeKey') },
              { id: 'remove', label: t('svc.remove') },
            ]),
      ]}
      onChoose={(action) => {
        if (action === 'test') {
          closeServices()
          void testService(profile.id, profile.name)
        } else setServiceStep({ step: action === 'key' ? 'key' : 'remove', id: profile.id })
      }}
    />
  )
}
