# Formato del file di progetto

Un progetto di Arnia è un file di testo JSON con estensione `.arnia.json`. È pensato per essere letto anche da una persona e confrontato riga per riga tra due versioni.

La definizione eseguibile è in [src/shared/project.ts](../src/shared/project.ts). Tre esempi validi sono nella cartella [examples](../examples).

## Campi

| Campo | Contenuto |
|---|---|
| `format` | Sempre `arnia.project`. Serve a riconoscere il file |
| `version` | Versione del formato. Ora è 2 |
| `id` | Identificativo (codice) del progetto: lettere minuscole, cifre e trattini. Vedi «Il codice del progetto» |
| `name` | Nome letto dall'interfaccia |
| `description` | Descrizione di una riga |
| `modules` | Elenco dei moduli |
| `connections` | Elenco dei collegamenti tra moduli |
| `permissions` | Permessi e limiti dell'agente |
| `tests` | Facoltativo. Casi di prova: per ognuno `name`, `inputs` (il testo per ogni modulo Ingresso), `contains` ed `excludes` (parole separate da virgola) |
| `documents` | Facoltativo. Le cartelle collegate ai Documenti: `folders`, un elenco di `{"path": "...", "recursive": true}`. I file caricati non stanno nel progetto: si trovano per `id` |
| `variables` | Facoltativo. Testi con un nome (`{"negozio": "Ferramenta Rossi"}`), richiamati nei moduli come `{{negozio}}`. I valori sono testi |

Ogni modulo ha `id`, `type` (il tipo definito nel contratto dei moduli), `name` e `config` (i valori dei suoi campi).

Ogni collegamento ha `from` e `to`, ciascuno con `module` (identificativo del modulo) e `port` (identificativo della porta).

I permessi sono `folders` (cartelle accessibili), `tools` (strumenti consentiti), `maxSteps` (limite di passi), `maxCostUsd` (limite di spesa, oppure `null`) e `maxMinutes` (durata massima).

## Il codice del progetto

Su ogni computer Arnia lega al codice (`id`) dati che non stanno nel file: i ricordi e i quaderni della Memoria, i file caricati dei Documenti, le cartelle e i server autorizzati. Il codice da solo non basta a prenderli: un file che dichiara il codice di un altro progetto non ne eredita i dati.

