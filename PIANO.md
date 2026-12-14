# Arnia: piano di progetto

Applicazione desktop per Mac e Windows che permette di creare agenti AI e automazioni partendo da template o componendo moduli collegati tra loro, utilizzabile interamente con screen reader e tastiera.

Stato al 10 dicembre 2026: tappa 1 chiusa nel funzionamento su Windows. 454 prove automatiche (dopo le correzioni dell'audit di sicurezza del 10 dicembre e la loro adozione nell'interfaccia, vedi 3.3), più prove con tasti reali nell'app e con Ollama (llama3.2). Restano fuori, per scelta o per mancanza di mezzi: prove con Grillo e gli altri screen reader e verifica su Mac (alla fine, a repo online e completa), un servizio a chiave reale, LM Studio, le finestre di sistema per aprire e salvare, l'aspetto in tema scuro e contrasto elevato, la tabella delle capacità (rinviata alla tappa 2). Tappa 2 avviata: fatti il modulo Agente (2.1) e gli strumenti integrati (2.3), in parte i permessi (2.8) ; fatti i moduli di controllo (2.5) e il Sotto-agente (2.6) e la modalità conversazione (2.11) e gli strumenti tramite server MCP (2.2) e il modulo Approvazione umana (2.7) e i permessi con il loro riepilogo (2.8) e il modulo Conoscenza (2.4) e la gestione degli errori per modulo (2.10) e i nuovi template (2.15). Nuova interfaccia (2.19): due esperienze, visiva ed essenziale, testi riscritti, correzioni di accessibilità; vedi sotto i limiti.

## 1. Decisioni già prese

| Tema | Decisione |
|---|---|
| Utenti | Persone non tecniche e tecniche; modalità semplice di default, opzioni avanzate a scomparsa |
| Accessibilità | Creazione e uso completi con screen reader; la vista struttura è la vista principale |
| Esecuzione | Dentro l'app, con motore in background per le automazioni |
| Modelli | Solo chiavi API (protocollo compatibile OpenAI) e AI in locale (Ollama, LM Studio e simili). Nessun uso degli abbonamenti: deciso il 9 dicembre 2026, motivi in [docs/verifiche-tappa-0.md](docs/verifiche-tappa-0.md) |
| Licenza | GPL-3.0 o successive, come Grillo. Formula "o successive" confermata il 10 dicembre 2026 |
| Repository | Pubblica, su GitHub sotto l'account digitARTI (github.com/digitARTI/Arnia), dal 10 dicembre 2026; la vecchia repository privata su svitaTLCO va eliminata |
| CI in remoto | Nessuna, deciso il 10 dicembre 2026: GitHub Actions è disattivato e i workflow partono solo a mano. Prove, lint, end-to-end e pacchetti si eseguono in locale su Mac e Windows |
| Lingue | Italiano e inglese dalla tappa 1 |
| Screen reader per le prove | Grillo, NVDA, JAWS e Assistente vocale su Windows; VoiceOver su Mac. Grillo è lo screen reader open source sviluppato dall'autore del progetto (github.com/digitARTI/Grillo), basato su UI Automation |
| Tipi di agente | Conversazionali e automazioni (a orario, su file, webhook, email) |
| Distribuzione | Uso privato, eventualmente open source |
| Tecnologia | Electron, React, TypeScript |
| Nome | Arnia |
| Tappe | Quattro, ognuna usabile da sola |

## 2. Decisioni ancora aperte

Non bloccano la tappa 0. Vanno chiuse prima della fine della tappa 1.

