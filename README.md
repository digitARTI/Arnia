<div align="center">
  <img src="docs/immagini/arnia.svg" alt="Icona di Arnia: tre celle di favo color ambra su fondo scuro" width="112" />

  <h1>Arnia</h1>
</div>

Costruttore di agenti AI per Windows e Mac, pensato per essere usato interamente con screen reader e tastiera. Un agente si crea partendo da un template o aggiungendo moduli e collegandoli tra loro.

Stato: tappa 1 in corso. Si può costruire un agente dalla vista struttura con la sola tastiera, salvarlo, riaprirlo ed eseguirlo con un modello sul computer (Ollama o LM Studio) oppure con un servizio a chiave compatibile OpenAI.

<p align="center"><img src="https://raw.githubusercontent.com/digitARTI/Arnia/glancecard/glancecard/Arnia.svg" width="880" alt="Arnia a colpo d'occhio, aggiornato ogni giorno: commit degli ultimi 30 giorni, release, stelle, segnalazioni e richieste di modifica, un anno di commit, il ritmo della settimana, i linguaggi, gli ultimi commit e le ultime release, chi ha contribuito. Le scritte della scheda sono in inglese." /><br>
<sub>Scheda fatta con <a href="https://github.com/gfazioli/glancecard">glancecard</a> · aggiornata ogni giorno</sub></p>

## Cosa serve