- Arnia tiene un registro dei file di ogni progetto aperto o salvato (`<dati dell'app>/documenti/<id>/progetto`, i percorsi visti, il più recente per primo; all'avvio vi entrano anche i file della cartella dei progetti e i recenti non ancora registrati).
- Quando un file si apre (Apri, Recenti, la cartella dei progetti) o si legge per includerlo, e il suo codice appartiene a **un altro file che esiste ancora e ha ancora quel codice**, il file appena aperto riceve un codice nuovo, e Arnia lo dice. Il codice nuovo vale nel progetto aperto e si scrive nel file al prossimo salvataggio: il progetto risulta modificato, e il file ricevuto non si sovrascrive da solo. Finché non si salva, Arnia ricorda la sostituzione (`<dati dell'app>/codici-nuovi.json`): riaperto, anche in un'altra sessione, il file riceve gli stessi codici nuovi, senza ripetere l'avviso. Ogni salvataggio di Arnia in quel percorso, o il percorso registrato con il codice che il file ha ora, toglie il ricordo; una rinomina dalla cartella dei progetti lo porta con sé.
- Se il file registrato non c'è più o non ha più quel codice (spostato, rinominato, ripristinato da una copia), il codice resta e i dati seguono il progetto: il registro passa al nuovo percorso. Lo stesso file riaperto o salvato sul posto non cambia nulla.
- Due file con lo stesso codice nella cartella dei progetti: quello già registrato lo tiene, l'altro ne riceve uno nuovo quando si apre.
- I progetti inclusi (Sotto-agenti e cicli Per ogni elemento, a ogni livello) si controllano a ogni apertura, noto o no il file: un codice incluso che appartiene a un progetto di questo computer resta solo se Arnia lo ha approvato per quel file, altrimenti cambia, e Arnia lo dice. Approvati sono gli inclusi che Arnia stessa ha scritto in quel file (Salva, la cartella dei progetti), quelli di un duplicato e, una volta sola al primo avvio dopo questo cambiamento, quelli dei file già nella cartella dei progetti e tra i recenti (`<dati dell'app>/inclusi.json`). Includere un proprio progetto e salvare ne condivide i ricordi per scelta. Se le approvazioni si perdono, i codici inclusi cambiano (con l'avviso), mai il contrario.
- All'avvio la semina del registro (prima i recenti, poi la cartella dei progetti) finisce prima che un progetto si possa aprire.

Il codice resta comunque leggibile e modificabile da chiunque abbia il file: non è un segreto, ed è il registro a decidere a quale file appartiene. La logica è in [src/main/project-identity.ts](../src/main/project-identity.ts).

Limiti noti:

- **Il progetto vero non c'è più.** Se nessun file registrato è ancora il progetto (cestinato, cancellato, spostato su un disco staccato), un file che dichiara quel codice lo tiene e ne ritrova i dati: è la stessa regola che fa seguire i dati a un progetto spostato o ripristinato da una copia, e Arnia non distingue i due casi.
- **Un file non ancora aperto nella cartella dei progetti.** Un file con il codice di un altro progetto (o con un Sotto-agente con quel codice) messo nella cartella dei progetti tiene vivi per la pulizia i dati di quel codice finché resta lì senza essere aperto: la pulizia legge i codici dai file della cartella. Aperto una volta, vale con i codici nuovi.
- **Prima dell'aggiornamento.** Al primo avvio dopo questo cambiamento Arnia si fida dei file che trova già tra i recenti e nella cartella dei progetti: un file ostile già lì prima può essere registrato per primo con il codice di un progetto che non era ancora nel registro, e i suoi inclusi sono approvati. Il primo tentativo fissa l'elenco dei file di allora: se un file non risponde (un disco di rete, entro 2 secondi) si riprova agli avvii dopo, ma solo per quei file, e dopo 5 tentativi la migrazione si chiude. Un recente che non c'è più, anche su una chiavetta staccata, conta come fatto. Fa eccezione una cartella dei progetti che al primo avvio non si legge: i suoi file entrano nell'elenco la prima volta che si legge, quindi un file finito lì nel frattempo sarebbe approvato. All'avvio chi apre un progetto aspetta la semina e la migrazione al più 10 secondi.
- **Copie fatte fuori da Arnia.** Una copia di un proprio progetto fatta nel Finder o in Esplora file, aperta mentre l'originale c'è ancora, riceve un codice nuovo; e i suoi Sotto-agenti e cicli che includono propri progetti ricevono codici nuovi (con l'avviso), perché quel file non è mai stato scritto da Arnia. Per una copia che tiene tutto, usa Duplica.

## Regole

- **Nessuna posizione sul diagramma.** La disposizione la calcola l'app. Un file che contiene coordinate viene rifiutato.
- **Nessun campo sconosciuto.** Un campo non previsto fa rifiutare il file, così gli errori di battitura non passano inosservati.
- **Nessuna chiave o segreto.** Le chiavi sono cifrate dal sistema operativo nella cartella dei dati dell'app; il file di progetto contiene solo l'identificativo del servizio. Su un altro computer il servizio va scelto di nuovo.
- **Scrittura stabile.** L'app scrive sempre i campi nello stesso ordine, con rientro di due spazi e una riga vuota finale. Un file aperto e salvato senza modifiche resta identico.

## Caricamento e validazione

Il caricamento avviene in due tempi distinti.

1. **Forma del file** (`loadProject`). Controlla formato, versione e campi. Gli esiti negativi sono tre: non è un progetto, è di una versione più recente dell'app, oppure non è valido.
2. **Senso del progetto** (`validate` in [src/shared/graph.ts](../src/shared/graph.ts)). Controlla identificativi doppi, tipi di modulo sconosciuti, campi obbligatori vuoti, ingressi obbligatori non collegati, troppi collegamenti sullo stesso ingresso, collegamenti rotti, tipi incompatibili e cicli. Ogni problema ha un codice e indica modulo e campo, così l'elenco Problemi può portare il focus nel punto da correggere.

Un progetto con problemi di senso si apre comunque: è normale durante la costruzione. Non si può però eseguire.

## Migrazione tra versioni

- Quando il formato cambia, `version` aumenta di uno e si aggiunge una funzione di migrazione dalla versione precedente.
- All'apertura l'app applica in sequenza tutte le migrazioni necessarie e poi valida il risultato.
- Un file di versione più recente dell'app non viene aperto: l'app chiede di aggiornarsi e non tocca il file.
- Il file originale non viene mai riscritto all'apertura. La versione nuova viene scritta solo al primo salvataggio.
