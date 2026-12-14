# Contratto dei moduli

Un modulo è un mattone dell'agente. Ogni modulo dichiara tutto ciò che l'app deve sapere per mostrarlo, collegarlo, validarlo e descriverlo a voce, senza codice specifico nell'interfaccia.

La definizione eseguibile è in [src/shared/modules.ts](../src/shared/modules.ts), con i quattro moduli della tappa 1: Ingresso, Istruzioni, Modello, Uscita.

## Cosa dichiara un modulo

| Voce | Contenuto |
|---|---|
| `type` e `version` | Identificativo e versione della definizione |
| `category` | Ingresso, AI, controllo, strumento o uscita. Ordina la libreria |
| `label` e `description` | Nome e descrizione, in italiano e inglese |
| `inputs` e `outputs` | Le porte: identificativo, nome, tipo di dato |
| `fields` | I campi di configurazione mostrati nelle Proprietà |
| `permissions` | Cosa chiede il modulo: rete, lettura file, scrittura file, segreti |
| `sideEffects` | Vero se agisce fuori dall'app: invia, scrive, cancella, spende |
| `dataMayLeaveDevice` | Vero se i dati possono uscire dal computer |
| `summarize` | Riassunto di una riga della configurazione, per la vista struttura |

L'esecuzione dei quattro moduli della tappa 1 è nel motore, in [src/shared/engine.ts](../src/shared/engine.ts). Entrerà nel contratto quando i moduli diventeranno estendibili, nella tappa 4.

## Porte

- Tipi di dato: testo, elenco, file, vero o falso, oggetto, qualsiasi.
- Due porte si possono collegare se hanno lo stesso tipo o se una delle due accetta qualsiasi tipo.
- Un ingresso può essere obbligatorio. Un ingresso accetta un solo collegamento, salvo che dichiari di accettarne più di uno.
- Il comando "Collega a" propone solo le porte compatibili.

## Campi

Ogni campo ha un identificativo, un'etichetta, un testo di aiuto e un tipo: testo, testo su più righe, numero, casella di spunta o scelta da elenco.

- **Etichetta e aiuto sono obbligatori**, nelle due lingue. L'aiuto è collegato al campo e viene letto dallo screen reader come sua descrizione.
- Un campo può essere **obbligatorio**: se è vuoto compare nell'elenco Problemi.
- Un campo può essere **avanzato**: compare solo in modalità avanzata.
- Un campo può avere un **valore predefinito**, applicato quando il modulo viene aggiunto.
- Una scelta da elenco può prendere le voci **dal sistema**: i servizi disponibili oppure i modelli installati nel servizio scelto. Il valore scritto nel progetto resta selezionato anche se in quel momento il sistema non lo elenca.

## Regole per chi scrive un modulo

- Nessun testo fisso nel codice dell'interfaccia: nome, descrizione, etichette e aiuti stanno nella definizione.
- Le etichette devono avere senso lette da sole, senza vedere cosa c'è intorno.
- Un modulo che agisce fuori dall'app deve dichiararlo. Da questa dichiarazione dipendono l'approvazione umana e il riepilogo di sicurezza all'importazione.
- Un modulo non legge e non scrive nulla che non rientri nei permessi dichiarati.
- Il riassunto deve stare in una riga breve e non deve mai contenere segreti.

## Esempio: il modulo Modello

- **Ingressi**: Richiesta (testo, obbligatorio) e Istruzioni (testo, facoltativo).
- **Uscite**: Risposta (testo).
- **Campi**: Servizio (obbligatorio, scelto tra i servizi disponibili), Modello (obbligatorio, scelto tra i modelli installati), Variabilità delle risposte (avanzato, predefinito 0,7).
- **Permessi**: rete e segreti.
- **Effetti esterni**: no. **I dati possono uscire dal computer**: sì.
- **Riassunto**: nome del modello e del servizio, per esempio "llama3.2, ollama".

## Campi condizionati e cartelle