- Node.js 24 o successivo.
- Per eseguire un agente: [Ollama](https://ollama.com) o LM Studio avviato, con almeno un modello installato, oppure la chiave di un servizio compatibile OpenAI.

## Comandi

Installare le dipendenze:

```
npm install
```

Avviare l'app in sviluppo:

```
npm run dev
```

Eseguire le prove automatiche:

```
npm test
```

Controllare i tipi:

```
npm run typecheck
```

Compilare l'app:

```
npm run build
```

Su Windows, con l'app avviata, stampare l'albero che vedono gli screen reader basati su UI Automation:

```
powershell -ExecutionPolicy Bypass -File scripts/dump-uia.ps1
```

## Tasti

Su Mac, Cmd al posto di Ctrl. Ctrl da solo su Mac non fa nulla in Arnia: resta a VoiceOver. Dove la tabella dà due combinazioni separate da "oppure", su Mac il menu mostra quella con Cmd, perché i tasti funzione chiedono Fn e Cmd+F5 accende VoiceOver.

| Tasto | Azione |
|---|---|
| F6, Maiusc+F6 | Zona successiva, zona precedente |
| Ctrl+Maiusc+C | Conversazione con l'agente |
| F1 | Guida rapida |
| Ctrl+N, Ctrl+O | Nuovo progetto, apri progetto |
| Ctrl+Maiusc+N | Nuovo agente da un template |
| Ctrl+Maiusc+O | Apri un progetto recente |
| Ctrl+Maiusc+D | Mostra o nascondi il diagramma |
| Ctrl+Virgola | Impostazioni |
| Ctrl+D | Duplica il modulo (nella Struttura) |
| Alt+Freccia su, Alt+Freccia giù | Sposta il modulo prima o dopo il vicino (nella Struttura) |
| Ctrl+S, Ctrl+Maiusc+S | Salva, salva con nome |
| F5 oppure Ctrl+R | Esegui l'agente |
| Maiusc+F5 oppure Ctrl+Punto | Ferma l'esecuzione |
| F10 oppure Ctrl+Maiusc+R | Esegui passo per passo (su Windows F10 apre anche la barra dei menu) |
| Ctrl+F5 oppure Ctrl+Alt+R | Riprendi l'esecuzione (su Mac solo Cmd+Option+R) |
| Ctrl+Maiusc+E | Cambia esperienza: visiva o essenziale |
| Ctrl+Maiusc+T | Esegui i casi di prova |
| Ctrl+Maiusc+P | Tutti i comandi, con ricerca |
| Ctrl+Maiusc+A | Aggiungi modulo dopo quello selezionato |
| Ctrl+L | Collega a |
| Ctrl+Maiusc+L | Scollega |
| Ctrl+G | Vai al modulo collegato |
| F2 | Rinomina il modulo (nella Struttura) |
| Canc (su Mac anche Cmd+Cancella) | Elimina il modulo (nella Struttura) |
| Ctrl+Z, Ctrl+Y | Annulla, Ripeti |
| Esc | Chiude la finestra aperta e torna dov'eri |

Le zone sono cinque: Libreria moduli, Struttura, Proprietà, Problemi, Registro.

- **Libreria**: frecce per scorrere, Invio per aggiungere il modulo. Se il modulo selezionato nella Struttura può alimentare quello nuovo, vengono collegati subito.
- **Struttura**: è un albero. Frecce su e giù per scorrere. Destra apre un ramo chiuso, oppure entra nel modulo successivo del flusso; sinistra chiude il ramo aperto, oppure torna al modulo precedente. Asterisco apre tutti i rami dello stesso livello. Scrivere le prime lettere di un nome porta a quel modulo. Invio porta alle sue Proprietà. Inizio e Fine.
- **F6** non ripete il nome della zona: lo legge già lo screen reader entrando nella regione.
- **Problemi**: Invio su un problema porta al campo o al modulo da correggere.
- **Registro**: dopo un'esecuzione contiene il Risultato, raggiungibile con F6 per rileggerlo.
- Mentre scrivi in un campo valgono i comandi su file, esecuzione, zone e tavolozza; Ctrl+Z annulla il testo del campo.
- Tutti i comandi sono anche nei menu File, Modifica, Agente e Vista.

### Impostazioni

Ctrl+Virgola apre le Impostazioni: lingua (del sistema, italiano, inglese), esperienza (visiva o essenziale), modalità semplice o avanzata, dettaglio degli annunci, diagramma mostrato o nascosto, lettura della risposta frase per frase. Ogni scelta vale subito, senza riavvio, e viene ricordata.

- **Leggi la risposta mentre arriva, frase per frase**: spenta, la risposta si sente tutta alla fine. Accesa, ogni frase si sente appena è completa e alla fine si sente solo il resto. Ferma interrompe la lettura.
- Gli errori che fermano un'esecuzione si sentono subito, anche a metà di un altro annuncio.

- In **modalità semplice**, quella predefinita, le Proprietà mostrano solo i campi essenziali e dicono quanti altri ce ne sono in modalità avanzata.
- Il **dettaglio degli annunci** ha tre livelli. Breve: annunci ridotti all'essenziale e, nella Struttura, solo il nome del modulo. Normale. Dettagliato: nella Struttura ogni modulo dice anche il suo contenuto.
- Tema chiaro o scuro, contrasto elevato e movimento ridotto seguono il sistema. La dimensione del testo si cambia dal menu Vista.

### Aspetto, scorciatoie e guida

Nelle Impostazioni si scelgono anche il tema (come il sistema, chiaro, scuro) e la dimensione del testo. Contrasto elevato e movimento ridotto seguono il sistema.

Dal menu Aiuto, **Scorciatoie** elenca tutti i comandi con la loro combinazione. Invio su un comando apre la finestra in cui premere la nuova combinazione: serve Ctrl o Alt con un tasto, oppure un tasto funzione. Se la combinazione è già usata da un altro comando l'app lo dice e non la accetta. Ogni scorciatoia si ripristina da sola o tutte insieme.

F1 apre la **Guida rapida**.

### Salvataggio automatico

Le modifiche non salvate vengono messe al sicuro poco dopo ogni cambiamento. Se l'app si chiude in modo anomalo, alla ripartenza il progetto viene recuperato, l'app lo annuncia e lo considera non salvato. Una chiusura regolare o un salvataggio eliminano la copia di sicurezza.

### Prova del modello

Dal menu Agente, **Prova il modello** manda tre richieste brevi al modello scelto e dice in quanti secondi risponde, se segue le istruzioni, se sa scrivere dati strutturati e se è adatto ai template. Dopo ogni esecuzione il Registro elenca, modulo per modulo, che cosa ha ricevuto e che cosa ha prodotto.

### Libreria e file recenti

Sopra l'elenco della Libreria c'è la ricerca: Freccia giù entra nei risultati, Invio aggiunge il primo. F6 porta comunque sull'elenco, non sul campo. Ctrl+Maiusc+O elenca gli ultimi otto progetti aperti o salvati.

### Duplicare e spostare

Ctrl+D copia il modulo con il focus, con tutta la sua configurazione; la copia non è collegata. Alt+Freccia su e Alt+Freccia giù scambiano il modulo con il vicino dello stesso livello della Struttura. Lo spostamento cambia solo l'ordine in cui i moduli sono elencati, non i collegamenti.

### Template

Ctrl+Maiusc+N propone sette agenti pronti. Se Ollama è avviato e ha un modello, Arnia lo sceglie da sola; se resta altro da completare, per esempio una cartella, lo dice e lo mostra tra i Problemi.

- **Assistente**, **Riassunto di un testo**, **Traduzione**: un modello con le sue istruzioni. Non toccano file e non usano la rete oltre al modello.
- **Risponde dai tuoi documenti**: cerca la risposta nei file di testo di una cartella che scegli tu. Legge solo quella cartella.
- **Risponde da pagine web, con le fonti**: legge le pagine di cui gli dai l'indirizzo. Gli indirizzi escono dal computer. Non ha un motore di ricerca. L'elenco "Fonti:" in fondo alla risposta lo scrive Arnia, con le pagine lette davvero.
- **Assistente che lavora in una cartella**: legge e scrive file di testo in una cartella che scegli tu; chiede il permesso prima di ogni scrittura.
- **Bozza da approvare**: scrive un testo e si ferma per fartelo approvare o correggere.

In un modulo Agente che legge pagine web, il campo avanzato "Titolo dell'elenco delle pagine lette" fa aggiungere quell'elenco a qualsiasi risposta.

### Nuovo da descrizione

Il comando "Nuovo da descrizione" (menu File o tavolozza dei comandi) crea un progetto da ciò che scrivi a parole. Per esempio: "Risponde alle domande dei clienti leggendo le pagine web che indico. Se la domanda parla di reso spiega la procedura, altrimenti risponde in generale. Prima di consegnare voglio approvare io."

Serve un modello. Arnia usa per primo un modello sul computer; la finestra dice quale modello userà e se la descrizione esce dal computer, prima che tu scriva.

Il modello legge la descrizione e decide poche cose: nome, domanda iniziale, istruzioni, se servono file, pagine web o documenti, se devi approvare tu, e le parole di un'eventuale condizione. La struttura la costruisce Arnia da quelle scelte. Per questo il progetto è sempre valido e non può fare cose che la descrizione non chiede.

Alla fine Arnia dice che cosa contiene il progetto. Le istruzioni le ha scritte un modello: rileggile nella Struttura e correggile. Se serve una cartella, la trovi tra i Problemi.

### Due esperienze: visiva ed essenziale

Arnia ha due modi di presentarsi, con le stesse funzioni, gli stessi comandi e le stesse zone. Si cambia con Ctrl+Maiusc+E, dal pulsante nella barra in alto, dalla tavolozza dei comandi, dal menu Vista o dalle Impostazioni, senza riavvio, e la scelta viene ricordata.

- **Esperienza visiva**, quella di partenza. Il flusso è disegnato come un telaino di un'arnia: ogni modulo è una cella del favo, colorata secondo la sua famiglia (parole, guida, mente, conoscenza, strade, controllo, sotto-progetti). Durante un'esecuzione la cella che lavora si accende di miele, un'ape vola dalla cella che le passa il lavoro, e ogni cella finita viene opercolata. Una frase sotto il telaino dice a che punto si è. Nel Registro ogni passo ha un timbro: fatto, non riuscito, saltato, nota. La zona dove sta il focus si illumina. Il telaino si inclina appena verso il puntatore.
- **Esperienza essenziale**: niente movimento né effetti, zone che scorrono come un documento nello stesso ordine di F6, il diagramma classico. Pensata per gli screen reader e per chi preferisce un'interfaccia ferma.
- In entrambe: il disegno è nascosto agli screen reader e sotto c'è la stessa informazione a parole; nessuna cosa si fa solo con il mouse. Con il movimento ridotto chiesto dal sistema, anche l'esperienza visiva resta ferma. Tema chiaro e scuro, contrasto elevato e zoom al 200% sono rispettati.
- I colori dei moduli aiutano a riconoscerli, ma il tipo è sempre scritto accanto. La selezione ha sempre anche un bordo, non solo un colore.

### Diagramma

La zona Diagramma, l'ultima nel giro di F6, mostra il flusso disegnato da sinistra a destra (nell'esperienza visiva, come celle del favo). La disposizione è automatica e segue ogni modifica fatta nella Struttura. Il disegno è nascosto agli screen reader: sotto c'è la stessa informazione a parole. Con il mouse, un clic su un modulo lo seleziona nella Struttura. Ctrl+Maiusc+D la nasconde o la mostra.

