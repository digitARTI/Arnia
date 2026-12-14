// Che cosa può fare un progetto: l'elenco ricavato dalla configurazione dei suoi moduli,
// compresi quelli dei progetti inclusi. Serve al riepilogo dei permessi; non decide nulla:
// i limiti li applicano il motore e il processo principale.
import { backupOf, embedded } from './modules'
import { knowledgeSource } from './knowledge'
import { autoSaveNotebooks, notebookOf } from './memory'
import { needsApproval } from './policy'
import type { Project } from './project'

export type Power = {
  /** Il nome del modulo, preceduto dai moduli esterni se sta in un progetto incluso. */
  module: string
  /** Il tipo del modulo (per l'icona della sua famiglia). */
  type: string
  /** Vero se il modulo sta in un progetto incluso: lì ogni strumento che agisce chiede sempre il permesso. */
  inner: boolean
} & (
  /** `backup`: il servizio di riserva, usato solo se il principale non riesce (3.13). */
  | { kind: 'model'; profile: string; model: string; backup?: boolean }
  /** `documents`: la Conoscenza sui Documenti del progetto (le sue cartelle collegate e i caricati), `folder` vuota. */
  | { kind: 'read'; folder: string; documents?: true }
  /** `asks`: prima di ogni scrittura chiede il permesso. */
  | { kind: 'write'; folder: string; asks: boolean }
  /** Sposta file in sottocartelle (Sposta file, 3.15). */
  | { kind: 'move'; folder: string; asks: boolean }
  /** Salva bozze email nella casella dell'innesco, senza mandarle (Salva bozza email, 3.15). */
  | { kind: 'draft'; asks: boolean }
  | { kind: 'web' }
  /** `server`: il codice del server MCP. */
  | { kind: 'server'; server: string }
  /**
   * La memoria del progetto (Ricordi, Salva nella memoria): `recall` richiama, `save` salva, `recall-save` richiama e
   * alla fine di un'esecuzione riuscita salva da sé richiesta e risposta (nessun Salva nella memoria scrive nel quaderno).
   */
  | { kind: 'memory'; notebook: string; mode: 'recall' | 'save' | 'recall-save' }
  /** Aspetta l'approvazione di una persona. */
  | { kind: 'review' }
)

const MAX_DEPTH = 5
const str = (value: unknown): string => (typeof value === 'string' ? value : '')

export function powersOf(project: Project, trail: string[] = []): Power[] {
  const found: Power[] = []
  const automatic = autoSaveNotebooks(project)
  for (const m of project.modules) {
    const base = { module: [...trail, m.name].join(' › '), type: m.type, inner: trail.length > 0 }
    const c = m.config
    if (m.type === 'model' || m.type === 'agent') {
      found.push({ ...base, kind: 'model', profile: str(c.profile), model: str(c.model) })
      const backup = backupOf(c)
      if (backup) found.push({ ...base, kind: 'model', profile: backup.profile, model: backup.model, backup: true })
    }
    if (m.type === 'agent') {
      if (c.readFiles === true) found.push({ ...base, kind: 'read', folder: str(c.folder) })
      if (c.writeFiles === true) {
        found.push({ ...base, kind: 'write', folder: str(c.folder), asks: needsApproval({ name: 'write_file', inner: base.inner, config: c }) })
      }
      if (c.web === true) found.push({ ...base, kind: 'web' })
      const servers = Array.isArray(c.servers) ? c.servers.filter((s): s is string => typeof s === 'string') : []
      for (const server of servers) found.push({ ...base, kind: 'server', server })
    }
    // I moduli che agiscono da soli (3.15): ognuno con il suo unico strumento, e il permesso come per l'Agente.
    const asks = (name: string) => needsApproval({ name, inner: base.inner, config: c })
    if (m.type === 'saveFile') found.push({ ...base, kind: 'write', folder: str(c.folder), asks: asks('write_file') })
    if (m.type === 'moveFile') found.push({ ...base, kind: 'move', folder: str(c.folder), asks: asks('move_file') })
    if (m.type === 'emailDraft') found.push({ ...base, kind: 'draft', asks: asks('save_draft') })
    if (m.type === 'knowledge') {
      found.push(knowledgeSource(c) === 'project' ? { ...base, kind: 'read', folder: '', documents: true } : { ...base, kind: 'read', folder: str(c.folder) })
    }
    if (m.type === 'memoryRecall' || m.type === 'memorySave') {
      const notebook = notebookOf(c) ?? str(c.notebook)
      const mode = m.type === 'memorySave' ? 'save' : automatic.includes(notebook) ? 'recall-save' : 'recall'
      found.push({ ...base, kind: 'memory', notebook, mode })
    }
    if (m.type === 'approval') found.push({ ...base, kind: 'review' })
    if ((m.type === 'subagent' || m.type === 'loop') && trail.length < MAX_DEPTH) {
      const sub = embedded(c)
      if (sub) found.push(...powersOf(sub, [...trail, m.name]))
    }
  }
  return found
}

