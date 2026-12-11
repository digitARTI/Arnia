// Che cosa può fare il progetto: modelli, file, rete, server, revisioni e limiti, in breve e per gruppi.
import type { ReactNode } from 'react'
import type { McpPolicy, McpServerInfo } from '../../../shared/mcp'
import type { Lang } from '../../../shared/modules'
import { needsApproval } from '../../../shared/policy'
import { powersOf, type Power } from '../../../shared/powers'
import type { Project } from '../../../shared/project'
import { Dialog } from '../Dialog'
import type { Translate } from '../i18n'
import type { ProfileInfo } from '../services'
import { money } from '../util'

export function powersDialog(ctx: {
  t: Translate
  lang: Lang
  project: Project
  profiles: ProfileInfo[]
  mcpServers: McpServerInfo[]
  /** Una frase in cima, prima del riepilogo: per esempio perché la finestra si è aperta da sola. */
  lead?: string
  close: () => void
}): ReactNode {
  const { t, lang, project, profiles, mcpServers, lead, close } = ctx
  const all = powersOf(project)
  const pick = <K extends Power['kind']>(kind: K) => all.filter((p): p is Extract<Power, { kind: K }> => p.kind === kind)
  const folder = (value: string) => value || t('powers.folder.none')
  const models = pick('model').map((p) => {
    const service = profiles.find((x) => x.id === p.profile)
    if (!p.profile || !p.model) return { out: false, text: t('powers.model.unset', { module: p.module }) }
    if (!service) return { out: true, text: t('powers.model.unknown', { module: p.module }) }
    return {
      out: !service.local,
      text: t(service.local ? 'powers.model.local' : 'powers.model.remote', { module: p.module, model: p.model, service: service.name }),
    }
  })
  const servers = pick('server').map((p) => {
    const server = mcpServers.find((s) => s.id === p.server)
    if (!server) return { out: false, text: t('powers.server.missing', { module: p.module, server: p.server }) }
    // La stessa regola del processo principale: da un progetto incluso nessuno strumento passa senza chiedere.
    const shown = (tool: McpServerInfo['tools'][number]): McpPolicy =>
      tool.policy === 'off'
        ? 'off'
        : needsApproval({ name: tool.name, server: server.id, inner: p.inner, config: {}, serverAlways: tool.policy === 'always' })
          ? 'ask'
          : 'always'
    const count = (policy: McpPolicy) => String(server.tools.filter((tool) => shown(tool) === policy).length)
    const tools = [
      server.tools.length > 0 ? t('powers.server.tools', { ask: count('ask'), always: count('always'), off: count('off') }) : t('powers.server.unread'),
      p.inner ? t('powers.server.inner') : '',
    ]
      .filter(Boolean)
      .join(' ')
    return {
      out: server.kind === 'http',
      text: t(`powers.server.${server.kind}`, { module: p.module, server: server.name, target: server.target, tools }),
    }
  })
  const writes = pick('write')
  const moves = pick('move')
  const drafts = pick('draft')
  const leaves = models.some((m) => m.out) || servers.some((s) => s.out) || pick('web').length > 0 || drafts.length > 0
  const used = new Set(pick('server').map((p) => p.server)).size
  const brief = [
    t(leaves ? 'powers.brief.out' : used > 0 ? 'powers.brief.servers' : 'powers.brief.local'),
    pick('read').length > 0 ? t('powers.brief.read') : '',
    writes.length > 0 ? t(writes.every((p) => p.asks) ? 'powers.brief.write.asks' : 'powers.brief.write.free') : '',
    moves.length > 0 ? t('powers.brief.move') : '',
    pick('read').length + writes.length + moves.length === 0 ? t('powers.brief.nofiles') : '',
    drafts.length > 0 ? t('powers.brief.draft') : '',
    used > 0 ? t(used === 1 ? 'powers.brief.servers.one' : 'powers.brief.servers.other', { n: String(used) }) : '',
    pick('review').length > 0 ? t('powers.brief.review') : '',
  ].filter(Boolean)
  const files = [
    ...pick('read').map((p) => t('powers.read', { module: p.module, folder: folder(p.folder) })),
    ...writes.map((p) => t(p.asks ? 'powers.write.asks' : 'powers.write.free', { module: p.module, folder: folder(p.folder) })),
    ...moves.map((p) => t('powers.move', { module: p.module, folder: folder(p.folder) })),
  ]
  const groups: { id: 'models' | 'files' | 'mail' | 'web' | 'servers' | 'review' | 'limits'; lines: string[] }[] = [
    { id: 'models', lines: models.length > 0 ? models.map((m) => m.text) : [t('powers.models.none')] },
    { id: 'files', lines: files.length > 0 ? [...files, t('powers.files.note')] : [t('powers.files.none')] },
    // La posta solo se c'è: un progetto senza bozze non ha un gruppo in più da leggere.
    ...(drafts.length > 0 ? [{ id: 'mail' as const, lines: drafts.map((p) => t('powers.draft', { module: p.module })) }] : []),
    { id: 'web', lines: pick('web').length > 0 ? pick('web').map((p) => t('powers.web', { module: p.module })) : [t('powers.web.none')] },
    { id: 'servers', lines: servers.length > 0 ? servers.map((s) => s.text) : [t('powers.servers.none')] },
    {
      id: 'review',
      lines: pick('review').length > 0 ? pick('review').map((p) => t('powers.review', { module: p.module })) : [t('powers.review.none')],
    },
    {
      id: 'limits',
      lines: [
        t('powers.limits', { steps: String(project.permissions.maxSteps), minutes: String(project.permissions.maxMinutes) }),
        project.permissions.maxCostUsd === null
          ? t('powers.limits.nocost')
          : t('powers.limits.cost', { max: money(project.permissions.maxCostUsd, lang) }),
      ],
    },
  ]
  return (
    <Dialog title={t('powers.title', { name: project.name })} onClose={close}>
      <div className="guide" role="document" aria-label={t('powers.title', { name: project.name })} tabIndex={0} data-autofocus>
        {lead && <p className="lead">{lead}</p>}
        <p className="brief">{t('powers.brief', { parts: brief.join('; ') })}</p>
        {groups.map((group) => (
          <div key={group.id} className="guide-part" data-powers={group.id}>
            <h3>{t(`powers.h.${group.id}`)}</h3>
            <ul>
              {group.lines.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="dialog-actions">
        <button type="button" onClick={close}>
          {t('powers.close')}
        </button>
      </div>
    </Dialog>
  )
}