### Servizi AI

Il comando Servizi AI è nel menu Agente e nell'elenco di tutti i comandi (Ctrl+Maiusc+P). Da lì si prova la connessione a un servizio, si aggiunge un servizio a chiave (OpenAI, Anthropic, Google Gemini, OpenRouter o un altro compatibile), se ne cambia la chiave o lo si rimuove.

- La chiave viene cifrata dal sistema operativo e resta nella cartella dei dati dell'app. Non viene mai scritta nei progetti e l'interfaccia non può rileggerla.
- L'indirizzo di un servizio deve iniziare con https. Fa eccezione solo un programma su questo stesso computer.
- Un modulo Modello che usa un servizio a chiave lo dice nella Struttura ("I dati escono dal computer") e l'esecuzione annuncia a quale servizio vengono inviati i dati.
- Un progetto ricorda il servizio per identificativo: aperto su un altro computer, il servizio va scelto di nuovo.

### Eseguire un agente

I modelli piccoli sul computer tendono a ignorare il testo quando le istruzioni viaggiano separate. Per questo, con Ollama e LM Studio, Arnia unisce le istruzioni alla richiesta; con i servizi a chiave le tiene separate. La scelta si cambia nel campo avanzato "Come inviare le istruzioni" del modulo Modello.

F5 avvia l'agente. Se c'è un modulo Ingresso, si apre una finestra con la sua domanda. La risposta del modello compare nel Risultato mentre arriva, ma viene annunciata una sola volta, per intero, alla fine. Con un modello sul computer la prima risposta può richiedere fino a un minuto.

