# Tappa 3: automazioni. Progetto tecnico e piano di lavoro

Stato: proposta del 10 dicembre 2026, da rivedere con l'autore. Riferimenti al codice del ramo `main` al commit `a1de01b`.

Questo documento dice come costruire la tappa 3 descritta nella sezione 8 di [PIANO.md](../PIANO.md) (attività da 3.1 a 3.16), nel rispetto dei principi 3.2 (accessibilità), 3.3 (sicurezza) e 3.4 (connettori, rete minima). Le decisioni già prese dall'autore sono vincolanti e non si ridiscutono qui:

- archivio con `node:sqlite` di Electron 45 (Node 24.23, SQLite 3.54), nascosto dietro un solo modulo perché ancora sperimentale; niente better-sqlite3;
- innesco email con `imapflow` e `mailparser`, IMAP generico con password per le app; OAuth di Microsoft nella tappa 4;
- **tutte** le esecuzioni, anche quelle a mano (F5, passo per passo, ripresa, "da questo modulo", giri della Conversazione, casi di prova), passano al nuovo processo del motore; l'interfaccia diventa una vista sugli eventi del motore e risponde a domande e approvazioni;
- nessuna CI in remoto: si verifica in locale con `npm run typecheck`, `npm test`, `npm run build`, `npm run lint`, `npm run e2e`, su Mac e su Windows;
- altre dipendenze oltre a `imapflow` e `mailparser` richiedono il permesso dell'autore: sono nelle domande aperte.

## 1. Obiettivo e criterio di uscita

**Scopo (PIANO, sezione 8):** agenti che partono da soli e lavorano a finestra chiusa.

**Criterio di uscita (PIANO, sezione 8):** un'automazione a orario e una su cartella funzionano per una settimana senza intervento, con cronologia leggibile e approvazioni gestite da screen reader.

### Che cosa cambia per chi usa Arnia

- Da un progetto si crea un'**automazione**: un nome, un innesco (a orario, su file o cartella, webhook locale, nuova email) e poche regole scelte da moduli, senza sintassi. L'automazione usa una **copia congelata** del progetto: cambiare il file non la cambia finché non si sceglie "Aggiorna alla versione attuale del progetto".
- Attivare un'automazione chiede conferma con una **finestra di sistema** che dice che cosa può fare il progetto e quando partirà, come oggi per un progetto ricevuto.
- Chiusa la finestra, se c'è almeno un'automazione attiva, Arnia **resta attiva**: su Windows nell'area di notifica, su Mac nella barra dei menu (e nel Dock, come le app Mac a finestra chiusa). Il menu dell'icona è un menu nativo: Apri Arnia, Approvazioni in attesa (n), Metti in pausa le automazioni, Ferma tutto, Esci. Senza automazioni attive chiudere la finestra chiude l'app, come oggi.
- Arnia può partire **all'accesso al computer**, se la persona lo sceglie nelle Impostazioni.
- Un **pannello Automazioni** (finestra a parte, tre schede) mostra la tabella delle automazioni, la **cronologia** delle esecuzioni (con filtro, dettaglio riaperto nel Registro e riesecuzione) e la **coda delle approvazioni** in attesa.
- Quando un'automazione lavora da sola, **ogni azione con effetti esterni chiede prima** (scritture, strumenti dei server, siti nuovi dopo aver letto dati), ma senza far comparire finestre all'improvviso: la domanda va nella coda, arriva una notifica, e la persona risponde quando vuole. Le domande sopravvivono a un riavvio.
- Dopo un arresto anomalo o un riavvio le automazioni **riprendono senza ripetere** azioni con effetti esterni; se Arnia non sa se un'azione è avvenuta, lo chiede.
- Novità anche per le esecuzioni a mano: ciò che serve a "Riprendi l'esecuzione" ora resta salvato e non si perde chiudendo Arnia (oggi resta in memoria: PIANO 2.12, limiti).
- **Ferma tutto** (comando, menu, icona) ferma ogni esecuzione e mette in pausa le automazioni.

## 2. Architettura

### 2.1 Stato attuale, verificato sul codice

- Un solo processo principale con una sola finestra: `createWindow` crea la finestra e chiama `registerServices(win)` (`src/main/index.ts:16-46`, `:28`); chiudere l'ultima finestra chiude l'app (`src/main/index.ts:66`).
- `registerServices(win)` (`src/main/services.ts:188-553`) registra i gestori `ipcMain` **legati a quella finestra**: menu (`:199`), file di progetto (`:235-317`), avviso di chiusura (`:334-352`), servizi AI con `safeStorage` (`:354-373`), chiamate al modello con streaming (`:398-450`), notifiche (`:452-470`), server MCP e `McpHub` (`:473-479`), autorizzazioni (`:482`), conferme native (`:486-519`), gestori di esecuzioni e strumenti (`:523-552`). Una seconda finestra registrerebbe di nuovo gli stessi canali, cosa che Electron rifiuta: oggi non si può riaprire una finestra dopo averla chiusa.
- Le conferme native dipendono dalla finestra: con la finestra distrutta rispondono "no" (`src/main/services.ts:492`). Per un'automazione a finestra chiusa vorrebbe dire rifiutare sempre.
- Il cancello (`src/main/gate.ts`) tiene in memoria le esecuzioni registrate, al massimo 32, e scarta le più vecchie (`:66-67`, `:97`); per ognuna ricorda il progetto ripulito e lo stato web (`:61-64`). `authorize` (`:112-154`) applica la regola unica di `src/shared/policy.ts` e chiede con `deps.confirm` (`:138-143`, `:145-152`).
- I gestori `run:begin`, `run:end`, `tool:run`, `folder:choose`, `mcp:*` sono in `createToolHandlers(deps)` (`src/main/handlers/tools.ts:47-177`), senza Electron, già provati con dati malformati (`tests/handlers.test.ts`).
- L'esecuzione vive nell'interfaccia: `doRun` (`src/renderer/src/App.tsx:672-1056`) registra il progetto (`:718`), chiama `runProject` (`:782`) con un `RunHost` scritto lì: modello (`:799`), ripresa (`:695-703`, `:729`, `:803`), passo per passo con la coda delle domande (`:731-737`, `:804-819`), strumenti dei server (`:820-841`), Conoscenza (`:842-847`), Approvazione umana (`:848-866`), strumenti con la notifica calcolata da `needsApproval` (`:867-907`), e trasforma gli eventi in passi e annunci (`:908-1043`); chiude con `endRun` (`:1047-1049`). La memoria della Conversazione (`:128`) e il punto di ripresa (`:140`) sono `useRef` dell'interfaccia.
- Il motore (`src/shared/engine.ts`) non sa nulla di interfaccia né di rete: chiede tutto al `RunHost` (`:175-217`). Ha già l'identificativo deterministico `site` per modelli (`:331`), strumenti (`:575-581`) e Conoscenza (`:613-617`), composto anche per i progetti inclusi (`:397`, `:404`, `:421`, `:425`). Non ce l'hanno le domande alla persona: `askInput` (`:468`), `review` (`:625-631`) e `pause` (`:459`). Il tempo massimo usa `Date.now()` direttamente (`:254-277`) e parte sempre da `maxMinutes`.

### 2.2 I tre processi e i loro compiti

```
┌───────────────────────────── processo principale (supervisore) ─────────────────────────────┐
│ finestre (editor, pannello), menu nativi, icona e menu dell'area di notifica / barra menu  │
│ blocco a istanza singola, avvio all'accesso, notifiche, powerMonitor                       │
│ AUTORITÀ DI SICUREZZA: ToolGate, Grants, Origins, conferme native, registro delle          │
│ automazioni consentite, custode dei segreti (safeStorage)                                  │
│ instradatore che valida: interfaccia ⇄ motore                                              │
└──────────────┬──────────────────────────────────────────────────────────────┬─────────────┘
   contextBridge + ipcMain (come oggi)                      parentPort (MessagePortMain) + zod
┌──────────────┴──────────────┐                     ┌──────────────────────────┴─────────────┐
│ interfaccia (renderer)       │                     │ motore (utilityProcess, Node vero)     │
│ editor, pannello Automazioni │                     │ runProject e RunHost, archivio SQLite, │
│ vista sugli eventi,          │                     │ ripresa, diario degli effetti, coda    │
│ risponde a Ingresso,         │                     │ delle approvazioni, inneschi (orario,  │
│ Approvazione umana, passo    │                     │ file, webhook, email), concorrenza,    │
│ per passo                    │                     │ strumenti integrati, Conoscenza,       │
│ NON approva mai effetti      │                     │ server MCP (processi figli), modelli   │
└──────────────────────────────┘                     └────────────────────────────────────────┘
```

**Processo principale = supervisore e autorità.** Tiene finestre, menu, icona, notifiche, avvio all'accesso, istanza singola. Resta l'unico posto in cui si decide che cosa un'esecuzione può fare: `ToolGate`, `Grants`, `Origins`, conferme native, e il nuovo registro delle automazioni consentite (2.6). Tiene i segreti e li dà al motore una richiesta per volta (2.7). Non apre l'archivio: un solo processo scrive nel database.

**Motore = esecutore.** `utilityProcess.fork` di un file `out/main/engine.js`, con Node vero (serve `node:sqlite`, `fs.watch`, `node:http`, `child_process` per i server MCP). Esegue `runProject` per ogni esecuzione, a mano o automatica; chiede al processo principale il permesso prima di ogni strumento; tiene l'archivio, la ripresa, la coda delle approvazioni e gli inneschi. Gira solo codice di Arnia, ma tratta dati non fidati (email, pagine, file, risposte dei modelli e dei server): per questo non decide mai da solo i permessi. Il processo principale lo riavvia se termina (2.9).

**Interfaccia = vista.** Non chiama più `runProject`, non registra esecuzioni, non chiama strumenti. Chiede di avviare un'esecuzione, riceve gli eventi del motore e li trasforma in passi e annunci con lo stesso codice di oggi, risponde alle domande di contenuto (Ingresso, Approvazione umana, passo per passo). Le conferme di sicurezza restano finestre di sistema del processo principale.

### 2.3 Che cosa esce dall'interfaccia, file per file

| Oggi | Dove va | Note |
|---|---|---|
| `runProject(...)` e il `RunHost` in `doRun` (`App.tsx:782-1046`) | `src/engine/runner.ts` | Il RunHost si costruisce da "porte" (modello, strumento, domanda), così lo stesso codice gira nel motore e, nelle prove, in memoria |
| `beginRun` / `endRun` (`App.tsx:716-728`, `:1047-1049`; `preload/index.ts:49-50`) | processo principale, dentro `run:start` | La registrazione la fa il processo principale prima di passare l'esecuzione al motore |
| `services.runTool` per strumenti e Conoscenza (`App.tsx:842-847`, `:885`; `preload/index.ts:52`) | motore → `gate.authorize` nel principale → esecuzione nel motore | `runTool`, `knowledge` (`src/main/tools.ts`, `src/main/knowledge.ts`) non importano Electron e si spostano così come sono |
| `services.chat` per le esecuzioni (`App.tsx:799`) | motore, con `streamChat` di `src/shared/openai.ts` | La chiave arriva dal custode dei segreti. `llm:chat` resta nel principale per "Nuovo da descrizione" (`App.tsx:551`) e "Prova il modello" (`App.tsx:1133`), che non sono esecuzioni |
| `serverTools` con `discoverServer` (`App.tsx:820-841`) | motore, `McpHub` (`src/main/mcp.ts:406`) | `McpStore` con i codici cifrati resta nel principale e manda al motore solo le parti non segrete |
| Notifica calcolata con `needsApproval` (`App.tsx:867-883`) | processo principale | È il principale a sapere quando chiederà |
| Punto di ripresa `checkpoint` (`App.tsx:140`, `:695-703`, `:729`) | archivio del motore | Si calcola con `keepable` (`src/shared/resume.ts:39-54`) sull'ultima esecuzione dello stesso progetto |
| Memoria della Conversazione `chatMemory` (`App.tsx:128`) | motore, per codice di conversazione | "Nuova conversazione" chiede un codice nuovo |
| Coda delle domande `inTurn` (`App.tsx:731-737`) | motore | Una domanda per volta per esecuzione, anche con elementi in parallelo |
| Gestione degli eventi (`App.tsx:908-1043`) | **resta**, spostata in `src/renderer/src/run/events.ts` come funzione pura | La usano sia l'esecuzione in diretta sia la cronologia riaperta nel Registro |
| Controlli prima di eseguire (`App.tsx:688-693`) | **restano** | Problemi aperti, progetto vuoto, una esecuzione per finestra |

