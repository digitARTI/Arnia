# Memoria: agenti che ricordano da un'esecuzione all'altra

Data: 2026-12-14. Secondo dei due progetti annunciati nel progetto dei Documenti
([2026-12-13-documenti-design.md](2026-12-13-documenti-design.md), «Dopo: il modulo Memoria»), e poggia su di esso.

## Perché

La persona vuole che la memoria sia **un modulo da inserire nel progetto**, «in modo che l'utente possa costruire
agenti che ricordano le proprie azioni invece che esecuzioni separate ogni volta».

Oggi in Arnia:

- **Le Conversazioni ricordano già**: ogni modello e Agente tiene gli ultimi 20 messaggi della stessa conversazione,
  nell'archivio del motore (`conversation_memory`, [src/engine/migrations.ts](../../../src/engine/migrations.ts);
  `recall`/`remember` in [src/shared/engine.ts](../../../src/shared/engine.ts)). Finita la conversazione, non ne resta
  niente per le altre.
- **Le automazioni non ricordano niente**: ogni esecuzione partita da un orario, una cartella o un'email riparte da zero.
- **I Documenti** sono ciò che la persona scrive e l'agente legge soltanto. Ne abbiamo già l'embedder incluso
  (multilingual-e5-small), sqlite-vec e la ricerca ibrida per parole e per significato.