### Modulo Agente e strumenti

Il modulo **Agente** è un modello che decide da solo quali strumenti usare per rispondere. Nelle sue Proprietà si sceglie che cosa può fare:

- **leggere i file della cartella di lavoro**: elencarli, leggerli, cercarvi un testo;
- **scrivere file nella cartella di lavoro**: prima di ogni scrittura si apre una finestra con il nome del file e il contenuto, con Consenti e Rifiuta (Esc rifiuta);
- **leggere pagine web** pubbliche.

La **cartella di lavoro** è l'unica che l'agente può toccare e si sceglie con il pulsante "Scegli la cartella", che apre la finestra di sistema. Un progetto ricevuto da altri può nominare una cartella, ma gli strumenti funzionano solo dopo che l'hai scelta tu su questo computer. Lo strumento web non può raggiungere il computer né la rete locale.

Durante l'esecuzione ogni uso di uno strumento viene annunciato e resta nel Registro, con ciò che lo strumento ha ricevuto e restituito. Il testo letto da file e pagine è trattato come un dato, non come un ordine.

Non tutti i modelli sanno usare gli strumenti: **Prova il modello** lo dice. I modelli piccoli sul computer possono sbagliare o inventare quando uno strumento dà errore: i passi nel Registro permettono di controllare che cosa è successo davvero.

L'esempio `examples/agente-documenti.arnia.json` è un agente pronto: va solo scelta la cartella.

### Strade: Condizione, Smista, Unisci

- **Condizione** guarda il testo che riceve (contiene, non contiene, è uguale a, comincia con, è vuoto, non è vuoto) e lo manda su una di due strade: "Se sì" oppure "Se no". Più parole si separano con una virgola; le maiuscole non contano.
- **Smista** manda il testo su una di tre strade secondo le parole che contiene: prima strada, seconda strada, Altrimenti. È utile dopo un modello a cui hai chiesto di rispondere con una categoria.
- **Unisci** riceve testi da più moduli e ne fa uno solo. Serve anche a riunire le strade prima di un'Uscita: passa ciò che arriva dalla strada scelta.

