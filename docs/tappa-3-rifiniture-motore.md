# Tappa 3: le rifiniture del motore e del principale

Che cosa chiude le voci di codice rimaste aperte nei resoconti dei pacchetti della tappa 3 (C, F, O, HT, W, P e i due giri di collegamenti), nel motore e nel processo principale. Ramo `claude/clever-euclid-0897c4`, da `main` 0a1e904.

## Per l'interfaccia (sessione "rifiniture dell'interfaccia")

Due voci portano dati nuovi che l'interfaccia deve mostrare. Il protocollo è già in `src/shared/protocol.ts`; il principale e il motore li mandano.

### Rischio di ciclo (voce 2)

- **Dove arriva.** Ogni automazione su cartella in `automations:list` ha `cycleRisk: string[]`: le cartelle in cui il progetto scrive o sposta file (Agente con "Scrive file", Salva file, Sposta file, anche nei progetti inclusi) e che si sovrappongono alla cartella osservata, perché ci stanno dentro oppure la contengono. Vuoto: nessun rischio. Manca per gli altri inneschi.
- **Che cosa mostrare.** Tra i Problemi dell'automazione, una riga per l'insieme, per esempio: "Questa automazione scrive o sposta file nella cartella che osserva (…): ogni file nuovo può farla ripartire. Arnia ignora i file che scrive lei, e si ferma dopo il numero massimo di esecuzioni al giorno." Le cartelle si leggono per intero. Non è un errore: l'automazione resta accesa.
- **La finestra di sistema** dell'attivazione lo dice già da sé (principale), con la stessa informazione: l'interfaccia non deve fare altro lì.

### Sospensioni e risvegli (voce 15)

- **Dove arriva.** Nuovo canale del principale **`history:system`**, con `{ from?: number, to?: number, limit?: number }` (ms; `limit` da 1 a 500, predefinito 100). Risponde `{ ok: true, items: { at, event, detail }[] }`, dal più recente, oppure `{ ok: false, code: 'invalid' | 'engine-stopped' | 'timeout' }`. Nel preload va aggiunto, per esempio, `systemEvents(filter)`.
- **Gli eventi.** `suspend` (il computer va in sospensione), `resume` (si risveglia), `timezone` (`detail`: il fuso nuovo, per esempio `Asia/Tokyo`), `start` (il motore è partito: Arnia aperta, o motore riavviato), `stop` (`detail`: il motivo, per esempio `quit`). Lo sblocco dello schermo non lascia righe.
- **Che cosa mostrare.** Nella Cronologia, tra le esecuzioni dello stesso periodo, righe di sistema in parole: "Computer in sospensione", "Computer di nuovo attivo", "Fuso orario cambiato in Asia/Tokyo", "Arnia avviata", "Arnia chiusa". Spiegano un orario saltato o un recupero. Le righe non sono esecuzioni: non si aprono e non hanno "Esegui di nuovo". Un filtro per automazione le nasconde.

### Testo di un file tagliato (voce 8)

- **Dove arriva.** Un evento nuovo dell'esecuzione, `{ type: 'trimmed', moduleId, field, kept, total }` (`src/shared/engine.ts`), nel Registro e nella cronologia come gli altri eventi. Oggi `field` è sempre `testo`, e `moduleId` è l'Ingresso che lo riceve.
- **Che cosa mostrare.** Una riga del Registro, per esempio: "Il testo del file era lungo 84.210 caratteri: al modello ne sono arrivati 30.000." Il modello stesso legge in fondo al testo una nota: "[Testo tagliato: altri N caratteri non mostrati.]".

## Che cosa è cambiato, voce per voce

Commit sul ramo, dal più vecchio. Nessun push.

