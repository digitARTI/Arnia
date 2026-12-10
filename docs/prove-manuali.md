# Prove manuali con screen reader

Questo copione serve a verificare all'ascolto ciò che le prove automatiche non possono verificare: che cosa dice davvero lo screen reader, in che ordine, e se i tasti arrivano all'app. Finora **nessuna di queste prove è stata eseguita**.

Va ripetuto con ogni screen reader previsto: Grillo, NVDA, JAWS e Assistente vocale su Windows; VoiceOver su Mac (dove Ctrl diventa Cmd e Alt diventa Option).

## Come annotare

Per ogni passo annota uno dei tre esiti, e in caso di problema che cosa hai sentito:

- **OK**: hai sentito quanto atteso, anche con parole un po' diverse.
- **Diverso**: l'informazione c'è ma è incompleta, ripetuta o nell'ordine sbagliato.
- **Manca**: silenzio, oppure il tasto non ha avuto effetto.

Le frasi tra virgolette sono gli annunci dell'app. Ruoli e stati ("albero", "livello 1", "casella combinata") li aggiunge lo screen reader e cambiano da uno all'altro.

## Preparazione

1. Avvia Ollama con almeno un modello installato.
2. Avvia Arnia con `npm run dev`.
3. Impostazioni predefinite: lingua del sistema, modalità semplice, annunci normali.

## 1. Avvio e zone

| Passo | Tasti | Atteso |
| --- | --- | --- |
| 1.1 | Avvio dell'app | Titolo della finestra "Assistente — Arnia". |
| 1.2 | F6 | "Zona Libreria moduli"; il focus è su una voce dell'elenco, non sul campo di ricerca. |
| 1.3 | F6 altre cinque volte | Nell'ordine: Struttura, Proprietà, Problemi, Registro, Diagramma. |
| 1.4 | Maiusc+F6 | Si torna alla zona precedente, con annuncio. |
| 1.5 | Navigazione per punti di riferimento o intestazioni dello screen reader | Le sei zone compaiono con il loro nome. |

Da osservare: F6 è usato da qualche screen reader o dal sistema? L'annuncio "Zona …" si sovrappone alla lettura dell'elemento che riceve il focus?

## 2. Struttura

| Passo | Tasti | Atteso |
| --- | --- | --- |
| 2.1 | F6 fino a Struttura | Albero "Struttura di Assistente"; "Domanda. Ingresso. Invia a: Modello". |
| 2.2 | Freccia giù | "Modello. Invia a: Risposta", con livello e posizione. |
| 2.3 | Freccia giù fino in fondo | "Istruzioni. Invia a: Modello", poi "Rimando a Modello". |
| 2.4 | Freccia sinistra su un modulo figlio | Il focus sale al modulo da cui riceve. |
| 2.5 | Ctrl+G su Modello | Finestra "Moduli collegati a Modello" con tre voci; Invio sposta il focus e dice "Ora su …". |

Da osservare: il nome letto è troppo lungo? "Rimando a" si capisce?

## 3. Modifica

| Passo | Tasti | Atteso |
| --- | --- | --- |
| 3.1 | Ctrl+Maiusc+A, scrivi "usc", Freccia giù, Invio | "Modulo Uscita aggiunto…"; il focus è sul modulo nuovo. |
| 3.2 | F2, scrivi un nome, Invio | "Modulo rinominato in …". |
| 3.3 | Ctrl+L | Finestra con le porte compatibili; Invio collega e lo annuncia. |
| 3.4 | Ctrl+Maiusc+L | Finestra con i collegamenti del modulo; Invio scollega e lo annuncia. |
| 3.5 | Ctrl+D | "Modulo … duplicato come … La copia non è collegata."; focus sulla copia. |
| 3.6 | Alt+Freccia su, Alt+Freccia giù | "… spostato prima di …" oppure "… è già il primo del suo gruppo." |
| 3.7 | Canc | "Modulo … eliminato. Ctrl più Z per annullare."; il focus va su un modulo vicino. |
| 3.8 | Ctrl+Z, poi Ctrl+Y | "Annullato: …", "Ripetuto: …"; il focus resta nella Struttura. |

Da osservare: Alt+frecce, Ctrl+D e Ctrl+L arrivano all'app o li intercetta lo screen reader? Dopo ogni comando si sa dove si trova il focus?

## 4. Finestre di dialogo

