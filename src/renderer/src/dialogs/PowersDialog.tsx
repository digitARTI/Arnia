// Che cosa può fare il progetto: i segni in cima, poi solo gli argomenti che hanno qualcosa da dire, e i limiti.
import type { ReactNode } from 'react'
import type { McpPolicy, McpServerInfo } from '../../../shared/mcp'
import type { Lang } from '../../../shared/modules'
import { needsApproval } from '../../../shared/policy'
import { familyOf } from '../../../shared/families'
import { projectSigns } from '../../../shared/module-card'
import { powersOf, type Power } from '../../../shared/powers'
import type { Project } from '../../../shared/project'
import { Dialog } from '../Dialog'
import { FamilyIcon, IconSign } from '../experience/Icons'
import type { Translate } from '../i18n'
import type { ProfileInfo } from '../services'
import { money } from '../util'

/** La frase iniziale della finestra, che ne è anche la descrizione (ce n'è una sola alla volta). */
const POWERS_LEAD_ID = 'powers-lead'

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
  /** La stessa regola del processo principale: da un progetto incluso nessuno strumento passa senza chiedere. */
  const shown = (server: McpServerInfo, tool: McpServerInfo['tools'][number], inner: boolean): McpPolicy =>
    tool.policy === 'off'
      ? 'off'
      : needsApproval({ name: tool.name, server: server.id, inner, config: {}, serverAlways: tool.policy === 'always' })
        ? 'ask'
        : 'always'
  const models = pick('model').map((p) => {
    const service = profiles.find((x) => x.id === p.profile)
    if (!p.profile || !p.model) return { type: p.type, text: t('powers.model.unset', { module: p.module }) }
    if (!service) return { type: p.type, text: t('powers.model.unknown', { module: p.module }) }
    return { type: p.type, text: t(service.local ? 'powers.model.local' : 'powers.model.remote', { module: p.module, model: p.model, service: service.name }) }
  })
  const servers = pick('server').map((p) => {
    const server = mcpServers.find((s) => s.id === p.server)
    if (!server) return { type: p.type, text: t('powers.server.missing', { module: p.module, server: p.server }) }
    const count = (policy: McpPolicy) => String(server.tools.filter((tool) => shown(server, tool, p.inner) === policy).length)
    const tools = [
      server.tools.length > 0 ? t('powers.server.tools', { ask: count('ask'), always: count('always'), off: count('off') }) : t('powers.server.unread'),
      p.inner ? t('powers.server.inner') : '',
    ]
      .filter(Boolean)
      .join(' ')
    return { type: p.type, text: t(`powers.server.${server.kind}`, { module: p.module, server: server.name, target: server.target, tools }) }
  })
  const writes = pick('write')
  const moves = pick('move')
  const drafts = pick('draft')
  const signs = projectSigns(project, {
    localProfile: (id) => profiles.find((p) => p.id === id)?.local === true,
    freeServer: (id, inner) => {
      const server = mcpServers.find((s) => s.id === id)
      return !!server && server.tools.some((tool) => shown(server, tool, inner) === 'always')
    },
  })
  type Line = { text: string; type?: string }
  const of = (p: Power, text: string): Line => ({ text, type: p.type })
  const reads: Line[] = pick('read').map((p) =>
    of(p, p.documents ? t('powers.readDocuments', { module: p.module }) : t('powers.read', { module: p.module, folder: folder(p.folder) })),
  )
  const changes: Line[] = [
    ...writes.map((p) => of(p, t(p.asks ? 'powers.write.asks' : 'powers.write.free', { module: p.module, folder: folder(p.folder) }))),
    ...moves.map((p) => of(p, t(p.asks ? 'powers.move' : 'powers.move.free', { module: p.module, folder: folder(p.folder) }))),
  ]
  // La nota sulle cartelle chiude l'ultimo gruppo di file che c'è.
  const note: Line = { text: t('powers.files.note') }
  if (changes.length > 0) changes.push(note)
  else if (reads.length > 0) reads.push(note)
  const groups: { id: 'models' | 'read' | 'write' | 'mail' | 'web' | 'servers' | 'memory' | 'review' | 'limits'; lines: Line[] }[] = [
    { id: 'models' as const, lines: models },
    { id: 'read' as const, lines: reads },
    { id: 'write' as const, lines: changes },
    { id: 'mail' as const, lines: drafts.map((p) => of(p, t(p.asks ? 'powers.draft' : 'powers.draft.free', { module: p.module }))) },
    { id: 'web' as const, lines: pick('web').map((p) => of(p, t('powers.web', { module: p.module }))) },
    { id: 'servers' as const, lines: servers },
    { id: 'memory' as const, lines: pick('memory').map((p) => of(p, t(`powers.memory.${p.mode}`, { module: p.module, notebook: p.notebook }))) },
    { id: 'review' as const, lines: pick('review').map((p) => of(p, t('powers.review', { module: p.module }))) },
  ].filter((g) => g.lines.length > 0)
  groups.push({
    id: 'limits',
    lines: [
      { text: t('powers.limits', { steps: String(project.permissions.maxSteps), minutes: String(project.permissions.maxMinutes) }) },
      {
        text:
          project.permissions.maxCostUsd === null
            ? t('powers.limits.nocost')
            : t('powers.limits.cost', { max: money(project.permissions.maxCostUsd, lang) }),
      },
    ],
  })
  // Ciò che il progetto non fa, in una riga sola invece di sezioni vuote.
  const missing = [
    models.length === 0 ? t('powers.none.models') : '',
    reads.length + changes.length === 0 ? t('powers.none.files') : '',
    pick('web').length === 0 ? t('powers.none.web') : '',
    servers.length === 0 ? t('powers.none.servers') : '',
  ].filter(Boolean)
  const none = missing.length > 0 ? `${missing.join(', ')}.` : ''
  return (
    // La frase iniziale (progetto ricevuto, codice nuovo) è la descrizione della finestra: lo screen reader la legge
    // all'apertura, insieme al titolo. Un annuncio di stato nello stesso momento lo zittirebbe il cambio di fuoco.
    <Dialog title={t('powers.title', { name: project.name })} onClose={close} describedBy={lead ? POWERS_LEAD_ID : undefined}>
      <div className="guide" role="document" aria-label={t('powers.title', { name: project.name })} tabIndex={0} data-autofocus>
        {lead && (
          <p className="lead" id={POWERS_LEAD_ID}>
            {lead}
          </p>
        )}
        {signs.length > 0 && (
          <p className="powers-signs">
            {signs.map((sign, i) => (
              <span key={sign} className="card-sign" data-sign={sign}>
                <IconSign sign={sign} />
                {`${t(`sign.${sign}`)}.`}
                {i < signs.length - 1 ? ' ' : ''}
              </span>
            ))}
          </p>
        )}
        {groups.map((group) => (
          <div key={group.id} className="guide-part" data-powers={group.id}>
            <h3>{t(`powers.h.${group.id}`)}</h3>
            <ul className="powers-lines">
              {group.lines.map((line, i) => (
                <li key={i}>
                  {line.type && <FamilyIcon family={familyOf(line.type)} />}
                  {line.text}
                </li>
              ))}
            </ul>
          </div>
        ))}
        {none && <p className="powers-none">{none.charAt(0).toUpperCase() + none.slice(1)}</p>}
      </div>
      <div className="dialog-actions">
        <button type="button" className="is-primary" onClick={close}>
          {t('powers.ok')}
        </button>
      </div>
    </Dialog>
  )
}