| Commit | Voci |
| --- | --- |
| `1eb993a` | Protocollo per le voci 2, 4 e 15: `cycleRisk`, `system { event, zone }` (anche `unlock`), `system.events` |
| `3d807d1` | 1 |
| `82b207d` | 2 |
| `ee0354b` | 3 |
| `92a332b` | 5 e 6 (archivio alla versione 2) |
| `8f08e2a` | 7 |
| `e54ac16` | 8 |
| `d3c8c7d` | 9 |
| `50754d6` | 4 e 15 |
| `2c556cf` | 10 |
| `bc83b64` | 11 |
| `bdb9c26` | 12 |
| `b8df107` | 13 (e l'argomento della voce 17) |
| `b1a61fb` | 17 |
| `b3e7341` | 14 |
| `c4c9548` | 16 |
| `36c51cc` | Il rischio di ciclo senza `node:path` in `src/shared` (regola del lint) |

Nessuna voce era già chiusa su `main`.

### Sicurezza

1. **La password IMAP va solo a chi serve.** Il registro delle automazioni del principale (`autorizzazioni.json`) ora ricorda se un'automazione è accesa (`enabled`). `secret.get { kind: 'imap' }` dà la password solo se l'account è usato da un'automazione accesa, se è in corso la prova del collegamento, oppure se la richiesta porta il `runId` di un'esecuzione registrata nel cancello la cui automazione usa quell'account. Quest'ultimo caso è "Esegui ora" su un'automazione spenta: la bozza chiede la password con il codice della sua esecuzione. Spegnere un'automazione (pannello, Impostazioni, "Togli automazioni…") lo scrive nel registro **prima** di dirlo al motore. **Migrazione:** un registro vecchio non ha il campo, e vale "accesa", come prima. Prove: `tests/collegamenti-principale.test.ts` (due prove che fallivano senza la correzione) e `tests/strumenti-motore.test.ts`.
2. **Rischio di ciclo.** Il calcolo sta in `src/shared/cycle.ts`, lo stesso per il principale e il motore. Vale nei due sensi: una cartella di scrittura dentro quella osservata (solo se l'innesco guarda anche nelle sottocartelle, o se è la stessa) e una che la contiene. La finestra di sistema dell'attivazione elenca le cartelle (`texts.automationCycle`, italiano e inglese). `automations.list` dà `cycleRisk` per ogni automazione su cartella. Prove: `tests/rifiniture-conferme.test.ts` (il testo della finestra), `tests/collegamenti-principale.test.ts` e `tests/collegamenti-2.test.ts`.
3. **Conferma in coda per un'esecuzione a mano.** Senza finestra di Arnia aperta, una conferma di un'esecuzione a mano (non di un'automazione) dà una notifica di approvazione con il nome del progetto, una sola volta per voce. Prove: `tests/runs-notify.test.ts`.

### Affidabilità

4. **Cambio di fuso a motore acceso.** Il principale legge il fuso del sistema ogni minuto, e anche al risveglio e allo sblocco dello schermo (`src/main/timezone.ts`, `watchZone`). Se è cambiato manda `system { event: 'timezone', zone }`. Il modo provato per rileggere il fuso del sistema nel principale: si assegna e poi si cancella `process.env.TZ`, e Node rilegge quello del sistema. L'ho provato con Node 24 e con l'Electron del progetto (`ELECTRON_RUN_AS_NODE`): da `TZ=Asia/Tokyo` si torna a `Europe/Rome`. Se Arnia è partita con `TZ` già dato, non lo si tocca. Il motore controlla il nome del fuso, lo applica al processo (`process.env.TZ`), ricalcola gli orari, lo annota nel Registro e in `system_events`. Prove: `tests/timezone.test.ts` (in un processo nuovo) e `tests/rifiniture-motore.test.ts`. **Cambiamento:** al risveglio il principale manda `resume`; allo sblocco dello schermo manda `unlock`, che ricontrolla gli orari ma non lascia righe.
5. **`seen` non registra più.** Controlla soltanto. La chiave si registra con `fire`, nella stessa transazione dell'inserimento dell'esecuzione (`insertAutomationRun` con `seenKey`); un `fire` scartato (in pausa, valvola) la registra a parte. Un arresto fra `seen` e `fire` non perde più il file: alla ripresa riparte, con `recuperata: sì`.
6. **Stato della cartella a righe.** Le impronte dei file stanno nella tabella `trigger_entries` (archivio v2), e a ogni cambiamento si scrivono solo le righe cambiate, non tutto l'elenco. Lo stato vecchio (v1, con `files`) si converte una volta, alla prima lettura. Con 200 file, un file nuovo scrive una riga (`tests/trigger-file.test.ts`).
7. **File nascosti o di sistema di Windows.** Su Windows ogni file nuovo passa da `attrib` (di sistema, senza dipendenze, al massimo 10 secondi). Se ha gli attributi H o S, oppure se ne ha uno una delle cartelle che lo contengono, si ricorda nell'elenco di base ma non fa partire niente. Sul Mac e su Linux non cambia nulla. La lettura del risultato di `attrib` è provata sul Mac con testi d'esempio.
8. **Testo di un file oltre 30.000 caratteri.** Si taglia prima del modello (`MAX_FILE_TEXT`), con una nota in fondo per il modello e l'evento `trimmed` nel Registro. Vale solo per il campo `testo` dell'innesco su cartella: email e webhook hanno già i loro tetti.
9. **Memoria delle Conversazioni nell'archivio.** Tabella `conversation_memory` (archivio v2): dopo un riavvio del motore, il turno seguente riceve i messaggi di prima. Le righe più vecchie di 30 giorni si tolgono con la manutenzione.
10. **`save_draft` dopo un arresto.** Il diario registra con l'intento il Message-ID della bozza (`verify: { kind: 'draft', id }`), nuovo a ogni intento, anche dopo "Rifalla". Lo strumento usa quel Message-ID. Alla ripresa, prima di chiedere alla persona, il motore apre la cartella Bozze in sola lettura (EXAMINE) e cerca il Message-ID (`SEARCH HEADER`, `findDraft`). Se la trova, l'azione è fatta: niente domanda, niente seconda bozza. Se non la trova, o non può saperlo (rete, password, server senza ricerca), resta la domanda di prima. **Scelta:** "non trovata" non vuol dire "rifalla da sola": alcuni server indicizzano tardi, e una bozza in più è peggio di una domanda. Prove: `tests/bozza-dopo-arresto.test.ts` e `tests/strumenti-motore.test.ts`.
11. **Server dei webhook come dipendenza.** Tolti `configureWebhook`, `webhookHub()` e la fabbrica del registro, con le variabili di modulo. Il motore crea il server all'apertura dell'archivio (`Engine.webhookHub()` per le prove) e lo passa ad `Automations` (`deps.webhook`), come la sorgente della posta. Prova nuova: due motori nello stesso processo hanno due server diversi.
12. **`mcp.discover` tolto dal protocollo verso il motore.** Ora è un messaggio non valido (`bad-message`). Il `default` dello switch del motore è `never`, così il compilatore controlla che ogni richiesta abbia il suo caso.
13. **`e2e/automazioni.spec.ts` deterministica.** Con `ARNIA_OROLOGIO=manuale`, solo in sviluppo (`devEnv`), il principale avvia il motore con `--arnia-orologio-manuale`. Il motore usa allora `OffsetClock` (`src/engine/dev-clock.ts`): l'ora vera più uno scarto, che il messaggio `dev.clock { to }` porta avanti, facendo scattare in ordine le attese scadute. Le altre attese scorrono come sempre. Nell'app installata `devEnv` non vale, l'argomento non c'è e `dev.clock` si ignora. La prova mette l'orario fra un'ora, controlla che non parta niente e porta il motore fino a lì. Durava 8 secondi di attesa vera; ora dura circa 1 secondo, e non dipende più dalla velocità della macchina.

### Ganci per la prova di una settimana

14. **`ARNIA_PROVA_SETTIMANA=<cartella della prova>`**, solo in sviluppo (`src/main/prova-settimana.ts`). Dopo l'avvio del motore legge `stato.json` e i due progetti, e attiva le automazioni che mancano passando dal gestore del pannello (`automation:activate`), con la finestra di sistema vera o con `ARNIA_CONFERME`. Sono "ogni ora" dall'ora piena dopo adesso, con recupero, e "cartella, anche nelle sottocartelle, nuovo o cambiato". La cartella osservata si autorizza per il progetto (`grants.addFolder`). Ai riavvii non rifà niente. Il README dello strumento lo dice.
15. **Una riga a ogni sospensione e risveglio**, e anche all'avvio, alla chiusura e al cambio di fuso, nella tabella `system_events` (archivio v2), letta da `system.events` e dal canale `history:system`. Lo strumento della prova di una settimana **non la legge ancora**: continua a dedurre le sospensioni dai propri battiti. È il passo che resta per distinguere sempre, su Windows, una sospensione da un orologio spostato.
16. **`due` e impronta della regola in `runs.trigger_json`** per l'orario: `due` è l'istante previsto, e `rule` è lo SHA-256 della regola com'è scritta in `automations.trigger_json`. Lo strumento usa `due` come istante previsto, e un'esecuzione partita con un'altra regola non la giudica "fuori regola" (riga a parte nel rapporto).
17. **Il motore si riconosce dalla riga di comando.** Gli `args` di `utilityProcess.fork` non compaiono nella riga di comando: Electron li passa per un altro canale, e l'ho verificato con `ps`. Compaiono invece gli argomenti dell'eseguibile: il principale passa `execArgv: ['--title=arnia-motore']`, un'opzione valida di Node. Verificato con `ps` sul Mac: `… Electron Helper --type=utility … --title=arnia-motore`. `tools/prova-settimana/memoria.ts` cerca il motore da lì, e per le versioni di prima resta il tipo `node.mojom.NodeService`.

## L'archivio alla versione 2

Tre tabelle nuove (`trigger_entries`, `system_events`, `conversation_memory`), nessuna colonna cambiata. Prima di migrare `openStore` fa la copia `archivio-prima-v2.db`. Un archivio v2 aperto da una versione vecchia di Arnia resta "più recente": le esecuzioni a mano funzionano, ma non restano salvate. È lo stesso comportamento di prima.

## Verifiche sul Mac

Node 24.21.0:

- `npm run typecheck`: pulito;
- `npm test`: 96 file, 1205 prove verdi (erano 1155);
- `npm run build`: riuscito;
- `npm run lint`: 158 errori e 1 avviso, come su `main` (l'avviso è in `Telaino.tsx`). Per il lint ho usato temporaneamente `tools/lint/node_modules` del checkout principale, poi l'ho tolto;
- `npm run e2e`: tre giri di fila sul codice finale (dopo `36c51cc`), ognuno 34 verdi e 1 saltata (`pacchetto.spec.ts`, senza `ARNIA_PACCHETTO`), circa 1,5 minuti a giro. Prima, altri tre giri verdi sulla build precedente.

## Da provare su Windows

- **Voce 7.** In una cartella osservata, un file con `attrib +h` e uno con `attrib +s` non fanno partire l'automazione; un file normale sì. Un file in una sottocartella nascosta neanche. Guardare che i tempi di stabilità restino gli stessi.
- **Voce 4.** Con Arnia aperta e un'automazione a orario attiva, cambiare il fuso in Impostazioni > Data e ora. Entro un minuto, o subito dopo uno sblocco, l'orario mostrato si sposta, e nel Registro compare "Fuso orario cambiato da … a …". Controllare che `process.env.TZ` assegnato e poi cancellato riletta davvero il fuso di Windows: è il punto non provato.
- **Voce 15.** Sospendere e risvegliare il computer: le righe `suspend` e `resume` nell'archivio (`history:system`, oppure `SELECT * FROM system_events`).
- **Voce 17.** In Gestione attività, scheda Dettagli, colonna "Riga di comando": il processo del motore deve avere `--title=arnia-motore`. Poi `node tools/prova-settimana/prova.ts` con la misura della memoria deve trovare il motore.
- **Voce 10.** Con una casella vera (per esempio Gmail): fermare Arnia a forza durante "Salva bozza email" di un'automazione su nuova email. Al riavvio la bozza salvata non si ripete e non c'è la domanda; se la bozza non è arrivata, c'è la domanda.
- **Voce 1.** Spegnere un'automazione su nuova email: il motore non riceve più la password, quindi nessun accesso IMAP nel Registro. "Esegui ora" su di lei funziona lo stesso, e così la bozza.
- **Voce 14.** `ARNIA_PROVA_SETTIMANA` con `npm run dev` su Windows: le due finestre di sistema, poi le due automazioni attive.

## Unione con le rifiniture dell'interfaccia

Il ramo `claude/adoring-hofstadter-7f38d5` tocca anche `services.ts`, `handlers/runs.ts`, `engine.ts` e `protocol.ts`. Una prova di unione senza commit (`git merge-tree`) dà un solo conflitto, in `src/shared/protocol.ts`, nelle risposte: vanno tenuti `cycleRisk` in `automations.list` e `system.events` di questo ramo, più `prunedOverCap` in `history.query` dell'altro. Il resto si unisce da sé.

## Seguiti

- ~~Lo strumento della prova di una settimana può leggere `system_events`~~: fatto nel secondo giro, sotto.
- L'interfaccia: `cycleRisk`, il canale `history:system` e l'evento `trimmed` (sezione "Per l'interfaccia", sopra).
- ~~Il motore non mette ancora `replayed: true` sugli eventi rigiocati~~: fatto nel secondo giro, sotto.

## Secondo giro, dopo l'unione in `main`

Ramo `claude/rifiniture-motore-2`, da `main` 7f9129c: i due rami delle rifiniture sono già uniti lì. Due commit, senza push.

### `replayed: true` sui passi rigiocati (`a231675`)

- **Che cosa legge l'interfaccia.** `src/renderer/src/run/events.ts` guarda `replayed === true` sugli eventi `step`, e aggiunge al passo la nota "Rigiocato dal registro: nessuna azione è stata rifatta.". Il motore mette il campo solo lì. Lo schema `runEvent` del protocollo è aperto (`looseObject`), quindi non è cambiato niente nel protocollo.
- **Quando.** Il replay delle chiamate ai modelli (`replay.ts`) e il diario degli effetti (`journal.ts`) dicono, con `onSource`, quando un esito viene dal registro e quando un'azione con effetti esterni si fa davvero. Il motore tiene il conto per modulo del progetto (`moduleOfSite`: «ciclo[2]/agente#3» diventa «ciclo»). Il passo esce con `replayed: true` se almeno un esito viene dal registro e nessuna azione con effetti è stata rifatta. Contano come non rifatte anche "Considerala fatta" e la bozza trovata nella cartella Bozze (voce 10). **Scelta:** una chiamata nuova al modello non toglie il segno, perché non è un'azione, e il testo dell'interfaccia parla di azioni. Il passo di un modulo interno (`via`) non chiude il conto del modulo esterno che lo contiene.
- **Dove resta.** L'evento si salva nell'archivio con il segno, quindi lo vede anche la Cronologia (`history.run`).
- **Prove.** In `tests/recovery.test.ts`: dopo un esito registrato, il passo dell'Agente è `replayed: true` e la scrittura non si rifà; con "Considerala fatta" sì; con "Rifalla", e con un arresto prima dell'intento, no. In `tests/rifiniture-motore.test.ts`: la prova di `moduleOfSite`.

### La prova di una settimana legge le righe di sistema (`8347839`)

- `leggiArchivio` legge `system_events` dal periodo della prova. Con un archivio della versione 1 la tabella non c'è, e restituisce un elenco vuoto.
- Nella sezione "Sospensioni e risvegli", il rapporto aggiunge le righe del motore: sospensioni accoppiate al loro risveglio (o "senza risveglio registrato", se in mezzo c'è un avvio o una chiusura), avvii, chiusure con il motivo, cambi di fuso. Una sospensione che lo strumento vede dai battiti e che il motore conferma è segnata "Confermata dal motore". Una che resta dubbia, su Windows "oppure orologio spostato avanti", lo dice. Il verdetto non cambia.
- Prove in `tests/prova-settimana.test.ts`: l'accoppiamento, il testo del rapporto, la lettura dall'archivio d'esempio (con una riga fuori dal periodo) e l'archivio v1.

### Verifiche (Node 24.21.0)

- `npm run typecheck`: pulito.
- `npm test`: 100 file, 1242 prove verdi.
- `npm run build`: riuscita.
- `npm run lint`: 158 errori e 1 avviso, come la base.
- `npm run e2e`: due giri di fila, ognuno con 35 prove verdi e 1 saltata (`pacchetto.spec.ts`, senza `ARNIA_PACCHETTO`).

### Da provare su Windows

- Una settimana breve con una sospensione vera: nel rapporto la sospensione deve risultare "Confermata dal motore".
- Fermare Arnia a forza a metà di un Agente che ha già scritto un file. Alla ripresa, il passo nella finestra dell'esecuzione e nella Cronologia porta la nota "Rigiocato dal registro".

## Decisione 11: "Riprendi" dopo Ferma usa il diario

Prima il diario degli effetti proteggeva dagli effetti doppi solo dopo un arresto: "Riprendi" lo usava se l'esecuzione era "interrotta". Dopo Ferma (stato "fermata") il modulo a metà si rifaceva da capo, e un'azione esterna (una bozza, una scrittura, uno spostamento) poteva ripetersi.

- **Che cosa cambia.** "Riprendi" a mano usa il diario anche quando l'ultima esecuzione è "fermata" (Ferma, Ferma tutto, una domanda scaduta), sempre a patto che la copia del progetto sia identica. In `startRun` (`src/engine/engine.ts`), prima di passare il diario alla nuova esecuzione, gli intenti senza esito si decidono con `settleIntents`, come all'avvio dopo un arresto: senza effetti esterni si tolgono, una scrittura o uno spostamento trovati fatti dalla verifica diventano fatti, tutti gli altri diventano sconosciuti.
- **Effetti fatti.** Un effetto con l'esito registrato non si rifà: lo strumento e le chiamate al modello già fatte vengono dal registro, e il passo esce con `replayed: true`, come dopo un arresto. Vale anche per un effetto finito dopo il segnale di Ferma ma prima che il modulo si fermasse: se lo strumento ha risposto, l'esito è scritto e conta fatto.
- **Ferma mentre un effetto lavora.** L'intento è scritto, l'esito no: alla ripresa l'effetto è sconosciuto e si chiede alla persona (Rifalla, Considerala fatta, Ferma). Mai un nuovo tentativo da solo. Nelle esecuzioni a mano la domanda arriva alla finestra come oggi: "approva" vuol dire Rifalla, "rifiuta" Ferma. Per una bozza email, prima di chiedere si cerca nella cartella Bozze (solo per le automazioni con innesco email, come prima).
- **Che cosa non cambia.** Dopo un'esecuzione finita in errore "Riprendi" ritenta il modulo da capo: è voluto. Con il progetto cambiato il diario non passa e il modulo si rifà. "Esegui da capo" non usa il diario.
- **Automazioni.** Un'automazione fermata con Ferma non ha "Riprendi": resta fermata. "Esegui di nuovo" dalla Cronologia (`history.rerun`) è un'esecuzione nuova con gli stessi dati dell'innesco, e rifà tutto: la persona chiede proprio di ripetere. Il diario lo usa solo la ripresa dopo un arresto, come prima.
- **Esecuzioni "interrotte" da una chiusura pulita.** Ora anche i loro intenti passano da `settleIntents` alla ripresa: una scrittura trovata fatta non si chiede più.
- **Prove.** In `tests/ripresa-dopo-ferma.test.ts`: Ferma dopo una scrittura fatta, la ripresa non la ripete e il passo è rigiocato; Ferma durante la scrittura, la ripresa chiede (e "Ferma" ferma, "Rifalla" la fa una volta); Ferma durante una scrittura avvenuta, la verifica la trova fatta; una scrittura finita dopo il segnale di Ferma conta fatta; dopo un errore e con il progetto cambiato il modulo si rifà. Le prime quattro falliscono con il codice di prima.