| Passo | Tasti | Atteso |
| --- | --- | --- |
| 4.1 | Ctrl+Maiusc+P | Finestra "Tutti i comandi", focus nel campo di filtro. |
| 4.2 | Scrivi "salva" | Viene detto quanti risultati ci sono. |
| 4.3 | Tab e Maiusc+Tab più volte | Il focus non esce dalla finestra. |
| 4.4 | Esc | La finestra si chiude e il focus torna dov'era. |
| 4.5 | Con la finestra aperta, comandi di lettura dello screen reader | Il contenuto dietro la finestra non è raggiungibile. |

## 5. Proprietà e Problemi

| Passo | Tasti | Atteso |
| --- | --- | --- |
| 5.1 | Seleziona Modello, F6 | Modulo "Proprietà di Modello"; ogni campo è letto con etichetta, "obbligatorio" e testo di aiuto. |
| 5.2 | Campo Servizio | Casella combinata con "Ollama, sul computer" e "LM Studio, sul computer". |
| 5.3 | Campo Modello | Elenca i modelli installati; con Ollama spento l'aiuto dice "Il servizio non risponde." |
| 5.4 | Sotto i campi | "In modalità avanzata c'è 1 altro campo…" |
| 5.5 | Svuota un campo obbligatorio, F6 fino a Problemi | Il problema è un pulsante; Invio porta il focus sul campo da correggere. |

Da osservare: mentre scrivi in un campo, Ctrl+Z annulla solo il testo del campo.

## 6. File

| Passo | Tasti | Atteso |
| --- | --- | --- |
| 6.1 | Modifica qualcosa | Il titolo della finestra inizia con un pallino. |
| 6.2 | Ctrl+S | Finestra di sistema per salvare; poi "Progetto salvato in …". |
| 6.3 | Ctrl+N con modifiche non salvate | Finestra di sistema con Salva, Non salvare, Annulla. |
| 6.4 | Ctrl+O | Finestra di sistema; poi "Progetto … aperto. N moduli, N problemi." |
| 6.5 | Ctrl+Maiusc+O | "Progetti recenti" con nome del file e cartella. |
| 6.6 | Apri un file che non è un progetto | "Il file scelto non è un progetto di Arnia."; il progetto aperto non cambia. |
| 6.7 | Chiudi la finestra con modifiche non salvate | La stessa domanda del passo 6.3. |

Queste finestre di sistema non sono mai state provate, nemmeno senza screen reader.

## 7. Template ed esecuzione

| Passo | Tasti | Atteso |
| --- | --- | --- |
| 7.1 | Ctrl+Maiusc+N, Freccia giù, Invio | "Creato Riassunto di un testo dal template, con 4 moduli. Modello scelto: … Premi F5 per eseguirlo." |
| 7.2 | F5 | "Esecuzione avviata."; finestra "Domanda" con il focus nel campo. |
| 7.3 | Incolla un testo, Invio | "Modello sta rispondendo. Con un modello sul computer…" |
| 7.4 | Attesa | Nessuna lettura a pezzi mentre la risposta arriva. Alla fine "Esecuzione terminata. Risposta: …" letta per intero, una sola volta. |
| 7.5 | F6 fino a Registro | Il Risultato si può rileggere; sotto c'è l'elenco degli annunci. |
| 7.6 | F5, poi Maiusc+F5 durante la risposta | "Esecuzione fermata." |
| 7.7 | F5 con Ollama spento | "Esecuzione interrotta. Modello: il servizio non risponde…" |

Da osservare: una risposta lunga viene troncata? Si riesce a interrompere la lettura? F5 è usato dallo screen reader?

## 8. Servizi AI

| Passo | Tasti | Atteso |
| --- | --- | --- |
| 8.1 | Ctrl+Maiusc+P, "servizi", Invio | Finestra "Servizi AI" con i due programmi sul computer e "Aggiungi un servizio a chiave". |
| 8.2 | Invio su Ollama, Invio su "Prova la connessione" | "Ollama, sul computer risponde: N modelli disponibili." |
| 8.3 | Aggiungi un servizio, scegli "Altro servizio compatibile" | Tre campi: Nome, Indirizzo, Chiave, ciascuno con il suo aiuto. |
| 8.4 | Scrivi nel campo Chiave | I caratteri non vengono letti. |
| 8.5 | Indirizzo che inizia con http | "Indirizzo non valido…"; la finestra resta aperta. |
| 8.6 | Un modulo Modello che usa un servizio a chiave | Nella Struttura dice "I dati escono dal computer". |