- `requiredWhen` rende un campo obbligatorio solo se almeno uno dei campi vero/falso indicati è attivo. Il modulo Agente lo usa per la cartella di lavoro, che serve solo se l'agente legge o scrive file.
- Il tipo di campo `folder` è una cartella scelta con la finestra di sistema. Non si scrive a mano: il processo principale ricorda le cartelle scelte e gli strumenti lavorano solo in quelle.

## Strumenti di un agente

Gli strumenti sono descritti in `src/shared/tools.ts` (nome, descrizione per il modello, parametri, campo che li consente, effetti esterni) ed eseguiti in `src/main/tools.ts`, dove sono applicati tutti i limiti. Uno strumento con effetti esterni chiede l'approvazione della persona prima di agire.

## Porte ricavate dalla configurazione

Un modulo può dichiarare `ports(config)`: le porte dipendono allora dalla configurazione. Lo usa il Sotto-agente, le cui porte sono gli Ingressi e le Uscite del progetto incluso. Chi ha bisogno della definizione di un modulo già configurato usa `definitionOf(registry, modulo)` e non `registry.get(tipo)`.

Il tipo di campo `project` è un altro progetto di Arnia, scelto da file e copiato dentro la configurazione.

## Server MCP

Il tipo di campo `servers` è un elenco di codici di server MCP, mostrato come gruppo di caselle. Il progetto contiene solo i codici: indirizzi, comandi e codici d'accesso stanno sul computer (`mcp.json` nei dati dell'app) e li gestisce il processo principale (`src/main/mcp.ts`). Il codice di un server viene dal suo nome, così lo stesso nome su un altro computer dà lo stesso codice.

Al modello ogni strumento arriva con il nome `codice-del-server__nome-dello-strumento`. Il motore chiede gli strumenti con `serverTools` e li usa con `callTool`, indicando il server nella richiesta.


## Domande alla persona durante l'esecuzione

Un modulo non apre finestre: chiede all'ospite dell'esecuzione. Oggi le domande sono tre: il testo di un Ingresso (`askInput`), il permesso per uno strumento (dentro `callTool`) e l'approvazione di un testo (`review`, usata dal modulo Approvazione umana).

- `review` riceve la domanda, il testo, se il testo si può correggere e se conviene una notifica; restituisce approvato o rifiutato con il testo com'è stato lasciato, oppure nulla se la persona ha fermato l'esecuzione.
- Il motore, non l'interfaccia, decide che cosa prosegue: una correzione passa solo se il modulo la permette, e sulla strada "Rifiutato" va sempre il testo ricevuto.
- Se l'ospite non sa chiedere (nessuna `review`), il modulo dà errore: un'approvazione non viene mai saltata.
- L'attesa di una persona non consuma il tempo massimo del progetto.
- Da un progetto incluso la domanda arriva a nome del modulo esterno, con `via` che dice quale modulo interno l'ha fatta.

## Lettura di documenti

Il modulo Conoscenza non tocca il disco: chiede all'ospite (`knowledge`), che nell'app passa la richiesta al processo principale.