I moduli che stanno sulla strada non scelta non vengono eseguiti: un modello lì non viene interrogato. Nella Struttura un modulo con più uscite dice dove porta ciascuna ("Se sì: Modello; Se no: Unisci"), e "Collega a" e "Scollega" nominano l'uscita. Dopo l'esecuzione il Registro dice quale strada è stata scelta e quali moduli non sono stati eseguiti.

L'esempio `examples/solo-domande.arnia.json` interroga il modello solo se il testo contiene un punto interrogativo.

### Progetti dentro progetti: Sotto-agente e Per ogni elemento

- **Sotto-agente** usa un altro progetto come se fosse un solo modulo. Nelle Proprietà, "Scegli il progetto" apre la finestra di sistema e include una copia del file scelto. I moduli Ingresso del progetto incluso diventano gli ingressi del Sotto-agente, i moduli Uscita le sue uscite, con gli stessi nomi: si collegano con "Collega a" come tutte le altre porte.
- **Per ogni elemento** riceve un elenco (elementi separati da a capo, riga vuota, virgola o punto e virgola) ed esegue il progetto incluso una volta per elemento. Il progetto incluso deve avere un solo Ingresso. I risultati tornano nello stesso ordine dell'elenco. Con "Esegui insieme" lavora su tre elementi alla volta.

Il progetto incluso è una copia: se cambi il file originale, sceglilo di nuovo. Un progetto incluso che ha problemi aperti viene segnalato nella zona Problemi. Se contiene un agente che scrive file, ogni scrittura chiede sempre il permesso, qualunque cosa dica il progetto incluso.

Nel Registro i passi interni hanno il nome completo, per esempio "Per ogni domanda › 2 › Modello": modulo esterno, numero dell'elemento, modulo interno.

L'esempio `examples/domande-in-serie.arnia.json` fa rispondere l'Assistente a più domande separate da un punto e virgola.

### Conoscenza: rispondere dai propri documenti

Il modulo Conoscenza cerca nei documenti di una cartella i brani che riguardano una domanda e li passa a un Modello o a un Agente, che risponde leggendoli.

Come si collega:

1. L'Ingresso va collegato sia alla Domanda del modulo Conoscenza sia alla Richiesta del Modello.
2. I Brani del modulo Conoscenza vanno collegati alle Istruzioni del Modello. Le Istruzioni accettano più testi: puoi collegarci anche un modulo Istruzioni, per esempio "Rispondi solo con ciò che trovi nei documenti".
3. Nelle Proprietà del modulo Conoscenza si sceglie la cartella dei documenti, con la finestra di sistema.

Che cosa legge e che cosa no:

- Legge i file di testo della cartella e delle sue sottocartelle: testo semplice, Markdown, CSV, pagine HTML (senza i tag).
- Non legge PDF, documenti Word né fogli di calcolo: li salta e lo dice.
- Salta i file più grandi di 1 MB e legge al massimo 2000 documenti.
- Passa al modello al massimo il testo indicato nelle proprietà avanzate (6000 caratteri, circa due pagine, se non lo cambi).

Dopo ogni ricerca il Registro dice quanti documenti ha letto, da quali vengono i brani, quali file ha saltato e perché, e se del testo utile è rimasto fuori dal limite.

La ricerca è per parole e avviene tutta su questo computer: non serve un modello e non esce nulla. Il rovescio è che non capisce i sinonimi: conviene fare domande con le parole che stanno nei documenti. Con pochi documenti brevi si può scegliere "Tutti i documenti, finché ci stanno".

### Se un modulo non riesce

Per i moduli Modello, Agente, Conoscenza, Sotto-agente e "Per ogni elemento", nelle proprietà avanzate ci sono due scelte:

- **Quante volte riprovare**, da 0 a 5. Arnia riprova solo dopo errori che possono passare da soli: un servizio che non risponde, troppo traffico, un guasto del servizio. Non riprova dopo una chiave rifiutata o una cartella che manca. Tra un tentativo e l'altro aspetta un secondo, poi due, poi quattro.
- **Che cosa fare se alla fine non riesce**: fermare l'esecuzione e spiegare perché (è il comportamento predefinito), oppure proseguire sulla strada "Se fallisce".

