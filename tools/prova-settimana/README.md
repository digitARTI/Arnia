# Prova di una settimana (tappa 3, criterio di uscita)

Lo strumento prepara la prova, deposita file nella cartella osservata, misura la memoria di Arnia, legge l'archivio in sola lettura e ogni mattina scrive un rapporto. Alla fine dei sette giorni dice se il criterio di uscita è superato. Usa solo Node 24, senza installare niente. I comandi si lanciano dalla cartella del repository.

## Avviarlo

1. `node tools/prova-settimana/prova.ts prepara`. Crea `~/Arnia/Prova settimana` con la cartella `In arrivo`, due progetti e `stato.json`. Se Ollama risponde, i progetti usano il suo primo modello; altrimenti usano un modello finto che lo strumento avvia al posto di Ollama. Nessuno dei due costa niente.
2. `node tools/prova-settimana/prova.ts avvia`, in un terminale da lasciare aperto. Da qui si contano i sette giorni.
3. In Arnia crea le due automazioni seguendo le istruzioni stampate da `prepara`: "Prova settimana, orario" (ogni 1 ora, con recupero) e "Prova settimana, cartella" (su `In arrivo`, anche nelle sottocartelle, parte quando arriva o cambia un file).
   In sviluppo (Arnia avviata da questa cartella, non l'app installata) c'è una scorciatoia per la prova breve: avvia Arnia con `ARNIA_PROVA_SETTIMANA=<cartella della prova>` e le due automazioni si attivano da sole da `stato.json`, con le stesse finestre di sistema del pannello (oppure con `ARNIA_CONFERME=si`). La cartella osservata viene autorizzata per il progetto. Ai riavvii successivi non succede niente. Nella prova vera, invece, le automazioni si creano nel pannello, con lo screen reader.
4. Dopo un riavvio del computer rilancia `avvia`: il periodo in cui lo strumento era fermo viene annotato.

## Fermarlo

Ctrl+C nel suo terminale, oppure `node tools/prova-settimana/prova.ts ferma` da un altro terminale. In entrambi i casi scrive l'ultimo rapporto. Per la giornata con il modello spento: `prova.ts modello spento`, poi `prova.ts modello acceso`. Con Ollama vero basta chiudere Ollama.

## Leggerlo

Nella cartella `rapporti` trovi `rapporto-AAAA-MM-GG` (ogni giorno dopo le 7), `ultimo-rapporto` (ogni ora) e `rapporto-finale`. Ognuno è in due forme: `.txt` e `.html`, con i titoli per saltare con H. La terza riga dice il verdetto; la prima sezione elenca i problemi. `prova.ts rapporto` scrive subito `rapporto-adesso`.

Il rapporto controlla:

- ogni occorrenza della regola oraria, calcolata in modo indipendente dal motore, contro la cronologia: puntuali, in ritardo, recuperate, saltate, perse, doppie, fuori regola. Un'esecuzione partita con un'altra regola (la persona l'ha cambiata durante la prova: l'impronta `rule` in `runs.trigger_json` è diversa) non si giudica con quella di adesso;
- ogni file depositato (`registri/depositi.jsonl`) contro le esecuzioni: perse, doppie, partite senza un file depositato (per esempio un file temporaneo);
- le azioni ripetute o dall'esito sconosciuto e le approvazioni scadute, su tutte le automazioni;
- le sospensioni e i salti dell'orologio, i riavvii di Arnia e del motore. Oltre a quelle viste dallo strumento (i suoi battiti in ritardo), il rapporto elenca le righe che il motore scrive nell'archivio (`system_events`, dall'archivio alla versione 2): sospensioni con il loro risveglio, avvii, chiusure, cambi di fuso. Una sospensione dubbia dello strumento (su Windows: "oppure orologio spostato avanti") che coincide con una del motore è segnata "Confermata dal motore";
- la memoria del motore e del processo principale: la crescita tra il secondo giorno e l'ultimo deve restare sotto il 20 per cento. Riporta anche la dimensione dell'archivio.

Opzioni: `--base`, `--dati` (la cartella dei dati di Arnia, per esempio quella di `ARNIA_DATI`), `--cartella`, `--min` e `--max` (minuti tra i depositi, 20 e 70 se non li indichi), `--senza-modello`, `--modello`, `--processo`.

Le prove automatiche sono in `tests/prova-settimana.test.ts`.