/** Che cosa il progetto di un'automazione può fare: decide quali scelte del suo modulo servono. */
export interface ProjectNeeds {
  /** Ha azioni con effetti fuori da Arnia: scrivere o spostare file, salvare bozze, usare server MCP. */
  effects: boolean
  /** Si ferma a chiedere un'approvazione. */
  review: boolean
  /** Usa un modello che non è sicuramente sul computer: può spendere. */
  spends: boolean
  /** Può fermarsi ad aspettare una risposta: un'Approvazione, un'azione con effetti (anche senza le domande
   *  sugli effetti l'Agente e i server chiedono da sé) o un sito web nuovo. */
  asks: boolean
}

export function projectNeeds(project: Project, localProfile: (id: string) => boolean | undefined): ProjectNeeds {
  const powers = powersOf(project)
  return {
    effects: powers.some((p) => p.kind === 'write' || p.kind === 'move' || p.kind === 'draft' || p.kind === 'server'),
    review: powers.some((p) => p.kind === 'review'),
    // Un servizio che non si conosce, o non scelto, conta come uno in rete: nel dubbio, i limiti si vedono.
    spends: powers.some((p) => p.kind === 'model' && localProfile(p.profile) !== true),
    asks: powers.some((p) => ['review', 'write', 'move', 'draft', 'server', 'web'].includes(p.kind)),
  }
}

const LINES = {
  it: {
    model: '{module}: usa il servizio {profile}, modello {model}.',
    backup: '{module}: se non riesce, usa il servizio di riserva {profile}, modello {model}.',
    read: '{module}: legge i file della cartella {folder}.',
    readDocuments: '{module}: legge i documenti del progetto (file caricati e cartelle collegate).',
    writeAsks: '{module}: scrive file nella cartella {folder}, chiedendo ogni volta.',
    writeFree: '{module}: scrive file nella cartella {folder} senza chiedere.',
    move: '{module}: sposta file in sottocartelle della cartella {folder}, chiedendo ogni volta.',
    draft: '{module}: salva bozze email nella casella dell’innesco, chiedendo ogni volta. Non le manda.',
    web: '{module}: legge pagine web.',
    server: '{module}: usa gli strumenti del server MCP {server}.',
    review: '{module}: si ferma per farti approvare.',
    memoryRecall: '{module}: richiama i ricordi del quaderno {notebook}.',
    memoryAuto: '{module}: richiama i ricordi del quaderno {notebook} e alla fine salva lì la richiesta e la risposta.',
    memorySave: '{module}: salva ricordi nel quaderno {notebook}.',
    none: 'Non usa modelli, file, pagine web né server.',
    unset: 'non scelta',
  },
  en: {
    model: '{module}: uses the service {profile}, model {model}.',
    backup: '{module}: if it fails, uses the backup service {profile}, model {model}.',
    read: '{module}: reads the files of the folder {folder}.',
    readDocuments: '{module}: reads the project documents (uploaded files and linked folders).',
    writeAsks: '{module}: writes files in the folder {folder}, asking every time.',
    writeFree: '{module}: writes files in the folder {folder} without asking.',
    move: '{module}: moves files into subfolders of the folder {folder}, asking every time.',
    draft: '{module}: saves email drafts in the trigger’s mailbox, asking every time. It does not send them.',
    web: '{module}: reads web pages.',
    server: '{module}: uses the tools of the MCP server {server}.',
    review: '{module}: stops for your approval.',
    memoryRecall: '{module}: recalls the memories of the notebook {notebook}.',
    memoryAuto: '{module}: recalls the memories of the notebook {notebook} and at the end saves the request and the answer there.',
    memorySave: '{module}: saves memories in the notebook {notebook}.',
    none: 'It uses no models, files, web pages or servers.',
    unset: 'not chosen',
  },
} as const

/**
 * Il riepilogo "Che cosa può fare" in righe di testo semplice, una per potere.
 * Serve dove non c'è l'interfaccia: la finestra di sistema che chiede conferma prima di eseguire un progetto ricevuto.
 */
export function powerLines(project: Project, lang: 'it' | 'en'): string[] {
  const t = LINES[lang]
  const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? '')
  const lines = powersOf(project).map((p) => {
    const folder = 'folder' in p ? p.folder || t.unset : ''
    if (p.kind === 'model') return fill(p.backup ? t.backup : t.model, { module: p.module, profile: p.profile || t.unset, model: p.model || t.unset })
    if (p.kind === 'read') return fill(p.documents ? t.readDocuments : t.read, { module: p.module, folder })
    if (p.kind === 'write') return fill(p.asks ? t.writeAsks : t.writeFree, { module: p.module, folder })
    if (p.kind === 'move') return fill(t.move, { module: p.module, folder })
    if (p.kind === 'draft') return fill(t.draft, { module: p.module })
    if (p.kind === 'web') return fill(t.web, { module: p.module })
    if (p.kind === 'server') return fill(t.server, { module: p.module, server: p.server })
    if (p.kind === 'memory') {
      return fill(p.mode === 'save' ? t.memorySave : p.mode === 'recall-save' ? t.memoryAuto : t.memoryRecall, { module: p.module, notebook: p.notebook })
    }
    return fill(t.review, { module: p.module })
  })
  return lines.length > 0 ? lines : [t.none]
}