Con la strada "Se fallisce" il modulo ha un'uscita in più, che porta ciò che aveva ricevuto. Si collega a un altro modulo: per esempio un secondo Modello sul computer, da usare quando il servizio a chiave non risponde. Per riunire le due strade serve un modulo Unisci.

Ogni tentativo e ogni cambio di strada sono annunciati e restano nel Registro, con il motivo. "Ferma esecuzione" interrompe anche l'attesa tra i tentativi.

### Casi di prova

Un caso di prova è una domanda salvata insieme a ciò che la risposta deve contenere. Serve a controllare, dopo ogni modifica, che il progetto risponda ancora bene.

- **Casi di prova** (menu Agente o tavolozza dei comandi). Mostra i casi con l'ultimo esito di ognuno. Da qui si aggiunge un caso, lo si modifica, lo si elimina o lo si esegue da solo. Un caso nuovo parte da ciò che hai scritto nell'ultima esecuzione.
- **Esegui i casi di prova (Ctrl+Maiusc+T).** Li esegue uno dopo l'altro senza chiedere nulla. Annuncia l'esito di ognuno, con il motivo quando non passa, e alla fine apre un riepilogo con la risposta ottenuta da ogni caso.

In un caso scrivi le parole o le frasi che la risposta deve contenere, separate da virgola: devono esserci tutte. Puoi scrivere anche quelle che non deve contenere. Maiuscole e accenti non contano.

Arnia controlla le parole, non il significato: una risposta giusta detta con altre parole non passa. Conviene chiedere poche parole sicure, per esempio un nome o un numero. Ogni caso interroga davvero i modelli: con un servizio a chiave ha un costo. I casi si salvano nel file del progetto; gli esiti no.

### Variabili, risposta a campi e Trasforma

Tre strumenti per progetti più precisi. I campi della risposta si vedono in modalità avanzata.

- **Variabili del progetto** (menu Agente o tavolozza dei comandi). Sono testi con un nome, scritti uno per riga come `negozio = Ferramenta Rossi`. Nei moduli Istruzioni, Ingresso, Approvazione umana e Trasforma, `{{negozio}}` viene sostituito dal valore. Servono a cambiare in un punto solo un nome, un tono, un indirizzo usati in più moduli.
- **Campi della risposta** (modulo Modello). Se scrivi dei nomi separati da virgola, per esempio `categoria, urgenza, riassunto`, il modello deve rispondere con quei campi. Ogni campo diventa un'uscita del modulo: puoi collegare `categoria` a uno Smista e `riassunto` a un'Uscita. L'uscita Risposta porta tutti i campi insieme. Se il modello non dà i campi, l'esecuzione si ferma e lo dice; con "Quante volte riprovare" Arnia ritenta.
- **Trasforma.** Compone un testo senza usare un modello. Riceve fino a tre testi e nel "Testo da comporre" li richiami con `{{primo}}`, `{{secondo}}`, `{{terzo}}`. Per un solo campo di una risposta a campi scrivi `{{primo.categoria}}`.

Prima di eseguire, Arnia controlla i richiami: una variabile che non esiste, un ingresso richiamato ma non collegato, un campo che il Modello collegato non dà compaiono tra i Problemi, con il loro nome.

I valori dei campi sono sempre testi. Non tutti i servizi accettano la richiesta di rispondere a campi: se un servizio la rifiuta, l'errore lo dice.

### Passo per passo e ripresa

- **Esegui passo per passo (F10).** Prima di ogni modulo Arnia si ferma e dice quale modulo sta per partire e che cosa riceverà. Invio lo esegue; "Prosegui senza fermarti" finisce l'esecuzione senza altre soste; Esc la ferma.
- **Riprendi l'esecuzione (Ctrl+F5).** Dopo una fermata o un errore riparte dal punto in cui si era interrotta. I moduli già riusciti non vengono rifatti: la domanda non viene chiesta di nuovo e i modelli già andati a buon fine non vengono interrogati di nuovo. Il Registro dice quali moduli non sono stati rifatti.
- **Esegui da questo modulo** (menu Agente o tavolozza dei comandi). Rifà il modulo selezionato nella Struttura e tutto ciò che ne dipende, tenendo il resto dell'ultima esecuzione. Serve a provare una modifica alle istruzioni o a un modello senza ripetere ciò che sta prima.

