# Arnia, parte per parte: analisi per il redesign

12 dicembre 2026. Bozza da discutere, non ancora decisa.

Il restyle sul modello di Tassello ha dato ordine: riquadri, miele come unico accento, tipografia pulita. Manca ancora il carattere. Ogni parte è lo stesso riquadro bianco con un titolo, e niente insegna come funziona Arnia. Questa analisi guarda ogni parte con quattro domande:

- **A che cosa serve** per chi la usa: la domanda a cui risponde.
- **Cosa non va** oggi, guardando le schermate vere.
- **Che carattere potrebbe avere**: un'idea, non ancora una decisione.
- **Che cosa insegna** del modello di Arnia (moduli, famiglie, collegamenti, esecuzione).

L'esperienza essenziale resta un vincolo per tutto: ogni idea visiva deve avere lo stesso significato detto a parole, per lo screen reader.

---

## 1. Problemi che attraversano tutto il programma

Sono il punto più importante, perché si ripetono in ogni parte. Risolverli una volta li risolve dappertutto.

1. **Tutto pesa uguale.** Le sei zone dell'editor sono sei riquadri identici. Il Diagramma, che è il cuore, pesa quanto Problemi, che quasi sempre dice "Nessun problema".
2. **Un modulo non ha un'identità.** È un nome scritto, uguale per tutti: nella Libreria una riga di testo, nel diagramma una cella miele, nella Struttura una riga. Non si vede a quale famiglia appartiene né che cosa riceve e consegna. Quando il nome è uguale al tipo, nel diagramma si legge due volte ("Modello / Modello").
3. **Non c'è un vocabolario che si ripete.** Lo stesso concetto ha nomi diversi in punti diversi. Un collegamento è "Invia a:" nella Struttura, una freccia nel diagramma, "Rimando a" per i moduli che ne ricevono più di uno, e "strade" nelle descrizioni. Le famiglie esistono nel codice (ingresso, AI, strumenti, controllo, uscita), ma non compaiono mai.
4. **Le istruzioni da tastiera occupano lo spazio di tutti.** Il suggerimento della Libreria prende metà del riquadro. La barra di stato ha una riga intera su F6, il diagramma una didascalia lunga e il banner "Premi F5…". Chi usa lo screen reader ne ha bisogno, ma chi guarda lo schermo legge un manuale invece di vedere il lavoro.
5. **Due modi di fare la stessa cosa, con due aspetti.** Si aggiunge un modulo dalla Libreria oppure dalla finestra "Aggiungi modulo". Sono due elenchi diversi degli stessi 16 moduli, e nessuno dei due spiega meglio dell'altro.
6. **Il miele dice troppe cose.** Indica il modulo scelto, il modulo che ha lavorato, il risultato, il pulsante Esegui e la riga a fuoco. Quando tutto è miele, il miele non indica più niente.

---

## 2. Le parti, una per una

### 2.1 Barra in alto
- **A che cosa serve:** sapere in che progetto sono e fare le azioni principali.
- **Cosa non va:**
  - il nome del progetto sta in un riquadro che sembra un campo da scrivere, e non lo è;
  - le tre scorciatoie scritte accanto ai pulsanti (Cmd+Maiusc+K, …) gridano quanto i pulsanti stessi;
  - Esegui è ben riconoscibile.
- **Carattere possibile:**
  - il nome del progetto come titolo vero, con accanto lo stato (salvato / modifiche non salvate);
  - le scorciatoie solo nei suggerimenti al passaggio e nei menu;
  - Esegui che, durante l'esecuzione, diventa Ferma.
- **Che cosa insegna:** che il progetto è la cosa su cui si lavora.

### 2.2 Libreria dei moduli
- **A che cosa serve:** scoprire quali pezzi esistono e prenderne uno.
- **Cosa non va:**
  - un elenco piatto di 16 moduli, di cui se ne vedono 4;
  - descrizioni da 7 a 35 parole, che mescolano cosa fa il modulo, avvertenze e consigli;
  - nessun raggruppamento e nessun segno di cosa entra e cosa esce;
  - metà del riquadro va al suggerimento da tastiera.
- **Carattere possibile:**
  - moduli raggruppati per famiglia, nell'ordine in cui scorre un progetto (parte → pensa → decide la strada → agisce → consegna, più componi e riusa);
  - ogni modulo con la sua icona e una scheda sempre uguale: **riceve → fa → consegna**, in una riga ciascuno;
  - le avvertenze ("chiede il permesso") come un segno, non come testo.
- **Che cosa insegna:** le famiglie e lo schema riceve/fa/consegna. È la parte che più di tutte può insegnare il programma.

### 2.3 Struttura
- **A che cosa serve:** vedere e cambiare l'ordine e i collegamenti, da tastiera.
- **Cosa non va:**
  - le righe sono frasi ("Domanda. Ingresso. Invia a: Modello"): giuste per lo screen reader, faticose a vista;
  - "Rimando a Modello" non si capisce senza spiegazione;
  - il rientro mescola due significati, chi viene dopo e chi è collegato.
- **Carattere possibile:**
  - a vista, ogni riga con l'icona della famiglia, il nome in evidenza e i collegamenti come piccoli segni;
  - la frase completa resta per lo screen reader;
  - "Rimando" diventa un nome che si spiega da sé.
- **Che cosa insegna:** che un progetto è una catena di moduli collegati.

