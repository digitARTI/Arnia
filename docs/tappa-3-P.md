# Tappa 3, pacchetto P: prove finali

Resoconto del pacchetto P di `docs/tappa-3.md`: la voce 3.16 (copione manuale) e la prova di una settimana del criterio di uscita (sezione 9.5). Le decisioni della sezione 11 valgono su tutto il resto, in particolare la 11.4: IMAP vero si prova a mano, nel copione.

## In breve

- **Copione manuale della tappa 3** in `docs/prove-manuali.md`, sezioni da 25 a 42. Ogni passo è una riga di tabella: i tasti, che cosa si deve sentire o vedere, e per chi vale (Tutti, Windows, Mac, oppure un solo screen reader). Raccoglie tutte le prove a mano dei resoconti F, O, C, R, S, W, E, Y, U e dei tre giri di collegamenti:
  - pannello, coda delle approvazioni e conferme di sistema, compresa la conferma nativa di "Approvato" (decisione 11.2);
  - icona e menu, notifiche, avvio all'accesso, istanza singola;
  - i quattro inneschi: il webhook con `curl` e `curl.exe`, l'email con IMAP vero su Gmail e iCloud e la password per le app;
  - le prove di arresto e di ripresa;
  - la disinstallazione NSIS e le prove solo per Windows: firewall, contrasto elevato, Assistente vocale, DPAPI, Accesso controllato alle cartelle;
  - le prove solo per il Mac.

  La sezione 42 è il segnaposto per H e T: i passi arrivano da `docs/tappa-3-HT.md`.