Se tra un'esecuzione e la ripresa cambi un modulo, Arnia rifà quel modulo e ciò che ne dipende, e tiene il resto. Cambiare solo il nome non fa rifare nulla.

Ciò che resta di un'esecuzione sta in memoria: si perde chiudendo Arnia o aprendo un altro progetto. Il passo per passo si ferma sui moduli del progetto, non dentro i progetti inclusi.

### Utilizzo, spesa e limiti

Dopo ogni esecuzione il Registro dice, per ogni modulo che ha interrogato un modello, quante richieste ha fatto, quanti token ha inviato e ricevuto e quanto ha speso. L'ultima riga dei passi è il totale dell'esecuzione.

- **Token.** Sono quelli che dichiara il servizio. Se il servizio non li dichiara, Arnia li stima dalla lunghezza dei testi e lo dice.
- **Spesa.** Un modello sul computer non costa. Per un servizio a chiave, scrivi nelle proprietà avanzate del modulo Modello o Agente i due prezzi del listino, in dollari per milione di token: testo inviato e testo ricevuto. Senza prezzi il Registro dice "Spesa non calcolata".
- **Limiti.** Il comando "Limiti del progetto" (menu Agente, o tavolozza dei comandi) cambia tre cose: quante volte al massimo si interrogano i modelli, quanti minuti può lavorare un'esecuzione, quanto può spendere. Il limite di spesa è facoltativo.

Quando la spesa supera il limite l'esecuzione si ferma e lo spiega. Il costo di una richiesta si conosce solo quando è finita: Arnia ferma quindi dopo la richiesta che supera il limite, non prima. La spesa dei progetti inclusi conta nel limite del progetto che li contiene.

### Approvazione umana

Il modulo Approvazione umana ferma il progetto e mostra un testo a una persona prima che prosegua: per esempio la bozza di un messaggio scritta da un modello, prima di consegnarla.

- La finestra mostra la domanda scritta nel modulo e il testo da controllare; il focus va sul testo.
- **Approva** (o Ctrl+Invio) manda il testo sulla strada "Approvato". Se il modulo lo permette, il testo si può correggere prima: prosegue quello corretto, e il Registro lo dice.
- **Rifiuta** (o Esc) manda il testo com'era sulla strada "Rifiutato". Se quella strada non è collegata a nulla, il progetto finisce lì.
- **Ferma l'esecuzione** ferma tutto.
- Mentre aspetti, il tempo massimo del progetto non scorre.
- Se la finestra di Arnia non è in primo piano, una notifica di sistema dice che il progetto ti aspetta. Si può togliere dalle proprietà avanzate del modulo. Lo stesso avviso parte quando un agente chiede il permesso di scrivere un file o di usare uno strumento.
- Vale anche dentro un Sotto-agente o un "Per ogni elemento": la finestra dice da quale modulo interno viene la richiesta, e con più elementi eseguiti insieme le richieste arrivano una alla volta.

### Che cosa può fare il progetto

Il comando "Che cosa può fare il progetto", nel menu Agente e tra tutti i comandi (Ctrl+Maiusc+P), apre un riepilogo in parole semplici. Conviene leggerlo prima di eseguire un progetto ricevuto da altri.

- Comincia con una frase "In breve", poi sei parti con il loro titolo: Modelli AI, File, Pagine web, Server MCP, Approvazioni, Limiti.
- Per ogni modulo dice che cosa può fare: quale modello usa e se i testi escono dal computer, quale cartella può leggere o scrivere e se chiede il permesso, se legge pagine web, quali server MCP usa e con quali permessi.
- Conta anche i moduli dei progetti inclusi, e ricorda che da lì ogni strumento chiede sempre il permesso.
- Il riepilogo descrive, non decide: i limiti li applica Arnia durante l'esecuzione.

### Server MCP

