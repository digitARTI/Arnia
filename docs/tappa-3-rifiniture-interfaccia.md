# Tappa 3, rifiniture dell'interfaccia

Le voci di interfaccia rimaste aperte nei resoconti dei pacchetti della tappa 3 (U, E, fondazione, O, R, Y), chiuse sopra `main` a `0a1e904`. Nessuna voce era già risolta: le sette sono state fatte tutte. Ogni voce ha la sua prova scritta prima del codice.

## In breve

| Voce | Fonte | Che cosa cambia |
|---|---|---|
| 1. Impostazioni tra finestre | U, "Limiti onesti" | Un'impostazione cambiata nell'editor arriva subito al pannello Automazioni, e viceversa. |
| 2. Account di posta nelle Impostazioni | E, 5.4 | Una sezione "Account di posta": ogni account dice chi lo usa e si può togliere; se un'automazione lo usa, prima si chiede, dicendo quale. |
| 3. Server MCP durante un'esecuzione | fondazione, "Limiti" | L'elenco dei server nell'editor si aggiorna con ciò che il motore legge durante un'esecuzione. |
| 4. Riepilogo dell'orario | O, "Limiti onesti" | Con "Ogni N ore" e N che non divide 24 il riepilogo dice che l'ora di partenza vale solo il primo giorno, con i primi cinque orari. |
| 5. Pulizia dell'archivio | R, "Limiti onesti" | La Cronologia dice, con una frase calma, quando la pulizia ha tolto esecuzioni perché l'archivio era oltre il tetto di spazio. |
| 6. Ripresa nel Registro dell'editor | R, "Limiti onesti" | L'evento `recovered` e gli eventi con `replayed: true` compaiono nel Registro dell'editor, con le stesse parole del pannello. |
| 7. Documentazione | Y | `docs/installazione.md` dice di usare "Togli automazioni e avvio all'accesso…" prima di disinstallare, sul Mac e su Windows. |

## Le voci

### 1. Impostazioni tra finestre

- **Principale** (`src/main/services.ts`, `settings:set`): dopo il salvataggio manda `settings:changed` con le impostazioni intere a tutte le finestre aperte **tranne quella che le ha cambiate** (lei le ha già applicate; rimandargliele farebbe tornare indietro un valore cambiato due volte di fila).
- **Preload**: `onSettingsChanged(handler)` ascolta `settings:changed`.
- **Ponte** (`src/renderer/src/services.ts`): `Services.onSettingsChanged` è facoltativo; passa solo ciò che `mergeSettings` riconosce, completato con i valori predefiniti. Un messaggio storto non cambia niente.
- **Editor** (`App.tsx`) e **pannello** (`Panel.tsx`) prendono le impostazioni ricevute così come sono: lingua, tema, dimensione del testo, esperienza, scorciatoie. Nell'editor un cambio di lingua rilegge anche i nomi dei servizi predefiniti, come quando la lingua cambia lì.
- **Sezione Automazioni delle Impostazioni** (`AutomationSettings.tsx`): la porta dei webhook si aggiorna se cambia in un'altra finestra, ma **non mentre la persona la sta scrivendo** in questa (il campo con il fuoco non si tocca).
- **Annunci**: un cambiamento arrivato da un'altra finestra non si annuncia. È la persona che l'ha appena fatto, e la finestra che lo riceve non è in primo piano: una regione viva in una finestra di sfondo resterebbe muta, oppure, peggio, parlerebbe sopra l'annuncio della finestra attiva. L'annuncio resta quello della finestra dove la persona ha cambiato l'impostazione.

### 2. Account di posta nelle Impostazioni

`src/renderer/src/automations/MailAccounts.tsx`, sotto la sezione Automazioni della finestra Impostazioni (dove ci sono i servizi delle automazioni: editor e pannello).