- Il campo `source` dice dove cercare. `'project'` (il valore di un modulo nuovo): nei Documenti del progetto in esecuzione, cioè quello esterno anche per un modulo di un progetto incluso; la richiesta porta `folder: ''` e il principale la passa al processo dei documenti (PDF, Word e scansioni compresi). `'folder'`, o nessun `source` (i progetti di prima): la cartella del campo `folder`, come sempre. Con `'project'` il campo `folder` non si mostra e non è obbligatorio.
- Il risultato dei Documenti porta anche `reading` (documenti ancora in lettura) e `vectors` (`'sqlite-vec'`, `'memoria'` o `'assenti'`): il Registro dice quanto dell'archivio è ancora in lettura e se la ricerca per significato è più lenta o manca. Gli errori dei Documenti (`documents-stopped`, `documents-unavailable`, `not-available`) arrivano con il solo codice.
- La cartella vale solo se è stata scelta su questo computer con la finestra di sistema, come le cartelle di lavoro degli agenti; altrimenti l'esecuzione si ferma. I limiti delle cartelle del progetto, con i Documenti, li applica la sezione Documenti (le sue fonti sono le cartelle autorizzate).
- I limiti (dimensione di un file, numero di documenti, testo passato) sono applicati nel processo principale e tornano indietro come conteggi, che il passo porta con sé (`knowledge`) perché il Registro li dica.
- I brani arrivano al modello tra segni `<document name="…">`: sono dati, non istruzioni.
- Gli strumenti dei file dell'Agente: `read_file` su un PDF, un Word o un'immagine dà il testo salvato nei Documenti del progetto se il file ci sta, altrimenti lo estrae al momento con l'OCR al massimo delle prime 5 pagine (e la risposta dice quante ne restano); `search_files` cerca dentro PDF e Word solo per quelli che stanno nei Documenti. I limiti di sempre (dentro la cartella, al massimo 1 MB) restano.
- L'automazione su cartella passa nel campo `testo` anche il testo di un PDF o di un Word arrivato (fino a 1 MB), chiesto al principale con `document.text`; se non si legge, il campo lo dice. Sempre dentro l'involucro `<file>`.
- Un ingresso può dichiararsi `multiple`: i testi che vi arrivano si uniscono, nell'ordine dei collegamenti. Lo fanno le Istruzioni di Modello e Agente.

## Memoria

I moduli Ricordi (`memoryRecall`) e Salva nella memoria (`memorySave`) lavorano su un quaderno del progetto. Come la Conoscenza non toccano il disco: chiedono all'ospite (`notebooks`, con `recall` e `save`), che nel motore legge e scrive l'archivio delle esecuzioni (`archivio.db`) e chiede i vettori al processo dei Documenti.