Un server MCP è un programma, o un servizio in rete, che offre strumenti agli agenti: cercare in un archivio, leggere un calendario, fare calcoli. Arnia parla il protocollo MCP (Model Context Protocol), quindi i server già esistenti si possono usare così come sono.

**Aggiungere un server.** Menu Agente, Server MCP, poi "Aggiungi un server". I tipi sono due:

- **Programma su questo computer**: si scrive la riga di comando che lo avvia, per esempio `npx -y @modelcontextprotocol/server-memory`. Il programma parte con i tuoi stessi permessi: aggiungi solo programmi di cui ti fidi.
- **Indirizzo web**: l'indirizzo deve iniziare con https (http solo per un programma su questo computer). Il codice d'accesso è facoltativo, viene cifrato dal sistema operativo e non finisce mai nei progetti.

Dopo il salvataggio Arnia prova il collegamento e dice quanti strumenti ha trovato.

**Decidere i permessi.** Server MCP, il server, "Strumenti e permessi". Per ogni strumento:

- **Chiedi ogni volta** (predefinito): prima dell'uso compare una finestra con il nome dello strumento e i dati che l'agente vuole inviare.
- **Consenti sempre**: lo strumento parte senza chiedere.
- **Non usare**: l'agente non lo vede nemmeno.

**Farli usare a un agente.** Nelle Proprietà del modulo Agente, il gruppo "Server MCP" ha una casella per ogni server.

Da sapere:

- I server sono configurati su questo computer, non nel progetto. Un progetto ricevuto da altri può nominare un server, ma non può aggiungerne: se il server manca, l'esecuzione si ferma e lo dice.
- Uno strumento usato da un progetto incluso (Sotto-agente, Per ogni elemento) chiede sempre il permesso.
- Ciò che uno strumento restituisce è trattato come un dato, non come un ordine per il modello.
- Per ora non c'è l'accesso con OAuth: i server che lo richiedono non si collegano.

### Conversazione

Ctrl+Maiusc+C, o Conversazione nel menu Agente, apre una finestra di chat con l'agente. Serve un progetto con un solo modulo Ingresso e almeno un modulo Uscita, senza problemi aperti.

- Il focus parte dal campo **Messaggio**. Invio invia, Maiusc+Invio va a capo.
- Ogni risposta viene annunciata per intero quando è pronta.
- Maiusc+Tab porta ai **Messaggi**, sull'ultimo: Freccia su e giù li scorrono uno per volta, Inizio e Fine vanno al primo e all'ultimo. Ogni messaggio è un articolo del registro della conversazione; se arriva un messaggio nuovo mentre stai leggendo, resti dove sei.
- Quando la risposta finisce e il pulsante Ferma sparisce, se avevi il focus lì passa al campo Messaggio.
- I moduli Modello e Agente ricordano gli ultimi dieci scambi, quindi l'agente sa che cosa gli hai già detto.
- Un errore o un arresto compare come nota tra i messaggi; si può riscrivere e riprovare.
- **Nuova conversazione** dimentica tutto. Esc chiude la finestra senza perdere i messaggi.

La conversazione non viene salvata e ricomincia se modifichi il progetto.

## Documenti

- [PIANO.md](PIANO.md): piano del progetto e attività.
- [docs/formato-progetto.md](docs/formato-progetto.md): formato dei file di progetto.
- [docs/contratto-moduli.md](docs/contratto-moduli.md): come è fatto un modulo.
- [docs/verifiche-tappa-0.md](docs/verifiche-tappa-0.md): verifiche fatte nella tappa 0.

## Licenza

GPL-3.0 o successive.

## Prove con screen reader

Il copione per le prove manuali, passo per passo e con gli annunci attesi, è in [docs/prove-manuali.md](docs/prove-manuali.md). Nessuna di quelle prove è ancora stata eseguita.

---

<p align="center">
  <a href="https://digitarti.github.io">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://digitarti.github.io/assets/brand/logo-orizzontale-negativo.svg" />
      <img src="https://digitarti.github.io/assets/brand/logo-orizzontale.svg" alt="digitARTI" width="150" />
    </picture>
  </a>
  <br>
  <sub>Un progetto digitARTI. Human in the loop, agents in the build.</sub>
</p>
