// @vitest-environment node
// I tre template di automazione (voce 3.15) non possono fare altro da ciò che dichiarano: per ogni modulo e per
// ogni strumento che esiste, il cancello vero del processo principale dice di no, tranne l'unico strumento del
// modulo che agisce, nella sua cartella, e sempre chiedendo alla persona. Nessun sito, nessuna scrittura in più.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ToolGate } from '../src/main/gate'
import { Grants } from '../src/main/grants'
import { powerLines } from '../src/shared/powers'
import type { Project } from '../src/shared/project'
import { templates } from '../src/shared/templates'
import { MODULE_TOOLS, TOOLS } from '../src/shared/tools'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'arnia-confinati-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const FOLDER = '/lavoro'
const ELSEWHERE = '/altrove'

/** Il template come lo usa la persona: modello e cartella scelti. */
function filled(id: string): Project {
  const template = templates('it').find((x) => x.id === id)!
  return {
    ...template.project,
    modules: template.project.modules.map((m) => {
      const config = { ...m.config }
      if ('folder' in config) config.folder = FOLDER
      if (m.type === 'model') config.model = 'm'
      return { ...m, config }
    }),
  }
}

const TOOL_NAMES = [...TOOLS, ...MODULE_TOOLS].map((t) => t.name)
/** Gli argomenti di una richiesta qualsiasi: il cancello deve dire di no prima di guardarli. */
const ARGS: Record<string, Record<string, unknown>> = {
  list_files: {},
  read_file: { path: 'a.txt' },
  search_files: { query: 'x' },
  write_file: { path: 'a.txt', content: 'ciao' },
  fetch_url: { url: 'https://esempio.it/' },
  move_file: { path: 'a.pdf', to: 'Fatture' },
  save_draft: { to: 'mario@esempio.it', subject: 'Re: ciao', text: 'Grazie.' },
  knowledge: { query: 'x' },
}

/** Ogni richiesta possibile: ogni strumento, con la cartella giusta, un'altra cartella, nessuna; e un server MCP. */
function everyRequest(project: Project) {
  const out: { module: string; name: string; folder: string; server?: string }[] = []
  for (const m of project.modules) {
    for (const name of [...TOOL_NAMES, 'knowledge']) for (const folder of [FOLDER, ELSEWHERE, '']) out.push({ module: m.id, name, folder })
    out.push({ module: m.id, name: 'annota', folder: '', server: 'note' })
  }
  return out
}

async function outcomes(id: string, options: { confirmEffects?: boolean } = {}) {
  const grants = new Grants(join(dir, 'grants.json'))
  const project = filled(id)
  // Le cartelle sono autorizzate entrambe: anche così l'altra cartella non passa.
  grants.addFolder(project.id, FOLDER)
  grants.addFolder(project.id, ELSEWHERE)
  const gate = new ToolGate({
    grants,
    mcp: { knows: () => true, policy: () => 'always' },
    confirm: async () => true,
    windowOpen: () => false,
  })
  const begun = gate.begin(project, { runId: `r-${id}`, kind: 'automation', automationId: id, ...options })
  if (!begun.ok) throw new Error('non registrata')
  const passed: string[] = []
  for (const [i, r] of everyRequest(project).entries()) {
    const result = await gate.authorize({
      runId: begun.runId,
      name: r.name,
      args: ARGS[r.name] ?? {},
      folder: r.folder,
      ...(r.server ? { server: r.server } : {}),
      path: [r.module],
      inner: false,
      site: `${r.module}#${i}`,
    })
    if (result.ok || result.code === 'needs-confirm') passed.push(`${r.module}:${r.name}:${r.folder || '-'}:${result.ok ? 'senza chiedere' : 'chiede'}`)
  }
  return passed
}

describe('i template di automazione non possono fare altro (3.15)', () => {
  it('Riepilogo giornaliero: legge la sua cartella e ci scrive solo il riepilogo, chiedendo', async () => {
    expect(await outcomes('riepilogo-giornaliero')).toEqual(['documenti:knowledge:/lavoro:senza chiedere', 'salva:write_file:/lavoro:chiede'])
  })

  it('Smistamento di una cartella: solo spostamenti dentro la sua cartella, chiedendo', async () => {
    expect(await outcomes('smistamento-cartella')).toEqual(['sposta:move_file:/lavoro:chiede'])
  })

  it('Risposta a email in bozza: solo una bozza, senza cartella, chiedendo', async () => {
    expect(await outcomes('risposta-email')).toEqual(['bozza:save_draft:-:chiede'])
  })

  it('anche con "Chiedi prima di ogni azione" spenta, i moduli che agiscono chiedono', async () => {
    expect(await outcomes('smistamento-cartella', { confirmEffects: false })).toEqual(['sposta:move_file:/lavoro:chiede'])
    expect(await outcomes('risposta-email', { confirmEffects: false })).toEqual(['bozza:save_draft:-:chiede'])
  })

  it('il riepilogo dei permessi, nella finestra di sistema prima di attivare, dice proprio questo', () => {
    expect(powerLines(filled('riepilogo-giornaliero'), 'it')).toEqual([
      'Documenti: legge i file della cartella /lavoro.',
      'Scrive il riepilogo: usa il servizio ollama, modello m.',
      'Controllo: si ferma per farti approvare.',
      'Salva il riepilogo: scrive file nella cartella /lavoro, chiedendo ogni volta.',
    ])
    expect(powerLines(filled('smistamento-cartella'), 'it')).toEqual([
      'Riconosce il file: usa il servizio ollama, modello m.',
      'Sposta il file: sposta file in sottocartelle della cartella /lavoro, chiedendo ogni volta.',
    ])
    expect(powerLines(filled('risposta-email'), 'en')).toEqual([
      // I nomi dei moduli sono quelli del progetto (qui italiano); la frase è nella lingua chiesta.
      'Scrive la risposta: uses the service ollama, model m.',
      'Controllo: stops for your approval.',
      'Salva la bozza: saves email drafts in the trigger’s mailbox, asking every time. It does not send them.',
    ])
  })
})
