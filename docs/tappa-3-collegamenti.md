# Tappa 3: i collegamenti tra R, S, O e Y

Che cosa collega i pacchetti R (affidabilità), S (sicurezza), O (orario) e Y (sistema) della tappa 3, già uniti in `main`, perché un'automazione vera parta da sola. Le decisioni della sezione 11 di `docs/tappa-3.md` valgono su tutto il resto.

## In breve

- **Un'automazione vera ora parte da sola.** Attivata dalla finestra di sistema, il motore la riceve nella sua forma, l'orario di O scatta nel distributore di R, il principale riconosce la copia congelata registrata da S (`gate.begin`), la scrittura chiede in coda senza finestre, la persona consente, il motore ripete la richiesta identica e l'esecuzione finisce in archivio. Lo dimostra `e2e/automazioni.spec.ts` nell'app vera, a finestra chiusa.
- **Orario (O → R, Y):** l'innesco nasce con lingua, fuso e note; un salto diventa una riga `skipped` della cronologia (dettaglio `missed`, con `due`, `count` e il testo pronto); il risveglio e lo sblocco dello schermo chiamano `wake()`; l'elenco ha la prossima esecuzione e la regola in parole.
- **Conferme (S → R):** `needs-confirm` diventa la riga `confirm` con **il codice della voce del principale**; dopo `confirm.answer` la richiesta identica si ripete; dopo un riavvio del principale la riga si rinnova con il codice nuovo; un'azione che aspettava un permesso mai dato non diventa "sconosciuta" alla ripresa.
- **Decisione 11.2:** `pending.answer` rifiuta le risposte di forma diversa dalla domanda, e `run.answer` (la finestra di un'esecuzione a mano) non vale per le domande delle automazioni.
- **Sistema (R → Y):** notifiche col nome dell'automazione e le sue caselle, "Approvazioni in attesa (n)" che somma la coda del principale e le domande del motore, automazioni attive e in corso dai dati veri, App Nap.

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

## Che cosa è stato collegato, voce per voce

### Dai resoconti della fondazione e di R

| Voce | Dove |
|---|---|
| `gate.begin` per le automazioni, con la copia congelata di S | Già nel gestore di S. Mancava la forma di `automation.save`: il principale mandava `{ id, name, trigger, confirmEffects }`, che il motore rifiutava (`automationDefinition` è stretto e vuole `trigger: { kind, config }`). Ora `handlers/automations.ts` manda `{ ...options, id, name, trigger: { kind, config }, askEffects, enabled: true }`. La prova `tests/collegamenti-principale.test.ts` controlla che la copia salvata dal motore torni al principale con la stessa impronta, e che una copia cambiata nell'archivio sia rifiutata (`refused`, `not-allowed`). |
| Chiavi e server per le esecuzioni delle automazioni | `secret.get` e `mcp.tools` cercavano il progetto solo nel broker, dove ci sono solo le esecuzioni a mano: un'automazione non avrebbe mai avuto la chiave del servizio. Ora cercano anche nel cancello (`handlers/runs.ts`). |
| `notify` del motore a `notify.ts` | C'era (Y). Il motore ora mette nel titolo solo il nome. |
| `system` instradato agli inneschi | `Engine.handle`: `resume` e `timezone` chiamano `Automations.wake()`. |
| `next_due` per il pannello | Da `trigger.nextDue()`, più `nextDueText` e `triggerText` in `AutomationItem`. |
| `unknown-effect` in `runAsk` | **Non fatto**: R lo lega alla finestra di U. Quando U l'ha, si aggiunge a `runAsk` in `protocol.ts` e si toglie il ponte "come Approvazione" in `Engine.askUnknown` e `Engine.answer`. |

### Dal resoconto di S

1. `needs-confirm` da `tool.run`: `Engine.tool` e `confirmQueued` (`src/engine/engine.ts`). La riga `pending` ha per `id` il codice della voce (`AskOptions.id`), così `confirm.answer { pendingId }` la trova. Al più 5 giri per punto.
2. `confirm.answer`: già gestito da R tramite la coda; ora vale con il codice giusto.
3. **Forma delle risposte:** `PendingQueue.answer` usa `fits`. La prova "una Approvazione umana accetta solo un verdetto o null" (`tests/collegamenti.test.ts`) prova `true`, `false`, `'Approvato'`, `''`, `'redo'`, `'done'`, `'all'`. **Verificato:** togliendo `fits` da `PendingQueue.answer` la prova diventa rossa. Inoltre `Engine.answer` (da `run.answer`) ignora le domande con `automation_id` e le conferme.
4. Riavvio del motore: `gate.begin` con lo stesso `runId` e `web.readLocal` c'era già (R). Se il principale ha ancora il pre-consenso, la richiesta passa e la riga `confirm` rimasta aperta si chiude (`closeConfirm`).
5. Riavvio del principale: la voce arriva con un codice nuovo e la riga si rinnova (`Store.renewPending`). L'intento dell'azione che aspettava si toglie alla ripresa (`settleIntents` guarda la riga `confirm`): non c'è la domanda "Arnia si è fermata a metà di un'azione" per qualcosa che il principale non ha mai eseguito. **Verificato:** senza questo controllo due prove diventano rosse.
6. `automation.save` dal principale: sì, con la forma del motore.
7. Dati da fuori: il motore chiude ogni campo non fidato con `wrapUntrusted` (a meno che l'innesco l'abbia già chiuso bene: un involucro finto con testo fuori si chiude di nuovo) e aggiunge `untrustedNotice` come messaggio di sistema in testa a ogni chiamata del modello. Schemi di risposta nuovi: `automation.save` e gli altri delle automazioni; `gate.authorize` no, perché il motore non lo usa.
- Per Y: il numero dell'icona è `pending.changed` (solo domande di contenuto) più `gate.queued().length`, ricalcolato a ogni cambiamento (`runs.queueChanged`). La notifica di una conferma nuova la manda il motore, per le automazioni.
- `triggerLines` dice l'orario in parole con `describe` di O, calcolato dalla regola vera.

### Dal resoconto di O

1-4, 6: `Automations.makeTrigger` crea l'orario con `createScheduleTrigger({ timeZone, lang, note })`. `note` `skipped` scrive una riga `runs` con `status = 'skipped'`, `detail = 'missed'`, `trigger_json = { fields: {}, untrusted: false, due, count, text }` e chiave `skipped:<due>` (niente doppioni dopo un arresto). `zone` va nel registro del motore.
5. "Prossima esecuzione" e "Innesco in parole": in `automations.list`.
- Y: `powerMonitor` `resume` e `unlock-screen` mandano `system { event: 'resume' }`.

### Dal resoconto di Y

- `pending.changed` subito dopo `hello` e a ogni cambiamento.
- Automazioni attive e pausa: dai dati veri (`automations.list`). `ARNIA_AUTOMAZIONI_ATTIVE` resta solo come aiuto delle prove di Y.
- Notifiche: titolo = nome; caselle per automazione applicate nel motore (`notify` nelle opzioni: `success` spenta se manca, `error` e `approval` accese). Ora parte anche la notifica "riuscita" se la casella è accesa.
- Esecuzioni in corso all'uscita: `index.ts` somma quelle a mano e `runningAutomations(automations.list)`.
- "Togli automazioni": il principale mandava `automation.setEnabled { id }`, che il protocollo rifiuta; ora `automationId`.
- App Nap: il motore manda `busy` durante un'esecuzione o quando un orario è entro 3 minuti; il principale usa `powerSaveBlocker` (`prevent-app-suspension`).

## Scelte, e perché

1. **Le conferme non sono più in `pending.list`.** Il motore ne tiene la riga (serve alla ripresa), ma le elenca e le conta il principale (`confirms:list`), che è l'unico che può aprire la finestra di sistema. Altrimenti il pannello e l'icona le avrebbero contate due volte.
2. **Un rifiuto dalla coda non si ripete.** S diceva che la ripetizione avrebbe ricevuto `refused`; non ripetere dà lo stesso risultato e non dipende dal pre-consenso del principale, che dopo un suo riavvio non c'è più (si chiederebbe di nuovo).
3. **L'involucro lo mette anche il motore.** S chiede agli inneschi di usare `wrapUntrusted`; il motore lo ricontrolla per ogni campo, così un innesco che se ne dimentica non porta testo nudo al modello.
4. **Canali del pannello nel principale.** U non tocca `src/main`: i canali che servono al pannello (elenco, pausa, accesa, "Esegui ora", Ferma tutto, cronologia, domande) li ho registrati io, con i controlli degli ingressi; U li porta nel preload.

## Limiti onesti

- **Windows non è provato** (sotto che cosa provare).
- `automation:effects` cambia il registro (che decide davvero), ma non l'`askEffects` che il motore mostra nell'elenco: finché l'automazione non si riattiva, il pannello può mostrare il valore vecchio.
- `gate.begin` controlla la copia del progetto, non l'innesco salvato nel motore: un innesco cambiato a mano nell'archivio non è rifiutato (la sua impronta è nel registro, ma il messaggio non porta l'innesco). Va aggiunto al protocollo e alle prove di S; lo segnalo per la verifica 4.12.
- Per un'esecuzione a mano senza finestra aperta (raro: chiudere la finestra la ferma) la conferma va in coda ma nessuna notifica la annuncia.
- L'aggancio di sviluppo `globalThis.arniaAutomazioni` (solo fuori dal pacchetto) espone i gestori alle prove e2e finché non c'è il pannello di U.
- La prova e2e aspetta un orario reale a 8 secondi: dura circa 13 secondi.

## Per gli altri pacchetti

- **U:** il contratto è in cima a questo documento. In più: quando c'è la finestra per `unknown-effect`, aggiungerla a `runAsk` (vedi sopra); `keepRunningWhenClosed` in `mergeSettings` (lo chiedeva Y); `openTarget` di `index.ts` per aprire il pannello.
- **C, W, E:** il motore chiude ogni campo non fidato nell'involucro con il tipo dell'innesco come tag (`file`, `webhook`, `email`) e l'attributo `field`. Se l'innesco lo chiude da sé con `wrapUntrusted`, il motore non lo chiude due volte. `untrusted: true` nel `TriggerPayload` resta obbligatorio.

## Verifiche fatte (Mac, Node 24.21.0)

- `npm run typecheck`: nessun errore.
- `npm test`: 66 file, 806 prove, tutte verdi (781 prima). Nuove: `tests/collegamenti.test.ts` (15), `tests/collegamenti-principale.test.ts` (2), `tests/collegamenti-canali.test.ts` (3), più casi in `protocol`, `runs-notify` e `lifecycle`. Cambiate per la forma concordata: una prova di R (`message` è il codice della voce) e una di S (`automation.save` nella forma del motore).
- `npm run build`: riuscito.
- `npm run lint`: 158 errori e 1 avviso, come prima; nessuno nei file toccati. (Nel worktree mancava `tools/lint/node_modules`: collegamento temporaneo a quello del checkout principale, poi tolto.)
- `npm run e2e`: 24 verdi e 2 saltate (il pacchetto senza `ARNIA_PACCHETTO` e `keepRunningWhenClosed` che aspetta U). Nuova: `e2e/automazioni.spec.ts`.

## Da provare sulla macchina Windows

1. `npm test`, in particolare `tests/collegamenti*.test.ts`: archivi in cartelle temporanee vere, `renewPending`, fusi di `Intl`.
2. `npm run e2e`, in particolare `e2e/automazioni.spec.ts`: a finestra chiusa Arnia resta nell'area di notifica, l'orario parte, "Approvazioni in attesa (1)" nel menu dell'icona, poi la scrittura e "(0)".
3. Con l'app vera e NVDA, quando c'è il pannello di U: attivare un'automazione "ogni 5 minuti" con un Agente che scrive un file. La finestra di sistema dice "A orario" e "Ogni 5 minuti". Chiudere la finestra. Alla notifica "…: approvazione in attesa" (letta da NVDA), aprire la coda dall'icona, scegliere la voce: la finestra di sistema della scrittura compare in primo piano anche senza la finestra di Arnia.
4. La stessa automazione con il computer in sospensione per 20 minuti: al risveglio una sola esecuzione `recuperata: sì`; con "Salta", una riga "Saltata … e altre N volte".
5. Chiudere Arnia (o "Arnia motore" da Gestione attività) mentre la conferma aspetta. Alla riapertura: niente domanda "Arnia si è fermata a metà di un'azione", una voce nuova nella coda, e dopo il sì il file scritto una volta sola.
6. Con un'esecuzione di automazione in corso, Esci dal menu dell'icona: la domanda "Ci sono 1 esecuzioni in corso…" conta anche quella.
7. "Togli automazioni e avvio all'accesso": le automazioni risultano spente nell'elenco.