### 2.4 Diagramma (il telaino)
- **A che cosa serve:** vedere l'agente intero e guardarlo lavorare.
- **Cosa non va:**
  - le celle sono tutte uguali, e cambia solo il testo;
  - il nome si ripete quando coincide con il tipo;
  - le frecce sono dischi grigi che si confondono con il bordo delle celle;
  - attorno al telaino c'è molto spazio vuoto, mentre la didascalia sotto è lunga.
- **Carattere possibile:**
  - le celle prendono l'icona e il disegno della famiglia: un modulo AI si riconosce da lontano, e una Condizione si vede che apre due strade;
  - durante l'esecuzione resta il riempimento miele, che diventa l'unico uso "forte" del miele.
- **Che cosa insegna:** come scorre il lavoro.

### 2.5 Proprietà
- **A che cosa serve:** configurare il modulo scelto.
- **Cosa non va:**
  - in cima si ripete la descrizione della Libreria, e manca il nome del modulo come titolo;
  - termini tecnici in vista ("Servizio", "finto", "locale");
  - "In modalità avanzata ci sono altri 12 campi": i campi nascosti si scoprono solo leggendo.
- **Carattere possibile:**
  - un'intestazione con icona, nome, famiglia e la riga riceve → fa → consegna, la stessa della Libreria;
  - poi i campi, divisi in essenziali e "altro";
  - i campi avanzati si aprono qui, senza dover passare dalle Impostazioni.
- **Che cosa insegna:** che ogni modulo ha la stessa forma, e che la configurazione segue la famiglia.

### 2.6 Registro
- **A che cosa serve:** leggere il risultato e capire cosa è successo.
- **Cosa non va:**
  - il risultato in miele funziona bene;
  - i passi sono righe di testo con un'etichetta "fatto" verde e monospazio, che sembra presa da un altro programma;
  - il riquadro è basso, e il risultato spinge i passi fuori dalla vista.
- **Carattere possibile:**
  - il risultato in grande;
  - i passi come una sequenza con l'icona di ogni modulo, nello stesso ordine del diagramma;
  - lo stato dei passi con lo stesso linguaggio delle celle.
- **Che cosa insegna:** che ogni modulo produce qualcosa e lo passa al successivo.

### 2.7 Problemi
- **A che cosa serve:** sapere cosa manca prima di eseguire.
- **Cosa non va:** occupa un quarto della finestra per dire "Nessun problema".
- **Carattere possibile:**
  - quando non ci sono problemi, si riduce a un segno nella barra di stato, che già dice "Nessun problema";
  - quando ci sono, compare accanto alle Proprietà, o dentro le Proprietà del modulo che ha il problema.
- **Che cosa insegna:** dove intervenire.

### 2.8 Barra di stato
- **A che cosa serve:** lo stato del lavoro, più le impostazioni.
- **Cosa non va:**
  - la riga su F6 è sempre lì;
  - "Pronto" e "Nessun problema" sono due etichette grigie uguali.
- **Carattere possibile:**
  - lo stato dell'esecuzione e dei problemi con il loro segno;
  - il suggerimento da tastiera solo quando serve, per esempio al primo avvio o con lo screen reader.

### 2.9 Finestre di dialogo
- **Aggiungi modulo:** è un doppione della Libreria, con un aspetto diverso. Potrebbe diventare la stessa Libreria, con le famiglie e le schede, in una finestra.
- **Tutti i comandi:** va bene com'è, è uno strumento.
- **Impostazioni:**
  - otto scelte in colonna, tutte con lo stesso peso, che mescolano aspetto, accessibilità, lingua e cartella;
  - potrebbero dividersi in sezioni (Aspetto, Lettura e annunci, Progetti, Servizi AI).
- **Che cosa può fare, Approvazione, Domanda:** sono momenti importanti, la sicurezza e la persona che decide. Oggi sembrano finestre qualunque, mentre potrebbero avere un aspetto riconoscibile.

### 2.10 Pagina Progetti
- **Cosa non va:** è nata con il restyle ed è ordinata, ma è una tabella generica; un progetto non mostra di che cosa è fatto.
- **Carattere possibile:** accanto al nome, le icone delle famiglie che il progetto usa, come una firma.

### 2.11 Configurazione guidata
- **Cosa non va:** è chiara; è anche il primo incontro con Arnia, e non mostra ancora come funziona.
- **Carattere possibile:** l'ultimo passo potrebbe presentare le famiglie dei moduli in una schermata.

### 2.12 Pannello Automazioni
- **Cosa non va:** è un altro mondo, fatto di tabelle e schede. Va bene, ma non condivide segni con l'editor.
- **Carattere possibile:** gli inneschi (orario, cartella, email, webhook) con la loro icona, coerente con quelle dei moduli.

---

## 3. Che cosa ne viene fuori

Il redesign non è "abbellire ogni riquadro". Serve prima un **linguaggio comune**, che poi ogni parte usa:

1. **Le famiglie dei moduli:** nome, ordine e icona di ciascuna.
2. **La scheda del modulo:** riceve → fa → consegna, la stessa in Libreria, Proprietà, Aggiungi modulo e (abbreviata) nel diagramma.
3. **Il linguaggio dei collegamenti e delle strade:** una parola sola per ogni concetto.
4. **Una gerarchia delle zone:** il diagramma al centro e più grande; Problemi e i suggerimenti solo quando servono.
5. **Un uso preciso del miele:** cosa è "miele" e cosa no.

Poi si applica, parte per parte.
