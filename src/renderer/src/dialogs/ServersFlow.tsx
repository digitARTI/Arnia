// Gestione dei server MCP: elenco, aggiunta, prova, permessi degli strumenti e rimozione.
import type { ReactNode } from 'react'
import type { McpPolicy, McpServerInfo } from '../../../shared/mcp'
import { ChoiceDialog, FormDialog } from '../Dialog'
import type { Translate } from '../i18n'
import type { Services } from '../services'
import { clip } from '../util'
import type { Announce, DialogCommon } from './common'

/** I passi della gestione dei server MCP. */
export type McpStep =
  | { step: 'list' }
  | { step: 'kind' }
  | { step: 'form'; kind: 'stdio' | 'http' }
  | { step: 'actions'; id: string }
  | { step: 'tools'; id: string }
  | { step: 'policy'; id: string; tool: string }
  | { step: 'remove'; id: string }

export function serversFlow(
  current: McpStep,
  ctx: {
    t: Translate
    common: DialogCommon
    services: Services | null
    /** Il progetto aperto: "Consenti sempre" vale solo per lui. */
    projectId: string
    mcpServers: McpServerInfo[]
    setMcpStep: (step: McpStep | null) => void
    putServer: (server: McpServerInfo) => void
    saveServer: (input: { name: string; kind: 'stdio' | 'http'; target: string; token?: string }) => Promise<void>
    removeServer: (server: McpServerInfo) => Promise<void>
    testServer: (id: string, name: string) => Promise<void>
    announce: Announce
  },
): ReactNode {
  const { t, common, services, projectId, mcpServers, setMcpStep, putServer, saveServer, removeServer, testServer, announce } = ctx
  const closeServers = () => setMcpStep(null)
  const base = { ...common, onClose: closeServers, hint: t('dialog.listHint') }
  const count = (n: number) => (n === 1 ? t('mcp.tools.one') : t('mcp.tools.other', { n: String(n) }))
  const server = 'id' in current ? mcpServers.find((s) => s.id === current.id) : undefined
  if (current.step === 'list') {
    return (
      <ChoiceDialog
        key="mcp-list"
        {...base}
        title={t('mcp.title')}
        emptyText=""
        choices={[
          ...mcpServers.map((s) => ({ id: s.id, label: `${s.name}. ${t(`mcp.kind.${s.kind}`)}, ${count(s.tools.length)}` })),
          { id: '+', label: t('mcp.add') },
        ]}
        onChoose={(id) => setMcpStep(id === '+' ? { step: 'kind' } : { step: 'actions', id })}
      />
    )
  }
  if (current.step === 'kind') {
    return (
      <ChoiceDialog
        key="mcp-kind"
        {...base}
        title={t('mcp.kind.title')}
        emptyText=""
        choices={[
          { id: 'stdio', label: t('mcp.kind.stdio') },
          { id: 'http', label: t('mcp.kind.http') },
        ]}
        onChoose={(kind) => setMcpStep({ step: 'form', kind: kind === 'http' ? 'http' : 'stdio' })}
      />
    )
  }
  if (current.step === 'form') {
    const http = current.kind === 'http'
    return (
      <FormDialog
        key="mcp-form"
        title={t('mcp.form.title', { kind: t(`mcp.kind.${current.kind}`) })}
        fields={[
          { id: 'name', label: t('mcp.form.name'), type: 'text', required: true },
          http
            ? { id: 'target', label: t('mcp.form.url'), help: t('mcp.form.urlHelp'), type: 'text', required: true }
            : { id: 'target', label: t('mcp.form.command'), help: t('mcp.form.commandHelp'), type: 'text', required: true },
          ...(http ? [{ id: 'token', label: t('mcp.form.token'), help: t('mcp.form.tokenHelp'), type: 'password' as const }] : []),
        ]}
        initial={{ name: '', target: '', token: '' }}
        okText={t('dialog.ok')}
        cancelText={t('dialog.cancel')}
        onClose={closeServers}
        onSubmit={(v) => void saveServer({ name: v.name, kind: current.kind, target: v.target, token: v.token })}
      />
    )
  }
  if (!server) return null
  if (current.step === 'remove') {
    return (
      <ChoiceDialog
        key="mcp-remove"
        {...base}
        title={t('mcp.remove.title', { name: server.name })}
        hint={t('mcp.remove.hint')}
        emptyText=""
        choices={[{ id: 'yes', label: t('mcp.remove.confirm') }]}
        onChoose={() => void removeServer(server)}
      />
    )
  }
  if (current.step === 'tools') {
    return (
      <ChoiceDialog
        key="mcp-tools"
        {...base}
        title={t('mcp.toolsOf', { name: server.name })}
        emptyText={t('mcp.toolsOf.empty')}
        choices={server.tools.map((tool) => ({
          id: tool.name,
          label: [`${tool.name}. ${t(`mcp.policy.${tool.policy}`)}.`, tool.readOnly ? t('mcp.readOnly') : '', clip(tool.description, 160)]
            .filter(Boolean)
            .join(' '),
        }))}
        onChoose={(tool) => setMcpStep({ step: 'policy', id: server.id, tool })}
      />
    )
  }
  if (current.step === 'policy') {
    const tool = server.tools.find((item) => item.name === current.tool)
    if (!tool) return null
    return (
      <ChoiceDialog
        key="mcp-policy"
        {...base}
        onClose={() => setMcpStep({ step: 'tools', id: server.id })}
        title={t('mcp.policy.title', { tool: tool.name })}
        emptyText=""
        choices={(['ask', 'always', 'off'] as const).map((policy) => ({ id: policy, label: t(`mcp.policy.${policy}`) }))}
        onChoose={(policy) => {
          // Per "Consenti sempre" il processo principale chiede conferma con una finestra di sistema:
          // se la persona rifiuta, il risultato è null e nulla è cambiato.
          void services?.setToolPolicy(server.id, tool.name, policy as McpPolicy, projectId).then((updated) => {
            if (updated) putServer(updated)
            announce(
              updated
                ? t('mcp.policy.set', { tool: tool.name, policy: t(`mcp.policy.${policy as McpPolicy}`) })
                : t('mcp.policy.unchanged', { tool: tool.name }),
            )
            setMcpStep({ step: 'tools', id: server.id })
          })
        }}
      />
    )
  }
  return (
    <ChoiceDialog
      key="mcp-actions"
      {...base}
      title={t('mcp.actions', { name: server.name })}
      emptyText=""
      choices={[
        { id: 'test', label: t('mcp.test') },
        { id: 'tools', label: t('mcp.manage') },
        { id: 'remove', label: t('mcp.remove') },
      ]}
      onChoose={(action) => {
        if (action === 'test') {
          closeServers()
          void testServer(server.id, server.name)
        } else setMcpStep({ step: action === 'tools' ? 'tools' : 'remove', id: server.id })
      }}
    />
  )
}