- **Strumento della prova di una settimana** in `tools/prova-settimana/`. È TypeScript che Node 24 esegue da solo (`node tools/prova-settimana/prova.ts …`), senza dipendenze nuove e senza compilazione. Istruzioni in `tools/prova-settimana/README.md`.
- **Prove automatiche** in `tests/prova-settimana.test.ts`: 22 prove. Coprono le occorrenze della regola (cambio dell'ora compreso) e il confronto tra la regola e la cronologia e tra i file depositati e le esecuzioni. Coprono anche la memoria (`ps` del Mac e PowerShell), il verdetto, la pagina HTML e un archivio di esempio con lo schema vero del motore, letto mentre un'altra connessione ci scrive e anche senza `-wal` e `-shm`. Coprono infine i depositi su una cartella vera e il modello finto.

## Lo strumento

| File | Che cosa fa |
|---|---|
| `prova.ts` | I comandi: `prepara`, `avvia`, `rapporto`, `ferma`, `modello spento` / `modello acceso`. |
| `rapporto.ts` | Funzioni pure. Calcola le occorrenze della regola in modo indipendente dal motore (ore locali con `Intl`, ora legale come in 5.1) e confronta la regola con la cronologia e i file depositati con le esecuzioni. Analizza la memoria, dà il verdetto e scrive il rapporto in testo e in HTML. Non importa altri file, così il controllo dei tipi del progetto lo legge tramite la prova. |
| `archivio.ts` | Legge `archivio.db` con `readOnly` e `query_only`. Se non si può aprire, legge una copia fatta con `backup` in una cartella temporanea. |
| `deposito.ts` | I depositi: piccoli, grandi scritti lentamente (16 MB, un pezzo ogni 0,5 s), scaricati come `.crdownload` e poi rinominati, copie identiche, file cambiati, file temporanei da ignorare, file in una sottocartella. Annota tutto in `registri/depositi.jsonl`. |
| `memoria.ts` | La memoria del principale e del motore, dal Mac con `ps` e da Windows con `Get-CimInstance`. |
| `finto-modello.ts` | Un finto servizio compatibile OpenAI sulla porta di Ollama (11434). Parte solo se la porta è libera. Con il file `modello-spento` risponde 503. |

Il verdetto finale, scritto in cima al rapporto e stampato alla fine della settimana, considera superato il criterio solo se:

- la prova è durata sette giorni;
- nessuna occorrenza dell'orario è persa, doppia o fuori dalla regola;
- ogni file depositato ha esattamente le esecuzioni attese, e nessuna esecuzione è partita senza un file depositato;
- nessuna azione è ripetuta nella stessa esecuzione o ha un esito sconosciuto;
- nessuna approvazione è scaduta, nessuna esecuzione è bloccata e nessuna delle due automazioni è in errore;
- la memoria del motore e quella del principale sono cresciute meno del 20 per cento tra la mediana del secondo giorno e quella delle ultime 24 ore.

Le esecuzioni non riuscite, per esempio nella giornata con il modello spento, si elencano ma non fanno fallire il criterio: fanno parte dei disturbi previsti. La lettura della cronologia con lo screen reader resta a mano, e il rapporto lo dice.

## Verifiche fatte (Mac, Node 24.21.0)

- `npm run typecheck`: nessun errore.
- `npm test`: 87 file, 1097 prove, tutte verdi. Le 22 nuove di P falliscono se si rompe il conteggio delle perse o il filtro dei file temporanei: l'ho provato rompendoli apposta.
- `npm run lint`: 158 errori e 1 avviso, come prima. Nessuno è nel file di prova nuovo; `tools/**` è escluso dalla configurazione. Nel worktree mancava `tools/lint/node_modules`: ho usato un collegamento temporaneo a quello del checkout principale, poi l'ho tolto.
- Controllo dei tipi dello strumento intero con `tsc` e `allowImportingTsExtensions`, a parte: nessun errore.

### Prova breve con l'app vera in sviluppo

Circa 25 minuti sul Mac. L'ho fatta con `npm run build`, un `ARNIA_DATI` temporaneo, `ARNIA_CONFERME=si` e `ARNIA_CARTELLA`. Le due automazioni le ho attivate con i canali del preload, come in `e2e/pannello-vero.spec.ts`: lo script di Playwright stava nella cartella temporanea e non è nel ramo. Lo strumento usava `--min 0.5 --max 1.5`.

- Il modello finto è partito al posto di Ollama, e le esecuzioni lo hanno usato: 9 riuscite nei primi 8 minuti.
- Orario "ogni 5 minuti": partito in orario.
- Cartella: 8 file depositati (piccoli, uno grande da 16 MB, uno in `sotto/`) e 8 esecuzioni, nessuna doppia. `sotto/nota-8.txt` è arrivato mentre l'app era chiusa: alla riapertura è partito con `recuperata: sì`. Prima della riapertura il rapporto lo segnalava giustamente come perso.
- **Il motore in `ps`:** il principale in sviluppo è `…/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron -r …` (sotto Playwright) oppure `… Electron .`. Il motore è il figlio `Electron Helper --type=utility --utility-sub-type=node.mojom.NodeService`, l'unico con quel tipo. C'è anche un `network.mojom.NetworkService`, che va escluso, ed è escluso. Misura dal vivo: principale 143 MB, motore 79 MB, totale 450 MB.
- `ferma` ha fermato lo strumento entro 30 secondi, con l'ultimo rapporto.
- Il rapporto, letto subito dopo, dava "Finora nessun problema". Con l'ora del rapporto spostata oltre l'attesa dei file, risultavano 2 occorrenze dell'orario perse e 3 fuori regola. Vengono da come ho fatto la prova: ho riattivato l'automazione tre volte, e ogni volta l'ancora di "ogni 5 minuti" è cambiata; dopo l'app è rimasta chiusa. Vedi i limiti.

## Ganci nell'app che aiuterebbero (non fatti: P tocca solo i suoi file)

1. **Creare le due automazioni della prova senza il pannello**: un'opzione di sviluppo, per esempio `ARNIA_PROVA_SETTIMANA=<cartella>`, che attiva le due automazioni da `stato.json` con la finestra di sistema vera. Oggi la persona le crea nel pannello. Va bene anche così, perché fa parte della prova con lo screen reader, ma per la prova breve serve Playwright.
2. **Sospensioni e risvegli dal motore**: una riga nel registro o in `meta` a ogni `suspend` e `resume` di `powerMonitor`. Lo strumento oggi li deduce dai propri battiti in ritardo: sul Mac è affidabile, su Windows non distingue sempre una sospensione da un orologio spostato avanti (vedi sotto).
3. **La regola com'era alla partenza**: se `runs.trigger_json` dell'orario conservasse anche `due` (l'istante previsto, oggi solo nella chiave `schedule:<ms>`) e la regola o la sua impronta, lo strumento potrebbe giudicare anche un'automazione la cui regola è cambiata a metà.
4. **Il nome del processo del motore**: se il comando del motore contenesse "Arnia motore" (per esempio con `serviceName` di `utilityProcess.fork`), la misura non dipenderebbe da `node.mojom.NodeService`, che è un dettaglio interno di Electron.

## Limiti noti

- **La regola non deve cambiare durante la settimana.** Lo strumento confronta tutto con la regola salvata adesso: le esecuzioni fatte con una regola precedente risultano "fuori dalla regola", e le occorrenze della regola nuova prima del cambio "perse". Se serve cambiarla, ricomincia la prova.
- **Windows:** né lo strumento né la misura della memoria sono stati provati su Windows. `Get-CimInstance` è provato solo nell'analisi del suo JSON. Su Windows l'orologio monotono di Node di solito continua durante la sospensione: lo strumento la riconosce lo stesso dal battito in ritardo, ma se i due orologi non sono d'accordo annota "sospensione, oppure orologio spostato avanti". Lo spostamento dell'ora di sistema all'indietro si riconosce.
- **Le due automazioni della prova non scrivono file:** la scrittura giornaliera che passa dalla coda deve venire da un'automazione della persona, per esempio il template Riepilogo giornaliero. Per questo azioni e approvazioni si controllano su tutte le automazioni della settimana, non solo sulle due.
- **Le esecuzioni non riuscite** non fanno fallire il criterio, perché la giornata con il modello spento le produce di proposito. Vanno lette nel rapporto.
- **Il modello finto prende la porta di Ollama:** se Ollama parte dopo lo strumento, non trova la porta libera. Con Ollama vero basta non usare il finto (`prepara` lo sceglie da solo se Ollama risponde).
- **I file grandi** occupano spazio: in una settimana circa 300 MB nella cartella osservata. Si possono cancellare alla fine.
- **Lo strumento va rilanciato** dopo un riavvio del computer. Il periodo in cui è rimasto fermo si annota, ma in quel tempo non deposita file e non misura la memoria.
- **Le occorrenze e i file recenti** (5 minuti per l'orario, 15 minuti per i file) non si giudicano ancora: il rapporto li conta a parte.

## Da fare per chiudere la tappa

1. La settimana sul Mac e quella su Windows, con i disturbi della sezione 9.5, il rapporto letto ogni mattina e quello finale.
2. Il copione dalla sezione 25 alla 41 con i cinque screen reader. Poi la sezione 42, quando c'è `docs/tappa-3-HT.md`.
