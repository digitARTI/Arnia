# Tappa 3, pacchetto F: la fondazione

Che cosa è stato fatto del pacchetto F di `docs/tappa-3.md` (sezione 10), dove sta, che cosa manca e che cosa trovano pronto i pacchetti che vengono dopo. Le decisioni della sezione 11 valgono su tutto il resto.

## In breve

- Ogni esecuzione passa dal **motore**, un processo a parte (`utilityProcess`, nome "Arnia motore"): F5, passo per passo, ripresa (anche dopo aver chiuso Arnia), "da questo modulo", Conversazione e casi di prova.
- L'interfaccia mostra gli eventi del motore e risponde alle sue domande. Non importa più `runProject`. Il preload non ha più `beginRun`, `endRun` e `runTool`.
- Il **cancello di sicurezza resta nel processo principale**: l'interfaccia non approva niente da sola, e le conferme restano finestre di sistema.
- I gestori IPC si registrano **una volta sola**: la finestra si chiude e si riapre senza errori.
- Il motore **si riavvia da solo** dopo un arresto, e gli eventi si salvano nell'**archivio** (`archivio.db`, `node:sqlite`).
- Gli agganci vuoti per gli inneschi, i loro campi e i loro testi sono pronti.

## Passo 1: `utilityProcess` con `node:sqlite` nel pacchetto vero

Verificato sul Mac prima di tutto il resto, con il pacchetto arm64 avviato davvero: il processo del motore crea il suo archivio (SQLite 3.54.1, Node 24.23.0 dentro Electron).

La prova ha trovato un difetto che c'era già: **l'app impacchettata non partiva**. Mostrava l'errore "Cannot find module 'zod'", perché electron-vite lasciava le dipendenze fuori dal bundle ed electron-builder non copia `node_modules`. Ora main e preload includono le dipendenze (`externalizeDeps: false` in `electron.vite.config.ts`), e il motore è un secondo ingresso dello stesso build (`out/main/engine.js`).

`e2e/pacchetto.spec.ts` ora controlla anche che il motore parta e apra `archivio.db` nell'app impacchettata.

## Dove sta

### Motore (`src/engine/`, non importa Electron)

| File | Che cosa fa |
|---|---|
| `index.ts` | Ingresso del processo: `process.parentPort` nell'app, `process.send` nelle prove (`child_process.fork`). Un errore non gestito chiude il processo con codice 70. |
| `engine.ts` | La classe `Engine`: convalida i messaggi, `hello` (apre l'archivio, segna `interrupted` le esecuzioni a mano rimaste a metà, decisione 11.5), `run.start` (calcola la ripresa dall'archivio, risponde, poi comincia), `run.answer`, `run.stop`, `runs.stopAll`, `history.run`, `automations.list`, `shutdown`. Gli altri messaggi rispondono `not-implemented`. |
| `runner.ts` | `executeRun`: costruisce il `RunHost` da "porte" (modello, strumento, server, domanda alla persona). Lo stesso codice gira nel motore e, nelle prove, in memoria. Contiene anche `resumePlan` e `memoryOf`. |
| `store.ts` | L'archivio: unico file che importa `node:sqlite`. WAL, `synchronous=FULL`, chiavi esterne, migrazioni con `user_version`, copia con `VACUUM INTO` (`archivio-copia.db`, poi `-ieri`), `quick_check`. Un file rotto si rinomina `archivio-rotto-AAAA-MM-GG.db`, e se la copia è sana si riparte da lì. |
| `migrations.ts` | Lo schema completo v1 della sezione 3.2, con tutte le tabelle anche se F ne usa solo alcune. |
| `automations.ts` | Solo l'elenco (vuoto) e il distributore, che risponde `not-implemented`. |
| `triggers/types.ts`, `triggers/index.ts`, `triggers/{schedule,file,webhook,email}.ts` | I tipi comuni degli inneschi e il registro. Ogni tipo ha il suo file con `factory = null`. |

### Protocollo (`src/shared/protocol.ts`)

Schemi zod stretti per ogni messaggio tra principale e motore, con versione (`v: 1`), richieste con `id`, risposte `{ type: 'reply', re, body }` e schemi delle risposte per tipo. Per l'interfaccia ci sono `parseUiStart` e `parseUiAnswer`: un `runId` o un `automationId` dall'interfaccia vengono rifiutati. Le prove dei messaggi malformati sono in `tests/protocol.test.ts`.

### Processo principale (`src/main/`)

