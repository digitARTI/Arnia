// Gli strumenti che il motore esegue da sé (voce 3.15): Sposta file e Salva bozza email. Li chiede solo il modulo
// con lo stesso nome, mai un modello. Il motore li esegue soltanto dopo il sì del cancello nel processo principale
// (`gate.authorize`, che controlla il modulo, la cartella autorizzata e chiede alla persona), e con il diario degli
// effetti intorno. Qui si ricontrollano comunque gli argomenti: un errore altrove non deve bastare a uscire.
import { link, lstat, mkdir, realpath, rename, unlink } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { ToolRequest } from '../shared/engine'
import { checkAddress, type MailLogin } from '../shared/mail'
import { saveDraft } from './mail/draft'
import type { MailSource } from './mail/source'

/** Gli strumenti che non vanno al principale con tool.run: lì si chiede solo il permesso. */
export const ENGINE_TOOLS: ReadonlySet<string> = new Set(['move_file', 'save_draft'])

export interface EngineToolContext {
  /** Per la bozza: la casella dell'innesco email dell'automazione. Manca fuori da un'automazione su nuova email. */
  mail?: { source: MailSource; login(): Promise<MailLogin | null> }
}

export type EngineToolCode = 'bad-arguments' | 'outside-folder' | 'not-found' | 'exists' | 'no-account' | 'draft' | 'unknown-tool'

/** Un errore nella forma che il diario e il motore conoscono: { code, message }. */
const fail = (code: EngineToolCode, message: string) => Object.assign(new Error(message), { code })

const inside = (root: string, target: string): boolean => {
  const rel = relative(root, target)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

/** Lo stesso controllo del modulo: un solo nome, niente cartelle, niente caratteri che Windows non accetta. */
const plainName = (value: unknown): string | null => {
  const name = typeof value === 'string' ? value.trim() : ''
  return name && name.length <= 100 && name !== '.' && name !== '..' && !/[\\/:*?"<>|\u0000-\u001f]/.test(name) ? name : null
}

/** Dove andrà il file: serve anche al diario, per controllare dopo un arresto se lo spostamento è avvenuto. */
export function moveTarget(folder: string, path: string, to: string): { from: string; to: string } {
  const from = resolve(folder, path)
  return { from, to: join(resolve(folder), to, basename(from)) }
}

async function moveFile(folder: string, args: Record<string, unknown>): Promise<string> {
  const to = plainName(args.to)
  const given = typeof args.path === 'string' ? args.path.trim() : ''
  if (!to || !given || !folder) throw fail('bad-arguments', 'A file and a plain subfolder name are needed.')
  let root: string
  try {
    root = await realpath(folder)
  } catch {
    throw fail('not-found', 'The folder is not there any more.')
  }
  // Il file: dentro la cartella anche dopo aver risolto i collegamenti della sua cartella, e mai un collegamento lui stesso.
  const named = resolve(folder, given)
  let from: string
  try {
    from = join(await realpath(dirname(named)), basename(named))
  } catch {
    throw fail('not-found', `File not found: ${given}`)
  }
  if (!inside(root, from)) throw fail('outside-folder', 'The file is outside the folder.')
  const info = await lstat(from).catch(() => null)
  if (!info?.isFile()) throw fail('not-found', `File not found: ${given}`)
  // La sottocartella: si crea se manca, e non deve essere un collegamento che porta fuori.
  const target = join(root, to)
  await mkdir(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') throw fail('bad-arguments', `The subfolder cannot be created: ${to}`)
  })
  const kind = await lstat(target)
  if (kind.isSymbolicLink() || !kind.isDirectory() || (await realpath(target)) !== target) throw fail('outside-folder', 'The subfolder is outside the folder.')
  const dest = join(target, basename(from))
  const shown = relative(root, dest).split(sep).join('/')
  if (dest === from) return shown
  // Mai sostituire: il collegamento fisso fallisce se il nome c'è già; poi si toglie il vecchio nome.
  try {
    await link(from, dest)
    await unlink(from)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'EEXIST') throw fail('exists', `A file with this name is already in ${to}. Nothing was replaced.`)
    // Dischi che non hanno collegamenti fissi (exFAT, alcune cartelle di rete): si controlla e si rinomina.
    if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'EOPNOTSUPP' && code !== 'EXDEV' && code !== 'ENOSYS') throw error
    if (await lstat(dest).catch(() => null)) throw fail('exists', `A file with this name is already in ${to}. Nothing was replaced.`)
    await rename(from, dest)
  }
  return shown
}

async function draft(args: Record<string, unknown>, ctx: EngineToolContext): Promise<string> {
  const to = typeof args.to === 'string' ? checkAddress(args.to) : null
  if (!to) throw fail('bad-arguments', 'The recipient must be one email address.')
  const login = ctx.mail ? await ctx.mail.login() : null
  if (!ctx.mail || !login) throw fail('no-account', 'Save email draft works only in an automation that starts from a new email: it uses that mailbox.')
  const text = (key: string) => (typeof args[key] === 'string' ? (args[key] as string) : '')
  const result = await saveDraft(ctx.mail.source, login, { to: [to], subject: text('subject'), text: text('text'), ...(text('inReplyTo') ? { inReplyTo: text('inReplyTo') } : {}) })
  if (!result.ok) throw fail('draft', `The draft was not saved (${result.code}).`)
  return `Draft saved in ${result.folder}. It was not sent.`
}

/** Esegue uno strumento del motore. Il permesso del cancello va chiesto prima, da chi chiama. */
export async function runEngineTool(request: Pick<ToolRequest, 'name' | 'args' | 'folder'> & Partial<ToolRequest>, ctx: EngineToolContext): Promise<string> {
  if (request.server) throw fail('unknown-tool', `Unknown tool: ${request.name}`)
  if (request.name === 'move_file') return moveFile(request.folder, request.args)
  if (request.name === 'save_draft') return draft(request.args, ctx)
  throw fail('unknown-tool', `Unknown tool: ${request.name}`)
}
