// Il protocollo tra il processo principale e il processo dei documenti (src/documents/index.ts). Solo schemi e tipi:
// ogni lato convalida con questi ogni messaggio in arrivo. Un messaggio non valido si scarta e si annota; una
// richiesta non valida riceve { ok: false, code: 'bad-message' }.
//
//   principale → documenti (ognuno con `id`, la risposta è `reply` con `re` uguale):
//     hello · project.open · project.close · search · status · skipped · pause · resume · rebuild · extract ·
//     documentText · keywordIn · memory.upsert · memory.delete · memory.drop · memory.sync · memory.nearest · cancel · shutdown
//   documenti → principale: reply · status.changed · log
import { z } from 'zod'
import { MEMORY_MAX_CHARS } from './memory'
import { isAbsolutePath } from './paths'

/** Numero di una richiesta: la risposta lo ripete in `re`. */
const id = z.number().int().nonnegative()
/** Un progetto: lo stesso identificativo dei file di progetto, che diventa il nome di una cartella. */
const projectId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/)
const path = z.string().min(1).max(4000)
const count = z.number().int().nonnegative()

// La memoria: i vettori dei ricordi (i testi stanno nell'archivio del motore, il principale li porta qui).
/** Come l'identificativo di src/shared/project.ts: minuscole, cifre, trattini (più stretto del `projectId` qui sopra). */
const memoryProject = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
const memoryId = z.string().min(1).max(200)
/** Come clampMemory, conta i punti di codice: un testo di 8000 emoji passa (in UTF-16 sono il doppio). */
const memoryText = z.string().max(2 * MEMORY_MAX_CHARS).refine((s) => [...s].length <= MEMORY_MAX_CHARS, 'too long')
const memoryFingerprint = z.string().regex(/^[0-9a-f]{64}$/)
const memoryVectors = z.enum(['sqlite-vec', 'memoria', 'assenti'])
const absolute = path.refine(isAbsolutePath, 'Il percorso deve essere assoluto')

export { isAbsolutePath } from './paths'

export const documentSource = z.union([
  z.strictObject({ kind: z.literal('folder'), path: absolute, recursive: z.boolean() }),
  z.strictObject({ kind: z.literal('uploads') }),
])
export type DocumentSource = z.infer<typeof documentSource>

const hello = z.strictObject({ type: z.literal('hello'), id, userData: path, resources: path, lang: z.enum(['it', 'en']) })
export type DocumentsHello = Omit<z.infer<typeof hello>, 'type' | 'id'>

const project = <T extends string>(type: T) => z.strictObject({ type: z.literal(type), id, projectId })

export const toDocuments = z.discriminatedUnion('type', [
  hello,
  z.strictObject({ type: z.literal('project.open'), id, projectId, sources: z.array(documentSource).max(100) }),
  project('project.close'),
  z.strictObject({
    type: z.literal('search'),
    id,
    projectId,
    query: z.string().max(10_000),
    mode: z.enum(['search', 'all']),
    maxChars: z.number().int().positive().max(10_000_000),
    /**
     * Le radici delle fonti in cui si può cercare: le cartelle consentite all'esecuzione (com'erano nella copia
     * approvata) e la cartella dei caricati. Le altre fonti dell'archivio restano fuori.
     */
    roots: z.array(absolute).max(200),
  }),
  project('status'),
  project('skipped'),
  project('pause'),
  project('resume'),
  project('rebuild'),
  z.strictObject({ type: z.literal('extract'), id, path, maxOcrPages: z.number().int().nonnegative().max(10_000) }),
  /** Il testo salvato di un documento pronto dei Documenti (read_file); null se non c'è o non è pronto. */
  z.strictObject({ type: z.literal('documentText'), id, projectId, path: absolute }),
  /** Le parole nei PDF e Word dei Documenti che stanno sotto `pathPrefix` (search_files). */
  z.strictObject({
    type: z.literal('keywordIn'),
    id,
    projectId,
    query: z.string().max(10_000),
    pathPrefix: absolute,
    limit: z.number().int().positive().max(1000),
  }),
  /** Mette o rifà i vettori di questi ricordi. */
  z.strictObject({
    type: z.literal('memory.upsert'),
    id,
    projectId: memoryProject,
    items: z.array(z.strictObject({ id: memoryId, text: memoryText, fingerprint: memoryFingerprint })).max(200),
  }),
  z.strictObject({ type: z.literal('memory.delete'), id, projectId: memoryProject, ids: z.array(memoryId).max(5000) }),
  /**
   * Allinea i vettori all'archivio, a blocchi: `start` azzera l'elenco dei ricordi visti, ogni blocco ne aggiunge i
   * suoi e risponde con quelli che mancano o sono vecchi; `end` (anche sullo stesso blocco di `start`) toglie i vettori
   * mai visti dall'inizio.
   */
  z.strictObject({
    type: z.literal('memory.sync'),
    id,
    projectId: memoryProject,
    start: z.boolean(),
    end: z.boolean(),
    items: z.array(z.strictObject({ id: memoryId, fingerprint: memoryFingerprint })).max(5000),
  }),
  /** Chiude l'archivio dei vettori del progetto (cancellato: il principale ne toglie poi il file). */
  z.strictObject({ type: z.literal('memory.drop'), id, projectId: memoryProject }),
  z.strictObject({
    type: z.literal('memory.nearest'),
    id,
    projectId: memoryProject,
    question: z.string().max(10_000),
    limit: z.number().int().min(1).max(200),
    candidates: z.array(memoryId).max(5000).nullable(),
  }),
  /** Ferma l'estrazione `re` (chi l'ha chiesta ha rinunciato): l'OCR in corso si interrompe. */
  z.strictObject({ type: z.literal('cancel'), id, re: id }),
  z.strictObject({ type: z.literal('shutdown'), id }),
])
export type ToDocuments = z.infer<typeof toDocuments>
export type DocumentsRequestType = ToDocuments['type']

