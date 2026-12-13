# Documenti: le scelte prese durante il lavoro

Queste sono le decisioni che il piano e il progetto lasciavano aperte e che ho preso io mentre si lavorava. Sono nell'ordine in cui le ho prese. Per ognuna c'è che cosa costa se è sbagliata.

## Ordine e piattaforme

1. **Compiti 2 e 3 prima del compito 1**, mentre aspettavo il tuo sì alle librerie. Se sbagliato: niente, cambia solo l'ordine.
2. **Mac con processore Intel.** Il motore dei vettori non ha una versione nativa per Intel, quindi lì usa la versione WebAssembly, che è già compresa nelle librerie. Verificato su oldshark: legge tutti i 21 documenti di prova. Se sbagliato: sui Mac Intel la ricerca sarebbe solo per parole.
3. **Windows su processore ARM.** sqlite-vec non esiste per questa piattaforma, quindi si usa la ricerca dei vettori in memoria prevista dal progetto. Se sbagliato: è più lenta con archivi molto grandi.
4. **Il motore dei vettori può mancare.** In quel caso i brani si salvano senza vettori, la ricerca per parole funziona sempre e i vettori si ricalcolano quando il motore torna disponibile. Se sbagliato: poco.

## Lettura dei file

5. **Il PDF protetto per le prove** si crea con un piccolo programma Swift, senza strumenti nuovi. Se sbagliato: va rifatto a mano.
6. **Nuovo motivo «file non leggibile»**, per un file sparito o senza permesso di lettura. È più chiaro di «danneggiato». Se sbagliato: un motivo in più nell'elenco.
7. **L'aiutante OCR del Mac** viene compilato durante la costruzione del pacchetto e non è salvato in git. Se sbagliato: conta l'ordine dei passi di costruzione.
8. **L'OCR ha un tempo massimo** di 60 secondi per pagina. Se lo supera, l'aiutante viene chiuso e riavviato. Se sbagliato: le scansioni molto lente vanno in errore, ma il limite si può cambiare.
9. **Gli aiutanti OCR** stanno nella cartella `ocr/mac` o `ocr/win` del pacchetto. La versione minima è macOS 12, che è quella che Electron richiede comunque.
10. **Se l'aiutante OCR si blocca due volte di fila** senza riuscire, si considera non disponibile. Una lettura riuscita azzera il conto. Se sbagliato: si arrende troppo presto o troppo tardi.
11. **Errori dell'OCR.** Se manca la lingua, il file finisce tra i «Non letti» con il suo motivo. Se l'OCR non è disponibile, il documento tiene il testo che ha. Una pagina fallita si salta e le altre continuano.
12. **I file di tipo non letto** compaiono tra i «Non letti» con il motivo, invece di essere ignorati senza dire niente. Lo chiede il progetto.
13. **Limiti di grandezza:** testo 1 MB, PDF 200 MB, Word 50 MB, immagini 30 MB, cioè i valori del piano. I documenti senza lingua per l'OCR si rileggono con «Rileggi tutto».
14. **Le foto HEIC si leggono con il sistema operativo.** Su Windows serve l'estensione HEIF; se non c'è, il file finisce tra i «Non letti» con il motivo. Se sbagliato: un tipo di file in più da gestire.

## Ricerca

15. **Ricerca per parole.** Prima si cerca la domanda intera come frase, poi una qualsiasi delle parole. Le parole con l'apostrofo si separano. Se sbagliato: va ritoccato il modo in cui si ordinano i risultati.
16. **Unione dei due ordinamenti** pesata come fa GPT4All (RRF con k = 60). Se sbagliato: va ritoccato l'ordinamento.
17. **Il modo dei vettori in uso si mostra nella sezione:** sqlite-vec, in memoria, oppure assenti con il consiglio «Rileggi tutto».

## Archivio, cartelle e consenso

18. **Dove stanno i file.** L'archivio è in `<dati di Arnia>/documenti/<progetto>/archivio.sqlite`, i file caricati in `.../caricati`.
19. **Nomi dei file caricati.** Sono rifiutati i nomi con `/`, `\`, `..` o vuoti. Se un nome esiste già diventa «nome (2).ext». Si scartano anche i nomi che Windows non accetta.
20. **Pulizia degli archivi senza progetto.** Un archivio si cancella solo se il suo progetto non esiste più da nessuna parte, cestino compreso. Se non si capisce, si aspettano 90 giorni. I file caricati di un progetto nel cestino restano finché non svuoti il cestino. Se sbagliato: si occupa spazio più a lungo, ma non si perde niente.
21. **«Autorizza»** apre la finestra di sistema già sulla cartella giusta. Il permesso si dà solo se scegli proprio quella cartella.
22. **Dopo aver collegato o tolto una cartella, l'editor ricarica il progetto**, così le modifiche non salvate non cancellano il collegamento.
23. **«Leggi file» su un PDF già nei Documenti** usa il testo già estratto invece di rileggerlo. Ogni lettura si può fermare insieme all'esecuzione.
24. **Il limite di 1 MB** non blocca più PDF, Word e immagini: vale per il testo estratto, che viene tagliato con una nota. Se sbagliato: va più testo nei messaggi al modello.
25. **I progetti delle automazioni accese si seguono dall'avvio di Arnia**, non solo quando sono aperti nell'editor. Un'esecuzione segue il progetto solo finché è in corso.

## Accessibilità

26. **L'elenco «Non letti» si percorre con le frecce**, come la Struttura, perché Grillo e VoiceOver non lo leggevano. Se sbagliato: un piccolo rifacimento dell'interfaccia.
27. **NVDA legge la barra dei comandi alla chiusura delle conferme.** Resta aperto e scritto nel resoconto delle prove: il fuoco va nel punto giusto e Grillo si comporta bene. Se sbagliato: chi usa NVDA sente qualche parola in più in quel punto.
28. **Gli annunci che arrivano entro 0,3 secondi si dicono insieme, una volta sola.** VoiceOver non è stato riprovato con questa versione finale. Se sbagliato: con VoiceOver un annuncio potrebbe perdersi, e lo si vedrebbe alla prossima prova con i lettori.

## Decisa da te

29. **Un progetto incluso come Sotto-agente non porta con sé le sue cartelle collegate.** Hai scelto tu: «Non si portano dietro».