1. **Chi fa le prove manuali** a fine tappa e con quale cadenza.
2. **Mascotte.** Il progetto si chiama Arnia; la mascotte (un'ape) e il suo ruolo nell'interfaccia sono da definire entro la tappa 2, insieme alla creazione da descrizione.

### Orientamenti del 10 dicembre 2026

Discussi in una conversazione a lato e annotati qui su richiesta dell'autore. Sono orientamenti da tenere presenti, non ancora approvati punto per punto.

1. **Nessun framework per agenti.** Il motore resta scritto a mano, senza LangChain o LangGraph: moduli, permessi e Registro leggibile sono proprio ciò che un framework deciderebbe al posto di Arnia. LangSmith è escluso perché manda dati in rete, contro la scelta "solo API e AI in locale".
2. **Librerie esterne solo per pezzi precisi**, da valutare quando ci si arriva, controllandone prima lo stato e con il permesso dell'autore prima di scaricarle: lettura di PDF e Word per il modulo Conoscenza; eventuale ricerca per significato con embedding tramite Ollama; la libreria MCP ufficiale in TypeScript, soprattutto per l'accesso con OAuth.
3. **Ripresa di un'esecuzione interrotta (2.12)** scritta a mano, salvando gli eventi che il motore già emette.
4. **Turnlink** (github.com/digitARTI/turnlink, dello stesso autore: canale di messaggi tra agenti di programmazione). Non serve dentro un progetto di Arnia, dove bastano collegamenti e Sotto-agente. Può servire dopo la tappa 2, insieme agli avvii automatici, per collegare Arnia ad agenti esterni: moduli "Canale" per inviare e ricevere, progetti avviati da un messaggio; come dipendenza facoltativa. I messaggi in arrivo vanno trattati come dati, con le regole di permesso degli strumenti.

Non deciso: l'esportazione dei progetti verso LangGraph; una prova di Turnlink come server MCP.

## 3. Principi di progetto

Questi punti valgono per tutte le tappe e sono il criterio con cui si accetta o si rifiuta ogni attività.

### 3.1 Modello concettuale

- **Un progetto è un flusso di lavoro.** Il diagramma descrive passi e collegamenti. Un passo può essere un agente (modello che decide da solo quali strumenti usare) oppure un passo deterministico (condizione, ciclo, lettura file). Questa distinzione va mostrata chiaramente, perché è ciò che rende prevedibile un'automazione.
- **I dati passano per uscite con nome.** Ogni modulo produce valori con un nome leggibile. Gli altri moduli li scelgono da un elenco, senza dover scrivere sintassi a mano. La sintassi a mano resta disponibile in modalità avanzata.
- **Porte tipizzate.** Ogni ingresso e uscita ha un tipo (testo, elenco, file, vero/falso, oggetto). Il comando "Collega a" propone solo destinazioni compatibili.
- **Le posizioni nel diagramma non sono dati dell'utente.** Le calcola l'app. Il file del progetto non le contiene.

### 3.2 Accessibilità

- Conformità WCAG 2.2 livello AA come minimo verificabile; l'obiettivo reale è che un compito completo sia comodo, non solo possibile.
- Ogni azione ha un comando da tastiera e una voce di menu. Nessuna funzione esiste solo come trascinamento.
- Quattro zone con punti di riferimento, raggiungibili con F6 e Maiusc+F6: Libreria moduli, Struttura, Proprietà, Registro.
- Scorciatoie che non entrano in conflitto con NVDA, JAWS, VoiceOver e Assistente vocale: niente tasti singoli senza modificatore, niente combinazioni con Ins o Ctrl+Opzione. Tutte le scorciatoie sono modificabili ed elencate in una finestra dedicata.
- Annunci con livello di dettaglio regolabile (breve, normale, completo). Le risposte in streaming del modello vengono annunciate per frasi complete o a fine risposta, mai parola per parola.
- Gestione esplicita del focus: dopo ogni azione il focus va in un punto prevedibile e annunciato; dopo una cancellazione va all'elemento vicino.
- Annulla e Ripeti su tutte le modifiche, con annuncio di cosa è stato annullato.
- Il diagramma è nascosto alle tecnologie assistive come grafica e sostituito da una descrizione testuale; la navigazione avviene nella vista struttura.
- Rispetto delle impostazioni di sistema: contrasto elevato di Windows, dimensione del testo, movimento ridotto, tema chiaro e scuro. Zoom fino al 200% senza perdita di funzioni.
- Menu nativi dell'applicazione, perché sono quelli che gli screen reader gestiscono meglio.
- Anche documentazione, messaggi di errore e installatore devono essere accessibili.

### 3.3 Sicurezza

- I template importati sono contenuto non fidato. All'importazione l'app mostra un riepilogo leggibile di cosa farà il progetto (moduli con effetti esterni, indirizzi contattati, codice incluso) e chiede conferma.
- Il contenuto letto da web, email e file è trattato come dato e mai come istruzione per l'app. Le azioni con effetti esterni (inviare, cancellare, scrivere fuori dalle cartelle autorizzate, spendere) richiedono approvazione umana, salvo autorizzazione esplicita per quel singolo agente.
- Ogni agente ha permessi propri: cartelle accessibili, strumenti consentiti, limite di passi, limite di spesa o di utilizzo, durata massima.
- Chiavi salvate nel portachiavi del sistema operativo, mai nei file di progetto né nei registri.
- Configurazione Electron restrittiva: isolamento del contesto, processo dell'interfaccia in sandbox, nessun accesso diretto a Node dall'interfaccia, criteri di sicurezza dei contenuti, nessun caricamento di codice remoto.

#### Stato dopo l'audit del 10 dicembre 2026

Un audit con più agenti ha trovato undici problemi di sicurezza e nove bug del motore. Ognuno ora ha una prova automatica che falliva prima della correzione. Correzioni sul ramo `claude/friendly-heisenberg-2352de`; l'interfaccia le ha adottate sul ramo `integrazione` (il contratto è descritto in [docs/note-per-interfaccia.md](docs/note-per-interfaccia.md)): registra ogni esecuzione, passa `runId`, non ha più una sua finestra di permesso per scritture e server, segnala tra i Problemi i moduli senza prezzo, toglie all'apertura le impostazioni sconosciute e mostra da sola il riepilogo di un progetto ricevuto.

- **I permessi li applica il processo principale.** Prima di ogni uso di uno strumento, il "cancello" (`src/main/gate.ts`) controlla, sulla copia del progetto registrata all'inizio dell'esecuzione: che lo strumento sia attivo nel modulo che agisce davvero (anche dentro Sotto-agente e Per ogni elemento: il motore dice il percorso del modulo), che la cartella sia quella del modulo e sia autorizzata per quel progetto, i limiti `permissions.folders` e `permissions.tools` quando non sono vuoti. Le conferme (scrittura di file, strumenti dei server con "Chiedi", aggiunta di un server che è un programma, "Consenti sempre") sono finestre di sistema del processo principale, che uno script nell'interfaccia non può simulare. La regola è una sola, in `src/shared/policy.ts`, e il riepilogo "Che cosa può fare" la usa.
- **Scrittura dentro un progetto incluso:** chiede sempre, qualunque cosa ci sia nella configurazione del modulo esterno. All'apertura e a ogni esecuzione si scartano le chiavi che un tipo di modulo non dichiara.
- **Autorizzazioni per progetto:** una cartella scelta vale solo per il progetto per cui è stata scelta; lo stesso per "Consenti sempre" di uno strumento di un server. Le cartelle autorizzate prima (valide per tutti i progetti) non valgono più.
- **Progetti ricevuti:** Arnia ricorda l'impronta dei file che salva. Un file diverso (scaricato, copiato, cambiato da un altro programma) alla prima esecuzione mostra il riepilogo in una finestra di sistema e chiede conferma.
- **Dati che escono con una pagina web:** se nella stessa esecuzione sono stati letti file, documenti della Conoscenza o risposte di un server, prima di aprire ogni sito nuovo Arnia chiede.
- **Limite di spesa:** con un limite impostato, un servizio in rete senza prezzo non viene interrogato (prima rendeva sconosciuto il totale e il limite non scattava più per nessuno).
- **Rete:** pagine web, risposte dei server MCP e dei modelli si leggono con un limite di dimensione; la pagina si scarica collegandosi all'indirizzo già controllato (niente DNS rebinding); bloccati anche 100.64/10, 198.18/15, 192.0.0/24, gli indirizzi di documentazione, 64:ff9b::/96, ::/96, fec0::/10 e il multicast; le richieste ai modelli non seguono reindirizzamenti; cambiando l'indirizzo di un servizio la chiave salvata si cancella.
- **Programmi dei server MCP:** ricevono solo le variabili d'ambiente che servono ad avviarli (niente chiavi presenti nell'ambiente di Arnia).
- **Testi costruiti apposta:** i richiami `{{…}}` e la pulizia delle pagine web lavorano in tempo lineare (prima un testo di poche decine di kB bloccava il programma per secondi o minuti). La Conoscenza ha un limite di profondità e di cartelle, e un file non può chiudere il suo involucro `<document>`.
- **Electron:** il server di sviluppo e le variabili `ARNIA_*` valgono solo fuori dall'app installata; CSP anche in sviluppo; nessun permesso del browser all'interfaccia; `write_file` scrive in modo atomico e non segue i collegamenti fissi.

Limiti onesti:

- Le conferme per scritture e strumenti dei server sono solo nella finestra di sistema: niente più seconda domanda dell'interfaccia, ma la finestra di sistema mostra solo l'inizio del contenuto (vedi sotto). Le prove Playwright di questi passaggi sono passate su Mac con un aiuto locale (Cmd+O mandato come comando del menu, perché su Mac le scorciatoie con Cmd le riceve il menu nativo, che Playwright non raggiunge); così come sono, sul Mac non partono quelle che usano Cmd (vedi docs/note-per-interfaccia.md).
- Il processo principale si fida dell'interfaccia per *quale* progetto si esegue: uno script estraneo nell'interfaccia può registrare un progetto qualsiasi. Ciò che lo ferma sono le autorizzazioni (cartelle scelte con la finestra di sistema, per progetto) e le conferme di sistema; non può però saltare la richiesta di consenso di un progetto ricevuto, se dichiara di non venire da un file. "Scrivi senza chiedere" su un Agente del progetto resta una scelta scritta nel progetto: un progetto ricevuto la mostra nel riepilogo di consenso.
- Le autorizzazioni sono legate al codice del progetto (`id`), che sta nel file: un progetto ricevuto con lo stesso codice di uno di questo computer ne erediterebbe le cartelle. Lo protegge la conferma della prima esecuzione, che elenca cartelle e scritture.
- Dopo una lettura locale si chiede per ogni sito nuovo, ma un sito già consentito può ricevere dati in richieste successive della stessa esecuzione; e un modello può sempre riassumere i dati nella risposta, che la persona vede.
- I collegamenti fissi dentro la cartella di lavoro si possono ancora leggere (solo la scrittura non li segue).
- Le finestre di sistema mostrano solo l'inizio del contenuto da scrivere (1500 caratteri).
- La CSP di sviluppo permette script in linea (serve al ricaricamento di React); verificata avviando l'app in sviluppo su Mac, senza errori nel registro. Non verificata su Windows.
- Le prove con l'app avviata (`ARNIA_PROVA`, in `src/main/prove.ts`) sono aggiornate al nuovo contratto (conferme con `ARNIA_CONFERME=si|no`, riepilogo dei progetti ricevuti chiuso dopo l'apertura), ma non sono state rieseguite: servono Ollama e un modello.

### 3.4 Connettori

Un solo protocollo, quello compatibile OpenAI, copre sia i servizi a chiave sia l'AI in locale. L'app gestisce sempre da sé il ciclo dell'agente, quindi il comportamento è uniforme e ogni passo è visibile e governabile.

| Famiglia | Esempi | Dove vanno i dati |
|---|---|---|
| Servizio a chiave | OpenAI, Anthropic, Google, OpenRouter e altri servizi compatibili | Al fornitore scelto |
| AI in locale | Ollama, LM Studio, server llama.cpp | Restano sul computer |

- I modelli hanno capacità diverse (uso degli strumenti, uscita strutturata, immagini, dimensione del contesto). L'app tiene una tabella delle capacità per modello e avvisa quando un modulo richiede una capacità che il modello scelto non ha. Vale soprattutto per i modelli locali piccoli.
- Ogni agente mostra in chiaro se i dati escono dal computer.
- I connettori nativi dei singoli fornitori si aggiungono solo se il protocollo comune non basta per una funzione necessaria.

## 4. Rischi principali