| File | Che cosa fa |
|---|---|
| `index.ts` | Registra i servizi una volta, apre la finestra, `activate` riapre una finestra se non ce ne sono, `before-quit` chiude il motore con ordine. |
| `services.ts` | `registerServices()`, una volta sola: impostazioni, servizi AI, `llm:*`, server MCP, cancello, gestori degli strumenti, motore, canali `run:start`, `run:answer`, `run:stop`. |
| `menu.ts`, `files.ts`, `confirm.ts`, `windows.ts`, `notify.ts`, `texts.ts` | Le parti di `services.ts` divise. Ogni gestore trova la sua finestra da `event.sender`. Le modifiche non salvate si tengono finestra per finestra. |
| `engine-host.ts` | La vita del motore: avvio con `hello`, richieste e risposte, battito ogni 15 s (dopo 45 s senza risposta lo chiude), riavvio con attesa da 1 s a 60 s, stop dopo più di 5 arresti in 10 minuti, chiusura in 5 s. |
| `broker.ts` | Instrada eventi e domande alla finestra che ha avviato l'esecuzione. Solo quella finestra risponde, una volta, a una domanda aperta. Solo lei può fermare l'esecuzione. |
| `handlers/runs.ts` | `run:start` (consenso, registrazione nel cancello, poi il motore), `run:answer`, `run:stop`, la finestra chiusa, il motore fermato, e le richieste del motore: `tool.run`, `tool.abort`, `mcp.tools`, `secret.get`, `gate.end`, `log`. |
| `gate.ts` | `begin` con un codice dato e scarto della più vecchia esecuzione a mano quando il cancello è pieno (256). `projectFor(runId)`. |

### Interfaccia

- `src/preload/index.ts`: `startRun`, `onRunEvent`, `onRunAsk`, `onRunEnded`, `answerRun`, `stopRun`.
- `src/renderer/src/services.ts`: `startRun(request, watcher)` si risolve alla fine dell'esecuzione. Gli eventi arrivati prima della risposta si tengono da parte e si consegnano in ordine.
- `src/renderer/src/App.tsx`: `doRun` mostra gli eventi e apre le finestre delle domande. Il `useRef` della ripresa non c'è più: la ripresa la calcola il motore dall'archivio. La conversazione ha un codice (`chatConversation`), e "Nuova conversazione" ne crea uno nuovo.
- `src/renderer/src/run/events.ts` (nuovo): dagli eventi agli annunci, ai passi del Registro, al disegno e al risultato.
- `src/renderer/src/run/session.ts`: la sessione ha `runId` e `stop`. Il passo per passo risponde `true`, `'all'` o `false`.
- `src/renderer/src/automations/`: `types.ts`, `{Schedule,File,Webhook,Email}Fields.tsx` (vuoti), `triggers.ts` (il registro dei tipi), `testi/{orario,cartella,webhook,email,schermate}.ts` (vuoti) e `testi/index.ts`, agganciati a `i18n.ts`.

### Prove

- `tests/protocol.test.ts`, `store.test.ts`, `engine-foundation.test.ts`, `engine-process.test.ts` (il motore come processo vero, anche la ripresa dopo un riavvio), `engine-host.test.ts`, `runs.test.ts`, `gate.test.ts` (casi nuovi), `run-bridge.test.ts`, `architecture.test.ts`.
- `tests/fixtures/motore-locale.ts`: il motore in memoria per le prove dell'interfaccia, con lo stesso `executeRun`. Le 20 prove dell'interfaccia avvolgono i loro servizi finti con `motoreLocale(...)`.
- `e2e/motore.spec.ts`: si ferma il motore durante un'esecuzione, la persona sente l'errore, il motore si riavvia, l'esecuzione dopo funziona, e l'archivio ha l'esecuzione `interrupted` e quella `done` con i suoi eventi. Inoltre la finestra si chiude e si riapre (con `activate`) e si esegue ancora.

## Scelte diverse dal documento, e perché

1. **Strumenti: `tool.run` invece di `gate.authorize`.** Il motore chiede al principale di autorizzare **ed eseguire** lo strumento. Così l'hub MCP, i token dei server, `runTool` e la Conoscenza restano nel principale com'erano, e il cancello non cambia. `gate.authorize` e `gate.begin` sono nel protocollo ma rispondono `not-implemented`: servono alle automazioni (pacchetti R e S).
2. **Chiavi dei servizi AI.** Il motore chiama i modelli da solo. La chiave la chiede con `secret.get`, e il principale la dà solo per un'esecuzione registrata il cui progetto (anche incluso) usa quel servizio. La chiave non finisce mai nel registro.
3. **`llm:chat` resta nel principale** per ciò che non è un'esecuzione: prova del modello, "Descrivi il progetto", assistente.
4. **La notifica "ti chiede un permesso" la manda il principale**, insieme alla sua finestra di sistema (`confirm.ts`), e solo quando chiede davvero. Prima la mandava l'interfaccia. Due prove ora controllano che l'interfaccia non ne mandi.
5. **Il passo per passo** ha il suo identificativo di domanda `modulo#pause` e non consuma il numero d'ordine degli altri.
6. **La memoria della conversazione** sta nel motore, per codice di conversazione, solo in memoria: si perde se il motore si riavvia.
7. **"Niente da riprendere"** ora arriva dopo la registrazione. Per un progetto ricevuto, la conferma di sistema compare prima di sapere che non c'è niente da riprendere.
8. **Chiudere l'ultima finestra chiude ancora l'app**, come oggi (decisione del "Fatto quando"). L'e2e toglie quel comportamento solo per la prova di riapertura.

## Limiti onesti