Se hai una chiave vera, aggiungi il servizio corrispondente: nessuno è stato provato con una chiave reale.

## 9. Impostazioni

| Passo | Tasti | Atteso |
| --- | --- | --- |
| 9.1 | Ctrl+Virgola | Finestra "Impostazioni", focus su Lingua. |
| 9.2 | Lingua: English | "Interface language: English."; tutta l'interfaccia e i menu passano all'inglese. |
| 9.3 | Dettaglio degli annunci: Breve | "Annunci brevi."; nella Struttura le voci dicono solo il nome. |
| 9.4 | Dettaglio degli annunci: Dettagliato | Nella Struttura ogni modulo dice anche il suo contenuto. |
| 9.5 | Modalità: Avanzata | Nelle Proprietà di Modello compare "Variabilità delle risposte". |
| 9.6 | Chiudi e riavvia l'app | Le scelte sono state ricordate. |

Da osservare: dopo il cambio di lingua lo screen reader cambia voce o pronuncia? Ctrl+Virgola arriva all'app?

## 10. Diagramma

| Passo | Tasti | Atteso |
| --- | --- | --- |
| 10.1 | F6 fino a Diagramma | "Zona Diagramma"; si legge la descrizione: "Diagramma di …: N moduli, N collegamenti. … invia a …" |
| 10.2 | Comandi di lettura dello screen reader nella zona | Il disegno non viene letto: solo la descrizione. |
| 10.3 | Ctrl+Maiusc+D | "Diagramma nascosto."; F6 non passa più dalla zona. |

Se vedi lo schermo, controlla anche che il disegno sia leggibile con tema chiaro, tema scuro e contrasto elevato: l'aspetto non è mai stato visto.

## 11. Menu

| Passo | Tasti | Atteso |
| --- | --- | --- |
| 11.1 | Alt | Barra dei menu: File, Modifica, Agente, Vista. |
| 11.2 | Scorri ogni menu | Ogni voce è letta con la sua scorciatoia (su Mac le scorciatoie non compaiono). |
| 11.3 | Scegli una voce | Fa la stessa cosa della scorciatoia. |

# Tappa 2: agenti veri

Le sezioni da 12 in poi provano ciò che è stato aggiunto con la tappa 2. Valgono le stesse regole per annotare. Anche di queste prove **nessuna è stata eseguita con uno screen reader**: ciò che è scritto in "Atteso" viene dalle prove automatiche e da prove fatte guidando l'app con un programma, non dall'ascolto.

Preparazione in più:

1. Una cartella di prova con due o tre file di testo brevi, di cui conosci il contenuto. Mettici anche un PDF: serve al passo 14.4.
2. Modalità avanzata attiva (Ctrl+Virgola), perché alcuni campi compaiono solo lì.
3. Un modello di Ollama che sappia usare gli strumenti, per esempio llama3.2.

Dove un passo dice "tavolozza", si intende Ctrl+Maiusc+P, le prime lettere del comando, Invio.

## 12. Agente con strumenti

| Passo | Tasti | Atteso |
| --- | --- | --- |
| 12.1 | Ctrl+Maiusc+N, scegli "Assistente che lavora in una cartella" | "Creato … dal template, con 4 moduli. Modello scelto: … Resta una cosa da completare, nella zona Problemi." |
| 12.2 | F6 fino a Problemi, Invio sul problema | Il focus va sul campo Cartella del modulo Agente. |
| 12.3 | Invio sul pulsante della cartella, scegli la cartella di prova | Si apre la finestra di sistema; al ritorno il focus è sul pulsante e la cartella scelta viene detta. |
| 12.4 | F5, scrivi "Quali file ci sono?", Invio | Nel Registro compare un passo "Agente, strumento Elenca i file…"; alla fine la risposta nomina i tuoi file. |
| 12.5 | F5, scrivi "Scrivi un file nota.txt con scritto ciao", Invio | Finestra "Agente vuole scrivere un file": si leggono nome e contenuto. Il focus è su un pulsante. |
| 12.6 | Scegli "Consenti" | "Agente: file nota.txt scritto."; il file esiste nella cartella. |
| 12.7 | Ripeti 12.5 e scegli "Rifiuta" | Il file non viene scritto; l'esecuzione prosegue e l'agente dice di non aver potuto scrivere. |
| 12.8 | Ripeti 12.5 con la finestra di Arnia ridotta a icona | Arriva una notifica di sistema; scegliendola, Arnia torna in primo piano sulla finestra del permesso. |