La persona ha chiesto di ispirarsi alla memoria di **Cheshire Cat** (vedi «Da dove prendiamo l'idea»).

**Successo:** una persona costruisce un'automazione che smista le email. Mette un modulo che richiama i ricordi
pertinenti prima del modello, e lascia che Arnia salvi da sola richiesta e risposta di ogni esecuzione. Il giorno
dopo arriva un'email dello stesso cliente: l'agente sa cosa gli ha risposto ieri. Dalla sezione Memoria la persona
legge cosa l'agente ricorda, corregge un ricordo sbagliato, cancella quelli delle prove fatte dall'editor. Niente
esce dal computer se non verso il modello che la persona ha scelto, come già succede per le Istruzioni.

## Da dove prendiamo l'idea: Cheshire Cat

Letta la versione 1.9.2 (giugno 2025), l'ultima della serie 1. La serie 2, ancora sperimentale, non ha più una
memoria nel nucleo: l'ha lasciata ai plugin, senza dire perché.

| Cheshire Cat 1 | Cosa fa | In Arnia |
|---|---|---|
| Memoria episodica | A ogni turno salva il messaggio della persona, con chi e quando. Separata per persona. | **Manca: è questo progetto.** |
| Memoria dichiarativa | I documenti caricati. | I Documenti, già fatti. |
| Memoria procedurale | Gli strumenti e i moduli che il gatto sa usare. | Non serve: in Arnia gli strumenti sono moduli. |
| Memoria di lavoro | Gli ultimi 20 messaggi della sessione, solo in memoria. | La memoria delle Conversazioni, già fatta. |

Come richiama: trasforma il messaggio in un vettore e cerca nelle tre raccolte (Qdrant, distanza del coseno). Ne
prende al massimo 3 per raccolta con somiglianza almeno 0,7, e li mette nel testo per il modello. Gli sviluppatori
vedono, correggono e cancellano i ricordi uno per uno via API.

Cosa prendiamo: ricordi episodici salvati da soli, richiamati per somiglianza con la richiesta, messi nel testo per il
modello, e visibili e correggibili uno per uno.

Cosa correggiamo dei suoi limiti:

- salva solo ciò che scrive la persona, non le risposte né dei riassunti → qui si salvano richiesta **e** risposta,
  oppure ciò che il progetto decide;
- cerca solo per vettori → qui ricerca ibrida, come per i Documenti, perché nomi, codici e date si trovano meglio per
  parole;
- se cambia l'embedder cancella la memoria → qui il testo sta a parte e i vettori si ricalcolano;
- la memoria si vede solo via API → qui una sezione dedicata nell'interfaccia.

## Obiettivi

1. **Due moduli** che lavorano su un **quaderno** con un nome: uno richiama i ricordi pertinenti, uno salva un
   ricordo (vedi «Perché due moduli e non uno»).
2. **Salvataggio automatico**: se in un progetto un quaderno viene letto ma nessun modulo ci scrive, alla fine di
   ogni esecuzione riuscita Arnia salva richiesta e risposta in quel quaderno.
3. **Richiamo ibrido**: per parole e per significato, con l'embedder incluso, come per i Documenti.
4. **Una sezione «Memoria» del progetto** con un'interfaccia dedicata: quaderni, ricordi, ricerca, lettura,
   modifica, aggiunta a mano, eliminazione, e cancellazione in blocco dei ricordi di prova.
5. **Le prove sono segnate**: ciò che salvano le esecuzioni dall'editor e i Casi di prova è segnato «prova».
6. **Niente si perde**: il testo dei ricordi sta nell'archivio del motore, con le sue protezioni; i vettori sono una
   copia che si può rifare.
7. **Accessibile** come la sezione Documenti: tutta da tastiera, provata con NVDA, Grillo e VoiceOver.

## Non obiettivi

- **Riassumere o fondere i ricordi da soli**, o ricavarne dei «fatti» come fa Khoj. Chi vuole un riassunto lo fa
  scrivere a un modello e lo collega a «Salva nella memoria».
- **Note collegate tra loro** con `[[collegamenti]]` in stile Obsidian, ed esportazione in Markdown. Possibili dopo.
- **Separare i ricordi per mittente o per persona** dentro un quaderno, come Cheshire Cat fa per utente. Oggi si
  separa usando quaderni diversi.
- **Portare i ricordi con il file del progetto** o sincronizzarli tra computer: restano su questo computer, come i
  file caricati nei Documenti.
- Cambiare la memoria delle Conversazioni: resta com'è, accanto a questa.

## Anti-obiettivi

- **Un ricordo perso**: un ricordo salvato non deve sparire per un aggiornamento di Arnia, un cambio di embedder, un
  archivio vettoriale rovinato o un processo che si ferma.
- **Un ricordo che esce dal computer** per una strada diversa dal modello che la persona ha messo nel progetto.
- **Ricordi delle prove mescolati in silenzio** a quelli veri.
- **Un ricordo richiamato senza che si sappia**: il Registro dice sempre quanti ricordi sono entrati e da quale
  quaderno.
- L'interfaccia o il motore rallentati dall'embedding: i vettori si calcolano solo nel processo dei Documenti.

## Approcci considerati

### Chi decide cosa ricordare (deciso dalla persona: tutte e due le strade)

- Tutto in automatico: ogni esecuzione salva ciò che è entrato e la risposta. Semplice, ma salva anche cose inutili.
- Lo decide il progetto: si salva solo ciò che si collega al modulo. Preciso, ma più lavoro per chi costruisce.
- **Tutte e due (scelto)**: se il progetto collega qualcosa da salvare, si salva quello; altrimenti richiesta e
  risposta.

### Chi condivide gli stessi ricordi (deciso dalla persona: quaderni con un nome)

- Una memoria per progetto: semplice, ma non separa cose diverse.
- Una memoria per automazione: separa, ma la Conversazione non sa cosa ha fatto l'automazione.
- **Quaderni con un nome (scelto)**: un campo «Quaderno», «principale» se non lo si cambia. Stesso nome, stessi
  ricordi.

### Come si vedono e si correggono (deciso dalla persona: dentro Arnia, con un'interfaccia dedicata)

- Note come file Markdown in una cartella, apribili con Obsidian. Scartata dalla persona.
- **Note nell'archivio di Arnia, con una sezione dedicata (scelto)**.

### Le prove (deciso dalla persona: segnate come prove)

- Scrivono come tutte: le prove sporcano i ricordi veri.
- Leggono senza scrivere: non si può provare la memoria dall'editor.
- **Scrivono, segnate «prova» (scelto)**, e si cancellano in blocco.

### Dove stanno i ricordi (deciso dalla persona: strada 2)

1. Tutto nel processo dei Documenti, in un archivio per progetto. Veloce da fare, ma mette dati che non si possono
   rifare in un posto pensato per dati che si rifanno (per esempio la pulizia degli archivi orfani dopo 90 giorni).
2. **Testo nell'archivio del motore, vettori nel processo dei Documenti (scelto)**: il testo ha le protezioni
   dell'archivio del motore (versioni dello schema, recupero); i vettori sono una copia per cercare. Cambiando
   embedder si ricalcolano dal testo; se il processo dei Documenti non risponde il ricordo si salva lo stesso e si
   cerca per parole. Costo: due posti da tenere allineati.
3. Tutto nel motore, vettori compresi: un posto solo, ma una seconda copia del modello (circa 150 MB) proprio dove
   girano le automazioni.

### Perché due moduli e non uno (scelta di chi ha scritto il progetto, da confermare)

Nella conversazione si era parlato di **un** modulo con un ingresso «Da ricordare» e un'uscita con i ricordi. Non si
può fare così: il motore rifiuta i progetti con un giro chiuso (errore `cycle` in
[src/shared/engine.ts](../../../src/shared/engine.ts)), e il caso tipico lo è — i ricordi vanno al modello, e la
risposta del modello (o il suo riassunto) tornerebbe allo stesso modulo. Quindi due moduli che condividono il
quaderno per nome:

- **Ricordi** richiama, prima del modello;
- **Salva nella memoria** salva, dopo.

La scelta «tutte e due» resta: se nessun «Salva nella memoria» scrive in un quaderno che un «Ricordi» legge, Arnia
salva da sola richiesta e risposta alla fine dell'esecuzione.

## Le parti già decise

### Il modulo «Ricordi»

- Categoria degli strumenti, accanto a Conoscenza. Tipo `memoryRecall`.
- **Ingresso «Domanda»** (testo): il testo con cui cercare, di solito la stessa richiesta che va al modello. Se è
  vuoto o non collegato, il modulo restituisce i ricordi più recenti.
- **Uscita «Ricordi»** (testo): da collegare alle Istruzioni di un modello o di un Agente. Un ricordo per blocco, dal
  più pertinente, ognuno con la data e l'origine in testa, per esempio
  `[13 dicembre 2026, automazione «Smista email»]` e poi il testo. Se non c'è nessun ricordo, l'uscita è vuota.
- **Campi**: «Quaderno» (testo, «principale» se non lo si cambia; propone i quaderni che esistono già nel progetto);
  «Quanti ricordi» (da 1 a 20, 5 se non lo si cambia); «Includi i ricordi di prova» (vale solo fuori dalle prove,
  spento se non lo si cambia; nelle prove i ricordi di prova si vedono sempre).
- Non richiama i ricordi salvati dalla stessa esecuzione (stesso codice di esecuzione), in nessun giro di ciclo né
  Sotto-agente: così un'esecuzione non ritrova ciò che ha appena scritto.
- **Registro**: quanti ricordi sono entrati, da quale quaderno, e se la ricerca per significato c'era o si è cercato
  solo per parole.

### Il modulo «Salva nella memoria»

- Categoria degli strumenti. Tipo `memorySave`.
- **Ingresso «Da ricordare»** (testo, obbligatorio). Nessuna uscita.
- **Campo «Quaderno»**, come sopra.
- Salva quando il modulo gira, non alla fine: se l'esecuzione dopo fallisce, il ricordo resta (è successo davvero).
- Mai lo stesso ricordo due volte (2026-12-15): ogni ricordo salvato da un modulo ha una chiave (esecuzione, o la prima
  della serie delle riprese; progetto; quaderno; punto del Salva senza i tentativi). Un Salva rifatto da un Ciclo o un
  Sotto-agente ritentato, o da una ripresa (anche Riparti da qui) di un'esecuzione fermata, interrotta o in errore,
  riscrive il suo ricordo (vince l'ultimo testo; codice e data di creazione restano). Dopo un'esecuzione riuscita,
  Riparti da qui salva ricordi nuovi. Anche dentro un modulo che poi non riesce, o che prende la strada Non riesce, il
  ricordo resta. Un ricordo corretto o cancellato a mano (anche svuotando il quaderno o cancellando le prove) non si
  riscrive più e non torna: la chiave è trattenuta e il Registro dice «Non riscritto nel quaderno X: il ricordo era stato
  corretto o cancellato a mano». Le chiavi trattenute se ne vanno con la memoria del progetto eliminata, o con la pulizia
  dell'archivio quando la serie non ha più esecuzioni. Dopo un rinomina del quaderno da A a B, un Salva rifatto della
  stessa serie aggiorna il ricordo che ora sta in B. I ricordi scritti a mano non hanno chiave.
- Testo vuoto: non salva niente, e il Registro lo dice.
- **Registro**: «salvato nel quaderno X».

### Il salvataggio automatico

- Vale per ogni quaderno che nel progetto è letto da un «Ricordi» e in cui nessun «Salva nella memoria» dello stesso
  progetto scrive.
- Alla fine di un'esecuzione **riuscita**: niente per quelle fermate, fallite o ancora in attesa.
- Il ricordo ha due parti: **Richiesta**, i valori che gli Ingressi del progetto hanno ricevuto (per un'automazione,
  ciò che l'innesco ci ha messo, per esempio l'email), ognuno con il nome dell'Ingresso se sono più di uno;
  **Risposta**, il testo delle Uscite, nell'ordine del progetto e con il loro nome se sono più di una. Se non c'è
  nessuna Uscita, solo la richiesta.
- Ogni messaggio di una Conversazione è un'esecuzione, quindi salva un ricordo come le altre; la richiesta è il solo
  messaggio nuovo, non la storia della conversazione.
- Un'esecuzione ripresa (dopo un'approvazione, una fermata o un errore) salva una volta sola, quando finisce bene.
- Si decide guardando solo i moduli del progetto stesso, non quelli dei progetti inclusi: un Sotto-agente fa il suo
  salvataggio automatico per i suoi quaderni, con la sua richiesta e la sua risposta.
- Lo fa chi esegue il progetto nel motore, alla fine dell'esecuzione, non il modulo: per questo vale per tutte le
  origini allo stesso modo.

### Il quaderno

- Un quaderno è identificato da **progetto + nome**. Il nome si confronta senza maiuscole e senza spazi in più ai
  lati; «Principale» e «principale» sono lo stesso quaderno.
- Un quaderno esiste da quando ha un ricordo, o da quando la persona lo crea nella sezione.
- **Sotto-agenti** (scelta di chi ha scritto il progetto, da confermare): i moduli di un progetto incluso usano i
  quaderni del progetto incluso, identificati dal suo codice. Il progetto incluso si rilegge dal suo file e tiene il
  suo codice ([src/shared/policy.ts](../../../src/shared/policy.ts), `sanitizeProject`), quindi è lo stesso del
  progetto originale; un progetto duplicato invece ha un codice nuovo e quaderni vuoti. Così un Sotto-agente ricorda le stesse cose sia quando
  gira da solo sia dentro un altro progetto. La copia inclusa resta senza le cartelle dei Documenti, come oggi.

### I ricordi

- Un ricordo ha: testo; quaderno; data di creazione e di ultima modifica; origine (automazione con il suo nome,
  Conversazione, esecuzione dall'editor, Caso di prova, scritto a mano); il codice dell'esecuzione se c'è; il segno
  «prova».
- **Sono prove** le esecuzioni partite dall'editor (anche passo per passo, «Esegui da questo modulo» e le riprese,
  anche quando riprendono un'esecuzione vera) e i Casi di prova, anche di un progetto che ha automazioni. Non lo sono
  le automazioni e le Conversazioni. Conta da dove parte l'esecuzione.
- **Lunghezza**: al massimo 8000 caratteri; oltre si tronca, con il segno «…», e il Registro lo dice. Per la ricerca
  per significato conta l'inizio (il limite dell'embedder, 512 unità); la ricerca per parole vede tutto il testo.
- **Nessuna cancellazione da sola**: i ricordi crescono finché la persona non li cancella. Oltre 10.000 ricordi in un
  quaderno la sezione lo segnala, senza bloccare niente.
- **Progetto nel Cestino**: i ricordi restano finché il Cestino non viene svuotato; poi si cancellano. Come i file
  caricati nei Documenti.

### Dove stanno

- **Il testo** nell'archivio del motore, con una nuova versione dello schema: una tabella dei ricordi e il suo indice
  FTS5 per la ricerca per parole (stesse regole dei Documenti: `unicode61 remove_diacritics 2`). L'archivio del motore
  ha già le versioni, il recupero e la memoria delle Conversazioni.
- **I vettori** nel processo dei Documenti, in un archivio **separato** da quello dei documenti di ogni progetto, così
  ricordi e documenti non si mescolano. Ogni vettore porta il codice del ricordo e un'impronta del testo.
- **Allineamento**: a ogni ricordo nuovo, modificato o cancellato il motore lo fa sapere al processo dei Documenti
  (passando dal principale, come oggi fanno le ricerche). All'avvio e quando il processo dei Documenti riparte, si
  confrontano codici e impronte e si rifanno i vettori che mancano o sono vecchi, a blocchi e con la stessa priorità
  bassa della lettura dei Documenti. Se cambia l'embedder, si rifanno tutti dal testo. Un avviso perso non va
  ritentato mentre il motore gira: un vettore di un ricordo cancellato o cambiato non fa danni, perché nella fusione
  conta solo se il ricordo esiste ancora nell'archivio del motore con la stessa impronta.
- **Ricerca**: il motore cerca per parole nel suo archivio, chiede i vettori più vicini per quel quaderno, e fonde i
  due elenchi con RRF (k = 60), come i Documenti. Se il processo dei Documenti non c'è o non ha ancora finito, si
  cerca solo per parole e il Registro lo dice.

### La sezione «Memoria»

Una sezione del progetto accanto a Documenti, con un'interfaccia dedicata:

- l'elenco dei **quaderni**, ognuno con quanti ricordi ha e quanti sono di prova;
- per il quaderno scelto, l'elenco dei **ricordi** dal più recente: data, origine, segno «prova», prima riga;
- **Cerca**: la stessa ricerca ibrida del modulo, così la persona vede cosa l'agente richiamerebbe;
- **Leggi e modifica** un ricordo; **Nuovo ricordo** scritto a mano; **Elimina** con conferma;
- **Cancella i ricordi delle prove** del quaderno, con conferma che dice quanti sono;
- **Nuovo quaderno**, **Rinomina** e **Elimina quaderno** (con conferma che dice quanti ricordi si perdono).
  **Rinomina** cambia il nome anche nei moduli di questo progetto che lo usano: è una modifica del progetto, quindi le
  automazioni che lo usano chiedono una nuova approvazione, e la conferma lo dice. Non tocca i progetti che includono
  questo come Sotto-agente: usano già i suoi quaderni per codice. **Elimina quaderno** lascia i moduli come sono: la
  conferma elenca quelli che lo usano ancora, e il quaderno ricomincia vuoto al primo ricordo salvato.
- Tutto da tastiera, con gli stessi schemi della sezione Documenti: elenchi con le frecce, annunci raggruppati in una
  sola regione, conferme che riportano il fuoco in un punto sensato.

### Dati che escono dal computer

I ricordi richiamati entrano nel testo per il modello come le Istruzioni: escono dal computer solo se il modello
scelto è un servizio in rete, e il modulo «Ricordi» lo dichiara come oggi fa Conoscenza, così l'avviso del progetto
lo dice.

### Consenso

Un'automazione approvata con un modulo «Ricordi» o «Salva nella memoria» legge e scrive solo i quaderni del suo
progetto. Aggiungere uno di questi moduli cambia il progetto e chiede una nuova approvazione, come ogni altro modulo.

### Vincoli

- Nessuna dipendenza nuova: si riusano l'embedder, sqlite-vec e `node:sqlite` già inclusi.
- Nessuna CI remota: tutto si verifica sul computer, con le prove su elitedesk (Windows) e oldshark (Mac Intel).
- Testi dell'interfaccia in italiano e in inglese, come il resto di Arnia.

### Scelte fatte da chi ha scritto il progetto (da confermare leggendo)

1. Due moduli invece di uno, per il giro chiuso (vedi sopra).
2. Nomi: «Ricordi» e «Salva nella memoria»; la sezione «Memoria».
3. 5 ricordi richiamati se non lo si cambia, fino a 20.
4. Domanda vuota: i ricordi più recenti.
5. Fuori dalle prove i ricordi di prova non si richiamano, se non si accende «Includi i ricordi di prova».
6. Salvataggio automatico solo per le esecuzioni riuscite.
7. Un Sotto-agente usa i quaderni del progetto incluso, condivisi con il progetto originale.
8. Ricordi lunghi al massimo 8000 caratteri.
9. Nessuna cancellazione da sola; avviso oltre 10.000 ricordi in un quaderno.
10. Ricordi di un progetto nel Cestino cancellati solo allo svuotamento.
11. Nessuna soglia minima di somiglianza: si prendono i più pertinenti secondo la fusione, come nei Documenti. Cheshire
    Cat usa 0,7 sul coseno, ma i punteggi di e5 stanno quasi tutti tra 0,7 e 0,9 e una soglia fissa scarterebbe a caso.
12. Rinominare un quaderno cambia anche i moduli di questo progetto; eliminarlo no.
13. Il salvataggio automatico guarda solo il progetto stesso; i Sotto-agenti fanno il loro.

## Lasciato a chi costruisce

- Il numero della nuova versione dello schema dell'archivio del motore: la successiva a quella su main quando si
  comincia.
- Come aggiungere i dati dei ricordi all'evento `step` del Registro (accanto a `knowledge`), e dove agganciare la
  cancellazione dei ricordi allo svuotamento del Cestino, seguendo ciò che fanno già i file caricati dei Documenti.

- I nomi delle tabelle, dei messaggi tra processi e dei file.
- Come il motore passa i ricordi nuovi al processo dei Documenti, purché un ricordo salvato non dipenda dalla risposta
  di quel processo.
- Il formato esatto dell'impronta del testo.
- La forma dell'interfaccia dentro questi limiti, seguendo lo stile già usato per Documenti.
- Come si riconosce l'origine di un'esecuzione (editor, Caso di prova, automazione, Conversazione) partendo da ciò che
  il motore già sa.

## Rischi noti

- **Ricordi che peggiorano le risposte**: ricordi vecchi o sbagliati richiamati con sicurezza. Mitigazione: data in
  testa a ogni ricordo, Registro, sezione per correggerli.
- **Crescita**: senza cancellazione automatica un quaderno di un'automazione frequente cresce molto (un'esecuzione ogni
  5 minuti sono circa 100.000 ricordi l'anno). sqlite-vec e FTS5 reggono, ma l'elenco della sezione deve caricarli a
  pagine.
- **Due posti da allineare**: un difetto nell'allineamento dà ricordi trovati solo per parole. Si vede dal Registro e
  si sistema da solo al riavvio.
- **Ricordi con dati personali** (email di clienti) che restano a lungo sul computer: la sezione li rende visibili e
  cancellabili, e la cancellazione del quaderno è una via semplice.