- **Windows non è provato**: vedi sotto.
- Pacchetto Mac provato solo **arm64**. L'x64 si costruisce ma non è stato avviato.
- Durante un'esecuzione l'elenco dei server MCP nell'interfaccia non si aggiorna più con ciò che il motore scopre: si aggiorna aprendo la finestra dei server.
- Le richieste del motore al principale per uno strumento non hanno tempo massimo (`timeout 0`). Si fermano con Ferma o con l'arresto del motore.
- Il motore conserva in archivio tutti gli eventi tranne gli spezzoni di testo (`delta`). Nessuna pulizia o rotazione: le fa il pacchetto R.
- Se il motore si ferma più di 5 volte in 10 minuti, il principale smette di riavviarlo fino al riavvio di Arnia. Lo dice solo il registro del processo principale. Un annuncio per la persona arriva con il pacchetto Y.
- Nel motore `automation.save`, `remove`, `setEnabled`, `runNow`, `pending.*`, `history.query`, `mail.test` e `mcp.discover` rispondono `not-implemented`. `automations.pause`, `confirm.answer` e `system` si ignorano.

## Che cosa trovano pronto i pacchetti

- **R (affidabilità):** le tabelle (`runs`, `events`, `effects`, `pending`, `spend`, `llm_calls`, `trigger_state`, `trigger_seen`), `store.ts` con eventi, domande aperte, esecuzioni interrotte e copie, il distributore vuoto in `automations.ts`, `engine-process.test.ts` da estendere, e `RunHost.now`, `budgetMs`, `onBudget` in `shared/engine.ts`.
- **S (sicurezza):** il cancello già nel principale, con `begin(raw, { runId, kind })` e `projectFor`. I messaggi `gate.begin`, `gate.authorize` e `gate.end` sono nel protocollo e nel gestore (oggi `not-implemented` tranne `end`). Gli identificativi `site` deterministici servono al pre-consenso.
- **O, C, W, E (inneschi):** `src/engine/triggers/types.ts` (`Trigger`, `TriggerContext`, `Clock`, `TriggerPayload`), un file per tipo con `factory = null` e il registro in `triggers/index.ts`. Nell'interfaccia: il proprio `*Fields.tsx` (`TriggerFieldsProps`), il proprio `testi/*.ts` già agganciato a `i18n.ts`, chiavi `auto.<tipo>.…`. E dovrà aggiungere solo `imapflow` e `mailparser`: il bundle include già le dipendenze, quindi il pacchetto vero le avrà dentro.
- **Y (sistema):** `index.ts` corto, con `registerServices()` una volta, `createWindow` in `windows.ts` e `activate`. `before-quit` chiude il motore. `notify.ts` ha `notifyIfAway` e `notifyFromWindow`. I messaggi `notify` del motore arrivano già al principale e oggi si ignorano (`handlers/runs.ts`).
- **U (schermate):** `automations/types.ts`, `triggers.ts` (registro dei tipi), `testi/schermate.ts`, `menu.ts` separato per il menu Automazioni, e il ponte `startRun` e `RunWatcher` dell'interfaccia da riusare per la cronologia.

## Verifiche fatte (Mac, Node 24.21.0)

- `npm run typecheck`: nessun errore.
- `npm test`: 52 file, 587 prove, tutte verdi.
- `npm run build`: riuscito.
- `npm run lint`: 158 errori, esattamente come prima del pacchetto (stesse regole, nessun file con errori in più).
- `npm run e2e`: 17 prove verdi più quella del pacchetto, saltata senza `ARNIA_PACCHETTO`.
- `npm run pacchetto:mac`, poi `ARNIA_PACCHETTO=dist/mac-arm64/Arnia.app/Contents/MacOS/Arnia npx playwright test e2e/pacchetto.spec.ts`: verde, con il motore avviato e `archivio.db` creato.

## Da provare sulla macchina Windows

1. `npm run pacchetto:win`, poi l'app installata si avvia (prima del pacchetto F non partiva neanche su Mac: l'errore di `zod` valeva anche lì).
2. `$env:ARNIA_PACCHETTO="dist\win-unpacked\Arnia.exe"; npx playwright test e2e/pacchetto.spec.ts`: il motore parte e crea `archivio.db` (`node:sqlite` nel pacchetto Windows).
3. `npm test` e `npm run e2e` interi. In particolare `e2e/motore.spec.ts`: su Windows `process.kill(pid, 'SIGKILL')` termina il processo in modo diverso, e va visto che l'errore si annunci e il motore si riavvii.
4. Con NVDA: un'esecuzione con F5, una domanda all'Ingresso, un'approvazione e un passo per passo si sentono come prima. Poi l'annuncio urgente "Il motore delle esecuzioni si è fermato" (si può provare chiudendo "Arnia motore" dal Task Manager durante un'esecuzione).
5. La finestra di conferma di sistema per la scrittura di un file compare sopra la finestra di Arnia anche quando Arnia è in secondo piano, insieme alla notifica.
6. Chiudere Arnia con un'esecuzione in corso. Alla riapertura l'esecuzione risulta interrotta, e "Riprendi l’esecuzione" non rifà i moduli riusciti.
