// Formato del file di progetto di Arnia. Vedi docs/formato-progetto.md.
import { z } from 'zod'

export const FORMAT = 'arnia.project'
export const FORMAT_VERSION = 2

export const PORT_TYPES = ['text', 'list', 'file', 'boolean', 'object', 'any'] as const
export type PortType = (typeof PORT_TYPES)[number]

const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)

export const moduleSchema = z
  .object({
    id,
    type: z.string().min(1),
    name: z.string().min(1),
    config: z.record(z.string(), z.unknown()),
  })
  .strict()

const endpointSchema = z.object({ module: id, port: z.string().min(1) }).strict()

export const connectionSchema = z.object({ from: endpointSchema, to: endpointSchema }).strict()

export const permissionsSchema = z
  .object({
    folders: z.array(z.string()),
    tools: z.array(z.string()),
    maxSteps: z.number().int().positive(),
    maxCostUsd: z.number().positive().nullable(),
    maxMinutes: z.number().positive(),
  })
  .strict()

// Le cartelle collegate ai Documenti. I file caricati non stanno nel progetto: si trovano per `project.id`.
export const documentsSchema = z
  .object({
    folders: z.array(z.object({ path: z.string().min(1), recursive: z.boolean() }).strict()),
  })
  .strict()

// Nessuna posizione sul diagramma: la disposizione la calcola l'app.
export const projectSchema = z
  .object({
    format: z.literal(FORMAT),
    version: z.literal(FORMAT_VERSION),
    id,
    name: z.string().min(1),
    description: z.string(),
    modules: z.array(moduleSchema),
    connections: z.array(connectionSchema),
    permissions: permissionsSchema,
    /** Il modello da cui è nato il progetto, se c'è: lega il progetto all'automazione suggerita. Facoltativo. */
    template: id.optional(),
    /** Testi con un nome, richiamati nei moduli come {{nome}}. Facoltativo. */
    variables: z.record(z.string(), z.string()).optional(),
    /** Casi di prova: ciò che si scrive agli Ingressi e ciò che la risposta deve contenere. Facoltativo. */
    tests: z
      .array(z.object({ name: z.string().min(1), inputs: z.record(z.string(), z.string()), contains: z.string(), excludes: z.string() }).strict())
      .optional(),
    /** Le cartelle collegate ai Documenti. Facoltativo. */
    documents: documentsSchema.optional(),
  })
  .strict()

export type Project = z.infer<typeof projectSchema>
export type ProjectDocuments = z.infer<typeof documentsSchema>
export type ProjectModule = z.infer<typeof moduleSchema>
export type Connection = z.infer<typeof connectionSchema>

export type LoadResult =
  | { ok: true; project: Project }
  | { ok: false; code: 'not-a-project' | 'newer-version' | 'invalid'; details: string[] }

type Raw = Record<string, unknown>

// migrations[n] porta un file dalla versione n alla versione n + 1.
const migrations: Record<number, (raw: Raw) => Raw> = {
  // 1 → 2: arriva il campo facoltativo `documents`; il resto non cambia.
  1: (raw) => ({ ...raw, version: 2 }),
}

export function loadProject(input: unknown): LoadResult {
  if (typeof input !== 'object' || input === null || (input as Raw).format !== FORMAT) {
    return { ok: false, code: 'not-a-project', details: [] }
  }
  let raw = input as Raw
  let version = typeof raw.version === 'number' ? raw.version : 0
  if (version > FORMAT_VERSION) return { ok: false, code: 'newer-version', details: [String(version)] }
  while (version < FORMAT_VERSION) {
    const migrate = migrations[version]
    if (!migrate) return { ok: false, code: 'invalid', details: [`version ${version}`] }
    raw = migrate(raw)
    version += 1
  }
  const parsed = projectSchema.safeParse(raw)
  if (!parsed.success) {
    return {
      ok: false,
      code: 'invalid',
      details: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    }
  }
  return { ok: true, project: parsed.data }
}

// Chiavi in ordine stabile e una riga finale: i file restano leggibili e confrontabili.
export function serializeProject(project: Project): string {
  return JSON.stringify(projectSchema.parse(project), null, 2) + '\n'
}