Da `src/preload/index.ts` si tolgono `beginRun`, `endRun` e `runTool`: l'interfaccia non può più registrare esecuzioni né chiedere strumenti. È una riduzione della superficie d'attacco rispetto al limite scritto in PIANO 3.3 ("uno script estraneo nell'interfaccia può registrare un progetto qualsiasi"): resta vero che l'interfaccia dice *quale* progetto eseguire, ma non può più parlare con il cancello.

### 2.4 Flussi

**Esecuzione a mano (F5):**

```
interfaccia                      principale                                motore
  run:start {project, path,  ──►  loadProject, consenso se ricevuto
             mode, convId?}       (finestra di sistema), gate.begin
                                  ──► run.start {runId, project ripulito, kind:'manual', mode}
                                                                            runProject
  ◄── run:event {runId, event} ◄─ instrada alla finestra che l'ha avviata ◄─ run.event (salvato in archivio)
  ◄── run:ask {askId, kind}   ◄─────────────────────────────────────────── run.ask (Ingresso, Approvazione, passo)
  run:answer {askId, answer} ──►  valida forma e askId aperto ──► run.answer
                                  ◄── gate.authorize {runId, request} ◄──── prima di ogni strumento
                                  ToolGate.authorize, finestra di sistema
                                  ──► risposta Allowed | Refused ─────────► esegue lo strumento, registra l'effetto
  ◄── run:event done          ◄─────────────────────────────────────────── run.ended
```

**Esecuzione di un'automazione:**

```
innesco (motore) → dedup → concorrenza → gate.begin {automationId, snapshot}
                                          principale: impronta = registro consentito? sì → runId
→ runProject … → strumento con effetti → gate.authorize → principale: serve una conferma
→ risposta {needs: 'confirm', question}    → motore: riga in `pending`, notify al principale
   principale: notifica di sistema, icona "Approvazioni in attesa (1)"
→ la persona sceglie la voce nella coda → il principale apre la finestra di sistema
→ il principale segna un pre-consenso (runId, site, impronta della domanda) e manda confirm.answer
→ il motore ripete gate.authorize → il cancello trova il pre-consenso → Allowed → esegue
```

### 2.5 Protocollo tra principale e motore

File nuovo `src/shared/protocol.ts`, solo schemi zod e tipi (zod è già una dipendenza). Ogni messaggio ha `v: 1` e `type`; le richieste hanno `id` (numero), le risposte `re` con lo stesso numero. Entrambi i lati validano con `safeParse` ogni messaggio in arrivo; uno non valido si scarta e si scrive nel registro del processo (`[arnia] messaggio non valido`), una richiesta non valida riceve `{ ok: false, code: 'bad-message' }`. Il trasporto è `child.postMessage` / `process.parentPort` (una `MessagePortMain`); un canale diretto tra interfaccia e motore non c'è, perché ogni messaggio dell'interfaccia deve passare dal principale che lo valida.

**Dal principale al motore**

| Tipo | Campi | Risposta |
|---|---|---|
| `hello` | `userData`, `lang`, `settings` (parte per il motore), `profiles` (`id`, `baseUrl`, `local`), `mcpServers` (senza codici) | `ready {schema, recovering}` |
| `config.update` | come sopra, solo ciò che cambia | — |
| `run.start` | `runId`, `project` (già ripulito), `kind` (`manual`, `chat`, `case`), `mode {step, resume, from}`, `answers?`, `conversationId?` | `{ok}` o `{ok:false, code}` |
| `run.answer` | `runId`, `askId`, `answer` (testo o null; verdetto o null; vero/falso) | — |
| `run.stop` | `runId` | — |
| `runs.stopAll` | — | `{stopped}` |
| `automations.pause` | `paused` | — |
| `automation.save` | definizione completa (3.2), `snapshot`, `ledger` (firma del principale) | `{ok, id}` o `{ok:false, errors}` |
| `automation.remove` / `.setEnabled` / `.runNow` | `id` (`enabled`) | `{ok}` |
| `automations.list` | — | `{items}` |
| `history.query` | `filter {automationId?, status?, from?, to?, text?}`, `cursor?`, `limit ≤ 100` | `{rows, next}` |
| `history.run` | `runId` | `{run, events}` |
| `pending.list` | — | `{items}` |
| `pending.answer` | `pendingId`, `answer` (solo tipi `input`, `review`, `step`, `unknown-effect`) | `{ok}` |
| `confirm.answer` | `pendingId`, `allowed` | — (lo manda solo il codice del principale dopo una finestra di sistema) |
| `mcp.discover` | `id`, `fresh` | `{ok, server}` |
| `mail.test` | `accountId` | `{ok}` o `{ok:false, code}` |
| `system` | `event` (`resume`, `suspend`, `timezone`, `shutdown`) | — |
| `shutdown` | `reason` | `{ok}` dopo aver salvato lo stato |
| `ping` | — | `pong` |

**Dal motore al principale**