Da osservare: la finestra del permesso viene letta per intero, contenuto compreso? La notifica di sistema viene letta dallo screen reader? Nessuno l'ha mai vista comparire.

## 13. Strade, sotto-agente e ciclo

| Passo | Tasti | Atteso |
| --- | --- | --- |
| 13.1 | Ctrl+O, apri `examples/domande-in-serie.arnia.json` | La Struttura mostra un modulo "Per ogni elemento" con dentro il nome del progetto incluso. |
| 13.2 | F5, scrivi due domande separate da una riga o da una virgola, Invio | Nel Registro i passi del progetto incluso hanno il nome del modulo esterno, il numero dell'elemento e il modulo interno, separati da "›". |
| 13.3 | In un progetto nuovo aggiungi una Condizione dopo l'Ingresso e collega le due uscite a due Uscite | Nella Struttura la Condizione si legge come "… Condizione. Se sì: …; Se no: …". |
| 13.4 | F5 con un testo che contiene la parola scelta, poi con uno che non la contiene | Arriva solo l'Uscita della strada scelta; nel Registro il modulo sull'altra strada risulta "Non eseguito: era su una strada non scelta." |
| 13.5 | Aggiungi un Sotto-agente, Invio sul pulsante del progetto, scegli `examples/assistente.arnia.json` | "Progetto Assistente incluso: 4 moduli."; il modulo ha un ingresso e un'uscita con i nomi dei moduli interni. |

Da osservare: "›" viene letto in modo comprensibile? Si capisce a quale elemento del ciclo si riferisce un passo?

## 14. Conoscenza

| Passo | Tasti | Atteso |
| --- | --- | --- |
| 14.1 | Ctrl+Maiusc+N, scegli "Risponde dai tuoi documenti" | "Creato … con 5 moduli. … Resta una cosa da completare…" |
| 14.2 | Scegli la cartella di prova nel modulo Documenti | Nessun problema aperto. |
| 14.3 | F5, fai una domanda la cui risposta sta in uno dei file | La risposta usa ciò che è scritto nel file. |
| 14.4 | F6 fino a Registro | Il passo di Documenti dice quanti documenti ha letto, quanti brani ha passato e da quali file; dice anche "Saltati perché non sono file di testo: 1 (…)". |
| 14.5 | F5, fai una domanda che i file non trattano | "Nei documenti non c'è scritto." o una frase equivalente. |

## 15. Approvazione umana

| Passo | Tasti | Atteso |
| --- | --- | --- |
| 15.1 | Ctrl+Maiusc+N, scegli "Bozza da approvare", F5, scrivi una richiesta | Dopo la risposta del modello si apre "Controllo: serve la tua approvazione". Il focus è nel testo della bozza, modificabile. |
| 15.2 | Leggi il campo | Si sentono la domanda "Va bene questo testo?" e l'aiuto "Ctrl+Invio approva. Esc rifiuta." |
| 15.3 | Modifica una parola, Ctrl+Invio | "Esecuzione terminata. Testo approvato: …" con la tua correzione; nel Registro "Testo corretto prima di approvarlo". |
| 15.4 | Ripeti e premi Esc | Il testo arriva a "Testo scartato". |
| 15.5 | Ripeti e scegli "Ferma l'esecuzione" | "Esecuzione fermata." |

Da osservare: Ctrl+Invio arriva all'app? Dopo la finestra il focus torna nella Struttura?

## 16. Che cosa può fare il progetto

| Passo | Tasti | Atteso |
| --- | --- | --- |
| 16.1 | Con "Bozza da approvare" aperto: tavolozza, "che cosa può" | Finestra "Che cosa può fare Bozza da approvare". Prima frase: "In breve: lavora solo su questo computer; non tocca file; si ferma per farti approvare." |
| 16.2 | Scorri con le frecce o per intestazioni | Sei gruppi con intestazione: modelli, file, web, server, approvazioni, limiti. |
| 16.3 | Stesso comando con "Risponde da pagine web, con le fonti" | "In breve: manda dati fuori da questo computer; non tocca file." |
| 16.4 | Esc | La finestra si chiude e il focus torna dov'era. |

## 17. Server MCP

Serve un server MCP installato da te. Nessun server di altri è stato provato.