export const indexStatus = z.strictObject({
  ready: count,
  reading: count,
  skipped: count,
  /** Dei pronti, quelli letti solo in parte (oltre il limite dell'OCR, o senza la lingua per l'OCR). */
  partial: count.optional(),
  total: count,
  paused: z.boolean(),
  needsVectors: z.boolean(),
  current: z.string().nullable(),
  truncated: z.boolean(),
  ocrUnavailable: z.boolean(),
  /** Come si cerca per significato (la regola di searchProject): lo aggiunge il processo a ogni stato. */
  vectors: z.enum(['sqlite-vec', 'memoria', 'assenti']).optional(),
})

const names = z.array(z.string())
export const knowledgeResult = z.strictObject({
  text: z.string(),
  files: count,
  passages: count,
  used: names,
  tooLarge: names,
  tooLargeCount: count,
  notText: names,
  notTextCount: count,
  truncated: z.boolean(),
  cut: z.boolean(),
  reading: count.optional(),
  vectors: z.enum(['sqlite-vec', 'memoria', 'assenti']).optional(),
  unread: z.array(z.strictObject({ name: z.string(), reason: z.string(), partial: z.literal(true).optional() })).max(100).optional(),
  unreadCount: count.optional(),
})

const empty = z.strictObject({})

/** Il corpo di una risposta riuscita, per tipo di richiesta. */
export const replyBodies = {
  hello: z.strictObject({ ok: z.literal(true) }),
  'project.open': empty,
  'project.close': empty,
  search: knowledgeResult,
  status: indexStatus,
  /** `folder`: la cartella collegata del documento; null per i file caricati. */
  skipped: z.array(
    z.strictObject({ name: z.string(), reason: z.string(), folder: z.string().nullable().optional(), partial: z.literal(true).optional() }),
  ),
  pause: empty,
  resume: empty,
  rebuild: empty,
  /** `unread`: le pagine da leggere con l'OCR oltre `maxOcrPages`, rimaste senza testo. */
  extract: z.strictObject({ text: z.string().nullable(), unread: count }),
  documentText: z.string().nullable(),
  keywordIn: z.array(z.strictObject({ path: z.string(), page: z.number().int().nullable(), text: z.string() })).max(1000),
  'memory.upsert': empty,
  'memory.delete': empty,
  'memory.drop': empty,
  'memory.sync': z.strictObject({ missing: z.array(memoryId).max(5000) }),
  /** Con l'impronta di ogni vettore: il motore scarta quelli di un ricordo cambiato dopo. */
  'memory.nearest': z.strictObject({ items: z.array(z.strictObject({ id: memoryId, fingerprint: memoryFingerprint })).max(200), vectors: memoryVectors }),
  cancel: empty,
  shutdown: empty,
} satisfies Record<DocumentsRequestType, z.ZodType>
export type DocumentsReply<T extends DocumentsRequestType> = z.infer<(typeof replyBodies)[T]>

/** Codici d'errore di una risposta: brevi; `message` solo per il registro, mai contenuti dei file. */
export const fromDocuments = z.union([
  z.strictObject({ type: z.literal('reply'), re: id, ok: z.literal(true), body: z.unknown() }),
  z.strictObject({ type: z.literal('reply'), re: id, ok: z.literal(false), code: z.string().min(1).max(200), message: z.string().max(4000).optional() }),
  z.strictObject({ type: z.literal('status.changed'), projectId, status: indexStatus }),
  z.strictObject({ type: z.literal('log'), level: z.enum(['info', 'warn', 'error']), text: z.string().max(4000) }),
])
export type FromDocuments = z.infer<typeof fromDocuments>

type Parsed<T> = { ok: true; message: T } | { ok: false; error: string }

function parse<T>(schema: z.ZodType<T>, raw: unknown): Parsed<T> {
  const result = schema.safeParse(raw)
  if (result.success) return { ok: true, message: result.data }
  // Solo dove e perché: mai i valori, che potrebbero contenere testo dei documenti.
  const issue = result.error.issues[0]
  return { ok: false, error: issue ? `${issue.path.join('.') || '(messaggio)'}: ${issue.message}` : 'non valido' }
}

export const parseToDocuments = (raw: unknown): Parsed<ToDocuments> => parse(toDocuments, raw)
export const parseFromDocuments = (raw: unknown): Parsed<FromDocuments> => parse(fromDocuments, raw)
export const parseDocumentsReply = <T extends DocumentsRequestType>(type: T, raw: unknown): Parsed<DocumentsReply<T>> =>
  parse(replyBodies[type] as unknown as z.ZodType<DocumentsReply<T>>, raw)