| Tipo | Campi | Risposta |
|---|---|---|
| `run.event` | `runId`, `seq`, `event` (un `RunEvent`, più `fallback` e `recovered`) | — |
| `run.ask` | `runId`, `askId`, `kind`, `payload`, `automationId?` | — |
| `run.ended` | `runId`, `outcome`, `summary` | — |
| `gate.begin` | `runId`, `project`, `automationId`, `web?` (per la ripresa) | `{ok}` o `{ok:false, code}` |
| `gate.authorize` | `runId`, `requestId`, `request` (il `ToolRequest` così com'è, con `path`, `inner`, `site`) | `Allowed`, `Refused`, oppure `{needs:'confirm', question}` |
| `gate.end` | `runId` | — |
| `secret.get` | `kind` (`profile`, `mcp`, `imap`), `id`, `runId?` | `{value}` o `{ok:false}` |
| `notify` | `kind` (`success`, `error`, `approval`, `engine`), `automationId?`, `runId?`, `title`, `body` | — |
| `pending.changed` | `count` | — |
| `automations.changed` | — | — |
| `log` | `level`, `text` | — |

**Tra interfaccia e principale** (aggiunte a `contextBridge`, stessa forma di oggi, validate con zod nel principale): `startRun`, `onRunEvent`, `onRunAsk`, `answerRun`, `stopRun`, `stopAll`, `listAutomations`, `saveAutomation`, `removeAutomation`, `setAutomationEnabled`, `runAutomationNow`, `pauseAutomations`, `queryHistory`, `getRun`, `rerun`, `listPending`, `answerPending` (per i tipi di contenuto), `askPending` (per le conferme: il principale apre la finestra di sistema, l'interfaccia non riceve la risposta da dare), `chooseTriggerFolder`, `saveMailAccount`, `testMailAccount`, `newWebhookSecret`, `openPanel`, `onPendingCount`. Nessun canale dell'interfaccia porta a `confirm.answer`.

### 2.6 Dove si prendono le decisioni di sicurezza

**Il cancello resta nel processo principale.** Il motore, prima di ogni strumento, manda `gate.authorize` con la richiesta del motore così com'è; il principale la passa a `ToolGate.authorize` senza cambiarla (`src/main/gate.ts:112-154`) e risponde. Lo strumento lo esegue il motore solo con una risposta `Allowed`. Così valgono senza modifiche la regola unica (`src/shared/policy.ts`), le cartelle per progetto (`src/main/grants.ts`), il "Consenti sempre" per progetto e le prove già scritte (`tests/gate.test.ts`, `tests/handlers.test.ts`). Un giro di messaggi in più per strumento costa meno di un millisecondo.

Cambiamenti al cancello:

1. **Esecuzioni che non si scartano.** Il limite di 32 con scarto della più vecchia (`gate.ts:97`) farebbe perdere la registrazione a un'automazione in attesa da ore. Si scartano solo esecuzioni a mano già finite o abbandonate; le esecuzioni di automazioni restano finché il motore manda `gate.end`. Limite di sicurezza: 256 registrate.
2. **Ripresa della registrazione.** Dopo un riavvio il motore richiede `gate.begin` con lo stesso `runId`; `begin` accetta un codice dato, solo dal motore. Lo stato web (`readLocal`, `sites`, `gate.ts:61-64`) arriva ricostruito dal diario degli effetti (4.2): il principale tiene il valore più prudente.
3. **Esecuzioni non presidiate.** Per `kind: 'automation'` la conferma non apre subito una finestra: `authorize` risponde `{needs:'confirm', question}`. Quando la persona sceglie la voce nella coda, il principale apre la finestra di sistema (`confirm` estratto da `services.ts:486-519` in `src/main/confirm.ts`, senza finestra madre se non ce n'è una) e, se consente, registra un **pre-consenso** per `(runId, site, impronta SHA-256 della domanda)`, valido una volta. Il motore ripete `authorize`; il cancello trova il pre-consenso e non chiede di nuovo. Se il principale si riavvia nel frattempo, il pre-consenso si perde e la persona viene richiesta: si sbaglia dal lato sicuro.
4. **Approvazioni attive di default per le automazioni.** `ApprovalQuestion` (`policy.ts:109-119`) riceve `unattended: boolean`. Con `unattended` e l'opzione dell'automazione "Chiedi prima di ogni azione con effetti esterni" accesa (predefinita), `needsApproval` (`policy.ts:128-132`) chiede per ogni strumento con `sideEffects` e per ogni strumento di un server, anche con "Scrivi senza chiedere" o "Consenti sempre". Spegnere l'opzione si conferma con una finestra di sistema.
5. **Dati non fidati in ingresso.** Un'esecuzione partita da un'email, un webhook o un file parte con `web.readLocal = true`: prima di aprire ogni sito nuovo si chiede (stessa regola di `needsSiteApproval`, PIANO 3.3, "Dati che escono con una pagina web").
6. **Registro delle automazioni consentite.** Attivare un'automazione o aggiornarne la copia del progetto apre una finestra di sistema nuova (`Confirmation` di tipo `automation`, `gate.ts:23-32`) con nome, innesco in parole, e il riepilogo `powerLines` (`src/shared/powers.ts:82`). Se la persona consente, il principale scrive in `autorizzazioni.json` (nuova sezione `automations`, gestita da `Grants`) l'impronta SHA-256 di `(id, copia del progetto, innesco)`. Il motore riceve la definizione con quell'impronta; ogni `gate.begin` di un'automazione è accettato solo se l'impronta della copia mandata coincide con quella registrata. Uno script nell'interfaccia può proporre un'automazione, ma non attivarla senza la finestra di sistema.

**L'interfaccia non approva mai effetti esterni.** Risponde solo a domande di contenuto: il testo di un Ingresso, il verdetto di un'Approvazione umana, il "prosegui" del passo per passo, e la scelta su un effetto dall'esito sconosciuto (4.3), che comunque, se si sceglie di rifarlo, ripassa dal cancello. Sul verdetto dell'Approvazione umana per le automazioni c'è una domanda aperta (11.2).

### 2.7 Il custode dei segreti

Le chiavi dei servizi (`ProfileStore`, `src/main/profiles.ts:93-106`), i codici dei server MCP (`McpStore`) e le nuove password IMAP restano cifrati con `safeStorage` nei file del principale. Il motore li chiede con `secret.get` quando servono, una richiesta per volta:

- `profile`: concesso se il `runId` è registrato e un modulo della copia registrata (anche incluso) usa quel servizio, oppure per una prova di connessione chiesta dall'interfaccia;
- `mcp`: concesso se un Agente della copia registrata sceglie quel server, oppure per `mcp.discover`;
- `imap`: concesso solo per l'account di un'automazione attiva consentita, o per `mail.test`.

Il motore usa il segreto per la richiesta e non lo scrive mai: né in archivio, né nel registro, né negli eventi. Le risposte a `secret.get` non si scrivono nel registro del principale. Le password IMAP vanno in un file nuovo `credenziali.json`, con la stessa scrittura atomica e cifratura di `services.json`.

### 2.8 Che cosa resta nel processo principale

`services.ts` va diviso, come già chiede PIANO (sezione 8, "Preparazione già fatta"): `menu.ts` (menu dell'app), `files.ts` (aprire, salvare, recenti, bozza), `confirm.ts` (finestre di sistema), `windows.ts` (creazione, chiusura, riapertura), `notify.ts`, `handlers/runs.ts` (instradamento delle esecuzioni), `handlers/automations.ts` (convalida e consenso delle automazioni). Ogni gestore `ipcMain` si registra **una volta all'avvio** e trova la finestra giusta da `event.sender`, non da una variabile `win` chiusa nella funzione (oggi `services.ts:188`).

### 2.9 Vita del motore

- **Avvio:** dopo `app.whenReady`, prima della finestra. `serviceName: 'Arnia motore'` (si riconosce in Monitoraggio attività e in Gestione attività).
- **Battito:** `ping` ogni 15 secondi; senza `pong` per 45 secondi il principale lo termina e lo riavvia. Protegge da un blocco (per esempio una chiamata sincrona lunga).
- **Riavvio dopo un arresto:** attesa che raddoppia da 1 a 60 secondi; oltre 5 arresti in 10 minuti il principale smette, notifica "Il motore di Arnia si è fermato più volte" e mostra il motivo nel pannello. Le esecuzioni a mano in corso finiscono con l'errore "il motore si è fermato"; quelle delle automazioni riprendono (4.3).
- **Chiusura:** `shutdown` con 5 secondi di tempo: il motore ferma gli inneschi, segna le esecuzioni in corso come `interrupted`, chiude i server MCP (`McpHub.closeAll`, oggi su `will-quit`, `services.ts:479`), fa il checkpoint del WAL e risponde.
- **Mac, App Nap:** a finestra chiusa macOS può rallentare i timer. Il principale tiene `powerSaveBlocker.start('prevent-app-suspension')` solo mentre c'è un'esecuzione in corso o un innesco a orario entro 2 minuti; da verificare nella prova di una settimana.

### 2.10 Compilazione

`electron.vite.config.ts:5-10` oggi ha `main: {}`. Il motore è un secondo ingresso della compilazione del principale (`build.rollupOptions.input: { index: 'src/main/index.ts', engine: 'src/engine/index.ts' }`), con `node:sqlite` esterno. Le dipendenze vanno impacchettate nel bundle, perché `electron-builder.yml:14` esclude `node_modules`: da verificare per `imapflow` e `mailparser` nel pacchetto vero (`e2e/pacchetto.spec.ts`). Il motore non importa mai `electron`: solo `src/engine/index.ts` tocca `process.parentPort`, così il resto del motore si prova in Node con vitest.

## 3. Archivio

### 3.1 Il modulo unico

`src/engine/store.ts` è l'unico file che importa `node:sqlite` (verificato su Node 24.21: `DatabaseSync`, `StatementSync`, `backup`; `PRAGMA journal_mode=WAL` e `VACUUM INTO` funzionano). Espone funzioni con nomi del dominio (`insertRun`, `appendEvent`, `recordLlm`, `effectIntent`, `openPending`…), mai SQL fuori dal file. Se l'API sperimentale cambia, si cambia un file. Una prova (`tests/architecture.test.ts`) controlla che nessun altro file importi `node:sqlite`.

File: `<userData>/archivio.db` (con `-wal` e `-shm`). Una sola connessione, nel motore.

Impostazioni all'apertura: `journal_mode=WAL`; `synchronous=FULL` (le scritture sono poche, e l'intento di un effetto deve essere su disco prima che l'effetto parta); `foreign_keys=ON`; `busy_timeout=5000`; `auto_vacuum=INCREMENTAL` (solo alla creazione, prima delle tabelle).

### 3.2 Schema, versione 1

Gli orari sono millisecondi UTC (`INTEGER`); i testi JSON sono `TEXT`. Lo schema è completo fin dalla prima versione, inneschi compresi, così i pacchetti paralleli (sezione 10) non scrivono migrazioni in concorrenza.

| Tabella | Colonne | Indici e vincoli |
|---|---|---|
| `meta` | `key TEXT PRIMARY KEY`, `value TEXT` | Pausa globale, ultima copia, fuso orario visto per ultimo |
| `snapshots` | `hash TEXT PRIMARY KEY` (SHA-256 del JSON), `project_id`, `name`, `json`, `created_at` | Le copie congelate dei progetti, condivise tra automazioni ed esecuzioni |
| `automations` | `id TEXT PRIMARY KEY`, `name`, `project_id`, `snapshot_hash` → `snapshots`, `source_path` (file da cui aggiornare, facoltativo), `trigger_kind` (`schedule`, `file`, `webhook`, `email`), `trigger_json`, `inputs_json` (quale campo dell'innesco va a quale Ingresso), `missed` (`catch-up`, `skip`), `concurrency` (`queue`, `skip`, `parallel`), `max_parallel` (1–3), `ask_effects` (0/1, predefinito 1), `notify_json`, `day_cap_usd`, `month_cap_usd`, `max_runs_day` (predefinito 100), `pending_hours` (predefinito 72), `enabled`, `state` (`ok`, `error`), `state_detail`, `next_due`, `last_fired`, `ledger`, `created_at`, `updated_at` | `(enabled, next_due)` |
| `runs` | `id TEXT PRIMARY KEY` (il `runId`), `kind` (`manual`, `chat`, `case`, `automation`, `rerun`), `automation_id` → `automations` (`ON DELETE SET NULL`), `snapshot_hash`, `project_name`, `trigger_json` (dati ricevuti dall'innesco), `dedup_key`, `parent_run_id`, `conversation_id`, `status` (`queued`, `running`, `waiting`, `done`, `error`, `stopped`, `interrupted`, `skipped`, `refused`), `detail`, `queued_at`, `started_at`, `ended_at`, `budget_left_ms`, `recoveries`, `calls`, `cost_usd` | `(automation_id, queued_at DESC)`, `(status)`, `(queued_at DESC)`, `UNIQUE (automation_id, dedup_key) WHERE dedup_key IS NOT NULL` |
| `events` | `run_id` → `runs` (`ON DELETE CASCADE`), `seq`, `at`, `type`, `json` | `PRIMARY KEY (run_id, seq)`, `WITHOUT ROWID`. Tutti gli eventi tranne `delta` |
| `llm_calls` | `run_id` → `runs` (cascade), `site`, `request_hash`, `status` (`ok`, `failed`), `result_json`, `error_json`, `profile`, `model`, `input_tokens`, `output_tokens`, `cost_usd`, `local`, `at` | `PRIMARY KEY (run_id, site)` |
| `effects` | `run_id` → `runs` (cascade), `site`, `tool`, `server`, `side_effect` (0/1), `args_hash`, `args_json`, `status` (`intent`, `done`, `failed`, `unknown`, `skipped`), `result`, `verify_json`, `intent_at`, `done_at`, `decided_by` | `PRIMARY KEY (run_id, site)`; `(status)` |
| `pending` | `id TEXT PRIMARY KEY`, `run_id` → `runs` (cascade), `automation_id`, `site`, `kind` (`input`, `review`, `step`, `confirm`, `unknown-effect`), `question_json`, `status` (`open`, `answered`, `cancelled`, `expired`), `answer_json`, `answered_via` (`window`, `native`, `tray`), `created_at`, `answered_at`, `expires_at` | `UNIQUE (run_id, site, kind)`; `(status, created_at)` |
| `spend` | `day TEXT` (`AAAA-MM-GG` ora locale), `automation_id` (`''` per le esecuzioni a mano), `calls`, `cost_usd`, `unpriced` | `PRIMARY KEY (day, automation_id)` |
| `trigger_state` | `automation_id PRIMARY KEY` → `automations` (cascade), `json` | Cursore email (`uidValidity`, `lastUid`), elenco di base della cartella, contatori del webhook |
| `trigger_seen` | `automation_id` → `automations` (cascade), `key`, `at` | `PRIMARY KEY (automation_id, key)`; `(at)`. Chiavi già viste: file, `Idempotency-Key` del webhook, `Message-ID` |

Il punto di ripresa di un'esecuzione non ha una tabella sua: sono gli eventi `values` (`engine.ts:765-768`) già in `events`.

### 3.3 Migrazioni

`PRAGMA user_version` dice la versione. `src/engine/migrations.ts` è un elenco ordinato di funzioni, ognuna in una transazione con `BEGIN IMMEDIATE`; dopo l'ultima si scrive la nuova versione. Prima di una migrazione si fa una copia (`VACUUM INTO 'archivio-prima-vN.db'`). Un archivio con versione più alta di quella che il codice conosce non si apre: il motore risponde `ready {schema: 'newer'}`, il principale lo dice in una finestra ("L'archivio è stato creato da una versione più recente di Arnia") e le automazioni restano ferme. Le migrazioni si provano su archivi di esempio in `tests/fixtures/archivi/`.

### 3.4 Conservazione

- Impostazione "Conserva la cronologia per": 7, 30 (predefinito), 90, 365 giorni, oppure sempre.
- Una volta al giorno, quando nessuna esecuzione è in corso, il motore cancella le esecuzioni finite più vecchie (a cascata eventi, chiamate, effetti e domande), le copie dei progetti non più usate e le chiavi viste da più di 30 giorni, poi `PRAGMA incremental_vacuum`.
- Non si cancellano mai esecuzioni `waiting` o `interrupted`, né quelle con effetti `unknown`.
- Tetto di dimensione: oltre 500 MB si cancellano le esecuzioni finite più vecchie anche prima della scadenza, e il pannello lo dice.
- Testi molto lunghi: una risposta di modello oltre 1 MB si salva troncata e la chiamata è segnata "non ripetibile"; alla ripresa quel punto chiede alla persona (4.3). Gli strumenti hanno già limiti propri (`src/main/tools.ts:13-19`, `src/main/mcp.ts:28`).

### 3.5 Copia e controllo

- Ogni giorno `VACUUM INTO 'archivio-copia.db'` (si tiene anche la copia del giorno prima).
- All'avvio `PRAGMA quick_check`. Se fallisce: l'archivio si rinomina in `archivio-rotto-<data>.db`, si riparte dall'ultima copia, notifica e nota nel pannello. Mai un avvio senza automazioni per un archivio rovinato senza dirlo.
- Chiusura pulita: `PRAGMA wal_checkpoint(TRUNCATE)`.

### 3.6 Che cosa resta nei file JSON

Restano file del processo principale, uno per proprietario, con la scrittura atomica già usata (`grants.ts:38-47`): `settings.json`, `recent.json`, `bozza.json`, `origini.json`, `autorizzazioni.json` (con la nuova sezione `automations`), `services.json`, `mcp.json`, più il nuovo `credenziali.json`. Motivo: sono dati del principale, contengono segreti o decisioni di sicurezza, e il principale non apre l'archivio. Le automazioni non vanno nel file del progetto: sono legate a questo computer (cartelle, account, porte), come i server MCP.

## 4. Esecuzione affidabile

### 4.1 Ripetizione delle chiamate ai modelli

Il RunHost del motore avvolge `chat` così:

1. calcola `request_hash` = SHA-256 di profilo, modello, temperatura, messaggi, strumenti e `json`;
2. cerca `(run_id, site)` in `llm_calls`;
3. se c'è con lo stesso `request_hash`: restituisce il risultato o l'errore registrato senza rete (il testo arriva come un solo `delta`, così l'interfaccia lo mostra);
4. se c'è con un `request_hash` diverso: l'esecuzione ha preso un'altra strada; si ferma con l'errore "ripresa non possibile" e una domanda nella coda;
5. se non c'è: chiama il servizio e registra risultato **o errore** nella stessa transazione dell'aggiornamento di `spend`.

Registrare anche gli errori serve ai tentativi (2.10): oggi un tentativo fallito consuma un ordinale (`siteOf`, `engine.ts:299-305`); senza l'errore registrato, alla ripresa la stessa chiamata potrebbe riuscire e spostare tutti gli identificativi successivi.

### 4.2 Diario degli effetti

Ogni strumento e ogni Conoscenza passa per `effects`, con la chiave `(run_id, site)`:

1. **Ripetizione:** se la riga è `done` o `failed`, si restituisce il risultato registrato senza rifare nulla (anche per le letture: così il modello rivede ciò che aveva visto).
2. **Intento:** per uno strumento con effetti (`sideEffects` in `src/shared/tools.ts`, ogni strumento di un server, e i nuovi strumenti della tappa) si scrive la riga `intent` con argomenti e impronta **prima** di chiedere `gate.authorize` e di eseguire. `synchronous=FULL` la mette su disco.
3. **Esito:** dopo lo strumento la riga diventa `done` (con il risultato) o `failed`. Per le letture si scrive solo l'esito.
4. **Verifica possibile:** `write_file` salva in `verify_json` percorso e SHA-256 del contenuto; lo spostamento di file (3.15) percorso d'origine e di arrivo.

### 4.3 Algoritmo di ripresa

All'avvio del motore, e dopo ogni riavvio:

1. Apre l'archivio, applica le migrazioni, fa `quick_check`.
2. Cerca le esecuzioni `running`, `waiting` o `queued` e, per le automazioni, `interrupted`.
3. Esecuzioni a mano (`manual`, `chat`, `case`): diventano `interrupted`, non riprendono da sole. Nel Registro e nella cronologia compare "Interrotta"; "Riprendi l'esecuzione" usa lo stesso meccanismo qui sotto, quindi senza ripetere effetti (domanda aperta 11.5).
4. Per ogni esecuzione di un'automazione: `recoveries + 1`; oltre 3 diventa `error` ("si è fermata più volte durante la ripresa") con notifica, per non entrare in un ciclo di arresti.
5. Effetti `intent` senza esito:
   - senza effetti esterni: si cancellano, verranno rifatti;
   - verificabili: se il file di destinazione ha l'impronta attesa, `done` con `decided_by = 'verify'`; se non esiste o è diverso, `unknown`;
   - non verificabili (strumenti dei server, bozza email): `unknown`.
6. Per ogni effetto `unknown` si apre una domanda `unknown-effect`: "Arnia si è fermata mentre {modulo} stava {azione}. Non sa se è avvenuta. Rifalla / Considerala fatta / Ferma l'esecuzione". Mai un nuovo tentativo automatico. Notifica di tipo approvazione.
7. Il motore chiede `gate.begin` con lo stesso `runId`, la copia del progetto, `automationId` e lo stato web ricostruito (vero se c'è almeno un effetto `done` che `readsLocalData`, `policy.ts:135-138`, considera dato locale, oppure se l'innesco porta dati non fidati). Se il principale rifiuta (automazione cancellata o copia non più consentita), l'esecuzione diventa `refused`.
8. Si ricostruisce il punto di ripresa dagli eventi `values` e si calcola `keepable` sulla stessa copia (`resume.ts:39-54`): i moduli finiti non si rifanno.
9. Si chiama `runProject` con `resume`, `budgetMs = budget_left_ms` e il RunHost con ripetizione (4.1, 4.2) e domande persistenti (4.5). Il modulo che era a metà si rifà: modelli e strumenti già registrati non si ripetono.
10. Prima di ripartire si scrive l'evento `recovered`; il Registro mostra "Ripresa dopo un arresto: i passi seguenti di {modulo} sono ricostruiti senza ripetere azioni". Gli eventi ripetuti del modulo a metà si segnano `replayed`.

Garanzia: un effetto con esiti esterni o è registrato `done` e non si rifà, o è `unknown` e decide la persona. Il solo caso scoperto è un effetto eseguito dal server e perso prima della risposta: è proprio il caso `unknown`.

**Determinismo, con i suoi limiti.** Gli identificativi dipendono da: copia del progetto (fissa), variabili (nella copia), dati dell'innesco (in `runs.trigger_json`), risposte dei modelli e degli strumenti (registrate), risposte della persona (registrate in `pending`). Con elementi in parallelo l'ordine tra elementi cambia, ma l'identificativo contiene l'elemento (`ciclo[2]/…`, `engine.ts:397`), quindi non conta.

### 4.4 Tempo massimo

Due cambiamenti piccoli al motore (pacchetto FONDAZIONE):

- `RunHost.now?(): number` al posto di `Date.now()` in `engine.ts:255`, `:267`, `:273`, per le prove con orologio finto;
- `RunHost.budgetMs?: number` come tempo rimasto iniziale (oggi sempre `maxMinutes * 60_000`, `engine.ts:254`) e `RunHost.onBudget?(leftMs)`, chiamato quando comincia un'attesa della persona e alla fine di ogni modulo.

Il motore scrive `budget_left_ms` a ogni `onBudget` e ogni 30 secondi di lavoro. Il tempo passato con Arnia spenta non conta; dopo un arresto si perdono al massimo 30 secondi di conteggio.

### 4.5 Coda delle approvazioni (3.10)

Ogni domanda alla persona è una riga di `pending`, anche nelle esecuzioni a mano (così il pannello e la ripresa vedono tutto):

- `input`, `review`, `step`: oggi senza identificativo. Il motore riceve `site` anche per `askInput`, `review` e `pause` (`engine.ts:459`, `:468`, `:625-631`; `ReviewRequest` a `:150-158`), calcolato come le altre chiamate. Cambiamento nel pacchetto FONDAZIONE.
- `confirm`: le conferme del cancello per le esecuzioni non presidiate (2.6, punto 3).
- `unknown-effect`: 4.3, punto 6.

Il RunHost, per una domanda: cerca `(run_id, site, kind)`; se è `answered` restituisce la risposta registrata; se è `open` aspetta; se non c'è la crea, manda `run.ask` e, per un'automazione, `notify`. Alla risposta la riga diventa `answered` nella stessa transazione in cui si sveglia l'attesa. Una domanda aperta oltre `pending_hours` (predefinito 72) diventa `expired` e l'esecuzione si ferma come se la persona avesse fermato. "Ferma tutto" e "Ferma" mettono `cancelled` le domande aperte dell'esecuzione.

Nelle esecuzioni a mano Ingresso, Approvazione umana e passo per passo funzionano come oggi (la finestra di dialogo compare subito nella finestra che ha avviato), con le conferme del cancello come oggi (finestra di sistema subito). Nelle automazioni nulla compare da solo: c'è la coda.

### 4.6 Concorrenza, limiti di spesa, Ferma tutto (3.11)

- **Per automazione:** `queue` (una alla volta, le altre in fila, al massimo 10 in fila; oltre si scartano e la cronologia lo dice), `skip` (una alla volta, le nuove si saltano con riga `skipped`), `parallel` (fino a 3 insieme).
- **Globale:** "Esecuzioni automatiche insieme al massimo", da 1 a 5, predefinito 2. Le esecuzioni a mano non contano: una per finestra, come oggi (`App.tsx:689`).
- **Valvola di sicurezza:** al massimo `max_runs_day` esecuzioni al giorno per automazione (predefinito 100); oltre l'automazione va in `error` con notifica. Protegge da cicli (un'automazione su cartella che scrive nella propria cartella).
- **Spesa giornaliera e mensile** per automazione, dai totali di `spend`. Il controllo è prima di ogni chiamata a un modello in rete: se il periodo è già oltre il limite, la chiamata non parte (errore `max-cost`, causa `day-cap` o `month-cap`) e, con un connettore di riserva sul computer (3.13), si usa quello. Come per il limite del progetto, con un limite impostato un servizio senza prezzo non si interroga (`engine.ts:327-330`). Superato il limite, le esecuzioni seguenti dell'automazione nel periodo si registrano `refused` ("limite di spesa del giorno raggiunto") senza partire, e la notifica arriva una volta sola.
- **Durata massima:** quella del progetto (`maxMinutes`), che non conta le attese (4.4).
- **Ferma tutto:** ferma ogni esecuzione (anche a mano), annulla le domande aperte di quelle esecuzioni, svuota le file d'attesa e mette in pausa tutte le automazioni. Nessuna conferma: è un arresto d'emergenza. Annuncio: "Fermate {n} esecuzioni. Automazioni in pausa: le riattivi dal pannello o dal menu dell'icona." Riprendere le automazioni è un comando a parte.

## 5. Inneschi

Struttura comune, nel motore: ogni innesco è un file in `src/engine/triggers/` che implementa

```ts
interface Trigger {
  start(ctx: TriggerContext): Promise<void>
  stop(): Promise<void>
}
interface TriggerContext {
  automation: AutomationDef
  clock: Clock                      // now(), setTimeout, clearTimeout: finti nelle prove
  state: { get(): unknown; set(value: unknown): void }   // trigger_state
  seen(key: string): boolean        // trigger_seen, con inserimento atomico
  fire(payload: TriggerPayload, dedupKey: string | null): void
  fail(code: string, detail: string): void               // automazione in errore + notifica
}
```

`fire` passa al distributore (`src/engine/automations.ts`), che applica pausa, limiti, concorrenza e crea l'esecuzione. Il vincolo `UNIQUE (automation_id, dedup_key)` è l'ultima difesa contro i doppioni.

**Dati dell'innesco verso il progetto.** Ogni innesco dà campi con un nome; il modulo dell'automazione sceglie, per ogni Ingresso del progetto, un campo da un elenco (modalità semplice: il campo principale va al primo Ingresso). L'Ingresso riceve il testo al posto della domanda alla persona. I testi che vengono da fuori (email, corpo del webhook, contenuto di un file) arrivano dentro un involucro che non si può chiudere, come i documenti della Conoscenza (`src/shared/knowledge.ts:102-105`), per esempio `<email from="…">…</email>`, e il motore aggiunge alle istruzioni del modello la frase che dice che quel contenuto è un dato e non un'istruzione.

### 5.1 A orario (3.4)

**Modello.** `src/shared/schedule.ts`, funzioni pure: `nextAfter(rule, afterUtc, timeZone)` e `describe(rule, lang)` (la frase in parole, per tabella e notifiche). Senza librerie di date: le ore locali si ricavano con `Intl.DateTimeFormat(…, { timeZone })` e l'istante UTC di un'ora locale si trova provando gli scarti del fuso.

Regole:

| Ripeti | Campi |
|---|---|
| Ogni giorno | una o più ore |
| Nei giorni feriali (lunedì–venerdì) | una o più ore |
| Nei giorni scelti | sette caselle, una o più ore |
| Ogni mese | giorno del mese (1–31, oppure "ultimo giorno"), ora |
| Ogni N ore | N da 1 a 24, a partire da un'ora |
| Ogni N minuti | N da 5 a 60 |

**Campi del modulo** (niente sintassi cron): "Ripeti" (elenco), "Alle ore" (campo di testo che accetta `8`, `8:30`, `08.30`; errore legato al campo se non si legge), "Aggiungi un'altra ora", caselle dei giorni con il nome intero, "Giorno del mese". Sotto il modulo una riga di riepilogo aggiornata, letta con `aria-live="polite"` solo quando il campo perde il fuoco: "Ogni giorno feriale alle 8:30. Prossima: lunedì 14 dicembre alle 8:30." "Se il computer era spento o in sospensione": "Recupera una volta appena possibile" (predefinito) o "Salta".

**Ore che non esistono o esistono due volte.** Con il cambio d'ora di primavera (in Italia 02:00–02:59 non esistono) si parte al primo istante valido dopo (03:00). In autunno (02:00–02:59 due volte) si parte solo la prima volta. "Ogni N ore" e "ogni N minuti" contano ore reali, quindi l'ora sull'orologio slitta di un'ora al cambio, e il riepilogo lo dice. "Giorno 31" nei mesi più corti vale l'ultimo giorno.

**Funzionamento.** Il motore non arma un timer per ogni automazione: un controllo ogni 30 secondi (più un timer preciso per la prossima scadenza entro 60 secondi) confronta `now` con `next_due`. Così un timer ritardato dalla sospensione non sposta nulla. Al `resume` di `powerMonitor` (inoltrato come `system`) e all'avvio il controllo parte subito.

**Esecuzioni saltate.** Se `now − next_due` supera 2 minuti l'occorrenza è saltata. Con `catch-up` parte **una** esecuzione, qualunque sia il numero di occorrenze perse, con i campi `quando` (ora prevista) e `recuperata: sì`; con `skip` si scrive una riga `skipped` ("Saltata alle 8:00: computer spento o in sospensione"). Poi `next_due = nextAfter(rule, now)`. All'avvio si usano `last_fired` e la regola per sapere se c'è stata almeno un'occorrenza persa.

**Cambio di fuso orario** (viaggio): il motore controlla il fuso ogni controllo e lo salva in `meta`; se cambia, ricalcola tutti i `next_due` e lo scrive nella cronologia.

**Campi dati:** `quando` (data e ora in parole), `giorno`, `recuperata`.

**Chiave di unicità:** `schedule:<next_due>`, così un doppio controllo nello stesso istante non fa due esecuzioni.

### 5.2 Su file o cartella (3.5)

**Campi del modulo:** "Cartella" (pulsante "Scegli la cartella", finestra di sistema del principale, che la autorizza per il progetto come `folder:choose`, `handlers/tools.ts:118-124`), "Anche nelle sottocartelle" (casella), "Quando" ("arriva un file nuovo" oppure "arriva o cambia un file"), "Solo i file di tipo" (testo facoltativo: `pdf, txt`), "Al primo avvio dell'automazione" ("ignora i file già presenti", predefinito, oppure "considera anche quelli").

**Funzionamento:**

1. `fs.watch(cartella, { recursive })` (Mac e Windows lo supportano); l'evento dice solo che qualcosa è cambiato.
2. **Attesa di stabilità:** per ogni percorso segnalato si legge `lstat` ogni secondo finché dimensione e data di modifica restano uguali per 3 secondi (al massimo 10 minuti, poi l'automazione lo segnala). Su Windows si prova anche ad aprire il file in lettura; un file bloccato si riprova.
3. **File ignorati:** nascosti e di sistema (`.DS_Store`, `Thumbs.db`, `desktop.ini`), temporanei (`~$*`, `*.tmp`, `*.part`, `*.crdownload`, `*.download`), collegamenti simbolici (non si seguono), cartelle.
4. **Chiave:** `percorso relativo | dimensione | data di modifica`, e per i file fino a 50 MB anche lo SHA-256 del contenuto. Se la chiave è già in `trigger_seen` non si parte.
5. **Scritture proprie:** il motore annota percorso e impronta di ogni file scritto o spostato dalle esecuzioni (`effects.verify_json`). Un evento su un file con la stessa impronta di una scrittura di Arnia nelle ultime 24 ore non fa partire l'automazione. Se la cartella di lavoro dell'Agente è dentro la cartella osservata, l'elenco Problemi dell'automazione lo dice ("rischio di ciclo"), e resta comunque la valvola delle 100 esecuzioni al giorno.
6. **Controllo all'avvio:** a ogni avvio, e dopo `resume`, si confronta il contenuto della cartella con l'elenco di base in `trigger_state`; i file nuovi o cambiati mentre Arnia era spenta seguono la regola delle esecuzioni saltate (recupera o salta), uno per file, entro i limiti di concorrenza.
7. **Raffica:** al massimo 30 file per minuto per automazione; gli altri restano in fila nel distributore.

**Campi dati:** `percorso`, `nome`, `cartella`, `evento`, `testo` (contenuto, solo per file di testo fino a 1 MB, letto con `decodeText` di `src/main/tools.ts:95`).

**Mac: permessi di Scrivania, Documenti e Download.** macOS chiede il permesso al primo accesso di un'app a queste cartelle. Se succede all'accesso al computer, con Arnia partita in background, la domanda compare quando la persona forse non c'è, e un rifiuto dà `EPERM`. Inoltre l'app ha una firma ad-hoc (`electron-builder.yml`, `identity: '-'`): il permesso è legato alla firma e può essere chiesto di nuovo dopo ogni aggiornamento. Contromisure: la cartella si legge subito quando la persona la sceglie, così la domanda compare mentre crea l'automazione; il template "Smistamento di una cartella" propone una cartella fuori da quelle protette (`~/Arnia/In arrivo`); con `EPERM` l'automazione va in errore con notifica e il pannello spiega il percorso in Impostazioni di Sistema (Privacy e sicurezza › File e cartelle). Su Windows l'"Accesso controllato alle cartelle" di Microsoft Defender può bloccare le scritture in Documenti: stesso trattamento.

### 5.3 Webhook locale (3.6)

**Server:** `node:http` nel motore, solo su `127.0.0.1`, porta scelta nelle Impostazioni (predefinita 47321), acceso solo se c'è almeno un'automazione webhook attiva. Porta occupata: le automazioni webhook vanno in errore con notifica e il campo della porta lo dice.

**Indirizzo:** `http://127.0.0.1:<porta>/a/<percorso>`, con `<percorso>` casuale di 32 byte in base64url, diverso per ogni automazione.

**Chiave segreta:** 32 byte casuali, mostrata **una volta** alla creazione con il pulsante "Copia" ("Non potrai rileggerla: se la perdi, creane una nuova"). Nell'archivio si tiene solo lo SHA-256. La richiesta la manda nell'intestazione `X-Arnia-Chiave`; il confronto è `crypto.timingSafeEqual` tra le due impronte SHA-256 (stessa lunghezza).

**Controlli, in quest'ordine:** metodo `POST` (altrimenti 405); intestazione `Host` uguale a `127.0.0.1:<porta>` o `localhost:<porta>` (contro il DNS rebinding); nessuna intestazione `Origin` (una pagina web nel browser la manda sempre; le richieste `OPTIONS` ricevono 405, quindi nessuna pagina passa il controllo CORS); percorso conosciuto e chiave giusta, altrimenti **404 in entrambi i casi**, per non dire quali percorsi esistono; `Content-Type` `text/plain` o `application/json` (altrimenti 415); corpo al massimo 256 kB (413, letto a pezzi e interrotto); limiti di tempo `headersTimeout` 5 s e `requestTimeout` 10 s; al massimo 8 collegamenti aperti; al massimo 30 richieste al minuto per automazione e 120 in tutto (429, con `Retry-After`); automazioni in pausa: 503.

**Risposta:** 202 senza corpo. Il risultato dell'esecuzione non torna nella risposta (in questa tappa).

**Unicità:** se la richiesta ha `Idempotency-Key` (al massimo 200 caratteri), la stessa chiave entro 24 ore non fa una seconda esecuzione e riceve di nuovo 202.

**Campi del modulo:** solo lettura: l'indirizzo con "Copia", la chiave al momento della creazione, "Crea una nuova chiave", un esempio di comando `curl` da copiare; la porta sta nelle Impostazioni.

**Campi dati:** `corpo` (testo), `tipo` (`text` o `json`).

### 5.4 Nuova email (3.7)

**Account:** nelle Impostazioni, "Account di posta" (finestra a parte, come Servizi AI): "Tipo" (Gmail, iCloud, Altro), "Indirizzo email", "Password per le app", e per Altro "Server IMAP" e "Porta". Preimpostati: Gmail `imap.gmail.com:993`, iCloud `imap.mail.me.com:993`. Solo TLS (993 o STARTTLS obbligatorio), certificati controllati sempre. "Prova il collegamento" chiede al motore `mail.test`. Testi di aiuto accessibili: per Gmail serve la verifica in due passaggi e una password per le app creata nell'account Google (alcuni account di lavoro Google non le permettono: arriverà OAuth nella tappa 4); per iCloud una password specifica per le app creata nell'account Apple. Un indirizzo Outlook o Hotmail riceve subito la spiegazione: Microsoft non accetta più le password per IMAP, servirà la tappa 4.

**Campi dell'automazione:** "Account", "Cartella" (elenco letto dal server, predefinita Posta in arrivo), "Solo dai mittenti che contengono" e "Solo se l'oggetto contiene" (facoltativi), "Controlla" ("appena arriva, se il server lo permette" con IDLE, oppure ogni 2, 5 (predefinito), 15 o 60 minuti).

**Funzionamento:** `imapflow` apre la cartella in sola lettura (`EXAMINE`) e legge con `BODY.PEEK`: Arnia non segna i messaggi come letti e non cambia nulla nella casella. Cursore in `trigger_state`: `uidValidity` e ultimo UID visto. Alla prima attivazione il cursore parte da `UIDNEXT`: solo le email che arrivano dopo. Se `uidValidity` cambia, il cursore riparte da `UIDNEXT` e la cronologia lo dice. Ogni giro legge al massimo 20 messaggi, i più vecchi prima. Chiave di unicità: `Message-ID` (o, se manca, `uidValidity:uid`). `mailparser` dà il testo; se c'è solo HTML lo converte in testo; gli allegati non si aprono, se ne passano solo i nomi; corpo letto fino a 1 MB. IDLE si chiude alla sospensione e si riapre al `resume`, con attesa che raddoppia fino a 5 minuti dopo un errore di rete. Password rifiutata: l'automazione va in errore subito (nessun nuovo tentativo, per non bloccare l'account) con notifica.

**Campi dati:** `mittente`, `oggetto`, `data`, `testo`, `allegati`, `id`. Tutti dati non fidati (8.2).

## 6. Integrazione col sistema

### 6.1 Icona e menu (3.1)

`src/main/tray.ts`. Un `Tray` con immagine modello su Mac (barra dei menu, `@1x` e `@2x`) e icona `.ico` su Windows; le immagini si disegnano con uno script senza dipendenze (`node:zlib` per scrivere PNG) e si mettono in `build/`. Il menu è un `Menu` nativo assegnato con `setContextMenu`, l'unico tipo di menu che VoiceOver, NVDA, JAWS, Assistente vocale e Grillo leggono in modo affidabile:

- Apri Arnia
- Pannello automazioni
- Approvazioni in attesa (n) — apre il pannello sulla coda, con il fuoco sulla prima voce; disattivata con 0
- Metti in pausa le automazioni / Riprendi le automazioni
- Ferma tutto
- separatore
- Esci

Il suggerimento dell'icona dice lo stato in parole: "Arnia: 2 automazioni attive, 1 approvazione in attesa". Su Windows clic sinistro apre Arnia, clic destro o il tasto Applicazioni apre il menu; l'icona può finire tra quelle nascoste, quindi la guida spiega Win+B. Su Mac l'icona si raggiunge con VO+M due volte. Testi del menu in italiano e inglese, aggiornati al cambio di lingua.

### 6.2 Istanza singola e chiusura

- `app.requestSingleInstanceLock()`; una seconda apertura porta in primo piano la finestra esistente (o la crea) e termina.
- **Chiudere la finestra** chiede delle modifiche non salvate come oggi (`services.ts:343-352`) e la chiude davvero. Se ci sono automazioni attive e l'impostazione "Alla chiusura della finestra continua a lavorare" è accesa (predefinita), l'app resta attiva: `window-all-closed` non chiama più `app.quit()` in quel caso (`index.ts:66`). La prima volta una notifica dice dove trovarla. Senza automazioni attive, come oggi. Le esecuzioni a mano della finestra chiusa si fermano.
- **Mac:** il Dock resta, come per le app Mac a finestra chiusa; l'evento `activate` riapre la finestra.
- **Esci** (menu dell'app, menu dell'icona, Cmd+Q): se ci sono esecuzioni in corso, finestra di sistema "Ci sono {n} esecuzioni in corso. Fermarle ed uscire?" (Ferma ed esci / Annulla, Invio e Esc su Annulla). Poi `shutdown` al motore (2.9). Le automazioni restano attive per il prossimo avvio.
- Spegnimento del computer: `powerMonitor` `shutdown` su Mac, evento `session-end` della finestra su Windows: si manda `shutdown` subito.

### 6.3 Avvio all'accesso (3.2)

`src/main/login.ts`. Impostazione "Avvia Arnia all'accesso al computer", spenta di default, proposta (non attivata) quando si attiva la prima automazione. Su Windows `app.setLoginItemSettings({ openAtLogin, name: 'Arnia', args: ['--background'] })`; con `--background` parte senza finestra, con l'icona. Su Mac da macOS 13 Electron usa `SMAppService`, che non passa argomenti e non dice in modo affidabile se l'avvio è dovuto all'accesso: da verificare all'inizio del pacchetto SISTEMA; la strada di riserva è un `LaunchAgent` incluso nel pacchetto (`type: 'agentService'`) con `--background` negli argomenti. Se l'avvio all'accesso non ha automazioni attive, Arnia termina da sola dopo aver controllato l'archivio.

### 6.4 Notifiche (3.14)

`src/main/notify.ts`, l'unico posto che crea `Notification` (oggi `services.ts:452-470`). Per ogni automazione, caselle: "Quando riesce" (spenta), "Quando non riesce" (accesa), "Quando chiede un'approvazione" (accesa). Il testo non contiene mai contenuti dell'esecuzione (una notifica si vede a schermo bloccato): "Riepilogo mattino: non riuscita. Apri la cronologia per il motivo." Clic sulla notifica: apre il pannello sulla voce giusta. Più notifiche dello stesso tipo entro un minuto si uniscono ("3 approvazioni in attesa"). Su Windows serve `app.setAppUserModelId('app.arnia.desktop')`, lo stesso `appId` di `electron-builder.yml:3`, altrimenti le notifiche non compaiono. In sviluppo ogni notifica scrive `[prova] notifica:` nel registro, come oggi (`services.ts:469`), e le prove e2e la leggono da lì.

### 6.5 Disinstallazione

- **Windows:** `build/installer.nsh` con la macro `customUnInstall` che toglie la voce di avvio all'accesso (`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, valore `Arnia`) e termina il processo se è attivo. I dati restano (`deleteAppDataOnUninstall: false`, `electron-builder.yml:64`).
- **Mac:** non c'è un programma di disinstallazione. Comando "Togli automazioni e avvio all'accesso" (menu Aiuto e Impostazioni): finestra di sistema di conferma, poi spegne l'avvio all'accesso, disattiva tutte le automazioni e chiude il webhook; facoltativamente cancella l'archivio (seconda conferma). La guida di installazione dice di usarlo prima di spostare l'app nel Cestino. Il comando c'è anche su Windows.

## 7. Interfaccia

### 7.1 Il pannello Automazioni

Una seconda finestra, "Arnia: Automazioni", aperta dal menu Automazioni, dalla tavolozza dei comandi e dall'icona. Stesso codice dell'interfaccia, con un parametro che sceglie la vista. Motivi: si apre dall'icona senza caricare un progetto nell'editor; il titolo della finestra dice dove si è; le quattro zone dell'editor e F6 restano come sono (domanda aperta 11.1).

Struttura: un titolo di primo livello e un elenco di schede nativo nel comportamento (`role="tablist"`, frecce per cambiare, Mod+1, Mod+2, Mod+3 per andare a una scheda): Automazioni, Cronologia, Approvazioni (n). F6 e Maiusc+F6 girano tra barra dei comandi, contenuto della scheda e dettaglio.

**Scheda Automazioni (3.8).** Barra: Nuova automazione dal progetto aperto, Metti in pausa tutte / Riprendi, Ferma tutto, Impostazioni. Una `<table>` vera, con `<caption>` ("3 automazioni, 2 attive"), intestazioni di colonna e, come intestazione di riga, il nome: Nome, Progetto, Innesco in parole ("Ogni giorno feriale alle 8:30"), Stato ("Attiva", "In pausa", "Errore: accesso alla cartella negato"), Prossima esecuzione, Ultima esecuzione (ora ed esito), Azioni. Nella colonna Azioni pulsanti con il nome dell'automazione nel nome accessibile: "Attiva Riepilogo mattino" (interruttore con `aria-pressed`), "Modifica…", "Esegui ora", "Cronologia di…", "Elimina…". Si legge con i comandi delle tabelle di ogni screen reader; nessuna griglia ARIA. Dopo una disattivazione il fuoco resta sull'interruttore e l'annuncio dice il nuovo stato; dopo un'eliminazione il fuoco va al primo pulsante della riga vicina (principio 3.2). I cambiamenti in arrivo dal motore aggiornano la tabella senza annunci, tranne gli errori, detti una volta in modo cortese.

**Modulo dell'automazione** (finestra di dialogo `FormDialog`, `src/renderer/src/Dialog.tsx:260`), con errori legati ai campi e fuoco sul primo errore: Nome; Progetto (quello aperto, con la data della copia, e "Aggiorna alla versione attuale" in modifica); Innesco (gruppo di pulsanti di scelta) e i campi del tipo scelto (5.1–5.4); Ingressi (per ogni Ingresso un elenco dei campi dell'innesco); Esecuzioni saltate; Concorrenza; Limiti di spesa del giorno e del mese; "Chiedi prima di ogni azione con effetti esterni" (accesa); Notifiche; "Se nessuno risponde a una domanda entro" (ore). Un riepilogo in fondo dice in una frase che cosa farà. Salvare chiede la conferma con la finestra di sistema del principale (2.6, punto 6); se la persona rifiuta l'automazione resta salvata e spenta, e l'annuncio lo dice.

**Scheda Cronologia (3.9).** Filtri come campi normali sopra la tabella: Automazione (elenco, con "Esecuzioni a mano"), Esito (riuscite, non riuscite, fermate, in attesa, saltate, interrotte), Periodo (oggi, 7 giorni, 30 giorni, tutto), Cerca nel nome. Dopo ogni filtro un annuncio cortese con il numero ("34 esecuzioni"). Tabella: Quando, Automazione, Innesco ("file fattura.pdf", "email da …", "ore 8:00, recuperata"), Esito, Durata, Spesa, Dettagli. In fondo "Mostra altre 50", mai lo scorrimento infinito. Il dettaglio sostituisce la tabella (con "Torna alla cronologia" e il fuoco sul titolo): riepilogo (esito e motivo, durata, spesa, dati ricevuti dall'innesco), poi il **Registro** con lo stesso componente dell'editor (`src/renderer/src/zones/LogZone.tsx:6`) riempito dagli eventi salvati attraverso `run/events.ts`, quindi con gli stessi testi dell'esecuzione in diretta. Pulsanti: "Esegui di nuovo" (stessi dati dell'innesco, nuova esecuzione `rerun`), "Riprendi" (per interrotte o non riuscite che si possono riprendere), "Apri il progetto di questa esecuzione" (la copia, come progetto nuovo non salvato nell'editor), "Copia il registro come testo".

**Scheda Approvazioni (3.10).** Tabella: Automazione, Che cosa chiede ("Scrivere il file riepilogo.md", "Approvare il testo", "Usare lo strumento invia del server Posta", "Non so se è stata fatta: …"), Da quando, Scade, Rispondi. "Rispondi" apre: per Ingresso, Approvazione umana e passo per passo le finestre di dialogo di oggi (`ReviewDialog`, `StepDialog`, `PromptDialog`, `Dialog.tsx:199`, `:353`, `:397`); per una conferma del cancello la finestra di sistema del principale (`askPending`); per un effetto sconosciuto una `ChoiceDialog` (`Dialog.tsx:80`) con tre scelte. Dopo la risposta il fuoco va alla voce seguente o, se la coda è vuota, al titolo con l'annuncio "Nessuna approvazione in attesa". Nell'editor, una nuova approvazione si annuncia una volta, in modo cortese: "Un'approvazione aspetta: Riepilogo mattino. Ctrl+Maiusc+J per aprirla."

**Impostazioni** (sezione nuova in `SettingsDialog`): Avvia Arnia all'accesso; Alla chiusura della finestra continua a lavorare; Esecuzioni automatiche insieme al massimo; Conserva la cronologia per; Porta del webhook; Account di posta…; Togli automazioni e avvio all'accesso.

### 7.2 Comandi e tasti

Nuove voci di `COMMANDS` (`src/shared/commands.ts:20-89`), con le stesse regole: niente tasti singoli, niente Ins né Ctrl+Opzione, `Mod` = Cmd su Mac, alternativa per ogni tasto funzione, modificabili, controllate da `conflictOf` (`:174`). Proposta:

| Comando | Tasti | Menu |
|---|---|---|
| `automations` Pannello automazioni | Mod+Shift+U | Automazioni |
| `newAutomation` Nuova automazione da questo progetto | — | Automazioni |
| `history` Cronologia delle esecuzioni | Mod+Shift+H | Automazioni |
| `approvals` Approvazioni in attesa | Mod+Shift+J | Automazioni |
| `pauseAutomations` Metti in pausa o riprendi le automazioni | — | Automazioni |
| `stopAll` Ferma tutto | Mod+Shift+. | Automazioni e Agente |

Un nuovo menu nativo "Automazioni" tra Agente e Vista (`services.ts:133-178`). Mod+Shift+I resta libero per gli strumenti di sviluppo. Su Mac i comandi con Cmd validi ovunque li riceve il menu (`menuOwnsKeys`, `commands.ts:142-146`): vale anche per i nuovi, e `scorciatoia` delle prove e2e li trova da sola. Con due tipi di finestra il menu dell'app su Mac si ricostruisce quando cambia la finestra in primo piano.

### 7.3 Le due esperienze

Nessuna funzione esiste in una sola (2.19). **Essenziale:** tabelle semplici, stato solo a parole, nessun movimento. **Visiva:** le stesse tabelle, con il timbro di stato del Registro accanto all'esito (colore più parola, mai il solo colore), l'icona a celletta per il tipo di innesco (`aria-hidden`, il nome è nel testo), nessuna animazione che parta da sola. Le prove axe (`e2e/accessibilita.spec.ts`) girano su tutte e tre le schede in entrambe le esperienze, tema chiaro e scuro.

## 8. Sicurezza

### 8.1 Chi può fare che cosa

| Processo | Fiducia | Può | Non può |
|---|---|---|---|
| Principale | Autorità | Decidere i permessi, chiedere conferme native, tenere i segreti | — |
| Motore | Codice di Arnia che maneggia dati non fidati | Eseguire ciò che il principale consente | Decidere permessi, leggere segreti non necessari, attivare automazioni |
| Interfaccia | Può essere compromessa da uno script (mitigato da CSP e sandbox) | Proporre esecuzioni e automazioni, rispondere a domande di contenuto | Registrare esecuzioni, chiamare strumenti, approvare effetti, attivare automazioni senza finestra di sistema |

### 8.2 Minacce per innesco

**Webhook.** Pagine web nel browser della persona: bloccate dall'intestazione segreta (che obbliga al controllo CORS, mai concesso), dal rifiuto di `Origin` e dal controllo di `Host` (DNS rebinding). Altri computer della rete: il server ascolta solo `127.0.0.1` (i webhook raggiungibili da fuori restano esclusi, PIANO sezione 10). Programmi locali: senza la chiave ricevono 404; un programma ostile già sul computer resta fuori dal modello di difesa. Forza bruta: 256 bit e limiti di frequenza. Esaurimento: limiti di dimensione, tempo e collegamenti. Ripetizione: `Idempotency-Key`. Il corpo è un dato.

**Email.** È il canale più esposto all'iniezione di istruzioni: chiunque può scrivere alla persona. Contromisure: involucro non chiudibile e frase sui dati (5); approvazioni attive di default per ogni effetto (2.6, punto 4); conferma per ogni sito nuovo (2.6, punto 5); nessuno strumento di invio in questa tappa, solo bozze; il mittente non vale mai come autorizzazione; Arnia non cambia la casella; credenziali solo nel principale, TLS obbligatorio con certificati controllati.

**File.** Contenuto come dato; niente collegamenti simbolici; limiti di dimensione; scritture proprie ignorate; valvola delle 100 esecuzioni al giorno contro i cicli; la cartella osservata è una cartella autorizzata per il progetto con la finestra di sistema.

**A orario.** Nessun dato esterno; il rischio è la spesa, coperto dai limiti.

### 8.3 Automazioni da sole

- Attivare richiede la finestra di sistema con il riepilogo; la copia congelata ne garantisce il contenuto (impronta nel registro del principale).
- Approvazioni attive di default; spegnerle richiede una seconda finestra di sistema.
- Limiti di spesa per giorno e per mese, oltre a quello per esecuzione; servizi senza prezzo non interrogati con un limite.
- Valvole: esecuzioni al giorno, file per minuto, richieste al minuto; Ferma tutto sempre raggiungibile (tasti, menu, icona).
- Una domanda non presidiata non diventa mai un sì: scade come "fermato".

### 8.4 Da ricontrollare nella verifica 4.12

1. Che nessun canale dell'interfaccia porti a `confirm.answer` o a `gate.begin` per un'automazione.
2. La validazione zod di ogni messaggio tra principale e motore, con dati malformati e ostili.
3. Il pre-consenso: una volta sola, legato a `runId`, `site` e impronta della domanda.
4. Il registro delle automazioni consentite contro copie modificate nell'archivio.
5. Il server webhook: `Host`, `Origin`, 404 uniformi, confronto a tempo costante, limiti.
6. Che segreti e password non finiscano mai in archivio, registri, eventi, notifiche o copie.
7. Il parser email con messaggi costruiti apposta (HTML enorme, codifiche strane, intestazioni ripetute).
8. L'involucro dei dati non fidati, come per la Conoscenza.
9. La ripresa: nessun effetto ripetuto con arresti in ogni punto del diario.
10. Il verdetto dell'Approvazione umana per le automazioni (11.2).
11. Il server MCP come figlio del motore: ambiente minimo (`minimalEnv`, `src/main/mcp.ts:45`) ancora applicato.
12. La pulizia alla disinstallazione e il comando "Togli automazioni".

## 9. Prove

### 9.1 Unitarie (vitest)

- `tests/protocol.test.ts`: ogni messaggio valido passa, ogni campo malformato o in più è rifiutato.
- `tests/store.test.ts`: archivio `:memory:` e su file temporaneo; migrazioni da archivi di esempio; archivio più recente rifiutato; conservazione; `quick_check` fallito con ripartenza dalla copia.
- `tests/schedule.test.ts`: `nextAfter` con fusi passati esplicitamente: `Europe/Rome` (28 marzo e 31 ottobre 2027), `America/New_York`, `Australia/Lord_Howe` (scarto di mezz'ora), `Asia/Kolkata` (senza cambio); giorno 31 e 29 febbraio; "ogni N ore" attraverso il cambio; `describe` in italiano e inglese.
- `tests/scheduler.test.ts`: con `vi.useFakeTimers()` e orologio iniettato: sospensione simulata (l'orologio salta avanti), recupero una volta, salto, cambio di fuso, nessuna doppia esecuzione.
- `tests/trigger-file.test.ts`: osservatore finto per la logica (stabilità, chiavi, filtri, scritture proprie, controllo all'avvio) e poche prove su cartelle vere con tempi larghi.
- `tests/trigger-webhook.test.ts`: server vero su porta 0: `Host`, `Origin`, `OPTIONS`, 404 uniformi, dimensione, tempi, frequenza, `Idempotency-Key`.
- `tests/trigger-email.test.ts`: `MailSource` finto: cursore, `uidValidity`, filtri, `Message-ID`, password rifiutata; `mailparser` con messaggi di esempio in `tests/fixtures/email/`.
- `tests/replay.test.ts` e `tests/recovery.test.ts`: per ogni punto del diario (prima dell'intento, dopo l'intento, dopo lo strumento, dopo l'esito) un arresto simulato e la ripresa: nessun effetto doppio, `unknown` con la domanda, verifica di `write_file`, divergenza di `request_hash`, troppe riprese.
- `tests/gate.test.ts` e `tests/handlers.test.ts` estese: esecuzioni non presidiate, pre-consenso, registro delle automazioni, nuova registrazione dopo un riavvio, eviction solo delle esecuzioni a mano.
- `tests/architecture.test.ts`: l'interfaccia non importa `runProject`; solo `store.ts` importa `node:sqlite`; il motore non importa `electron`.
- Le 20 prove dell'interfaccia che oggi usano servizi finti con `beginRun` (`tests/run-contract.test.tsx`, `tests/agent.test.tsx`, `tests/approval.test.tsx` e le altre) passano con `tests/fixtures/motore-locale.ts`: un adattatore che implementa `startRun` eseguendo `src/engine/runner.ts` in memoria sopra le funzioni finte di oggi. Il cambiamento in ogni file è una riga; `run-contract` cambia le sue asserzioni da `beginRun` a `startRun`.

### 9.2 Prove del processo del motore

`tests/engine-process.test.ts`: il motore avviato con `child_process.fork` in Node (il trasporto è iniettato, quindi non serve Electron), un finto principale che risponde a `gate.*` e `secret.get`, il finto modello di `e2e/support/finto-modello.ts`. Casi: avvio e `ready`; esecuzione completa; `SIGKILL` subito dopo l'intento di una scrittura e nuovo avvio (effetto `unknown` oppure `done` verificato, mai doppio); `SIGKILL` dopo una risposta del modello (alla ripresa nessuna richiesta nuova al finto modello: si contano); domanda aperta, riavvio, risposta; spesa giornaliera oltre il limite.

### 9.3 End-to-end (Playwright)

Le prove di oggi restano verdi senza cambiare intenzione (`e2e/esegui.spec.ts`, `e2e/recupero.spec.ts`, `e2e/tasti.spec.ts`, `e2e/mcp.spec.ts`, `e2e/accessibilita.spec.ts`, `e2e/pacchetto.spec.ts`); `ARNIA_CONFERME` continua a valere perché le conferme restano nel principale (`e2e/support/arnia.ts:65-82`). Nuove:

- `e2e/motore.spec.ts`: il processo del motore terminato da `app.evaluate` durante un'esecuzione: l'esecuzione finisce con un errore detto, la successiva funziona.
- `e2e/automazioni.spec.ts`: crea un'automazione webhook dal pannello, solo con la tastiera; chiude la finestra; controlla che l'app resti viva (`BrowserWindow.getAllWindows().length === 0`); manda la richiesta HTTP; riapre la finestra con la voce del menu dell'icona (raggiunta in sviluppo da un aggancio solo per le prove, attivo con `devEnv`, come `ARNIA_CONFERME`); trova l'esecuzione nella cronologia e la riapre nel Registro.
- Automazione su cartella con `ARNIA_CARTELLA` (già usata, `services.ts:522`): un file scritto nella cartella fa una sola esecuzione; lo stesso file riscritto uguale no.
- Coda delle approvazioni: un'automazione che vuole scrivere va in coda; con `ARNIA_CONFERME=si` la risposta dalla coda la completa; con `no` il modello riceve il rifiuto.
- Istanza singola: una seconda istanza termina e la prima si mette in primo piano.
- A orario: un aggancio di sviluppo `ARNIA_OROLOGIO` sposta l'orologio del motore, per provare un recupero senza aspettare.
- axe sul pannello nelle due esperienze e nei due temi.

L'icona vera, le notifiche viste a schermo, l'avvio all'accesso e i permessi di macOS non si provano con Playwright: vanno nel copione manuale.

### 9.4 Copione manuale 3.16

Nuove sezioni in `docs/prove-manuali.md`, una per schermata, da eseguire con NVDA, JAWS, Assistente vocale e Grillo su Windows e con VoiceOver su Mac. Per ogni passo: tasti, che cosa si deve sentire, dove deve stare il fuoco.

1. Creare un'automazione a orario da template, solo con la tastiera; leggere il riepilogo; confermare la finestra di sistema.
2. Leggere la tabella delle automazioni con i comandi delle tabelle; attivare e disattivare; eliminare e ritrovare il fuoco.
3. Creare un'automazione su cartella scegliendo la cartella con la finestra di sistema; su Mac, leggere la domanda di macOS per Documenti.
4. Creare un'automazione webhook, copiare l'indirizzo e la chiave.
5. Configurare un account Gmail e uno iCloud con la password per le app e provarli.
6. Chiudere la finestra; raggiungere l'icona (Win+B su Windows, VO+M due volte su Mac) e leggere il menu.
7. Ricevere una notifica di approvazione; aprire la coda dall'icona; rispondere a una finestra di sistema e a un'Approvazione umana con correzione del testo.
8. Cronologia: filtrare, aprire un dettaglio, leggere il Registro, rieseguire.
9. Ferma tutto con i tasti e dal menu dell'icona; riprendere le automazioni.
10. Impostazioni: avvio all'accesso, riavvio del computer, Arnia nell'icona senza finestra.
11. Esci con un'esecuzione in corso; riaprire; ripresa senza ripetizioni.
12. Togli automazioni e avvio all'accesso; disinstallazione su Windows.

### 9.5 Prova di una settimana

Protocollo per il criterio di uscita, su un Mac e un PC Windows usati normalmente, ognuno per sette giorni consecutivi:

- **Automazioni:** una a orario (ogni giorno feriale alle 8:30, più una ogni ora), una su cartella (`~/Arnia/In arrivo` e una sottocartella di Documenti). Modello: Ollama in locale (nessuna spesa), con limite di spesa comunque impostato. Approvazioni attive: almeno una scrittura al giorno passa dalla coda, a cui si risponde con lo screen reader.
- **Carico sulla cartella:** uno script (`tools/prova-settimana/`, senza dipendenze) deposita file a intervalli casuali: piccoli, grandi copiati lentamente, scaricati con nome temporaneo e poi rinominati, duplicati identici, file cambiati; scrive un elenco di ciò che ha fatto.
- **Disturbi programmati:** sospensione ogni notte; un riavvio del computer a metà settimana; una volta il motore terminato a forza dal Monitoraggio attività o da Gestione attività; una volta l'app terminata a forza; una giornata con Ollama spento (errori, poi riserva o notifica); su Windows un cambio dell'ora di sistema di un'ora per simulare il cambio d'ora.
- **Raccolta:** ogni giorno una riga con memoria del motore e del principale, dimensione dell'archivio, numero di esecuzioni.
- **Superata se:** ogni occorrenza dell'orario ha un'esecuzione o un recupero secondo la regola (un confronto automatico tra la regola e la cronologia); ogni file depositato ha esattamente un'esecuzione (confronto con l'elenco dello script); nessun effetto doppio (`effects` senza duplicati, file di uscita confrontati); nessuna approvazione persa dopo il riavvio; memoria stabile (crescita sotto il 20% dopo il primo giorno); cronologia letta per intero con lo screen reader alla fine, con le osservazioni messe in elenco.

## 10. Piano di lavoro

Regole: un pacchetto per sessione e per worktree; ogni pacchetto possiede i suoi file e non tocca quelli degli altri; i file condivisi si preparano nel pacchetto FONDAZIONE con un punto di aggancio vuoto che il pacchetto proprietario riempie. `PIANO.md` e `docs/note-per-interfaccia.md` li aggiorna l'autore all'unione, non i pacchetti. Ogni pacchetto è finito quando `npm run typecheck`, `npm test`, `npm run build`, `npm run lint` e `npm run e2e` passano su Mac e su Windows.

### F. FONDAZIONE (prima di tutto, da sola)

**File:** `src/shared/protocol.ts` (nuovo); `src/shared/engine.ts` (solo `now`, `budgetMs`, `onBudget`, `site` per `askInput`, `review`, `pause`); `src/engine/index.ts`, `runner.ts`, `store.ts`, `migrations.ts` (schema completo della sezione 3), `automations.ts` (solo l'elenco e il distributore vuoto), `triggers/types.ts` (nuovi); `src/main/index.ts`, `services.ts` divisa in `menu.ts`, `files.ts`, `confirm.ts`, `windows.ts`, `notify.ts`; `src/main/engine-host.ts`, `broker.ts`, `handlers/runs.ts` (nuovi); `src/main/gate.ts` (solo begin con codice dato ed eviction); `src/main/handlers/tools.ts` (solo i nuovi `deps` verso il motore); `src/preload/index.ts`; `src/renderer/src/services.ts`, `App.tsx` (solo `doRun` e i suoi `useRef`), `run/session.ts`, `run/events.ts` (nuovo); `src/renderer/src/automations/` con i file vuoti di aggancio (`ScheduleFields.tsx`, `FileFields.tsx`, `WebhookFields.tsx`, `EmailFields.tsx`, `testi/*.ts`) e il registro dei tipi di innesco; `electron.vite.config.ts`; `tests/fixtures/motore-locale.ts`, `tests/protocol.test.ts`, `tests/store.test.ts`, `tests/architecture.test.ts`, `tests/engine-process.test.ts`; le 20 prove dell'interfaccia (una riga ciascuna); `e2e/motore.spec.ts`.

**Passi, nell'ordine:** (1) prova minima: `utilityProcess` con `node:sqlite` nel pacchetto vero su Mac e Windows; (2) protocollo e prove; (3) archivio e migrazioni; (4) motore con `runner.ts` ed esecuzioni a mano; (5) principale: supervisore, instradamento, custode, divisione di `services.ts` con gestori registrati una volta; (6) interfaccia come vista; (7) tutte le prove verdi.

**Fatto quando:** F5, passo per passo, ripresa (anche dopo aver chiuso Arnia), "da questo modulo", Conversazione e casi di prova passano dal motore; l'interfaccia non importa `runProject` e il preload non ha `beginRun`, `endRun`, `runTool`; il motore si riavvia dopo un arresto; gli eventi si salvano in archivio; tutte le prove di oggi verdi su Mac e Windows; la finestra si può chiudere e riaprire senza errori di registrazione dei canali (anche se l'app, senza automazioni, si chiude ancora come oggi).

Questo è il pacchetto più grande e più rischioso: va fatto in una sola sessione alla volta, con unioni frequenti.

### Dopo la FONDAZIONE, in parallelo

| ID | Attività | File posseduti | Dipende da | Fatto quando |
|---|---|---|---|---|
| **R. Affidabilità** | 3.10 (motore), 3.11, 3.12, limiti di spesa | `src/engine/replay.ts`, `journal.ts`, `recovery.ts`, `pending.ts`, `concurrency.ts`, `spend.ts`, il distributore in `automations.ts`; prove `replay`, `recovery`, `engine-process` (casi nuovi) | F | Le prove di 4.1–4.6 passano; arresto in ogni punto senza effetti doppi |
| **S. Sicurezza delle automazioni** | 2.6 punti 3–6 | `src/shared/policy.ts`, `src/main/gate.ts`, `grants.ts`, `confirm.ts` (nuovi tipi), `handlers/automations.ts`; prove `gate`, `handlers`, `policy` | F | Pre-consenso, registro delle automazioni, approvazioni di default, dati non fidati: prove dedicate che falliscono senza la modifica |
| **O. A orario** | 3.4 | `src/shared/schedule.ts`, `src/engine/triggers/schedule.ts`, `src/renderer/src/automations/ScheduleFields.tsx`, `testi/orario.ts`; prove `schedule`, `scheduler` | F | Prove di 5.1 e dei fusi verdi |
| **C. Su cartella** | 3.5 | `src/engine/triggers/file.ts`, `FileFields.tsx`, `testi/cartella.ts`; prova `trigger-file` | F | Nessuna doppia esecuzione nelle prove; scritture proprie ignorate |
| **W. Webhook** | 3.6 | `src/engine/triggers/webhook.ts`, `WebhookFields.tsx`, `testi/webhook.ts`; prova `trigger-webhook` | F | Tutti i controlli di 5.3 provati |
| **E. Email** | 3.7 | `src/engine/triggers/email.ts`, `src/main/credentials.ts`, `EmailFields.tsx`, `testi/email.ts`, `package.json` e `package-lock.json` (solo `imapflow`, `mailparser`); prova `trigger-email` | F | Prove con sorgente finta verdi; prova manuale con Gmail e iCloud; il pacchetto vero si avvia con le due librerie dentro |
| **Y. Sistema** | 3.1 (icona, istanza singola, chiusura), 3.2, 3.14 (consegna), disinstallazione | `src/main/tray.ts`, `login.ts`, `lifecycle.ts`, `notify.ts`, `src/main/index.ts` (dopo F), `build/installer.nsh`, `build/` icone, `electron-builder.yml`; `e2e/sistema.spec.ts` | F | App viva a finestra chiusa con automazioni attive; menu dell'icona; avvio all'accesso su Mac e Windows; notifiche viste da una persona |
| **U. Schermate** | 3.8, 3.9, 3.10 e 3.11 nell'interfaccia, impostazioni | `src/renderer/src/automations/` (tranne i campi degli inneschi), `src/renderer/src/panel/` (pannello), `SettingsDialog.tsx`, `src/shared/commands.ts`, `src/shared/settings.ts`, `src/main/menu.ts` (menu Automazioni), `src/renderer/src/i18n.ts` (solo l'aggancio dei testi); `e2e/automazioni.spec.ts`, axe sul pannello | F; dati veri da R | Pannello completo nelle due esperienze, axe senza violazioni, tutto da tastiera |

Nota sui testi: ogni pacchetto scrive i suoi testi in un file suo sotto `src/renderer/src/automations/testi/`; la FONDAZIONE li aggancia a `i18n.ts`, così nessuno tocca lo stesso file.

### In fila, dopo

| ID | Attività | File | Dipende da | Fatto quando |
|---|---|---|---|---|
| **H. Riserva** | 3.13 | `src/shared/engine.ts` (`ask`), `src/shared/modules.ts` (campi di Modello e Agente: Servizio di riserva, Modello di riserva, "Usa la riserva anche quando il limite di spesa è raggiunto"), testi; prove | F, R | Dopo i tentativi falliti o al limite di spesa si passa alla riserva; evento `fallback` nel Registro; con un limite di spesa la riserva in rete senza prezzo è segnalata tra i Problemi |
| **T. Template di automazione** | 3.15 | `src/shared/templates.ts`, `src/shared/tools.ts`, `src/engine/tools.ts` (strumenti nuovi), `src/shared/modules.ts`; testi | H (stessi file), S, O, C, E | I tre template si creano, partono con approvazione attiva e una prova controlla che non possano fare altro |
| **P. Prove finali** | 3.16 e prova di una settimana | `docs/prove-manuali.md`, `tools/prova-settimana/` | tutti | Copione eseguito con i cinque screen reader; settimana superata su Mac e Windows |

**I tre template (3.15),** tutti con approvazione attiva:

- *Riepilogo giornaliero:* a orario, ogni giorno feriale alle 8:30; un Agente che legge una cartella di note (solo lettura) e scrive `riepilogo-AAAA-MM-GG.md`, passando prima da un'Approvazione umana.
- *Smistamento di una cartella:* su `~/Arnia/In arrivo`; un Modello sceglie la categoria dal nome e dal testo, uno Smista indica la sottocartella, e il file si sposta. Gli strumenti di oggi non sanno spostare file (`src/shared/tools.ts`): serve un passo nuovo (11.3).
- *Risposta a email in bozza:* su nuova email; un Modello scrive la risposta, un'Approvazione umana la fa correggere, poi la bozza si salva. Dove, è la domanda 11.3.

### Ordine realistico

1. **F** da sola. Prima il punto (1): se `node:sqlite` nel `utilityProcess` del pacchetto non va, si decide prima di tutto il resto.
2. Subito dopo, in parallelo: **R**, **S**, **O**, **Y**. Sono le basi del criterio di uscita (orario, ripresa, sicurezza, vita a finestra chiusa).
3. Appena possibile **U**, prima con dati finti e poi con quelli di R; insieme **C**.
4. **W** ed **E**: non servono al criterio di uscita, possono andare in parallelo a U e C o dopo. E aspetta anche la verifica del bundle delle due librerie.
5. **H**, poi **T**.
6. **P**: la settimana di prova si può cominciare appena O, C, R, S, Y e U sono uniti, prima di W, E, H e T; il copione 3.16 alla fine.

Con quattro sessioni parallele al massimo, la sequenza più corta è: F → (R, S, O, Y) → (U, C, W, E) → H → T → P.

## 11. Decisioni dell'autore (10 dicembre 2026)

Le domande aperte di questo documento sono chiuse così. Dove una decisione cambia una sezione precedente, vale la decisione.

1. **Pannello in una finestra a parte.** Seconda finestra "Automazioni" con tre schede (7.1), apribile dall'icona senza l'editor.
2. **Approvazione umana nelle automazioni: anche "Approvato" passa da una finestra di sistema.** Il verdetto si dà dalla coda con la finestra accessibile dell'interfaccia, dove il testo si legge intero e si corregge; ma "Approvato" (anche dopo una correzione) diventa effettivo solo dopo una conferma nativa del processo principale, che mostra l'inizio del testo approvato. Il rifiuto non chiede conferma. Così uno script nell'interfaccia non può approvare da solo.
3. **Bozza email nella casella.** "Salva bozza email" fa IMAP `APPEND` nella cartella Bozze dello stesso account, con il segno `\Draft`, passando dal cancello e con l'approvazione umana accesa di default.
4. **Nessun server IMAP finto come dipendenza.** Le prove automatiche usano una sorgente di posta finta dietro l'interfaccia dell'innesco; IMAP vero si prova a mano con Gmail e iCloud (password per app) nel copione 3.16.
5. **Le esecuzioni a mano interrotte da un arresto non riprendono da sole:** compaiono come "Interrotta" e la persona sceglie "Riprendi", che non ripete effetti. Le automazioni riprendono da sole.
6. **Valori predefiniti confermati:** cronologia 30 giorni con tetto a 500 MB; domande senza risposta per 72 ore, poi l'esecuzione si ferma; 2 esecuzioni automatiche insieme; 100 esecuzioni al giorno per automazione; porta 47321; notifiche solo per errori e approvazioni; avvio all'accesso spento; "continua a lavorare a finestra chiusa" acceso. Tutti modificabili dalle Impostazioni. La disinstallazione su Windows chiede se cancellare anche archivio e impostazioni, con "No" come risposta predefinita.
7. **"Ferma tutto" ferma anche le esecuzioni a mano**: è un arresto d'emergenza.

### Testo originale delle domande

1. **Pannello in una finestra a parte o nella stessa finestra?** Propongo una seconda finestra (7.1): si apre dall'icona senza l'editor e ha un titolo suo. L'alternativa è una vista alternativa nella stessa finestra, con meno codice ma con il cambio tra editor e pannello da gestire con F6 e il fuoco.
2. **Approvazione umana nelle automazioni.** Il verdetto (approvato, corretto, rifiutato) lo dà l'interfaccia, come oggi: serve una finestra vera per correggere il testo. Se dopo l'Approvazione l'azione usa uno strumento con "Consenti sempre" e le approvazioni di default sono spente, uno script nell'interfaccia potrebbe approvare da solo. Va bene così (le approvazioni di default restano accese e rifanno la domanda nativa sull'effetto), oppure per le automazioni anche il verdetto "approvato" va confermato da una finestra di sistema con l'inizio del testo?
3. **Template 3.15, strumenti nuovi.** Lo smistamento richiede di spostare file e la risposta email di salvare una bozza. Propongo due moduli deterministici nuovi, "Sposta file" (dentro la cartella autorizzata, senza sovrascrivere) e "Salva bozza email" (IMAP `APPEND` nella cartella Bozze dello stesso account, con il segno `\Draft`, quindi un cambiamento nella casella), entrambi con effetti esterni e quindi dal cancello. Va bene la bozza nella casella, o meglio un file `.eml` in una cartella?
4. **Server IMAP finto per le prove automatiche.** `imapflow` vuole un server che parli IMAP davvero. Senza dipendenze nuove si prova solo la logica con una sorgente finta e il resto a mano con Gmail e iCloud. Accetti una dipendenza di sviluppo per un server IMAP di prova, da scegliere controllandone lo stato, oppure basta così?
5. **Esecuzioni a mano interrotte da un arresto.** Propongo che non riprendano da sole: compaiono come "Interrotta" e la persona sceglie "Riprendi", che non ripete effetti. Le automazioni invece riprendono da sole. D'accordo?
6. **Valori predefiniti** da confermare: cronologia per 30 giorni con tetto a 500 MB; domande senza risposta per 72 ore, poi l'esecuzione si ferma; 2 esecuzioni automatiche insieme; 100 esecuzioni al giorno per automazione; porta 47321; notifiche solo per errori e approvazioni; avvio all'accesso spento; "continua a lavorare a finestra chiusa" acceso. E: la disinstallazione su Windows deve offrire di cancellare anche archivio e impostazioni, o li lascia sempre (come oggi)?
7. **Ferma tutto ferma anche le esecuzioni a mano?** Propongo di sì, perché è un arresto d'emergenza; in alternativa solo le automazioni, con "Ferma" (Mod+.) per quella a mano.

## 12. Decisioni dell'autore (11 dicembre 2026)

Le scelte fatte dai pacchetti durante il lavoro, elencate nei loro resoconti, sono chiuse così. Due cambiano il comportamento (7 e 11); le altre confermano quello che c'è.

1. **"Esegui ora" passa sopra la pausa e sopra un'automazione spenta.** È una richiesta esplicita della persona. Confermato.
2. **Corpo del webhook al massimo di 256 kB** (oltre: 413). Confermato.
3. **Chiave del webhook rileggibile**, custodita cifrata nel principale; al motore va solo l'impronta. Confermato.
4. **A automazioni in pausa il webhook risponde 404**, non 503: non rivela che lì c'è qualcosa. Confermato.
5. **Il webhook ascolta solo su `127.0.0.1`**, non su `::1`. Confermato.
6. **Cartella: 2 secondi di stabilità**; dopo 10 minuti di cambi una riga nel registro e si continua ad aspettare. Confermato.
7. **Il servizio di riserva ha i suoi campi di prezzo, facoltativi.** Con il prezzo, la sua spesa conta per il limite del progetto e per i limiti del giorno e del mese delle automazioni. Senza prezzo, una riserva in rete si comporta come ogni chiamata senza prezzo: con un limite non parte. La riserva sul computer resta gratuita. **Cambiato.**
8. **Microsoft 365 con un dominio proprio si riconosce solo dal server.** Confermato, con una frase in più nel messaggio "password rifiutata" che spiega il caso.
9. **Il tetto di 256 esecuzioni aperte nel cancello vale anche per quelle a mano.** È solo una rete di sicurezza. Confermato.
10. **Coda delle conferme e pre-consensi solo in memoria**: dopo una chiusura la domanda si rifà. Confermato.
11. **Dopo "Ferma", "Riprendi" usa il giornale degli effetti come dopo un arresto**, se il progetto non è cambiato: le azioni fatte non si rifanno, un'azione rimasta a metà diventa "sconosciuta" e la decide la persona. Dopo un errore, "Riprendi" rifà il modulo come prima, perché serve a ritentare. **Cambiato.**
12. **Le richieste del motore al principale per uno strumento non hanno tempo massimo**; si fermano con Ferma o con l'arresto del motore. Confermato.
13. **La spesa si registra solo per le chiamate riuscite.** Confermato.
14. **Sul Mac, con l'avvio all'accesso, gli `activate` dei primi 3 secondi si ignorano.** Confermato.
15. **Lo stato come voce del menu dell'icona**: si decide dopo il copione manuale. Se il suggerimento dell'icona si sente bene con tutti gli screen reader, non serve.
16. **Lo Smistamento guarda la cartella senza sottocartelle.** Confermato.
17. **Una cartella con più di 20.000 file non si recupera tutta all'avvio**; gli eventi dei file nuovi funzionano lo stesso. Confermato.
