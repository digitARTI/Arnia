// La pagina Progetti: i progetti della cartella di Arnia, da creare, aprire, rinominare, duplicare, eliminare.
// Una tabella vera: il nome di ogni riga è un pulsante che apre il progetto; le frecce passano da una riga all'altra
// (come nella tabella delle automazioni), F2 rinomina e Canc elimina. Sotto, le azioni sulla riga scelta.
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { familiesOf, familyName } from '../../../shared/families'
import type { Lang } from '../../../shared/modules'
import { serializeProject, type Project } from '../../../shared/project'
import { newProjectId, uniqueName, type ProjectEntry, type ProjectList } from '../../../shared/project-files'
import { templates } from '../../../shared/templates'
import { ChoiceDialog, Dialog, PromptDialog } from '../Dialog'
import { Mark } from '../experience/Hex'
import { FamilyIcon, IconAdd, IconProjects } from '../experience/Icons'
import type { Translate } from '../i18n'
import { onTableKeyDown } from '../panel/tableKeys'
import type { OpenedFile, Services } from '../services'
import { emptyProject, fileManagerKey, initialProject } from '../util'
import { PageTitle } from './PageTitle'
import { relativeDate } from './relative-date'

/** Un'operazione sulla cartella che non è riuscita. */
const FAILED = Symbol('failed')

/** Come aprire l'editor: `describe` apre subito la richiesta della descrizione. */
export type StartWith = 'describe'

type Step =
  | { kind: 'name' }
  | { kind: 'how'; name: string }
  | { kind: 'template'; name: string }
  | { kind: 'rename'; entry: ProjectEntry }
  | { kind: 'trash'; entry: ProjectEntry }

