// Server MCP visti da interfaccia e motore. Il collegamento vero sta in src/main/mcp.ts.

/** Che cosa fare quando un agente vuole usare uno strumento di un server. */
export type McpPolicy = 'ask' | 'always' | 'off'

export interface McpTool {
  name: string
  description: string
  /** Lo schema dei parametri, come lo dichiara il server. */
  parameters: Record<string, unknown>
  /** Vero se il server dichiara che lo strumento non modifica nulla. */
  readOnly: boolean
}

/** Un server come lo vede l'interfaccia: il codice d'accesso non c'è mai, solo se esiste. */
export interface McpServerInfo {
  id: string
  name: string
  kind: 'stdio' | 'http'
  /** La riga di comando oppure l'indirizzo. */
  target: string
  hasToken: boolean
  tools: (McpTool & { policy: McpPolicy })[]
}

export type SaveMcpInput = { name?: string; kind?: string; target?: string; token?: string }
export type SaveMcpResult =
  | { ok: true; server: McpServerInfo }
  | { ok: false; code: 'bad-name' | 'bad-url' | 'bad-command' | 'no-keychain' }
  /** La persona non ha confermato, nella finestra di sistema, il comando del server. */
  | { ok: false; code: 'refused' }

export type DiscoverResult =
  | { ok: true; server: McpServerInfo }
  | { ok: false; code: 'unknown-server' | 'failed'; message: string }