| Passo | Tasti | Atteso |
| --- | --- | --- |
| 17.1 | Tavolozza, "server" | Finestra "Server MCP" con l'elenco e la voce per aggiungerne uno. |
| 17.2 | Aggiungi, scegli "Programma su questo computer" | Campi per nome e comando, ciascuno con il suo aiuto. |
| 17.3 | Invio sul server aggiunto, leggi gli strumenti | Ogni strumento dice il nome e la regola: chiedi, sempre, mai. |
| 17.4 | Cambia la regola di uno strumento | La nuova regola viene annunciata e resta dopo aver chiuso e riaperto. |
| 17.5 | In un modulo Agente scegli il server, poi F5 | Quando l'agente usa uno strumento con regola "chiedi" compare la richiesta di permesso, con il nome del server. |

## 18. Se un modulo non riesce

| Passo | Tasti | Atteso |
| --- | --- | --- |
| 18.1 | In un modulo Modello imposta "Quante volte riprovare" a 1 | Il campo accetta numeri da 0 a 5. |
| 18.2 | Spegni Ollama, F5 | "Non riuscito. … Riprovo, tentativo 2 di 2.", poi "Esecuzione interrotta. … Tentativi fatti: 2." |
| 18.3 | Imposta "Se alla fine non riesce" su proseguire | Nella Struttura il modulo ha un'uscita in più, "Se fallisce". |
| 18.4 | Collega "Se fallisce" a un'Uscita, F5 con Ollama spento | "Non riuscito. … Proseguo sulla strada Se fallisce."; l'Uscita riceve la domanda. |

## 19. Utilizzo e limiti

| Passo | Tasti | Atteso |
| --- | --- | --- |
| 19.1 | F5 su un progetto con un modello, poi F6 fino a Registro | Sotto il passo del modello: "Utilizzo: 1 richiesta al modello, … token inviati, … ricevuti. Nessuna spesa: modello sul computer." In fondo "Utilizzo dell'esecuzione…". |
| 19.2 | Tavolozza, "limiti" | Finestra "Limiti di …" con tre campi; il terzo ha un aiuto. Il focus è sul primo. |
| 19.3 | Cambia il primo campo, Invio | "Limiti aggiornati: … richieste, … minuti, nessun limite di spesa." |
| 19.4 | Ctrl+Z | "Annullato: Cambio dei limiti." |
| 19.5 | Scrivi una parola al posto di un numero, Invio | "Valori non validi: servono numeri maggiori di zero. Non è cambiato nulla." |

Se hai un servizio a chiave, scrivi i suoi due prezzi nelle proprietà avanzate del Modello e controlla che la spesa detta dal Registro somigli a quella del servizio: non è mai stato fatto.

## 20. Passo per passo e ripresa

| Passo | Tasti | Atteso |
| --- | --- | --- |
| 20.1 | F10 | "Esecuzione passo per passo avviata."; finestra "Passo per passo: Domanda"; il focus è su "Esegui questo modulo". |
| 20.2 | Leggi la finestra | "Sta per partire Domanda, Ingresso. Non riceve nulla da altri moduli." |
| 20.3 | Invio, rispondi alla domanda | Finestra per il modulo successivo, con "Riceverà:" e il testo che riceverà. |
| 20.4 | Esc | "Esecuzione fermata." Nel Registro, in fondo ai passi: "Ripresa. Per non rifare i moduli già riusciti usa il comando Riprendi l'esecuzione." |
| 20.5 | Ctrl+F5 | "Riprendo. Non rifaccio: …"; la domanda non viene chiesta di nuovo; l'esecuzione finisce. |
| 20.6 | Seleziona il Modello nella Struttura; tavolozza, "esegui da questo" | Il Modello viene rifatto senza richiedere la domanda. |
| 20.7 | F10 e scegli "Prosegui senza fermarti" | L'esecuzione finisce senza altre finestre. |

Da osservare: F10 apre il menu della finestra o arriva all'app? Ctrl+F5 è libero? La finestra del passo viene letta per intero quando si apre, o solo il pulsante?

## 21. Variabili, campi e Trasforma