export function ProjectsPage(props: {
  t: Translate
  lang: Lang
  services: Services | null
  announce: (text: string) => void
  onOpen: (opened: OpenedFile, startWith?: StartWith) => void
  initialAction?: 'new' | 'import'
  /** Una finestra della Shell (le Impostazioni) è aperta sopra la pagina. */
  busy?: boolean
  /** Cambia quando la cartella dei progetti è cambiata: l'elenco si rilegge. */
  refresh?: number
  /** La barra di stato in fondo: la disegna la Shell. */
  footer?: ReactNode
}) {
  const { t, lang, announce } = props
  const api = props.services?.projects
  const [list, setList] = useState<(ProjectList & { migrated?: number }) | null>(null)
  const [dir, setDir] = useState('')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [step, setStep] = useState<Step | null>(props.initialAction === 'new' ? { kind: 'name' } : null)
  const asked = useRef(false)
  const tableRef = useRef<HTMLTableElement>(null)
  const pendingFocus = useRef<string | null>(null)
  const titleId = useId()
  const searchId = useId()
  const descId = useId()
  // L'ora di arrivo sulla pagina: "oggi" e "ieri" si contano da qui.
  const [now] = useState(() => Date.now())

  const reload = useCallback(
    async (focus?: string) => {
      if (!api) return
      const [next, where] = await Promise.all([api.list(), api.dir()])
      setList(next)
      setDir(where)
      if (next.ok) {
        const keep = focus ?? null
        setSelected((current) => keep ?? (next.entries.some((e) => e.file === current) ? current : (next.entries[0]?.file ?? null)))
        pendingFocus.current = focus ?? null
      }
      if (next.migrated) announce(next.migrated === 1 ? t('projects.migrated.one') : t('projects.migrated.other', { n: String(next.migrated) }))
    },
    [api, announce, t],
  )
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- la prima lettura della cartella, all'arrivo sulla pagina.
    void reload()
  }, [reload, props.refresh])

  // Dopo un'operazione il focus torna sulla riga del progetto toccato.
  useEffect(() => {
    if (!pendingFocus.current || !tableRef.current) return
    // La richiesta resta finché la riga non c'è: l'effetto di un disegno precedente può arrivare prima della tabella nuova.
    const row = tableRef.current.querySelector<HTMLElement>(`[data-file="${CSS.escape(pendingFocus.current)}"]`)
    if (!row) return
    pendingFocus.current = null
    row.focus()
  })

  const entries = useMemo(() => (list?.ok ? list.entries : []), [list])
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? entries.filter((e) => e.name.toLowerCase().includes(q)) : entries
  }, [entries, query])
  const chosen = shown.find((e) => e.file === selected) ?? shown[0]

  /** Una richiesta alla cartella: se il processo principale non riesce (cartella in sola lettura, disco tolto) lo dice. */
  const attempt = async <T,>(call: () => Promise<T> | undefined): Promise<T | null | typeof FAILED> => {
    try {
      return (await call()) ?? null
    } catch {
      announce(t('projects.cantWrite', { dir }))
      return FAILED
    }
  }
  /** null: il processo principale ha detto di no; FAILED: non è riuscito, e l'ha già detto `attempt`. */
  const refused = (value: unknown): value is null | typeof FAILED => {
    if (value === FAILED) return true
    if (value === null) announce(t('projects.failed'))
    return value === null
  }

  // Una cosa alla volta: mentre un progetto si apre o si crea, un secondo clic non fa niente (un doppio clic su
  // Apri l'esempio creava due copie). Riuscita, l'apertura porta all'editor: il blocco si toglie solo se non riesce.
  const busy = useRef(false)
  const once = async (work: () => Promise<boolean>) => {
    if (busy.current) return
    busy.current = true
    let left = false
    try {
      left = await work()
    } finally {
      if (!left) busy.current = false
    }
  }
  const open = (entry: ProjectEntry, startWith?: StartWith) =>
    once(async () => {
      const opened = await attempt(() => api?.open(entry.file))
      if (refused(opened)) return false
      props.onOpen({ path: opened.path, text: opened.text, origin: opened.origin ?? undefined, ...(opened.identity ? { identity: opened.identity } : {}) }, startWith)
      return true
    })
  const createAndOpen = (project: Project, startWith?: StartWith) =>
    once(async () => {
      const created = await attempt(() => api?.create(project))
      if (refused(created)) return false
      props.onOpen({ path: created.path, text: serializeProject(project), origin: 'this-computer' }, startWith)
      return true
    })
  const openExample = async () => {
    const existing = entries.find((e) => e.template === 'assistente')
    if (existing) return open(existing)
    // Un id nuovo, come ogni progetto nuovo: `template` dice già che è l'esempio.
    await createAndOpen({ ...initialProject(), id: newProjectId() })
  }
  const startNew = async (how: 'empty' | 'describe', name: string) => {
    setStep(null)
    await createAndOpen(emptyProject(name), how === 'describe' ? 'describe' : undefined)
  }
  const fromTemplate = async (id: string, name: string) => {
    setStep(null)
    const template = templates(lang).find((x) => x.id === id)
    if (template) await createAndOpen({ ...template.project, id: newProjectId(), name })
  }
  const rename = async (entry: ProjectEntry, name: string) => {
    setStep(null)
    const done = await attempt(() => api?.rename(entry.file, name))
    if (refused(done)) return
    announce(t('projects.renamed', { name }))
    await reload(done.file)
  }
  const duplicate = async (entry: ProjectEntry) => {
    const done = await attempt(() => api?.duplicate(entry.file))
    if (refused(done)) return
    await reload(done.file)
    const copy = (await api?.list())
    const name = copy?.ok ? copy.entries.find((e) => e.file === done.file)?.name : undefined
    announce(t('projects.duplicated', { name: name ?? entry.name }))
  }
  const trash = async (entry: ProjectEntry) => {
    setStep(null)
    const done = await attempt(() => api?.trash(entry.file))
    if (done === FAILED) return
    if (!done?.ok) {
      announce(t('projects.trashFailed', { name: entry.name, where: t(fileManagerKey(typeof navigator === 'undefined' ? '' : navigator.platform)) }))
      pendingFocus.current = entry.file
      return
    }
    announce(t('projects.trashed', { name: entry.name }))
    const index = shown.findIndex((e) => e.file === entry.file)
    const next = shown[index + 1] ?? shown[index - 1]
    await reload(next?.file)
  }
  const importFrom = async () => {
    const result = await attempt(() => api?.importFrom())
    if (!result || result === FAILED) return
    if ('error' in result) return announce(t(`projects.importError.${result.error}`))
    await reload(result.file)
    const fresh = await api?.list()
    const entry = fresh?.ok ? fresh.entries.find((e) => e.file === result.file) : undefined
    if (entry) {
      announce(t('projects.imported', { name: entry.name }))
      await open(entry)
    }
  }
  const chooseDir = async () => {
    const where = await api?.chooseDir()
    if (!where) return
    announce(t('projects.dirChanged', { dir: where }))
    await reload()
  }

  // Apri (Mod+O) sulla pagina Progetti: Apri da un'altra posizione.
  useEffect(() => {
    if (props.initialAction !== 'import' || asked.current) return
    asked.current = true
    void importFrom()
    // Solo all'arrivo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const onRowKeyDown = (entry: ProjectEntry) => (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'F2') {
      event.preventDefault()
      setStep({ kind: 'rename', entry })
    } else if (event.key === 'Delete' || (event.key === 'Backspace' && event.metaKey)) {
      event.preventDefault()
      setStep({ kind: 'trash', entry })
    } else onTableKeyDown(event)
  }

  const names = entries.map((e) => e.name)
  const dialog = (() => {
    if (!step) return null
    const common = { cancelText: t('dialog.cancel'), onClose: () => setStep(null), countText: (n: number) => (n === 0 ? t('dialog.count.none') : n === 1 ? t('dialog.count.one') : t('dialog.count.other', { n: String(n) })) }
    if (step.kind === 'name') {
      return (
        <PromptDialog
          key="name"
          title={t('projects.new')}
          label={t('projects.name')}
          initial={uniqueName(t('projects.new'), names)}
          okText={t('dialog.ok')}
          cancelText={t('dialog.cancel')}
          onSubmit={(name) => setStep({ kind: 'how', name })}
          onClose={() => setStep(null)}
        />
      )
    }
    if (step.kind === 'how') {
      return (
        <ChoiceDialog
          key="how"
          {...common}
          title={t('projects.how')}
          hint={t('dialog.listHint')}
          emptyText=""
          choices={[
            { id: 'empty', label: t('projects.how.empty') },
            { id: 'template', label: t('projects.how.template') },
            { id: 'describe', label: t('projects.how.describe') },
          ]}
          onChoose={(id) => (id === 'template' ? setStep({ kind: 'template', name: step.name }) : void startNew(id as 'empty' | 'describe', step.name))}
        />
      )
    }
    if (step.kind === 'template') {
      const list = templates(lang)
      return (
        <ChoiceDialog
          key="template"
          {...common}
          title={t('tpl.title')}
          hint={t('dialog.listHint')}
          emptyText=""
          choices={list.map((x) => ({ id: x.id, label: `${x.name}. ${x.description}` }))}
          onChoose={(id) => void fromTemplate(id, step.name)}
        />
      )
    }
    if (step.kind === 'rename') {
      return (
        <PromptDialog
          key="rename"
          title={t('projects.renameTitle', { name: step.entry.name })}
          label={t('projects.newName')}
          initial={step.entry.name}
          okText={t('dialog.ok')}
          cancelText={t('dialog.cancel')}
          onSubmit={(name) => void rename(step.entry, name)}
          onClose={() => setStep(null)}
        />
      )
    }
    return (
      <Dialog key="trash" title={t('projects.trashTitle', { name: step.entry.name })} onClose={() => setStep(null)}>
        <p>{t('projects.trashText')}</p>
        <div className="dialog-actions">
          <button type="button" className="is-danger" data-autofocus onClick={() => void trash(step.entry)}>
            {t('projects.trashYes')}
          </button>
          <button type="button" onClick={() => setStep(null)}>
            {t('dialog.cancel')}
          </button>
        </div>
      </Dialog>
    )
  })()

  const body = (() => {
    if (!api || !list) return null
    if (!list.ok) {
      return (
        <div className="projects-problem">
          <p>{t(list.code === 'missing' ? 'projects.missing' : 'projects.unreadable', { dir })}</p>
          <button type="button" onClick={() => void chooseDir()}>
            {t('projects.chooseDir')}
          </button>
        </div>
      )
    }
    if (entries.length === 0) {
      return (
        <div className="projects-empty">
          <h2>{t('projects.empty.title')}</h2>
          <p>{t('projects.empty.text')}</p>
          <div className="row-actions">
            <button type="button" className="is-primary" onClick={() => setStep({ kind: 'name' })}>
              {t('projects.new')}
            </button>
            <button type="button" onClick={() => void openExample()}>
              {t('projects.example')}
            </button>
          </div>
        </div>
      )
    }
    return (
      <>
        <label htmlFor={searchId}>{t('projects.search')}</label>
        <input id={searchId} type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
        <p className="visually-hidden" role="status">
          {query.trim() ? (shown.length === 0 ? t('projects.noMatch') : t(shown.length === 1 ? 'projects.count.one' : 'projects.count.other', { n: String(shown.length) })) : ''}
        </p>
        {shown.length > 0 && (
          <table className="panel-table projects-table" ref={tableRef} aria-labelledby={titleId}>
            <thead>
              <tr>
                <th scope="col">{t('projects.col.name')}</th>
                <th scope="col">{t('projects.col.made')}</th>
                <th scope="col">{t('projects.col.modified')}</th>
                <th scope="col">{t('projects.col.modules')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((entry, row) => (
                <tr key={entry.file} data-selected={entry.file === chosen?.file || undefined}>
                  <th scope="row">
                    <button
                      type="button"
                      className="project-open"
                      data-file={entry.file}
                      tabIndex={entry.file === chosen?.file ? 0 : -1}
                      onFocus={() => setSelected(entry.file)}
                      onKeyDown={onRowKeyDown(entry)}
                      onClick={() => void open(entry)}
                      aria-describedby={entry.description ? `${descId}-${row}` : undefined}
                    >
                      {entry.name}
                    </button>
                    {entry.description && (
                      // Nascosta all'albero: la si sente come descrizione del pulsante, non in ogni cella della riga.
                      <span className="project-desc" id={`${descId}-${row}`} aria-hidden="true">
                        {entry.description}
                      </span>
                    )}
                  </th>
                  <td>
                    {entry.modules === null ? (
                      t('projects.made.unreadable')
                    ) : familiesOf(entry.types ?? []).length === 0 ? (
                      t('projects.made.empty')
                    ) : (
                      <span className="project-made">
                        {/* Le icone si vedono; a parole lo dice il testo nascosto accanto. */}
                        {familiesOf(entry.types ?? []).map((f) => (
                          <FamilyIcon key={f} family={f} />
                        ))}
                        <span className="visually-hidden">{familiesOf(entry.types ?? []).map((f) => familyName(f, lang).toLowerCase()).join(', ')}</span>
                      </span>
                    )}
                  </td>
                  <td>{relativeDate(entry.modified, now, lang)}</td>
                  <td>{entry.modules ?? t('projects.unreadableRow')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {chosen && (
          <div className="row-actions projects-actions" role="group" aria-label={t('projects.actions')}>
            <button type="button" onClick={() => void open(chosen)}>
              {t('projects.open')}
            </button>
            <button type="button" onClick={() => setStep({ kind: 'rename', entry: chosen })}>
              {t('projects.rename')}
            </button>
            <button type="button" onClick={() => void duplicate(chosen)}>
              {t('projects.duplicate')}
            </button>
            <button type="button" onClick={() => setStep({ kind: 'trash', entry: chosen })}>
              {t('projects.delete')}
            </button>
          </div>
        )}
      </>
    )
  })()

  return (
    <>
      <main className="page page-projects" inert={step !== null || props.busy}>
        <div className="app-bar">
          <div className="bar-tile brand">
            <Mark />
            <span className="brand-name">Arnia</span>
          </div>
          <div className="bar-tile project">
            <PageTitle id={titleId}>{t('page.projects')}</PageTitle>
          </div>
          <div className="bar-tile bar-actions" role="group" aria-label={t('projects.bar')}>
            <button type="button" className="bar-button bar-primary is-primary" onClick={() => setStep({ kind: 'name' })}>
              <IconAdd />
              <span className="bar-text">{t('projects.new')}</span>
            </button>
            <button type="button" className="bar-button" onClick={() => void importFrom()}>
              <IconProjects />
              <span className="bar-text">{t('projects.import')}</span>
            </button>
          </div>
        </div>
        <section className="page-tile projects-tile" aria-labelledby={titleId}>
          {body}
          {dir && list?.ok && <p className="hint projects-dir">{t('projects.dir', { dir })}</p>}
        </section>
        {props.footer}
      </main>
      {dialog}
    </>
  )
}