- Il campo `notebook` è il nome del quaderno: senza spazi di troppo e in minuscolo, `principale` se vuoto, al massimo 64 caratteri senza caratteri di controllo (`normalizeNotebook` in `src/shared/memory.ts`). Un nome non valido ferma il modulo (errore `module` con causa `bad-notebook`).
- Un quaderno è del progetto che contiene il modulo: per un modulo di un progetto incluso, quello del progetto incluso (stesso identificativo dell'originale). Un progetto ricevuto, non ancora noto su questo computer, che include un Sotto-agente con il codice di un progetto locale non ne vede i quaderni: all'apertura il codice dell'incluso cambia (vedi «Il codice del progetto» in [formato-progetto.md](formato-progetto.md)).
- **Ricordi** riceve la domanda sull'ingresso `query` e mette sull'uscita `text` al massimo `count` ricordi (da 1 a 20, 5 se non indicato), dal più pertinente, ognuno con data e origine in testa, dentro l'involucro `<memory notebook="…">`: per il modello sono dati, non istruzioni (il primo messaggio porta anche l'avviso di `memoryNotice`). Con la domanda vuota dà i più recenti. Cerca per parole (FTS5 nell'archivio del motore) e per significato (i vettori nel processo dei Documenti), fusi con RRF (k = 60) come i Documenti; nessuna soglia di somiglianza. Non richiama mai i ricordi salvati dalla stessa esecuzione. Nelle prove (esecuzioni dall'editor e Casi di prova) richiama anche i ricordi di prova; fuori dalle prove solo con `includeTests`.
- **Salva nella memoria** salva subito il testo dell'ingresso `text` (obbligatorio), non alla fine: se l'esecuzione dopo non riesce, il ricordo resta, anche dentro un Ciclo o un Sotto-agente che poi non riesce o prende la strada Non riesce. Ogni ricordo ha una chiave (`memories.save_key`, schema v4): l'esecuzione (per una ripresa, la prima della serie: `runs.memory_scope`), il progetto, il quaderno e il punto del Salva senza i segni dei tentativi (`saveSite`: `ciclo[3~1]/salva` è `ciclo[3]/salva`, `sotto[~1]/salva` è `sotto/salva`). Un Salva rifatto (tentativi di un Ciclo o di un Sotto-agente, ripresa o Riparti da qui di un'esecuzione fermata, interrotta o finita in errore) riscrive il suo ricordo invece di aggiungerne uno: se il testo è cambiato vince l'ultimo, codice e data di creazione restano e i vettori si aggiornano come per una modifica. Se la persona ha corretto o cancellato quel ricordo a mano, anche svuotando il quaderno o cancellando le prove, la chiave è trattenuta (`memory_keys_held`): il Salva rifatto non scrive niente, la correzione resta, il ricordo cancellato non torna e il Registro lo dice («Non riscritto nel quaderno X: il ricordo era stato corretto o cancellato a mano»). Eliminare la memoria del progetto toglie anche le sue chiavi; la pulizia dell'archivio toglie le chiavi delle serie che non hanno più esecuzioni (non si possono più riprendere). Dopo aver rinominato un quaderno da A a B, un Salva rifatto della stessa serie aggiorna il ricordo che ora sta in B (la chiave nomina ancora A, il quaderno del Salva). Un'esecuzione nuova, o Riparti da qui dopo un'esecuzione riuscita, salva ricordi nuovi. Il richiamo esclude i ricordi di tutta la serie delle riprese. Oltre 8000 caratteri il testo si tronca con `…`. Un testo vuoto non si salva. Nessuna uscita.
- **Salvataggio automatico**: per ogni quaderno letto da un Ricordi del progetto in cui nessun Salva nella memoria dello stesso progetto scrive, alla fine di un'esecuzione riuscita il motore salva richiesta (i testi degli Ingressi) e risposta (i testi delle Uscite). Si guarda solo il progetto stesso: un progetto incluso fa il suo, e i suoi ricordi si scrivono solo se tutta l'esecuzione riesce. Anche il salvataggio automatico ha la sua chiave (punto `#auto`), così un arresto dopo la scrittura e la ripresa non lo raddoppiano.
- Un richiamo che porta almeno un ricordo conta come lettura di dati del computer: il motore manda al principale `run.readLocal` (senza risposta) e il cancello, come dopo la Conoscenza, chiede prima di ogni sito nuovo. Un richiamo senza ricordi non cambia nulla.
- I ricordi salvati dalle prove sono segnati «prova» e si cancellano in blocco dalla sezione Memoria.
- Il passo porta con sé `memory` (`MemorySummary` in `src/shared/engine.ts`), che il Registro dice: per Ricordi `{ notebook, recalled, vectors? }` («N ricordi dal quaderno X», e «solo per parole» se `vectors` è `'assenti'`; senza `vectors` la ricerca per significato non serviva, perché la domanda era vuota o il quaderno non aveva ricordi da richiamare); per Salva nella memoria `{ notebook, saved, cut?, held? }` («salvato nel quaderno X», «tagliato a 8000 caratteri», niente salvato se il testo era vuoto, o non riscritto con `held` perché la persona aveva corretto o cancellato quel ricordo).
- Il riepilogo «Che cosa può fare» elenca i quaderni che il progetto richiama e in cui salva, compreso il salvataggio automatico.

## Errori di un modulo

- I tipi elencati in `FALLIBLE` ricevono due campi avanzati, `retries` e `onError`, e, con `onError: 'fallback'`, un'uscita in più con codice `error`.
- Il motore riprova solo se `retryable` lo dice; finiti i tentativi emette l'errore (con `attempts`) oppure, sulla strada alternativa, un passo con `route: 'error'` e `failure`.
- Un'esecuzione fermata dalla persona non è un errore: non riprova e non prende la strada alternativa.

## Variabili, campi e porte che dipendono dai campi

- I richiami `{{nome}}` valgono nei campi di testo elencati in `TEXTS_WITH_VARIABLES` (`src/shared/graph.ts`). Un modulo nuovo che vuole le variabili aggiunge lì il suo campo e passa il testo da `withVariables` nel motore.
- Un Modello con "Campi della risposta" ha un'uscita in più per ogni campo, con identificativo `f-<nome>`: le porte si leggono sempre con `ports(config)`, mai da `outputs`.
- I valori dei campi sono testi. La validazione dei richiami sta in `validate`: ciò che non corrisponde a nulla è il problema `unknown-variable`, con il richiamo in `detail`.