- Riusa `MailApi` di `EmailFields.tsx`, a cui si aggiunge `removeMailAccount` facoltativo (il preload lo aveva già: `mail:remove`). `bridgeMail` è ora esportata.
- Un titolo di terzo livello "Account di posta", una frase di aiuto, poi un elenco: "anna@gmail.com (Gmail). Lo usano Posta clienti e Fatture." e un pulsante **Togli** con nome accessibile "Togli anna@gmail.com" (il testo visibile sta all'inizio del nome, come chiede WCAG 2.5.3).
- Chi usa un account: le automazioni "Nuova email" con quell'`accountId` nell'innesco, come `usesAccount` del principale.
- **Account che nessuna automazione usa**: si toglie subito.
- **Account usato**: compare sotto l'elenco una domanda (un `group` con nome "Togliere anna@gmail.com?" e la spiegazione: "Posta clienti e Fatture usano questo account: se lo togli, si fermano con un errore finché non scegli un altro account."). Due pulsanti: **Tieni l'account** e **Togli lo stesso**. Il fuoco va su "Tieni l'account", la scelta che non cambia niente; mentre la domanda è aperta gli altri "Togli" sono disattivati.
- **Fuoco**: "Tieni" lo riporta su "Togli" dello stesso account. Dopo aver tolto un account va al "Togli" dell'account che ora sta al suo posto (o di quello prima); se non ne resta nessuno, al titolo della sezione.
- **Annunci**: "Account anna@gmail.com tolto." oppure "Non sono riuscito a togliere l'account. Riprova tra poco." (il principale ha risposto `false`; l'account resta).
- Senza account: "Nessun account di posta. Lo aggiungi dai campi di un'automazione che parte con una nuova email." Senza i canali: il testo già usato dai campi email ("non disponibili in questa finestra").
- Stile: classi esistenti più `.mail-accounts` (una riga per account, la frase a sinistra e "Togli" a destra, che va a capo con lo zoom) e `.mail-confirm` (bordo pieno, non tratteggiato: il tratteggio in `DESIGN.md` è dell'errore). Nessun colore nuovo.

### 3. Server MCP durante un'esecuzione

- **Principale** (`src/main/handlers/runs.ts`, `mcp.tools`): dopo ogni `mcp:discover` riuscito chiama `deps.serverSeen(projectId, server)`, facoltativo. `services.ts` lo collega mandando `mcp:server` con `{ projectId, server }` a tutte le finestre: vale anche per le esecuzioni delle automazioni, che non hanno una finestra propria.
- **Preload**: `onServerSeen(handler)`. **Ponte**: `Services.onServerSeen`, facoltativo; `serverSeenOf` scarta un messaggio senza progetto, o con un server senza codice, nome o strumenti.
- **Editor**: se il progetto è quello aperto, il server nell'elenco si sostituisce (strumenti e scelte di quel progetto) o si aggiunge. Le Proprietà dell'agente ("Conti, 3 strumenti") si aggiornano da sole. Nessun annuncio: è un dato che si legge quando serve, non una notizia.

### 4. Riepilogo dell'orario

`src/shared/schedule.ts`, `summary`: per "ogni N ore" con `24 % N !== 0` si aggiunge, prima dell'avvertenza sull'ora legale:

- "L'ora di partenza vale solo il primo giorno: poi gli orari scorrono (8:00, 13:00, 18:00, 23:00, 4:00…)."
- "The start time holds only on the first day: after that the times move along (8:00, 13:00, 18:00, 23:00, 4:00…)."

I cinque orari partono dall'ora scelta, con i suoi minuti ("22:30, 5:30, 12:30, 19:30, 2:30…"). Con N che divide 24 (1, 2, 3, 4, 6, 8, 12, 24) la frase non c'è.

### 5. Pulizia dell'archivio

- **Motore** (`src/engine/engine.ts`, `query`): la **prima pagina** di `history.query` porta `prunedOverCap` (l'istante, in millisecondi) se `meta['pruned-over-cap']` è un numero valido. Le pagine seguenti no.
- **Protocollo** (`src/shared/protocol.ts`): la risposta di `history.query` accetta `prunedOverCap` facoltativo, intero positivo. Senza questa riga la risposta del motore sarebbe rifiutata (`strictObject`).
- **Ponte**: `HistoryPage.prunedOverCap`, solo se è un numero.
- **Pannello** (`HistoryTab.tsx`): sopra la tabella, nella zona del contenuto, una frase d'aiuto: "Giovedì 10 dicembre alle 3:15 Arnia ha tolto dalla cronologia le esecuzioni più vecchie, perché occupavano troppo spazio sul disco. Quanto tenerla lo scegli nelle Impostazioni." In inglese: "On Thursday 10 December at 3:15 Arnia removed the oldest runs from the history, because they took too much disk space. You choose how long to keep it in Settings." Non si annuncia: è un'informazione che sta lì, non un cambiamento appena successo. Resta finché il motore scrive una data nuova.

### 6. Ripresa nel Registro dell'editor

- `src/renderer/src/run/events.ts` (`followRun`) gestisce ora l'evento `recovered`: una nota "Ripresa" nel Registro e lo stesso testo annunciato ("Ripresa dopo un arresto: i passi seguenti di {moduli} sono ricostruiti senza ripetere azioni."). Senza moduli tenuti nomina il progetto.
- Un evento con `replayed: true` è **segnato come rigiocato**: i passi (`step`) e gli strumenti (`tool`) hanno la nota "Rigiocato dal registro: nessuna azione è stata rifatta." / "Replayed from the record: no action was done again.". Uno strumento rigiocato non si annuncia di nuovo (né `tool-start` né "file scritto"): non è stato rifatto.
- `panel/replay.ts` non tratta più `recovered` a parte: usa `followRun`, quindi editor e pannello dicono le stesse parole.
- **Da collegare nel motore** (non fatto qui: `replay.ts` e `journal.ts` sono della sessione parallela): il motore oggi **non** mette `replayed: true` sugli eventi del modulo a metà (lo dice R). L'interfaccia è pronta: basta che `emit` aggiunga `replayed: true` agli eventi `step`, `tool-start` e `tool` prodotti mentre una chiamata viene da `replayChat` o un effetto dal diario.

### 7. Documentazione

`docs/installazione.md`, "Disinstallare" sul Mac e su Windows: prima, con Arnia aperta, "Togli automazioni e avvio all'accesso…" dal menu Aiuto o dalle Impostazioni. Sul Mac anche perché un'app nel Cestino non si toglie da sola dagli elementi di login, e come toglierla da Impostazioni di Sistema se Arnia è già nel Cestino.

## Ritocchi fuori da `src/renderer/**` (per chi unisce)

La sessione parallela "rifiniture di motore e sicurezza" possiede questi file. I ritocchi sono piccoli e separati:

| File | Ritocco | Voce |
|---|---|---|
| `src/main/services.ts` | `BrowserWindow` nell'import; `settings:set` riceve `event` e manda `settings:changed` alle altre finestre; `serverSeen` nei `deps` dei gestori delle esecuzioni, che manda `mcp:server` a tutte le finestre. | 1, 3 |
| `src/main/handlers/runs.ts` | Import di `McpServerInfo`; `serverSeen?` in `RunHandlerDeps`; una riga in `mcp.tools` dopo ogni discover riuscito. | 3 |
| `src/engine/engine.ts` | `query` restituisce `prunedOverCap` sulla prima pagina. | 5 |
| `src/shared/protocol.ts` | `prunedOverCap` facoltativo nella risposta di `history.query`. | 5 |

`src/preload/index.ts` aggiunge `onSettingsChanged` e `onServerSeen`.

## Per la sessione parallela: testi pronti

### Rischio di ciclo di un'automazione su cartella (`automations.list`)

Da mostrare tra i **Problemi del pannello** e, in breve, nella colonna Stato della **scheda Automazioni**. Chiavi proposte in `src/renderer/src/automations/testi/cartella.ts`:

| Chiave | Italiano | English |
|---|---|---|
| `auto.file.loop.problem` | {name} può ripartire da sola: scrive nella cartella che osserva, quindi ogni file che crea può farla partire di nuovo. Scegli un'altra cartella per i risultati, oppure osserva solo alcuni tipi di file. | {name} may keep starting itself: it writes into the folder it watches, so every file it creates can start it again. Choose another folder for the results, or watch only some file types. |
| `auto.file.loop.state` | Può ripartire da sola: scrive nella cartella che osserva. | May start itself again: it writes into the folder it watches. |
| `auto.file.loop.form` | Questa automazione scrive nella cartella che osserva: ogni file che crea può farla ripartire. | This automation writes into the folder it watches: every file it creates can start it again. |

Il rischio si dice in parole, mai solo con un colore; nella tabella la riga resta nello stato che ha ("attiva"), con la frase breve accanto.

### Sospensione e risveglio

Se le righe arrivano in Cronologia o nel Registro del pannello:

| Chiave | Italiano | English |
|---|---|---|
| `auto.history.sleep` | Il computer è andato in stop {when}. | The computer went to sleep {when}. |
| `auto.history.wake` | Il computer si è risvegliato {when}: Arnia recupera le esecuzioni perse, se l'automazione lo chiede. | The computer woke up {when}: Arnia catches up on missed runs, if the automation asks for it. |

`{when}` è `when(ctx, istante)` di `panel/context.ts` ("lunedì 14 dicembre alle 8:30").

## Accessibilità

- Annunci con l'annunciatore che c'era: Impostazioni (account tolto, errore), Registro (ripresa). Nessun annuncio per ciò che arriva da un'altra finestra o dal motore senza che la persona l'abbia chiesto, per i motivi scritti sopra.
- Fuoco: nella sezione Account di posta sempre su un controllo che esiste ancora; il campo della porta dei webhook non si cambia sotto il fuoco.
- axe senza violazioni nelle prove automatiche: la Cronologia con la frase della pulizia nelle due esperienze; la sezione Account di posta una volta (non ha nulla che cambi tra le esperienze).

## Verifiche fatte (Mac, Node 24.21.0)

- `npm run typecheck`: nessun errore.
- `npm test`: 1185 prove passate (erano 1155 a `0a1e904`; 30 nuove in `tests/impostazioni-finestre.test.tsx`, `tests/mail-accounts.test.tsx`, `tests/cronologia-pulizia.test.tsx`, `tests/registro-ripresa.test.ts`, più casi in `schedule`, `runs`, `automations-r`, `protocol`, `preload-automations`, `mcp-ui`).
- `npm run build`: riuscita.
- `npm run lint`: 158 errori e 1 avviso, come prima. Nel worktree mancava `tools/lint/node_modules`: collegamento temporaneo a quello del checkout principale, poi tolto.
- `npm run e2e`: 35 passate, 1 saltata (`e2e/pacchetto.spec.ts`, il pacchetto costruito: si salta quando non c'è, come prima). Nuova: `e2e/pannello-vero.spec.ts`, "un'impostazione cambiata nel pannello arriva subito alla finestra del progetto, e viceversa", con il principale vero e due finestre.
- **Schermate** della sezione "Account di posta" nelle Impostazioni, con l'app vera in sviluppo e un account salvato: esperienza visiva ed essenziale, in chiaro e in scuro. La riga va a capo bene, "Togli" resta allineato a destra, nessun colore nuovo. La domanda di conferma e la frase della Cronologia sono provate con axe nelle prove automatiche, ma non guardate in una schermata.

## Limiti onesti

- **`replayed: true` non lo manda ancora il motore** (voce 6, vedi sopra): oggi nel Registro si vede la ripresa, non quali passi sono rigiocati.
- **Windows non è provato.** Il disegno delle due sezioni nuove è stato guardato solo sul Mac.
- **Un account tolto mentre un modulo di automazione è aperto** in un'altra finestra: i campi email di quel modulo mostrano ancora l'account fino alla prossima apertura.
- **La frase della pulizia** resta finché il motore non scrive una data nuova: non c'è un "ho capito" per toglierla (non serve un'impostazione in più per una frase calma).

## Passi da aggiungere al copione manuale

Con NVDA su Windows e VoiceOver sul Mac, nelle due esperienze.

1. **Impostazioni tra finestre.** Aprire il pannello Automazioni (Cmd/Ctrl+Maiusc+U). Nel pannello, Impostazioni, cambiare il tema in Scuro: la finestra del progetto diventa scura subito, senza annunci. Nella finestra del progetto, Impostazioni, cambiare la lingua in English: il titolo del pannello diventa "Automations". Nel pannello scrivere una porta dei webhook senza uscire dal campo, poi cambiarla nella finestra del progetto: il campo del pannello non cambia sotto le dita; chiudere e riaprire le Impostazioni del pannello: c'è la porta nuova.
2. **Account di posta.** Con un account usato da un'automazione: Impostazioni, sezione "Account di posta". Si sente "anna@gmail.com (Gmail). Lo usa Posta clienti." e "Togli anna@gmail.com, pulsante". Premere Togli: il fuoco va su "Tieni l'account" e lo screen reader legge la domanda con il nome dell'automazione. "Tieni l’account" riporta il fuoco su Togli. Poi "Togli lo stesso": si sente "Account anna@gmail.com tolto." e il fuoco va al titolo (o all'account seguente). Nel pannello l'automazione va in errore al giro dopo (`email-no-account`).
3. **Server MCP durante un'esecuzione.** In un progetto con un Agente che usa un server MCP mai provato, aprire le Proprietà dell'agente: "Conti, 0 strumenti". Eseguire: alla fine le Proprietà dicono il numero vero di strumenti, senza aprire la finestra dei server.
4. **Riepilogo dell'orario.** Nuova automazione, A orario, "Ogni N ore" con 5 e "a partire dalle 8:00": il riepilogo dice "L'ora di partenza vale solo il primo giorno: poi gli orari scorrono (8:00, 13:00, …)". Con 6 la frase non c'è.
5. **Pulizia oltre il tetto.** (Solo in sviluppo: impostare `pruned-over-cap` nella tabella `meta` dell'archivio, oppure riempire l'archivio oltre 500 MB e spostare l'orologio al giorno dopo.) Pannello, Cronologia: sopra la tabella c'è la frase con la data; il resto della scheda è uguale.
6. **Ripresa nel Registro.** Come il passo della ripresa del copione R (arresto del motore durante un'automazione): nel dettaglio della Cronologia c'è la nota "Ripresa dopo un arresto…". Quando il motore segnerà `replayed`, i passi rigiocati hanno la nota "Rigiocato dal registro" e lo strumento rigiocato non dice di nuovo "file scritto".
7. **Disinstallazione.** Seguire `docs/installazione.md`, "Disinstallare", sul Mac: dopo "Togli automazioni e avvio all'accesso…", in Impostazioni di Sistema > Generali > Elementi login Arnia non c'è più.

## Seconda parte: i dati nuovi del motore

Dopo l'unione con le rifiniture del motore (`main` a `7f9129c`, `docs/tappa-3-rifiniture-motore.md`), l'interfaccia mostra tre dati che il motore manda già. Prove: `tests/collegamenti-interfaccia.test.tsx`.

### Rischio di ciclo (`cycleRisk` in `automations.list`)

- **Ponte** (`automations/bridge.ts`): `cycleRisk` resta solo come elenco di cartelle scritte come testo; altrimenti non c'è. `AutomationItem.cycleRisk?: string[]`.
- **Scheda Automazioni, sezione "Da controllare"**: tra la barra e la tabella, una `section` con titolo di secondo livello e un elenco, una voce per automazione: "Smista fatture scrive o sposta file nella cartella che osserva (/Utenti/anna/Fatture e /Utenti/anna/Fatture/Smistate): ogni file nuovo può farla ripartire. Arnia ignora i file che scrive lei e si ferma dopo 100 esecuzioni al giorno. Se vuoi evitarlo, scegli un'altra cartella per i risultati." Le cartelle si leggono per intero; il numero è il limite di esecuzioni al giorno di quell'automazione. La sezione è il posto dei "Problemi" del pannello: il pannello non aveva una zona Problemi, e un avviso che non è un errore sta meglio fuori dalla tabella, dove si trova con i titoli. Senza rischi la sezione non c'è.
- **Colonna Stato**: dopo lo stato, la frase breve "Può ripartire da sola: scrive nella cartella che osserva." La riga resta "Attiva": non è un errore, e niente lo dice con il solo colore.
- **Finestra dell'attivazione**: la fa il principale da sé (`texts.automationCycle`), come dice il resoconto del motore. L'interfaccia non aggiunge niente.
- Inglese: "To check"; "… writes or moves files in the folder it watches (…): every new file can start it again. Arnia ignores the files it writes itself and stops after 100 runs a day. To avoid it, choose another folder for the results."; "May start itself again: it writes into the folder it watches."

### Righe di sistema nella Cronologia (`history:system`)

- **Preload**: `systemEvents(filter)` → `history:system`. **Ponte**: `systemEvents({ from?, to?, limit? })` dà le righe valide (istante numerico, uno dei cinque eventi, `detail` testo o null); se il motore non risponde, nessuna riga.
- **Cronologia**: le righe stanno **tra le esecuzioni**, in ordine di tempo, nella stessa tabella: l'ora nell'intestazione di riga e, in una cella larga quanto il resto, "Computer in sospensione", "Computer di nuovo attivo", "Fuso orario cambiato in Asia/Tokyo", "Arnia avviata", "Arnia chiusa" (in inglese "Computer went to sleep", "Computer awake again", "Time zone changed to …", "Arnia started", "Arnia closed"). Si leggono con i comandi delle tabelle come le esecuzioni, ma non hanno pulsanti: non si aprono e non si rifanno. Le frecce su e giù tra i pulsanti "Dettagli" le saltano.
- Si chiedono con il periodo scelto (fino a 500) e solo **senza filtri** per automazione, esito o testo: un filtro le nasconde. Se ci sono altre pagine, quelle più vecchie dell'ultima esecuzione mostrata aspettano "Mostra altre"; all'ultima pagina ci sono tutte. Il numero annunciato resta quello delle esecuzioni.
- Stile: corsivo e inchiostro attenuato (`--ink-muted`), così a colpo d'occhio non sembrano esecuzioni; il testo dice comunque che cosa sono.

### Testo di un file tagliato (`trimmed`)

- `run/events.ts` (`followRun`): una riga del Registro con il nome del modulo che riceve il testo e la nota "Il testo del file era lungo 84.210 caratteri: al modello ne sono arrivati 30.000." / "The file text was 84,210 characters long: 30,000 of them reached the model." Numeri con i separatori della lingua. Nessun annuncio: è un fatto da leggere nel Registro, non una notizia.
- Il pannello usa `followRun`, quindi il dettaglio della Cronologia dice le stesse parole.

### Trovato strada facendo: la colonna Innesco

Con il motore vero, la colonna Innesco della Cronologia diceva "innesco" per ogni esecuzione di automazione: `historyTriggerText` cercava `kind` in `trigger_json`, ma il motore salva solo i campi (`{ fields, untrusted, due? }`). Ora il tipo viene dall'automazione (`triggerKind`, se c'è ancora) oppure dai campi che ogni innesco scrive (`due` per l'orario, `percorso` per la cartella, `corpo` per il webhook, `oggetto` o `da` per l'email). Per l'email il mittente si legge da `rispondi_a`, l'indirizzo semplice: `mittente` arriva chiuso nell'involucro dei dati non fidati. Prova in `tests/automation-words.test.ts`.

### Ritocchi fuori da `src/renderer/**`

Solo `src/preload/index.ts` (`systemEvents`). Nessun ritocco a principale, motore o protocollo.

### Verifiche (Mac, Node 24.21.0)

- `npm run typecheck`: nessun errore.
- `npm test`: 1247 prove passate (11 nuove in questa parte: 10 in `tests/collegamenti-interfaccia.test.tsx`, 1 in `tests/automation-words.test.ts`).
- `npm run build`: riuscita.
- `npm run lint`: 158 errori e 1 avviso, come la base (collegamento temporaneo a `tools/lint/node_modules` del checkout principale, poi tolto).
- `npm run e2e`: due giri sul codice finale, ognuno 35 passate e 1 saltata (`pacchetto.spec.ts`, senza pacchetto costruito). Altri due giri verdi prima della correzione della colonna Innesco.
- axe senza violazioni nelle prove automatiche: scheda Automazioni con "Da controllare", Cronologia con le righe di sistema in visiva ed essenziale.
- **Schermate** con l'app vera in sviluppo e il motore vero: un'automazione su cartella con un modulo Salva file nella stessa cartella, e un file nuovo che la fa partire. Scheda Automazioni con "Da controllare" e Cronologia con "Arnia avviata" tra le esecuzioni, nelle due esperienze, in chiaro e in scuro. La colonna Innesco dice "file documento.txt".

### Passi da aggiungere al copione manuale

8. **Rischio di ciclo.** Un'automazione su cartella con un progetto che salva file nella stessa cartella (modulo Salva file). Pannello, scheda Automazioni: prima della tabella c'è il titolo "Da controllare" (tasto H dello screen reader) con la frase che nomina l'automazione e la cartella per intero. Nella riga, la colonna Stato dice "Attiva. Può ripartire da sola: scrive nella cartella che osserva." Cambiare la cartella dei risultati: la sezione sparisce al prossimo aggiornamento del pannello.
9. **Righe di sistema.** Con un'automazione a orario attiva, sospendere il computer qualche minuto e risvegliarlo. Pannello, Cronologia, periodo "Oggi": tra le esecuzioni ci sono "Computer in sospensione" e "Computer di nuovo attivo" con l'ora; la riga non ha pulsanti. Scegliere un'automazione nel filtro: le righe di sistema spariscono. Su Windows provare anche il cambio di fuso (Impostazioni > Data e ora): "Fuso orario cambiato in …".
10. **Testo tagliato.** Mettere nella cartella osservata un file di testo di oltre 30.000 caratteri. Nel dettaglio dell'esecuzione, nella Cronologia, c'è la riga "Il testo del file era lungo … caratteri: al modello ne sono arrivati 30.000."