| Rischio | Effetto | Contromisura |
|---|---|---|
| I modelli locali piccoli usano male gli strumenti | Agenti che non funzionano in locale | Tabella delle capacità per modello, avviso nell'elenco Problemi, template indicati come adatti o no ai modelli locali |
| La vista struttura risulta scomoda su progetti con molti rami | L'idea centrale non regge | Prova con screen reader già a metà tappa 1, prima di costruire il resto |
| Spesa imprevista con le chiavi nelle automazioni | Costi fuori controllo | Contatore visibile, limite di spesa per agente, arresto automatico al superamento |
| Applicazione non firmata | Avvisi all'installazione, su Mac apertura più laboriosa | Accettato per l'inizio; istruzioni accessibili; firma valutata nella tappa 4 |
| Ambito troppo ampio | Nessuna tappa si chiude | Ogni tappa ha criteri di uscita; ciò che non serve a quei criteri si rimanda |

## 5. Tappa 0: verifiche e fondamenta

Scopo: togliere le incognite prima di scrivere l'app.

| N. | Attività | Fatto quando |
|---|---|---|
| 0.1 | Verificare i termini d'uso degli abbonamenti | Chiusa: verifica fatta, abbonamenti esclusi dal progetto |
| 0.2 | Verificare gli indirizzi compatibili OpenAI di Ollama e LM Studio e dei principali servizi a chiave: elenco dei modelli, streaming, uso degli strumenti, uscita strutturata | **Fatto per Ollama.** Con llama3.2 il protocollo funziona in tutte le funzioni; il modello però segue male le istruzioni. Dettagli in [docs/verifiche-tappa-0.md](docs/verifiche-tappa-0.md). LM Studio e servizi a chiave non provati |
| 0.3 | Prova tecnica di accessibilità: una finestra Electron con albero, elenco e area di annunci, con l'albero di accessibilità attivato esplicitamente dall'app | **Parziale.** Su Windows l'albero UI Automation espone zone, elenco, albero, campi e area di stato con i nomi corretti (51 elementi, `scripts/dump-uia.ps1`). Mancano la prova manuale con Grillo, NVDA e VoiceOver e la verifica su Mac |
| 0.4 | Definire il formato del file di progetto (JSON con versione e schema) | **Fatto.** [docs/formato-progetto.md](docs/formato-progetto.md), tre esempi validi, prove automatiche |
| 0.5 | Definire il contratto dei moduli: campi, porte, tipi, permessi richiesti, testi per screen reader | **Fatto.** [docs/contratto-moduli.md](docs/contratto-moduli.md), quattro moduli definiti |
| 0.6 | Impostare il progetto: struttura delle cartelle, controlli automatici, prove, compilazione su Windows e Mac | **Parziale.** Su Windows l'app si compila e si avvia, 18 prove automatiche passano. Mancano la compilazione su Mac e l'esecuzione automatica delle prove a ogni modifica |
| 0.7 | Chiudere le decisioni aperte su nome, licenza e lingue | **Fatto.** Arnia, GPL-3.0, italiano e inglese |

## 6. Tappa 1: editor accessibile

Scopo: creare, salvare ed eseguire a mano un agente semplice usando solo lo screen reader.

### Struttura dell'applicazione

| N. | Attività | Fatto quando |
|---|---|---|
| 1.1 | Finestra principale con le quattro zone, menu nativi, F6 tra le zone | Navigazione completa da tastiera; ogni zona annunciata con nome e ruolo **Fatto su Windows:** zone, F6 e menu nativi in italiano e inglese, con il menu Aiuto. Su Mac i menu non mostrano le scorciatoie: da rivedere nella verifica finale su Mac. |
| 1.2 | Sistema dei comandi e tavolozza dei comandi (ricerca di qualsiasi azione per nome) | Ogni azione dell'app è raggiungibile dalla tavolozza **Fatto**, da provare con screen reader. |
| 1.3 | Finestra delle scorciatoie, modificabili e senza conflitti con gli screen reader | Elenco completo; modifica e ripristino funzionanti **Fatto:** finestra Scorciatoie (menu Aiuto) con elenco completo, modifica, controllo dei conflitti tra comandi, ripristino singolo e totale; i menu mostrano le scorciatoie scelte. I conflitti con gli screen reader si controllano nelle prove finali. |
| 1.4 | Servizio degli annunci con tre livelli di dettaglio | Ogni modifica al progetto produce un annuncio; livello regolabile **Fatto nel codice:** tre livelli (breve, normale, dettagliato) dalle Impostazioni. Da tarare all'ascolto. |
| 1.5 | Testi dell'interfaccia in file separati, italiano e inglese | Cambio lingua senza riavvio; nessun testo nel codice **Fatto:** cambio lingua dalle Impostazioni senza riavvio, menu compresi; verificato nell'app reale. |
| 1.6 | Impostazioni: tema, contrasto, dimensione testo, movimento ridotto, dettaglio annunci | Rispetto delle impostazioni di sistema e scelta manuale **Fatto:** lingua, modalità, dettaglio degli annunci, diagramma, tema (sistema, chiaro, scuro) e dimensione del testo, ricordati tra gli avvii. Contrasto elevato e movimento ridotto seguono il sistema, senza scelta manuale. Aspetto in scuro e contrasto elevato non ancora guardato. |

### Modello e modifica del progetto

