// Le parole del pannello Automazioni: stati, cause, inneschi, durate, spese e domande in coda, in italiano e in inglese.
import type { AutomationItem, HistoryRow } from '../src/renderer/src/automations/api'
import {
  confirmWhat,
  costText,
  durationText,
  historyTriggerText,
  pendingWhat,
  stateText,
  statusText,
  triggerText,
  whyText,
} from '../src/renderer/src/automations/words'
import { translator } from '../src/renderer/src/i18n'

const ti = translator('it')
const te = translator('en')
const TZ = 'Europe/Rome'

const item = (over: Partial<AutomationItem> = {}): AutomationItem => ({
  id: 'a1',
  name: 'Riepilogo mattino',
  projectId: 'p',
  projectName: 'Riepilogo',
  triggerKind: 'schedule',
  trigger: { repeat: 'weekdays', times: ['08:30'] },
  inputs: {},
  missed: 'catch-up',
  concurrency: 'queue',
  maxParallel: 1,
  askEffects: true,
  dayCapUsd: null,
  monthCapUsd: null,
  maxRunsDay: 100,
  pendingHours: 72,
  enabled: true,
  state: 'ok',
  stateDetail: null,
  nextDue: null,
  lastFired: null,
  running: 0,
  queued: 0,
  ...over,
})

const row = (over: Partial<HistoryRow> = {}): HistoryRow => ({
  id: 'r1',
  kind: 'automation',
  automation_id: 'a1',
  project_name: 'Riepilogo',
  status: 'done',
  detail: null,
  queued_at: 0,
  started_at: 0,
  ended_at: 0,
  trigger_json: null,
  cost_usd: null,
  ...over,
})

