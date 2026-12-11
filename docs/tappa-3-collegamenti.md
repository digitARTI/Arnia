# Tappa 3: i collegamenti tra R, S, O e Y

Che cosa collega i pacchetti R (affidabilità), S (sicurezza), O (orario) e Y (sistema) della tappa 3, già uniti in `main`, perché un'automazione vera parta da sola. Le decisioni della sezione 11 di `docs/tappa-3.md` valgono su tutto il resto.

> Documento in lavorazione: la prima parte (protocollo e canali per U) è stabile e va letta subito da U. Il resoconto completo è in fondo.

## Per U (schermate): il contratto, stabile da subito

### Protocollo (`src/shared/protocol.ts`)

- Nuovo messaggio dal motore: `busy { busy: boolean }` (il principale tiene sveglio il processo). All'interfaccia non arriva.
- Nuovo schema `automationOptions` (esportato, con il tipo `AutomationOptions`): le scelte di un'automazione oltre a nome, innesco e progetto.
- Le risposte del motore a `automation.save`, `.remove`, `.setEnabled`, `.runNow`, `automations.list`, `history.query`, `pending.list` e `pending.answer` ora hanno uno schema: il principale scarta quelle malformate.
- `notify.title` del motore è **il nome dell'automazione**, niente altro (lo mostra `notify.ts`).

### Canali del principale per il preload

Tutti `ipcMain.handle`. Il preload li espone con i nomi che U preferisce. Ogni ingresso è controllato nel principale.

| Canale | Argomento | Risposta |
|---|---|---|
| `automation:activate` (S, esteso) | `{ id, name, trigger: { kind, ...campi }, project, options? }` | `{ ok: true, ledger }` oppure `{ ok: false, code: 'refused' \| 'invalid' \| 'engine-stopped' }` |
| `automation:effects` (S) | `{ id, on }` | `{ ok }` / `{ ok: false, code }` |
| `automation:forget` (S) | `id` | nulla |
| `automation:enabled` | `{ id, on }` | `{ ok }` |
| `automation:run-now` | `id` | `{ ok: true, runId }` / `{ ok: false, code }` |
| `automations:list` | nessuno | `{ items: AutomationItem[], paused }` / `{ ok: false, code: 'engine-stopped' }` |
| `automations:pause` | `paused` (booleano) | `{ ok }` |
| `runs:stop-all` | nessuno | `{ stopped }` / `{ ok: false, code }` |
| `history:query` | `{ filter, cursor?, limit? }` (come `history.query`) | `{ rows, next }` / `{ ok: false, code }` |
| `history:run` | `runId` | come `history.run` |
| `pending:list` | nessuno | `{ items }`: **solo** le domande di contenuto (Ingresso, Approvazione umana, passo per passo, effetto sconosciuto) |
| `pending:answer` (S) | `{ pendingId, answer }` | `{ ok }` / `{ ok: false, code }` |
| `confirms:list` (S) | nessuno | le conferme di sicurezza in coda |
| `confirms:ask` (S) | `id` | `{ ok, allowed }` |

`options` di `automation:activate` (tutti facoltativi): `sourcePath`, `inputs` (codice dell'Ingresso → nome del campo dell'innesco), `missed` (`'catch-up'` o `'skip'`, solo per l'orario), `concurrency` (`'queue'`, `'skip'`, `'parallel'`), `maxParallel` (1-3), `notify` (`{ success?, error?, approval? }`: `success` spenta se manca, le altre accese), `dayCapUsd`, `monthCapUsd`, `maxRunsDay`, `pendingHours`.

Per l'orario il `trigger` è la regola di O con `kind` accanto: `{ kind: 'schedule', repeat: 'daily', times: ['08:30'] }`. Il principale toglie `kind` e dà il resto al motore come configurazione dell'innesco.

Le conferme di sicurezza non sono più in `pending:list`: stanno solo in `confirms:list` (che apre la finestra di sistema con `confirms:ask`). "Approvazioni in attesa (n)" nell'icona è la somma delle due.