| N. | Attività | Fatto quando |
|---|---|---|
| 1.7 | Modello dati del grafo con validazione e Annulla e Ripeti | Prove automatiche su aggiunta, rimozione, collegamento, annullamento **Fatto.** |
| 1.8 | Vista struttura: albero dei moduli con rami, collegamenti come voci testuali, comando "Vai al modulo collegato" | Un progetto con ramo e ricongiungimento si percorre e si capisce senza diagramma **Fatto**, da provare con screen reader. |
| 1.9 | Comandi di modifica: Aggiungi modulo, Collega a, Scollega, Sposta prima e dopo, Duplica, Elimina, Rinomina | Ognuno funziona da tastiera, con annuncio e focus prevedibile **Fatto:** tutti i comandi, compresi Duplica e Sposta prima e dopo. |
| 1.10 | Libreria dei moduli con ricerca e descrizione di ciascun modulo | Aggiunta di un modulo in non più di quattro pressioni di tasti dalla ricerca **Fatto:** ricerca nella zona Libreria e nella finestra Aggiungi modulo. |
| 1.11 | Pannello Proprietà generato dal contratto del modulo, con modalità semplice e avanzata | Etichette, descrizioni ed errori associati a ogni campo **Fatto:** modalità semplice predefinita, avanzata dalle Impostazioni. |
| 1.12 | Selettore dei dati: scelta dell'uscita di un altro modulo da un elenco | Nessuna sintassi da scrivere a mano in modalità semplice **Fatto per i moduli attuali:** l'uscita di un altro modulo si sceglie da un elenco con "Collega a" (Ctrl+L); nessuna sintassi da scrivere. Un selettore dentro i singoli campi servirà con i moduli della tappa 2. |
| 1.13 | Elenco Problemi con salto al campo da correggere | Ogni errore di validazione compare nell'elenco con una spiegazione **Fatto**, da provare con screen reader. |
| 1.14 | Vista diagramma con disposizione automatica, sincronizzata con la struttura, sola lettura per ora | Il diagramma riflette ogni modifica; ha una descrizione testuale **Fatto nel codice**, con descrizione testuale e selezione sincronizzata. L'aspetto del disegno non è stato visto: la foto della finestra non è riuscita. |
| 1.15 | File di progetto: nuovo, apri, salva, salva con nome, recenti, salvataggio automatico, avviso modifiche non salvate | Nessuna perdita di dati alla chiusura o in caso di arresto anomalo **Fatto:** nuovo, apri, recenti, salva, salva con nome, avviso sulle modifiche non salvate, salvataggio automatico con recupero alla ripartenza (provato terminando l'app di colpo). Le finestre di sistema per aprire e salvare non sono state provate. |

### Moduli, connettori ed esecuzione

| N. | Attività | Fatto quando |
|---|---|---|
| 1.16 | Moduli della prima tappa: Ingresso, Istruzioni, Modello, Uscita | Ciascuno rispetta il contratto e ha testi per screen reader **Fatto.** |
| 1.17 | Interfaccia comune dei connettori e tabella delle capacità | Un connettore finto supera le prove comuni **Parziale, rinviato alla tappa 2:** un solo connettore con interfaccia comune. Al posto di una tabella fissa delle capacità c'è la prova del modello (1.19b), che le misura sul modello vero. |
| 1.18 | Connettore compatibile OpenAI, con streaming, per servizi a chiave | Funziona con almeno due servizi diversi **Parziale:** connettore provato con Ollama; i servizi a chiave si aggiungono e si usano, ma nessuno è stato provato con una chiave reale (serve una chiave dell'utente). |
| 1.19 | AI in locale: rilevamento di Ollama e LM Studio, elenco dei modelli installati, messaggi chiari se il programma non è avviato | Un agente gira con un modello locale senza inserire indirizzi a mano **Fatto con Ollama:** Ollama e LM Studio come servizi, modelli installati scelti da elenco, messaggio se il programma non è avviato. LM Studio non provato (non installato su questo computer). |
| 1.19b | Prova del modello: l'utente verifica risposta, istruzioni, strumenti e uscita strutturata del modello scelto e riceve un esito leggibile | L'esito dice per quali template il modello è adatto; l'attesa del primo caricamento è annunciata **Fatto:** "Prova il modello" (menu Agente) verifica risposta, rispetto delle istruzioni, dati strutturati e uso degli strumenti, annuncia l'attesa e dice se il modello è adatto ai template e al modulo Agente. |
| 1.20 | Gestione delle chiavi nel portachiavi di sistema, con finestra accessibile | Le chiavi non compaiono mai in file o registri **Fatto:** chiavi cifrate dal sistema (verificato su Windows nell'app reale: nel file non c'è la chiave in chiaro), gestione dei servizi da tastiera. Non provato su Mac né con screen reader. |
| 1.21 | Motore di esecuzione in sequenza, con interruzione | Esecuzione e arresto di un progetto semplice **Fatto**, con limite di passi e durata massima. |
| 1.22 | Pannello di prova e Registro: passi, ingressi, uscite, errori, risposta in streaming annunciata per frasi | Un'esecuzione si segue interamente con lo screen reader **Fatto:** annunci di avvio, attesa, risultato ed errori; Risultato rileggibile; il Registro elenca per ogni modulo che cosa ha ricevuto e prodotto. La risposta è annunciata intera alla fine, non frase per frase. |
| 1.23 | Tre template: assistente con istruzioni, riassunto di un testo, traduzione | Dal template all'esecuzione in meno di due minuti **Fatto:** tre template in italiano e inglese; nell'app reale, dal template al riassunto con Ollama senza altri passaggi. |

### Qualità

| N. | Attività | Fatto quando |
|---|---|---|
| 1.24 | Prove automatiche di accessibilità e di navigazione da tastiera su ogni schermata | Girano a ogni modifica; nessuna violazione aperta **In corso:** 338 prove unitarie in jsdom più 14 prove end-to-end con Playwright nell'app vera (cartella e2e/: tasti e zone, arresto e recupero, esecuzione con un finto servizio, agente con permesso di scrittura, Approvazione umana, server MCP, axe-core in Chromium con il contrasto dei colori, tema chiaro e scuro), al posto delle prove ARNIA_PROVA; sul Mac le scorciatoie usano Cmd. Copertura misurata (righe 82,6%, rami 75,4%; soglie 80 e 75) e lint con ESLint (jsx-a11y strict, react-hooks, typescript-eslint), per ora solo avviso. Il file .github/workflows/prove.yml descrive il giro completo su Windows, macOS e Linux, ma non parte da solo: per decisione del 10 dicembre 2026 non c'è CI in remoto e le prove si eseguono in locale (npm test, npm run e2e). Aperti: una violazione axe nota (nome accessibile diverso dal testo visibile, WCAG 2.5.3) e 102 errori di lint, elencati in [docs/rapporto-qualita.md](docs/rapporto-qualita.md). |
| 1.25 | Copione di prova manuale con screen reader per la tappa 1 | Documento con i passi da eseguire e i risultati attesi **Fatto:** docs/prove-manuali.md. Per decisione del 10 dicembre 2026 le prove con screen reader si eseguono alla fine, a repository online e completo. |
| 1.26 | Guida rapida accessibile dentro l'app | Raggiungibile dal menu Aiuto **Fatto:** Guida rapida in cinque parti, da F1 o dal menu Aiuto. |

**Criterio di uscita.** Una persona che usa NVDA o VoiceOver, senza aiuto, crea un agente da zero e uno da template, lo salva, lo riapre, lo esegue e ne legge il risultato. Le osservazioni raccolte vengono risolte o messe in elenco prima di aprire la tappa 2.

## 7. Tappa 2: agenti veri

Scopo: agenti che usano strumenti, prendono decisioni e chiedono conferma.

| N. | Attività | Fatto quando |
|---|---|---|
| 2.1 | Modulo Agente: modello con ciclo degli strumenti gestito dall'app, limite di passi | Funziona con servizi a chiave e con modelli locali che supportano gli strumenti; avviso per gli altri **Fatto con Ollama:** modulo Agente con ciclo degli strumenti gestito dall'app, numero massimo di giri, errori degli strumenti restituiti al modello. Provato nell'app con llama3.2. Se il modello non sa usare gli strumenti l'esecuzione lo dice; Prova il modello lo verifica prima. Non provato con un servizio a chiave. |
| 2.2 | Strumenti tramite MCP: aggiunta di un server, elenco degli strumenti, scelta di quali consentire | Configurazione completa da tastiera; errori di connessione spiegati **Fatto:** comando Server MCP (menu Agente): si aggiunge un server come programma su questo computer o come indirizzo web, lo si prova, si leggono i suoi strumenti. Per ogni strumento si sceglie: chiedi ogni volta (predefinito), consenti sempre, non usare. L'Agente sceglie i server nelle Proprietà. I server stanno su questo computer, mai nei progetti. Provato nell'app con Ollama e un server di prova: aggiunta dall'interfaccia, somma, nota scritta col permesso, nota non scritta col rifiuto. Non provati: un server di terzi, un server a indirizzo web fuori dalle prove automatiche. Mancano: accesso con OAuth, risorse e prompt dei server. Dopo l'audit (vedi 3.3): "Consenti sempre" vale per un solo progetto e chiede conferma con una finestra di sistema; aggiungere un server che è un programma mostra il comando e chiede conferma; il programma riceve un ambiente minimo; le risposte in rete hanno un limite di dimensione. |
| 2.3 | Strumenti integrati: leggi file, scrivi file, richiesta web, ricerca in una cartella | Ognuno rispetta i permessi dell'agente **Fatto:** elenca i file, leggi un file, cerca nei file, scrivi un file, leggi una pagina web. I file solo dentro la cartella di lavoro; il web solo verso indirizzi pubblici. La lettura di una pagina web vera non è stata provata nell'app, solo nelle prove automatiche. Dopo l'audit (vedi 3.3): pagina letta con un limite di dimensione e collegandosi all'indirizzo già controllato, più intervalli riservati bloccati, conferma per ogni sito nuovo dopo una lettura locale, scrittura atomica. |
| 2.4 | Modulo Conoscenza: file e cartelle forniti come contesto | Limiti di dimensione gestiti e comunicati **Fatto:** il modulo cerca nei documenti di una cartella (e sottocartelle) i brani che riguardano la domanda e li passa a un Modello o a un Agente; in alternativa passa tutti i documenti finché ci stanno. La ricerca è per parole, senza modelli: nulla esce dal computer. Le Istruzioni di Modello e Agente ora accettano più testi (istruzioni e brani insieme). Limiti applicati e detti nel Registro: file oltre 1 MB saltati, file non di testo saltati (con i nomi), al massimo 2000 documenti, testo passato entro il limite scelto (6000 caratteri se non si cambia). Legge UTF-8, UTF-16 e la vecchia codifica di Windows. Limiti: non legge PDF, Word né fogli di calcolo; la ricerca per parole non capisce i sinonimi (chi chiede "rimborso" non trova "restituzione"); la cartella viene riletta a ogni esecuzione, senza indice. Dopo l'audit: al massimo 12 livelli di cartelle e 2000 cartelle, lettura che si ferma del tutto al limite, un file non può chiudere il suo involucro `<document>`. |
| 2.5 | Moduli di controllo: Condizione, Smista, Ciclo su elenco, Esecuzione in parallelo, Unisci | Rappresentati in modo chiaro nella vista struttura; prove sul motore **Fatto:** Condizione (due strade), Smista (tre strade), Unisci, e Per ogni elemento, che esegue un progetto incluso per ogni elemento di un elenco, uno dopo l'altro oppure fino a tre insieme (è l'esecuzione in parallelo). I moduli sulla strada non scelta non vengono eseguiti e il Registro lo dice. Provati nell'app con Ollama, tranne Smista e l'esecuzione insieme, coperti solo dalle prove automatiche. |
| 2.6 | Modulo Sotto-agente: un progetto usato come modulo di un altro | Ingressi e uscite del sotto-progetto visibili come porte **Fatto:** il Sotto-agente include una copia di un altro progetto, scelto da file; i suoi Ingressi e le sue Uscite diventano le porte. I passi interni compaiono nel Registro con il nome del modulo interno. Le scritture di un progetto incluso chiedono sempre il permesso: dopo l'audit lo garantisce il processo principale, che legge i permessi dal modulo interno che agisce e non da quello esterno. Limite: se il file cambia va scelto di nuovo. Nell'app è stato provato dentro Per ogni elemento; il modulo Sotto-agente da solo, nelle prove automatiche. |
| 2.7 | Modulo Approvazione umana, con notifica di sistema e finestra accessibile | L'esecuzione attende; approvazione, rifiuto e modifica funzionano **Fatto:** modulo di controllo con due strade, Approvato e Rifiutato; la persona può correggere il testo prima di approvarlo (se il modulo lo permette), rifiutarlo o fermare l'esecuzione; l'attesa non consuma il tempo massimo del progetto; se la finestra non è in primo piano parte una notifica di sistema e l'icona lampeggia; vale anche dentro i progetti inclusi, e con più elementi eseguiti insieme le richieste arrivano una alla volta. Limiti: l'approvazione non sopravvive alla chiusura dell'app (l'esecuzione non si riprende); sulla strada Rifiutato non viaggia un motivo scritto dalla persona; che la notifica compaia davvero sullo schermo non è stato guardato da una persona. |
| 2.8 | Permessi per agente e riepilogo leggibile di cosa l'agente può fare | Nessuno strumento agisce fuori dai permessi; prove dedicate **Fatto:** ogni agente dichiara che cosa può fare (leggere file, scrivere file, web) e in quale cartella; la cartella vale solo se scelta su questo computer con la finestra di sistema; ogni scrittura chiede il permesso, salvo scelta contraria. Il comando "Che cosa può fare il progetto" (menu Agente) dice in parole semplici, modulo per modulo e compresi i progetti inclusi: quali modelli usa e se i testi escono dal computer, quali cartelle legge o scrive e se chiede, se legge pagine web, quali server MCP usa e con quali permessi, dove si ferma per un'approvazione, i limiti di giri e di minuti. Prove dedicate: chi può solo leggere non scrive e non va in rete anche se il modello ci prova; di un server si usano solo gli strumenti offerti e solo dei server scelti; uno strumento di un server non può farsi passare per uno integrato. Limiti: il riepilogo non sa se una cartella è stata autorizzata su questo computer; i limiti di giri e minuti non si cambiano ancora dall'interfaccia. Dopo l'audit (vedi 3.3): permessi applicati nel processo principale, cartelle e "Consenti sempre" per progetto, chiavi non dichiarate scartate, `permissions.folders` e `permissions.tools` applicati quando non sono vuoti; alla prima esecuzione di un progetto ricevuto il processo principale mostra il riepilogo in una finestra di sistema, e l'interfaccia lo mostra già da sola all'apertura. |
| 2.9 | Variabili, uscita strutturata e modulo Trasforma (modalità avanzata) | Validazione dei tipi tra moduli **Fatto:** *Variabili del progetto* (comando nel menu Agente): testi con un nome, scritti una per riga come "nome = valore", richiamati con {{nome}} nei moduli Istruzioni, Ingresso, Approvazione umana e Trasforma; si salvano nel file del progetto. *Campi della risposta* (proprietà avanzata del Modello): scritti i nomi dei campi, il modello deve rispondere con quei campi; Arnia lo chiede anche al servizio, controlla la risposta e mette ogni campo su una sua uscita, collegabile come le altre; se i campi mancano l'esecuzione si ferma e lo spiega, e i tentativi del modulo valgono anche qui. *Trasforma*: compone un testo dai testi ricevuti ({{primo}}, {{secondo}}, {{terzo}}), da un loro campo ({{primo.categoria}}) e dalle variabili, senza usare un modello. Controllo prima di eseguire: un richiamo a una variabile che non esiste, a un ingresso non collegato o a un campo che il Modello collegato non dà compare tra i Problemi con il suo nome. Limiti: i valori dei campi sono sempre testi, non numeri o elenchi; i campi valgono per il Modello, non per l'Agente; dopo un modulo che non è un Modello i campi si controllano solo durante l'esecuzione; le variabili non entrano nei campi di Condizione e Smista né nei messaggi di una Conversazione; non tutti i servizi accettano la richiesta di risposta a dati (provato solo con Ollama); nessun template usa ancora questi moduli. |
| 2.10 | Gestione degli errori: riprova, percorso alternativo, arresto con spiegazione | Configurabile per modulo **Fatto:** per Modello, Agente, Conoscenza, Sotto-agente e Per ogni elemento, nelle proprietà avanzate si sceglie quante volte riprovare (da 0 a 5, con attesa che raddoppia) e che cosa fare se alla fine non riesce: fermare l'esecuzione con la spiegazione, oppure proseguire sulla strada "Se fallisce", un'uscita in più che porta ciò che il modulo aveva ricevuto. Si riprova solo dopo errori che possono passare da soli (servizio che non risponde, troppo traffico, guasto del servizio), non dopo una chiave rifiutata o una cartella mancante. Tentativi e cambio di strada sono annunciati e scritti nel Registro; fermare l'esecuzione interrompe anche l'attesa. Provato nell'app con un servizio spento e Ollama come riserva. Limiti: l'attesa tra i tentativi non si regola; sulla strada "Se fallisce" non viaggia il testo dell'errore; gli strumenti di un agente non hanno tentativi propri. Dopo l'audit: un modulo passato sulla strada "Se fallisce" non conta più come riuscito alla ripresa. In "Per ogni elemento" in parallelo il primo elemento che non riesce ferma gli altri, e il limite di spesa ferma tutto (prima, con un limite di 1,5 $, partivano tutte e dodici le richieste); il limite di richieste conta anche quelle dei progetti inclusi. |
| 2.11 | Modalità conversazione: finestra di chat accessibile per gli agenti conversazionali | Cronologia navigabile messaggio per messaggio **Fatto:** comando Conversazione (Ctrl+Maiusc+C, menu Agente). Finestra con l'elenco dei messaggi, da scorrere uno per volta con le frecce, e il campo per scrivere; ogni risposta è annunciata per intero. I moduli Modello e Agente ricordano gli ultimi dieci scambi. Errori e arresti compaiono come note tra i messaggi. Provata nell'app con Ollama su tre messaggi. Limite: la conversazione non viene salvata e ricomincia se il progetto cambia. |
| 2.12 | Esecuzione passo per passo e ripresa da un passo | Utile per capire e correggere un progetto **Fatto:** "Esegui passo per passo" (F10) si ferma prima di ogni modulo e dice quale sta per partire e che cosa riceverà; si può eseguire quel modulo, proseguire senza più fermarsi, o fermare. "Riprendi l'esecuzione" (Ctrl+F5) riparte dopo una fermata o un errore senza rifare i moduli riusciti: niente nuova domanda, niente nuove richieste ai modelli già andati a buon fine. "Esegui da questo modulo" rifà il modulo selezionato e ciò che ne dipende. Si tiene il risultato di un modulo solo se né lui né ciò che lo alimenta è cambiato: così si può correggere il modulo che ha fallito e riprendere. Scritto a mano, salvando ciò che il motore dice dopo ogni modulo. Limiti: ciò che resta di un'esecuzione sta solo in memoria, quindi si perde chiudendo Arnia o aprendo un altro progetto; il passo per passo non entra nei progetti inclusi né tra una richiesta e l'altra di un agente; l'utilizzo di una ripresa conta solo la parte rifatta; la Conversazione non ha né passo per passo né ripresa. Dopo l'audit: la ripresa rifà i moduli che citano una variabile cambiata, quelli che ricevono da un modulo non riuscito e Unisci se cambia l'ordine dei suoi collegamenti. |
| 2.13 | Contatore di utilizzo e di spesa per esecuzione e per agente | Visibile nel Registro; limite applicato **Fatto:** per ogni modulo che interroga un modello il Registro dice richieste, token inviati e ricevuti e spesa; in fondo c'è il totale dell'esecuzione. I token sono quelli detti dal servizio; se non li dice sono stimati dalla lunghezza dei testi, e il Registro lo segnala. La spesa si calcola dai due prezzi scritti nelle proprietà avanzate di Modello e Agente (dollari per milione di token); un modello sul computer non costa; senza prezzo la spesa è detta "non calcolata". Comando "Limiti del progetto" (menu Agente): richieste massime, minuti massimi, spesa massima; si annulla come le altre modifiche. Superata la spesa massima l'esecuzione si ferma, senza riprovare e senza strada alternativa; conta anche la spesa dei progetti inclusi. Limiti: i prezzi si scrivono a mano, non c'è un listino; il costo si conosce a richiesta finita, quindi il limite ferma dopo la richiesta che lo supera; non c'è un totale per giorno o per mese, né uno storico tra un'esecuzione e l'altra; la Conversazione non mostra ancora l'utilizzo; non conta i token in cache o di ragionamento, che alcuni servizi fatturano a parte; nessuna prova con un servizio a chiave vero. |
| 2.14 | Modifica del diagramma con mouse per chi vede (trascinare per collegare), equivalente ai comandi | Nessuna funzione disponibile solo con il mouse |
| 2.19 | Nuova interfaccia: esperienza visiva ("Telaino") ed esperienza essenziale, scelte nelle Impostazioni e con un comando; testi riscritti | Le due esperienze si cambiano senza riavvio; nessuna funzione esiste in una sola; prove axe e da tastiera su entrambe **Fatto:** esperienza visiva con il flusso disegnato come un telaino del favo (celle colorate per famiglia di modulo, cella che lavora accesa di miele, ape che vola sui collegamenti, celle finite opercolate, frase che racconta l'esecuzione), timbri nei passi del Registro, zona corrente illuminata, barra in alto con i comandi principali e le loro scorciatoie; esperienza essenziale senza movimento, zone nell'ordine di F6. In entrambe il disegno è aria-hidden con la descrizione a parole; il movimento c'è solo nell'esperienza visiva e solo se il sistema non chiede di ridurlo, e nulla si anima da solo. Caratteri Atkinson Hyperlegible inclusi nell'app. App.tsx diviso in componenti (zone, finestre, esecuzione). Tutti i testi riscritti in italiano e in inglese, più caldi e brevi, con il passo successivo negli errori. Correzioni di accessibilità: un solo annunciatore con canale cortese e urgente, ripetizione affidabile, finestre senza aria-modal con lo sfondo inert, errori dei campi legati al campo e focus sul primo, albero completo (rami che si chiudono, asterisco, ricerca per lettere, Invio), conversazione come registro di articoli, lettura frase per frase facoltativa e interrompibile, tasti per Mac (Mod solo Cmd, niente Cmd+F5, Cmd+Cancella, acceleratori nei menu), alternative a F5, F10 e Maiusc+F5, guida e riepiloghi come documento con nome, conteggio della Libreria detto a fine scrittura, selezione con bordo oltre al colore, zoom al 200% senza scorrimenti annidati. 349 prove. **Limiti:** guardata in un browser con i servizi simulati (chiaro, scuro, movimento ridotto, contrasto forzato, zoom 200%, un'esecuzione intera) e aperta nell'app Electron vera su Mac, dove il cambio di esperienza dal menu Vista funziona senza riavvio; non ancora provata su Windows; nessuna prova con NVDA, JAWS, Assistente vocale, VoiceOver o Grillo; il cambio con transizione continua dipende dal supporto di View Transitions in Electron; il telaino per ora seleziona soltanto, non si modifica con il mouse (resta 2.14); la profondità è un'inclinazione CSS, non una scena 3D vera; i colori sono stati scelti per contrasto ma non misurati uno per uno con uno strumento; F6 su Mac chiede ancora Fn. |
| 2.15 | Nuovi template: ricerca con fonti, analisi di documenti, assistente con strumenti | Ciascuno con descrizione e permessi dichiarati **Fatto:** quattro template nuovi, in italiano e in inglese: "Risponde dai tuoi documenti" (Conoscenza), "Risponde da pagine web, con le fonti" (Agente con il web), "Assistente che lavora in una cartella" (Agente con i file, chiede prima di scrivere), "Bozza da approvare" (Approvazione umana). La descrizione di ognuno dice che cosa può fare; una prova controlla che non possa fare altro. Dopo la creazione Arnia dice che cosa resta da completare (per esempio la cartella) invece di invitare a eseguire. L'elenco delle fonti lo scrive Arnia con le pagine lette davvero, non il modello. Limiti: non c'è un motore di ricerca, quindi gli indirizzi delle pagine li dà la persona; nell'app sono stati eseguiti "Bozza da approvare" e "Risponde da pagine web", gli altri due solo creati nelle prove automatiche (i loro moduli sono stati provati a parte). |
| 2.16 | Creazione da descrizione: l'utente descrive l'agente a parole, l'app genera la struttura e la apre nella vista struttura per le correzioni | Un agente con strumenti e una condizione nasce da una descrizione e supera la validazione **Fatto:** comando "Nuovo da descrizione" (menu File). La persona scrive a parole che cosa vuole; un modello ne ricava poche scelte semplici (nome, domanda iniziale, istruzioni, lettura e scrittura di file, pagine web, documenti, approvazione, parole di una condizione); la struttura la costruisce Arnia da quelle scelte, sempre con gli stessi pezzi, quindi è sempre valida e non può avere permessi che le scelte non dicono. Prima di scrivere, la finestra dice quale modello verrà usato e se la descrizione esce dal computer: sceglie prima un modello sul computer. Alla fine dice che cosa contiene il progetto e invita a controllare le istruzioni. Provato nell'app con llama3.2: da una descrizione con pagine web, condizione e approvazione è nato un progetto di 10 moduli senza problemi aperti. Limiti: compone solo quei pezzi (niente Smista, cicli, sotto-agenti, campi, server MCP); una sola condizione, sulle parole della richiesta; il modello non si sceglie, è il primo disponibile; non modifica un progetto esistente, ne crea uno nuovo; la qualità delle istruzioni scritte dipende dal modello e va riletta; la mascotte resta da decidere. |
| 2.17 | Casi di prova: ingressi salvati con il risultato atteso, rieseguibili dopo ogni modifica | Elenco dei casi con esito leggibile da screen reader **Fatto:** un caso di prova è un nome, ciò che si scrive a ogni Ingresso, le parole che la risposta deve contenere e quelle che non deve contenere (maiuscole e accenti non contano). I casi si salvano nel file del progetto. Comando "Casi di prova" (menu Agente): elenco con l'ultimo esito di ogni caso, nuovo caso (parte da ciò che è stato scritto nell'ultima esecuzione), modifica, elimina, esegui un solo caso. "Esegui i casi di prova" (Ctrl+Maiusc+T) li esegue in fila senza chiedere nulla, annuncia l'esito di ognuno con il motivo, poi apre un riepilogo con la risposta ottenuta da ogni caso. Limiti: si controllano parole, non il significato, quindi una risposta giusta detta con altre parole non passa; ogni caso interroga davvero i modelli, con il tempo e la spesa che ne seguono; un progetto con Approvazione umana o scritture di file chiede comunque alla persona durante i casi; gli esiti restano in memoria, non nel file; nessun confronto tra un'esecuzione dei casi e la precedente. |
| 2.18 | Copione di prova manuale della tappa 2 | Come 1.25 **Fatto:** [docs/prove-manuali.md](docs/prove-manuali.md), sezioni da 12 a 24: agente con strumenti, strade e progetti inclusi, Conoscenza, Approvazione umana, riepilogo dei permessi, server MCP, errori, utilizzo e limiti, passo per passo e ripresa, variabili e campi, casi di prova, creazione da descrizione, Conversazione; in fondo l'elenco di ciò che nessuna prova ha coperto. Nessun passo è stato eseguito con uno screen reader. |
| 2.20 | Memoria: agenti che ricordano da un'esecuzione all'altra | Ricordi richiamati e salvati, visibili e correggibili, accessibili da tastiera **Fatto:** due moduli che lavorano su un quaderno con un nome («principale» se non lo si cambia): «Ricordi» richiama i ricordi più pertinenti alla domanda (5 se non si cambia, fino a 20) e li passa alle Istruzioni di un modello come dati, con data e origine; «Salva nella memoria» salva il testo che riceve. Se un quaderno è letto da un Ricordi e nessun Salva nella memoria ci scrive, alla fine di ogni esecuzione riuscita Arnia salva da sé richiesta e risposta. La ricerca è per parole e per significato (l'embedder dei Documenti), fuse come nei Documenti; il testo sta nell'archivio del motore, i vettori sono una copia che si rifà. Le esecuzioni dall'editor e i Casi di prova salvano ricordi segnati «prova», che fuori dalle prove non si richiamano se non lo si chiede. Sezione Memoria del progetto: quaderni, ricordi dal più recente, ricerca, lettura e modifica, nuovo ricordo, elimina, cancella i ricordi delle prove, nuovo quaderno, rinomina (cambia anche i moduli), elimina quaderno; si rilegge alla fine di un'esecuzione. Un richiamo con almeno un ricordo conta come lettura di dati del computer: prima di aprire un sito nuovo l'Agente chiede, come dopo la Conoscenza. Il Registro dice quanti ricordi sono entrati e da quale quaderno, se si è cercato solo per parole, dove si è salvato e se il testo è stato tagliato; «Che cosa può fare» elenca i quaderni usati. Provato con le prove automatiche e con una prova sull'app vera su Mac Intel e Windows ([docs/memoria-verifica.md](docs/memoria-verifica.md)). Limiti: un ricordo è lungo al massimo 8000 caratteri (per il significato conta l'inizio); nessuna soglia di somiglianza, quindi entrano sempre i più vicini anche se poco pertinenti; nessuna cancellazione automatica (avviso oltre 10.000 ricordi in un quaderno); i ricordi restano su questo computer e non viaggiano con il file del progetto; un'esecuzione fermata e ripresa perde i salvataggi automatici dei Sotto-agenti e dei cicli già finiti; «Cancella l'archivio» in «Togli automazioni e avvio all'accesso» cancella anche i ricordi (la conferma lo dice); una ripresa a mano (Ctrl+F5) che tiene un passo di Conoscenza o di Ricordi riparte con un cancello nuovo, quindi prima di un sito nuovo non chiede per quei dati (la ripresa di un'automazione dopo un arresto invece sì); da provare con NVDA, Grillo e VoiceOver. |

**Criterio di uscita.** Con lo screen reader si costruisce un agente con strumenti, una condizione e un'approvazione umana, e se ne segue l'esecuzione compresi gli errori.

## 8. Tappa 3: automazioni

Progetto tecnico e decisioni in [docs/tappa-3.md](docs/tappa-3.md). Decisioni del 10 dicembre 2026: archivio con `node:sqlite` (già in Electron, nessuna dipendenza nativa); posta con `imapflow` e `mailparser`, IMAP generico con password per app, accesso OAuth di Microsoft rimandato alla tappa 4; tutte le esecuzioni, anche quelle a mano, passano dal motore separato; pannello Automazioni in una finestra a parte; nelle automazioni anche "Approvato" chiede una conferma di sistema.

Scopo: agenti che partono da soli e lavorano a finestra chiusa.

Stato all'11 dicembre 2026: tutte le voci da 3.1 a 3.16 sono fatte e unite in `main`, in quattro giri di pacchetti paralleli (fondazione; R, S, O, Y; collegamenti, U, C, W, E; collegamenti; H, T, P), con un resoconto per pacchetto in `docs/tappa-3-*.md`. Sul Mac passano 1273 prove automatiche e 35 prove sull'app vera; il pacchetto per Mac si avvia. Restano, per chiudere la tappa: il copione manuale (sezioni 25–42 di `docs/prove-manuali.md`) con i cinque screen reader; IMAP vero con Gmail e iCloud; tutto su Windows, che nessun pacchetto ha ancora provato; la prova di una settimana su Mac e Windows con `tools/prova-settimana/` (criterio di uscita). Le scelte fatte dai pacchetti sono chiuse dalle decisioni dell'autore dell'11 dicembre 2026 (sezione 12 di `docs/tappa-3.md`); l'unica ancora aperta è la voce di stato nel menu dell'icona, da decidere dopo il copione manuale.

Preparazione già fatta (10 dicembre 2026): ogni chiamata del motore a modelli, strumenti e Conoscenza ha un identificativo deterministico (`site`: modulo, elemento del ciclo, ordinale, per esempio `ciclo[2]/agente#3`), che servirà a riprendere senza ripetere azioni (3.12); la regola dei permessi è in `src/shared/policy.ts` e il controllo nel processo principale non dipende dall'interfaccia (`src/main/gate.ts`), quindi il motore in un processo separato potrà usarli così come sono; i gestori di esecuzioni, strumenti, cartelle e server sono in `createToolHandlers(deps)` (`src/main/handlers/tools.ts`), provati con dati malformati; il tempo massimo accetta durate oltre i 24 giorni. Da fare: dividere il resto di `src/main/services.ts` (finestre, menu, file di progetto, chiavi, notifiche) allo stesso modo.

| N. | Attività | Fatto quando |
|---|---|---|
| 3.1 | Motore in processo separato, con icona nell'area di notifica o nella barra dei menu e menu accessibile | Le automazioni continuano a finestra chiusa; una sola istanza attiva |
| 3.2 | Avvio automatico all'accesso, facoltativo | Attivabile e disattivabile dalle impostazioni |
| 3.3 | Archivio locale delle esecuzioni | Cronologia consultabile; conservazione configurabile |
| 3.4 | Innesco a orario, con gestione delle esecuzioni saltate a computer spento o in sospensione | Regola scelta dall'utente: recupera o salta |
| 3.5 | Innesco su file o cartella | Nessuna esecuzione doppia sullo stesso evento |
| 3.6 | Innesco webhook locale | Solo indirizzo locale di default, con chiave segreta |
| 3.7 | Innesco su nuova email | Tramite connettore di posta o IMAP; credenziali nel portachiavi |
| 3.8 | Pagina Automazioni: elenco, stato, attiva e disattiva, prossima esecuzione | Tabella navigabile con screen reader |
| 3.9 | Cronologia delle esecuzioni con filtro, dettaglio e riesecuzione | Ogni esecuzione riapribile nel Registro |
| 3.10 | Coda delle approvazioni in attesa, con notifiche | Le approvazioni non si perdono al riavvio |
| 3.11 | Regole di concorrenza, durata massima, arresto di emergenza per tutte le automazioni | Comando unico "Ferma tutto" |
| 3.12 | Ripresa dopo arresto anomalo o riavvio | Nessuna azione con effetti esterni ripetuta due volte |
| 3.13 | Connettore di riserva quando un servizio non risponde o il limite di spesa è raggiunto | Regola configurabile per agente; evento registrato |
| 3.14 | Notifiche di esito, configurabili | Successo, errore, richiesta di approvazione |
| 3.15 | Template di automazione: riepilogo giornaliero, smistamento di una cartella, risposta a email in bozza | Tutti con approvazione umana attiva di default |
| 3.16 | Copione di prova manuale della tappa 3 | Come 1.25 |

**Criterio di uscita.** Un'automazione a orario e una su cartella funzionano per una settimana senza intervento, con cronologia leggibile e approvazioni gestite da screen reader.

### Primo avvio e progetti (12 dicembre 2026)

Design in [docs/superpowers/specs/2026-12-12-onboarding-progetti-design.md](docs/superpowers/specs/2026-12-12-onboarding-progetti-design.md), piano in [docs/superpowers/plans/2026-12-12-onboarding-progetti.md](docs/superpowers/plans/2026-12-12-onboarding-progetti.md).

- **Cartella dei progetti:** i progetti stanno in Documenti/Arnia (si cambia nelle Impostazioni). La prima volta Arnia ci copia i progetti aperti di recente. Eliminare sposta nel cestino del sistema, mai cancellazioni definitive. Un progetto nuovo, duplicato o importato ha un identificativo nuovo, così non eredita i permessi di un altro; una copia eredita lo stato "ricevuto" dell'originale.
- **Pagina Progetti:** tabella con ricerca; crea (vuoto, da un modello, da una descrizione), apri, rinomina, duplica, elimina, apri da un'altra posizione. Comando Progetti (Cmd/Ctrl+Maiusc+K) nella barra in alto e nel menu File. "Salva con nome" è diventato "Salva una copia…".
- **Configurazione guidata:** al primo avvio, cinque passi saltabili (lingua, esperienza, aspetto, servizio AI, primo progetto). Se il sistema segnala uno screen reader (VoiceOver sul Mac, il flag di sistema su Windows) propone l'esperienza essenziale. Si riapre dal menu Aiuto. Le installazioni già in uso la saltano.
- Da fare: provare la configurazione guidata con NVDA e l'Assistente vocale su Windows, e con VoiceOver sul Mac (il copione manuale non la copre ancora).

### Linguaggio comune (12 dicembre 2026)

Analisi in [docs/redesign-analisi.md](docs/redesign-analisi.md), design in [docs/superpowers/specs/2026-12-12-linguaggio-comune-design.md](docs/superpowers/specs/2026-12-12-linguaggio-comune-design.md), piano in [docs/superpowers/plans/2026-12-12-linguaggio-comune.md](docs/superpowers/plans/2026-12-12-linguaggio-comune.md).

- **Prima tappa, l'editor (fatta):** sei famiglie di moduli con colore e icona; la scheda "riceve → fa → consegna" con i segni calcolati dai dati; la zona Moduli a famiglie; le parole "consegna a", strade, Domanda e Risposta; Struttura, diagramma, Proprietà e Registro con le icone; il diagramma come zona più grande, Problemi solo quando serve, il miele per azione e lavoro.
- **Seconda tappa (da fare):** finestre di dialogo, pagina Progetti, configurazione guidata, pannello Automazioni e guida (dopo l'unione del ramo `claude/guida`) con le stesse parole e gli stessi segni.
- Da fare: provare la zona Moduli, la Struttura e la scheda con NVDA e VoiceOver (copione 43).

### Schede e campi che servono (13 dicembre 2026)

Design in [docs/superpowers/specs/2026-12-13-schede-e-campi-design.md](docs/superpowers/specs/2026-12-13-schede-e-campi-design.md), piano in [docs/superpowers/plans/2026-12-13-schede-e-campi.md](docs/superpowers/plans/2026-12-13-schede-e-campi.md).

- **Fatto:** ogni campo dichiara nelle definizioni dei moduli la sua scheda e quando si vede; Proprietà, controllo dei problemi e "vai al campo" seguono la stessa regola. Proprietà a schede; modulo dell'automazione a schede, con limiti di spesa, domanda sugli effetti, ore di attesa e avviso di approvazione solo se il progetto ne ha bisogno (lo calcola il motore sulla copia salvata); servizi AI noti senza indirizzo a vista; guida a schede; un solo componente di schede ovunque.
- Da fare: provare le schede delle Proprietà e del modulo con NVDA, JAWS e VoiceOver.

## 9. Tappa 4: apertura

Scopo: profili dei servizi, condivisione e pubblicazione.

| N. | Attività | Fatto quando |
|---|---|---|
| 4.1 | Profili pronti per i principali servizi a chiave | Aggiunta guidata con prova di connessione |
| 4.2 | Connettori nativi dei fornitori, solo dove il protocollo comune non basta | Elenco delle funzioni mancanti e decisione per ciascuna |
| 4.3 | Guida accessibile all'installazione dell'AI in locale e alla scelta del modello | Una persona installa un modello locale seguendo solo la guida |
| 4.4 | Importazione ed esportazione di progetti e template, con riepilogo di sicurezza all'importazione | Un progetto esportato si riapre identico su un altro computer |
| 4.5 | Raccolta dei template e modo per proporne di nuovi | Formato documentato |
| 4.6 | Guida per scrivere un modulo nuovo | Un modulo di esempio creato seguendo solo la guida |
| 4.7 | Installatori per Windows e Mac, costruiti in automatico | Installazione e disinstallazione accessibili **In corso:** electron-builder (electron-builder.yml). Windows: installatore NSIS assistito, per utente, in italiano e inglese, x64 e arm64. Mac: dmg e zip, arm64 e x64, firma ad-hoc; costruiti e avviati sul Mac (anche la versione x64 con Rosetta). Il workflow release.yml, a ogni tag v*, ripete le prove, costruisce i pacchetti, verifica che si avviino e prepara una release in bozza con le impronte SHA-256. Renderer minificato (da 1,06 MB a 523 KB). Manca: l'icona, la prova dell'installatore su Windows con gli screen reader, il primo giro di release.yml. |
| 4.8 | Decisione su firma del codice e aggiornamenti automatici | Decisione registrata; istruzioni di installazione scritte **Proposta, da approvare:** per ora niente firma da sviluppatore registrato (il programma Apple Developer e un certificato per Windows hanno un costo annuo; prezzi da verificare al momento della scelta) e niente aggiornamenti automatici: nessuna libreria di aggiornamento, nessun controllo in rete. Se servirà, un controllo manuale delle versioni nuove dal menu Aiuto, spento di default, che apre solo la pagina Release. Istruzioni scritte in [docs/installazione.md](docs/installazione.md): SmartScreen da tastiera su Windows, "Apri comunque" in Privacy e sicurezza su macOS 15 e successivi, copia in Applicazioni con VoiceOver, controllo delle impronte. Da rivedere quando la repo diventa pubblica. |
| 4.9 | Documentazione per utenti e per chi contribuisce | Accessibile, in italiano e inglese |
| 4.10 | Dichiarazione di accessibilità con limiti noti | Pubblicata con il progetto |
| 4.11 | Verifica completa di accessibilità con tutti gli screen reader di riferimento | Problemi risolti o dichiarati |
| 4.12 | Verifica di sicurezza dell'applicazione | Nessun problema grave aperto |
| 4.13 | Pubblicazione del codice con licenza scelta | Deposito pubblico con istruzioni per contribuire |

**Criterio di uscita.** Una persona esterna installa l'app, collega la propria chiave o un modello locale, importa un template e lo esegue senza assistenza.

## 10. Fuori dall'ambito, per ora

- Versione per Linux, web o dispositivi mobili.
- Esecuzione su server o in cloud.
- Collaborazione tra più persone sullo stesso progetto.
- Negozio di moduli o template a pagamento.
- Webhook raggiungibili da internet senza configurazione dell'utente.

## 11. Limite da tenere presente

I controlli automatici di accessibilità trovano solo una parte dei problemi. Non sostituiscono la prova con uno screen reader reale, che a ogni tappa deve fare una persona seguendo il copione previsto. Il piano considera queste prove obbligatorie per chiudere una tappa.