describe('parole del pannello', () => {
  it('lo stato a parole: attiva, spenta, in pausa, errore con il motivo, in corso', () => {
    expect(stateText(item(), false, ti)).toBe('Attiva')
    expect(stateText(item({ enabled: false }), false, ti)).toBe('Spenta')
    expect(stateText(item(), true, ti)).toBe('In pausa')
    expect(stateText(item({ state: 'error', stateDetail: 'trigger-failed' }), false, ti)).toBe('Errore: l’innesco non funziona')
    expect(stateText(item({ running: 1, queued: 2 }), false, ti)).toBe('Attiva, in corso, 2 in fila')
    expect(stateText(item({ state: 'error', stateDetail: 'too-many-runs' }), false, te)).toBe('Error: too many runs today')
  })

  it('un motivo sconosciuto si dice con il suo codice, mai vuoto', () => {
    expect(whyText('day-cap', ti)).toBe('limite di spesa del giorno raggiunto')
    expect(whyText('boh-123', ti)).toBe('motivo sconosciuto (boh-123)')
    expect(whyText(null, te)).toBe('unknown reason ()')
  })

  it('le cause degli inneschi su cartella, webhook ed email hanno le loro parole, in tutte e due le lingue', () => {
    const codes = ['file-permission', 'file-missing', 'file-watch', 'file-invalid', 'file-fire', 'folder-not-allowed', 'webhook-port-busy', 'webhook-invalid', 'webhook-no-secret', 'webhook-duplicate', 'no-keychain', 'email-auth', 'email-tls', 'email-microsoft', 'email-folder', 'email-no-account', 'email-network', 'email-invalid', 'email-fire', 'email-reset']
    for (const code of codes) {
      expect(whyText(code, ti)).not.toContain('motivo sconosciuto')
      expect(whyText(code, te)).not.toContain('unknown reason')
    }
    expect(whyText('webhook-port-busy', ti)).toBe('la porta dei webhook è occupata da un altro programma')
  })

  it('l’innesco a orario in parole; gli altri con il nome del tipo', () => {
    expect(triggerText(item(), 'it', ti)).toBe('Ogni giorno feriale alle 8:30')
    expect(triggerText(item({ triggerKind: 'file', trigger: { folder: '/x' } }), 'it', ti)).toBe('Su file o cartella')
    expect(triggerText(item({ triggerKind: 'schedule', trigger: 'rotto' }), 'en', te)).toBe('On a schedule')
  })

  it('gli esiti della cronologia, per tutti gli stati del motore', () => {
    expect(statusText('done', ti)).toBe('Riuscita')
    expect(statusText('interrupted', ti)).toBe('Interrotta')
    expect(statusText('refused', te)).toBe('Refused')
  })

  it('durate e spese brevi, leggibili', () => {
    expect(durationText(row({ started_at: 0, ended_at: 4_200 }), ti)).toBe('4 s')
    expect(durationText(row({ started_at: 0, ended_at: 125_000 }), ti)).toBe('2 min 5 s')
    expect(durationText(row({ started_at: 0, ended_at: 3_900_000 }), ti)).toBe('1 h 5 min')
    expect(durationText(row({ started_at: null, ended_at: null }), ti)).toBe('—')
    expect(costText(null, 'it', ti)).toBe('—')
    expect(costText(0, 'it', ti)).toBe('gratis')
    expect(costText(0.0123, 'it', ti).replace(/\s/g, ' ')).toBe('0,0123 $')
    expect(costText(1.5, 'en', te)).toBe('$1.50')
  })

  it('l’innesco di una riga della cronologia', () => {
    expect(historyTriggerText(row({ kind: 'manual', automation_id: null }), 'it', ti, TZ)).toBe('a mano')
    expect(historyTriggerText(row({ kind: 'rerun' }), 'it', ti, TZ)).toBe('eseguita di nuovo')
    expect(historyTriggerText(row({ trigger_json: JSON.stringify({ kind: 'file', fields: { nome: 'fattura.pdf' } }) }), 'it', ti, TZ)).toBe('file fattura.pdf')
    expect(historyTriggerText(row({ trigger_json: JSON.stringify({ kind: 'email', fields: { da: 'anna@example.com' } }) }), 'it', ti, TZ)).toBe('email da anna@example.com')
    expect(
      historyTriggerText(row({ trigger_json: JSON.stringify({ kind: 'schedule', fields: { quando: 'oggi alle 8:00', recuperata: 'sì' }, due: Date.parse('2026-12-11T07:00:00Z') }) }), 'it', ti, TZ),
    ).toBe('ore 8:00, recuperata')
    expect(historyTriggerText(row({ trigger_json: '{rotto' }), 'it', ti, TZ)).toBe('innesco')
  })

  it('l’innesco come lo scrive il motore, senza kind: dal tipo dell’automazione o dai campi', () => {
    const file = JSON.stringify({ fields: { percorso: '/In arrivo/fattura.pdf', nome: 'fattura.pdf', testo: '…' }, untrusted: true })
    expect(historyTriggerText(row({ trigger_json: file }), 'it', ti, TZ)).toBe('file fattura.pdf')
    expect(historyTriggerText(row({ trigger_json: JSON.stringify({ fields: { quando: 'oggi', recuperata: 'no' }, due: Date.parse('2026-12-11T07:00:00Z') }) }), 'it', ti, TZ)).toBe(
      'ore 8:00',
    )
    expect(historyTriggerText(row({ trigger_json: JSON.stringify({ fields: { corpo: '<webhook>x</webhook>', tipo: 'text' } }) }), 'it', ti, TZ)).toBe(
      historyTriggerText(row({ trigger_json: JSON.stringify({ kind: 'webhook' }) }), 'it', ti, TZ),
    )
    expect(historyTriggerText(row({ trigger_json: JSON.stringify({ fields: { da: 'anna@example.com' } }) }), 'it', ti, TZ, 'email')).toBe('email da anna@example.com')
    const email = JSON.stringify({ fields: { mittente: '<email campo="mittente">Anna</email>', oggetto: '<email>Ciao</email>', rispondi_a: 'anna@example.com' } })
    expect(historyTriggerText(row({ trigger_json: email }), 'it', ti, TZ)).toBe('email da anna@example.com')
    expect(historyTriggerText(row({ trigger_json: JSON.stringify({ fields: {} }) }), 'it', ti, TZ, 'webhook')).toBe(
      historyTriggerText(row({ trigger_json: JSON.stringify({ kind: 'webhook' }) }), 'it', ti, TZ),
    )
  })

  it('che cosa chiede una domanda in coda', () => {
    expect(pendingWhat({ kind: 'review', question: { moduleId: 'controllo' } }, ti)).toBe('Approvare il testo di controllo')
    expect(pendingWhat({ kind: 'input', question: { moduleId: 'domanda' } }, ti)).toBe('Rispondere a domanda')
    expect(pendingWhat({ kind: 'unknown-effect', question: { moduleId: 'agente', tool: 'write_file' } }, ti)).toBe('Non so se è stata fatta: write_file in agente')
    expect(confirmWhat({ kind: 'write', module: 'Agente', target: 'riepilogo.md' }, ti)).toBe('Scrivere il file riepilogo.md')
    expect(confirmWhat({ kind: 'server-tool', module: 'Agente', target: 'Posta/invia' }, te)).toBe('Use the tool Posta/invia')
    expect(confirmWhat({ kind: 'altro', module: 'Agente', target: '' }, ti)).toBe('Consentire un’azione di Agente')
  })
})