| Passo | Tasti | Atteso |
| --- | --- | --- |
| 21.1 | In un modulo Istruzioni scrivi "Rispondi per {{negozio}}." | Nei Problemi: "…: nel campo Istruzioni c'è {{ negozio }}, che non rimanda a nulla…" |
| 21.2 | Tavolozza, "variabili" | Finestra "Variabili di …" con un campo a più righe; il focus è nel campo. |
| 21.3 | Scrivi "negozio = Da Mario", Ctrl+Invio | "Il progetto ha 1 variabile: negozio."; il problema sparisce. |
| 21.4 | Scrivi una riga senza segno uguale, Ctrl+Invio | "La riga … non va bene…"; nulla cambia. |
| 21.5 | In un Modello scrivi "categoria, urgenza" nei Campi della risposta | Nella Struttura il Modello ha due uscite in più, con quei nomi; Ctrl+L le propone. |
| 21.6 | Aggiungi un Trasforma dopo il Modello, scrivi "Tipo: {{primo.categoria}}", collegalo a un'Uscita, F5 | La risposta è "Tipo: " seguito dalla categoria scelta dal modello. |
| 21.7 | Nel Trasforma scrivi "{{primo.colore}}" | Problema che nomina "{{ primo.colore }}". |

Da osservare: le graffe vengono lette? Se lo screen reader le salta, il problema del passo 21.1 resta comprensibile?

## 22. Casi di prova

| Passo | Tasti | Atteso |
| --- | --- | --- |
| 22.1 | Dopo un'esecuzione: tavolozza, "casi di prova", Invio su "Nuovo caso" | Finestra "Nuovo caso di prova": nome, un campo per ogni Ingresso già riempito con ciò che avevi scritto, due campi per le parole. |
| 22.2 | Scrivi un nome e una parola che la risposta deve contenere, Invio | "Caso … salvato. I casi di prova sono 1."; si torna all'elenco, che dice "… Mai eseguito." |
| 22.3 | Esc, poi Ctrl+Maiusc+T | "Eseguo 1 caso di prova.", poi "Caso 1 di 1, …: superato." oppure "non superato" con il motivo, poi la frase di riepilogo. |
| 22.4 | Alla fine | Si apre "Esito dei casi di prova" con una voce per caso: nome, esito, motivo, risposta ottenuta. |
| 22.5 | Esc, riapri l'elenco, Invio su un caso | Tre scelte: esegui solo questo, modifica, elimina. |

Da osservare: Ctrl+Maiusc+T arriva all'app? Con più casi, gli annunci uno dopo l'altro si accavallano o si sentono tutti?

## 23. Nuovo da descrizione

| Passo | Tasti | Atteso |
| --- | --- | --- |
| 23.1 | Tavolozza, "nuovo da descrizione" | Finestra "Descrivi l'agente che vuoi"; il focus è nel campo; l'aiuto dice quale modello verrà usato e che la descrizione non esce dal computer. |
| 23.2 | Scrivi una descrizione con pagine web, una condizione e la tua approvazione, Ctrl+Invio | "Preparo il progetto con il modello … Può volerci fino a un minuto." |
| 23.3 | Attesa | "Creato … dalla descrizione, con … moduli. Contiene: …. Le istruzioni le ha scritte un modello: rileggile nella Struttura e correggi ciò che non va."; il focus è sul primo modulo. |
| 23.4 | Leggi i moduli Istruzioni | I testi sono scritti dal modello: annota se sono sensati. Nessuno li ha mai riletti. |
| 23.5 | F5 | Il progetto si esegue: annota se fa ciò che avevi descritto. Nessun progetto nato così è mai stato eseguito. |

## 24. Conversazione

| Passo | Tasti | Atteso |
| --- | --- | --- |
| 24.1 | Con il template Assistente: Ctrl+Maiusc+C | Finestra "Conversazione con Assistente"; il focus è nel campo del messaggio; l'aiuto dice "Invio invia, Maiusc più Invio va a capo…". |
| 24.2 | Scrivi un messaggio, Invio | La risposta viene annunciata una volta, per intero, preceduta dal nome del progetto. |
| 24.3 | Scrivi un secondo messaggio che si riferisce al primo | La risposta mostra che il modello ricorda il primo. |
| 24.4 | Maiusc+Tab, frecce | Si scorrono i messaggi, ognuno con chi lo ha scritto. |
| 24.5 | "Nuova conversazione" | I messaggi spariscono e il modello non ricorda più. |

## Cose che nessuna prova ha coperto

Da provare appena possibile, perché non sono state verificate nemmeno in automatico sull'app vera:

- un servizio a chiave vero, e LM Studio;
- un server MCP scritto da altri, e un server raggiunto a un indirizzo web;
- la notifica di sistema quando Arnia aspetta una risposta in secondo piano;
- tutto su Mac.

## Dopo le prove

Per ogni passo con esito Diverso o Manca servono tre cose: screen reader e versione, che cosa hai sentito, che cosa ti aspettavi. I conflitti di tasti vanno segnalati per primi: sono quelli che cambiano di più il progetto.
