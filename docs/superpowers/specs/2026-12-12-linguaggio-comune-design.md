# Redesign di Arnia: il linguaggio comune

12 dicembre 2026. Analisi di partenza: [docs/redesign-analisi.md](../../redesign-analisi.md).

## Perché

Dopo il restyle sul modello di Tassello, Arnia è ordinata ma piatta: ogni parte è lo stesso riquadro, e niente insegna come funziona il programma. L'autore vuole due cose. La prima è **carattere** nei singoli pezzi. La seconda è **uno schema concettuale ripetibile**: chi guarda i moduli deve capire come funzionano, memorizzare lo schema, e ritrovarlo identico in ogni parte del programma.

L'autore non vuole un intervento isolato su una parte. Per questo il redesign parte da un **linguaggio comune**: famiglie, scheda del modulo, parole e uso del colore. Quel linguaggio si decide una volta sola e poi si applica a tutto il programma.

## Obiettivi

- Chi apre la libreria capisce in pochi secondi che i moduli sono di poche famiglie, e che ognuno **riceve**, **fa** e **consegna** qualcosa.
- Lo stesso modulo si presenta allo stesso modo ovunque: nella libreria, nella Struttura, nel diagramma, nelle Proprietà, nel Registro e in "Aggiungi modulo".
- Una parola sola per ogni concetto, anche per lo screen reader.
- Il diagramma è il cuore della finestra; il resto pesa secondo quanto serve.

## Non obiettivi

- Cambiare il motore, il formato dei progetti o il comportamento dei moduli. I progetti salvati si aprono come prima.
- Cambiare l'ordine di F6 e le scorciatoie, se non per togliere ciò che sparisce (vedi Problemi).
- Ridisegnare il pannello Automazioni in questo giro: lì entrano solo le icone (vedi "Applicazione").

## Anti-obiettivi (sarebbe un fallimento anche se funzionasse)

- Un'esperienza essenziale che perde informazioni. Ogni segno visivo nuovo (colore, icona, forma) ha il suo equivalente a parole per lo screen reader, e niente si capisce **solo** dal colore.
- Colori che non reggono il tema scuro o i colori forzati, oppure che non raggiungono il contrasto 4.5:1 per il testo e 3:1 per le icone.
- Un programma più colorato ma non più chiaro: i colori delle famiglie restano sulle icone dei moduli e non si spandono sulle superfici.

## Le scelte fatte nella conversazione

Prima di ogni scelta l'autore ha visto le prove visive, salvate in `.superpowers/brainstorm/`.

| Domanda | Alternative | Scelta dell'autore |
|---|---|---|
| Come procedere | Linguaggio comune prima, oppure parte per parte | **Prima il linguaggio** |
| Come si riconosce una famiglia | A: miele e una forma per famiglia · B: un colore smorzato per famiglia | **B, colori.** La regola "solo il miele" del restyle si allenta, ma solo per le famiglie dei moduli. |
| Quanto mostra la libreria | A: elenco breve e scheda intera sotto il modulo scelto · B: ogni riga è una scheda | **A, elenco breve** |
| Le parole dei collegamenti | proposta unica | **Approvate** così come sono, sotto |
| Peso delle zone | A: Registro sotto il diagramma · B: Registro a destra sotto le Proprietà | **A, sotto** |

## 1. Le famiglie

Sono sei, nell'ordine in cui scorre un progetto. L'ordine è anche quello della libreria.

| Famiglia | Inglese | Moduli | Icona | Colore |
|---|---|---|---|---|
| **Parte** | Starts | Domanda | freccia che entra | blu |
| **Pensa** | Thinks | Istruzioni, Modello, Agente, Conoscenza | scintilla | viola |
| **Decide la strada** | Picks the path | Condizione, Smista, Unisci, Approvazione umana | bivio | arancio bruciato |
| **Agisce** | Acts | Salva in un file, Sposta file, Salva bozza email | documento con freccia | verde |
| **Risponde** | Answers | Risposta | bandiera | miele scuro |
| **Componi e riusa** | Compose & reuse | Trasforma, Sotto-agente, Per ogni elemento | due blocchi uniti | grigio ardesia |

- La famiglia è un dato del modulo. Oggi il codice ha `category` con cinque valori (`input`, `ai`, `tool`, `control`, `output`), che non corrispondono a queste famiglie. Si aggiunge un campo `family` alla definizione di ogni modulo, oppure si rimappa `category`: è una scelta del costruttore, purché il formato dei progetti non cambi.
- I valori dei colori delle prove (giorno) sono un punto di partenza:

  | Famiglia | Fondo | Segno |
  |---|---|---|
  | Parte | `#dfeaf7` | `#1f4f86` |
  | Pensa | `#ece3f8` | `#5b2f96` |
  | Decide la strada | `#fbe6d6` | `#8a3f0c` |
  | Agisce | `#e0efe2` | `#2d6638` |
  | Risponde | `#f8e4b4` | `#855000` |
  | Componi e riusa | `#e6e8ec` | `#3e4757` |

  Il costruttore li definisce come gettoni (`--fam-<famiglia>` e `--fam-<famiglia>-soft`) per il giorno e la sera. Ogni segno deve stare almeno a 3:1 sul suo fondo e sulla superficie.
- **Colori forzati:** i colori delle famiglie spariscono, e restano le icone in `CanvasText`, che bastano a distinguere le famiglie.
- **Le icone** sono disegnate apposta, al tratto, nello stile di quelle che Arnia ha già (`src/renderer/src/experience/Icons.tsx`). Quelle delle prove sono abbozzi: il costruttore le rifinisce, ma tiene l'idea di ciascuna.

## 2. La scheda del modulo

Ogni modulo si presenta sempre con la stessa scheda:

1. **Icona della famiglia**, poi il nome e la famiglia ("Condizione · Decide la strada").
2. **Tre righe fisse:**
   - **Riceve:** che cosa prende, con i nomi dei suoi ingressi;
   - **Fa:** che cosa ne fa, in una frase;
   - **Consegna:** che cosa produce, con i nomi delle sue strade se ne ha più di una.
3. **Segni** per ciò che conta. Sostituiscono le avvertenze sparse oggi nelle descrizioni:
   - **Chiede il permesso** (lucchetto): Salva in un file, Sposta file, Salva bozza email;
   - **Usa internet o il computer** (mondo), perché dipende dal servizio AI scelto: Modello, Agente;
   - **Resta sul computer** (schermo): Conoscenza, e tutti i moduli che non usano la rete.

   *Decisione mia:* "Resta sul computer" si mostra solo dove rassicura davvero (Conoscenza, i moduli di Agisce). Sugli altri moduli non si mostra, per non riempire ogni scheda di segni.

   *Decisione mia:* i segni **si calcolano dai dati del modulo**, mai da una tabella scritta a mano: `permissions`, `sideEffects` e l'indicazione che i dati escono dal computer, che la Struttura già usa. "Chiede il permesso" e "Resta sul computer" sono promesse di sicurezza: un segno sbagliato rassicurerebbe a torto.
   - **Nella libreria** il segno vale per il tipo di modulo, nel caso peggiore, ed è detto al condizionale: "Può chiedere il permesso", "Può usare internet".
   - **Nelle Proprietà** vale per il modulo così com'è configurato. Per esempio, un Modello con un servizio sul computer mostra "Resta sul computer"; un Agente con "Può scrivere file" spento non mostra "Chiede il permesso".
   - **Un sotto-progetto** (Sotto-agente, Per ogni elemento) mostra i segni del progetto incluso.
   - La colonna "Segni" nella tabella qui sotto è solo un esempio di come verranno.
4. Le precisazioni che non stanno in una riga (per esempio "se il file c'è già, lo sostituisce") vanno nella riga **Fa** delle Proprietà, non nella libreria.

**Dove compare la scheda:**
- **Libreria:** elenco breve (icona, nome, la riga **Fa** abbreviata). La scheda intera compare sotto l'elenco, solo per il modulo scelto.
- **Proprietà:** la scheda apre il riquadro e contiene il nome dato al modulo nel progetto ("Salva il riassunto"), con sotto il tipo e la famiglia. Prende il posto della descrizione di oggi.
- **Aggiungi modulo:** diventa la stessa libreria (famiglie, elenco breve, scheda del modulo scelto) dentro una finestra. Basta un solo componente per tutte e due.
- **Quanto dice lo screen reader.** *Decisione mia:* la famiglia si dice per intero nella scheda e nei titoli dei gruppi della libreria. Nelle righe della Struttura, negli annunci del diagramma e nei passi del Registro si dice solo con il dettaglio degli annunci "Dettagliato", un'impostazione che esiste già. Con "Normale" e "Breve" quelle icone restano nascoste allo screen reader, per non allungare ogni riga.
- **Lo screen reader** legge la scheda come testo: "Condizione, decide la strada. Riceve un testo. Fa: controlla se è vero ciò che chiedi. Consegna lo stesso testo, sulla strada Sì oppure No."

**Le schede dei 16 moduli**: bozza da rifinire con il costruttore. Le frasi vengono dalle descrizioni di oggi.

| Modulo | Riceve | Fa | Consegna | Segni |
|---|---|---|---|---|
| Domanda | niente: parte da qui | chiede un testo a chi avvia l'agente | il testo scritto | — |
| Istruzioni | niente | tiene il testo che dice al modello come comportarsi | le istruzioni | — |
| Modello | richiesta e istruzioni | chiede a un modello AI | la risposta | Usa internet o il computer |
| Agente | richiesta e istruzioni | risponde usando da solo gli strumenti: file di una cartella, pagine web | la risposta | Usa internet o il computer; Chiede il permesso per scrivere |
| Conoscenza | una domanda | cerca nei documenti di una cartella i brani che la riguardano | i brani, di solito come istruzioni | Resta sul computer |
| Condizione | un testo | controlla se è vero ciò che chiedi | il testo, sulla strada Sì oppure No | — |
| Smista | un testo | sceglie la strada secondo le parole che contiene | il testo, sulla strada 1, 2 oppure Altrimenti | — |
| Unisci | testi da più moduli | li unisce in uno; riunisce le strade | il testo unito | — |
| Approvazione umana | un testo | lo mostra a una persona, che approva, corregge o rifiuta | il testo, sulla strada Approvato oppure Rifiutato | — |
| Salva in un file | un testo e il nome del file | lo scrive nella cartella scelta | dove l'ha salvato | Chiede il permesso; Resta sul computer |
| Sposta file | il file e la sottocartella | lo sposta, senza mai sostituire un file | il nuovo percorso | Chiede il permesso; Resta sul computer |
| Salva bozza email | destinatario, oggetto, testo | salva una bozza di risposta, senza inviarla | l'esito | Chiede il permesso |
| Risposta | un testo | lo mostra a chi ha avviato l'agente | niente: qui finisce | — |
| Trasforma | fino a tre testi | compone un testo nuovo, senza modello | il testo composto | — |
| Sotto-agente | ciò che chiede il progetto incluso | esegue un altro progetto come un solo modulo | ciò che consegna il progetto incluso | — |
| Per ogni elemento | un elenco | esegue un progetto per ogni elemento | i risultati, nello stesso ordine | — |

## 3. Le parole

| Concetto | Oggi | Da ora |
|---|---|---|
| Un modulo passa il risultato a un altro | Invia a · freccia · "manda" | **consegna a** |
| Ciò che un modulo prende | ingresso · porta | **riceve**, con il nome (Richiesta, Istruzioni…) |
| Un'uscita fra più uscite | Se sì / Prima strada / Approvato | **strada** Sì / No · 1 / 2 / Altrimenti · Approvato / Rifiutato |
| Un modulo che riceve da più moduli, già mostrato sopra | Rimando a Modello | **consegna anche a Modello (già sopra)** |
| Un modulo senza seguito | Fine del flusso | **qui finisce** |
| Il modulo che chiede il testo iniziale | Ingresso | **Domanda** |
| Il modulo che mostra il risultato | Uscita | **Risposta** |

- Le parole valgono ovunque: nella Struttura, nella didascalia e negli annunci del diagramma, nelle Proprietà, nel Registro, nei Problemi, nella guida, nei modelli, nella creazione "da descrizione" e nei comandi del menu (per esempio "Collega a…").
- **Inglese:** *sends to* → **passes to**, *Input* → **Question**, *Output* → **Answer**, *road* → **path** ("path Yes / No"), *End of the flow* → **ends here**.
- **Ingresso e Uscita** cambiano solo come nomi mostrati dei tipi di modulo. Il `type` nei file (`input`, `output`) resta com'è.
- *Decisione mia:* i nomi che l'utente ha dato ai moduli **non si toccano**: un modulo chiamato "Ingresso" in un progetto salvato resta "Ingresso". Si aggiornano invece i modelli di Arnia (`src/shared/templates.ts`), gli esempi e i nomi proposti quando si aggiunge un modulo o si crea un progetto da una descrizione.
- Quando il nome che l'utente ha dato a un modulo coincide con il nome del tipo (un modulo Modello chiamato "Modello"), il tipo non si ripete né nel diagramma né nella Struttura.

## 4. Peso delle zone

```
[ Arnia ][ Nome del progetto · salvato        ][ Progetti  Comandi  Aggiungi modulo  ▶ Esegui ]
┌ Moduli ──────┐┌ Diagramma ─────────────────────────┐┌ Proprietà ─────────┐
│ famiglie     ││                                    ││ scheda del modulo  │
│ elenco breve ││     (la zona più grande)           ││ problemi del modulo│
│ scheda scelta││                                    ││ campi              │
├ Struttura ───┤├ Registro ──────────────────────────┤│                    │
│ albero       ││ risultato · passi                  ││                    │
└──────────────┘└────────────────────────────────────┘└────────────────────┘
[ Pronto · 1 problema                               Essenziale  Automazioni  Impostazioni ]
```

- **Diagramma:** la zona più grande, al centro. La didascalia lunga di oggi e il banner "Premi F5…" spariscono dalla vista; restano per lo screen reader.
- **Registro:** sotto il diagramma, a tutta larghezza della colonna centrale. Il risultato in alto e in grande; i passi come sequenza, con l'icona della famiglia di ogni modulo e lo stato con lo stesso linguaggio delle celle (miele quando hanno finito). L'etichetta verde "fatto" in monospazio sparisce.
- **Proprietà:** a destra, a tutta altezza. In cima la scheda, poi i problemi di quel modulo, poi i campi. I campi della modalità avanzata si aprono qui, con un "Mostra altri N campi", senza passare dalle Impostazioni.
  - *Decisione mia:* l'impostazione Modalità (Semplice / Avanzata) resta, e decide come si presentano i campi in partenza: chiusi o già aperti.
  - Aprirli in un modulo vale finché il programma resta aperto, solo per quel modulo; non si ricorda dopo.
- **Problemi:** niente più riquadro fisso. *Decisione mia:* la zona esiste solo quando ci sono problemi, in fondo alla colonna di destra, e resta nell'ordine di F6; quando non ce ne sono, F6 la salta. La barra di stato conta sempre i problemi e, se si attiva, porta al primo.
- **Libreria:** si chiama **Moduli**. In cima la ricerca, poi le famiglie con i loro titoli, l'elenco breve e la scheda del modulo scelto.
- **Struttura:** le righe a vista hanno l'icona della famiglia, il nome in evidenza e il seguito in piccolo ("consegna a …", "2 strade", "qui finisce"). Le strade sono pastiglie col nome. Lo screen reader legge la frase intera con le parole nuove.
- **Barra in alto:**
  - il nome del progetto diventa un titolo, con accanto lo stato del salvataggio, e non è più un riquadro che sembra un campo;
  - le scorciatoie escono dai pulsanti e restano nei suggerimenti e nei menu;
  - durante l'esecuzione, Esegui diventa Ferma.
- **Barra di stato:**
  - lo stato e il conteggio dei problemi, con il loro segno (rosso solo se ci sono problemi);
  - la riga su F6 sparisce dalla vista; resta in Aiuto e nell'annuncio all'apertura.
- **Le istruzioni da tastiera** non occupano più lo spazio di tutti. Restano dove servono:
  - nel testo per lo screen reader (`aria-describedby`);
  - nel menu Aiuto e in "Scorciatoie";
  - nella configurazione guidata.

## 5. Il miele

Il miele vuol dire **azione e lavoro**, e solo questo:

- **Esegui** e l'azione principale di ogni finestra di dialogo;
- **ciò che ha lavorato:** le celle che hanno finito, il risultato nel Registro;
- **dove sei:** il contorno del modulo scelto e il contorno del fuoco, con una sola forma ovunque.

Il resto non è miele:

- le righe scelte nelle liste hanno un filetto miele a sinistra, non un riempimento;
- i colori delle famiglie stanno solo sulle icone dei moduli, e il rosso solo sui problemi.

## 6. Applicazione alle altre parti

Sono quelle dell'analisi. Si fanno dopo l'editor, con lo stesso linguaggio:

- **Finestre:**
  - "Aggiungi modulo" è la libreria in una finestra (vedi sopra);
  - Impostazioni si divide in sezioni: Aspetto, Lettura e annunci, Progetti, Servizi AI;
  - "Che cosa può fare", Approvazione e Domanda hanno un'intestazione riconoscibile con l'icona del modulo che le apre.
- **Pagina Progetti:** accanto al nome, le icone delle famiglie che il progetto usa.
- **Configurazione guidata:** l'ultimo passo presenta le sei famiglie in una schermata.
- **Pannello Automazioni:** gli inneschi (orario, cartella, email, webhook) hanno un'icona nello stesso stile, e i moduli citati usano le icone delle famiglie. Il resto non cambia.
- **DESIGN.md** si aggiorna con famiglie, scheda, parole e regola del miele. La **guida** (`docs/guida.md`, oggi sul ramo `claude/guida`) adotta le parole nuove.

## 7. Cosa resta al costruttore

- Il disegno definitivo delle sei icone e i valori dei colori per la sera, verificati per il contrasto.
- Il nome del campo per la famiglia nella definizione dei moduli.
- Le frasi definitive delle 16 schede, a partire dalla bozza qui sopra.
- La suddivisione in compiti e in rami. *Decisione mia:* due tappe:
  1. linguaggio ed editor: gettoni, famiglie, scheda, parole, zone, miele;
  2. finestre, Progetti, Benvenuto, Automazioni, documenti.

  Ognuna viene unita solo dopo il via dell'autore.
- Oggi nessun'altra sessione sta lavorando sui file dell'editor. L'unico ramo aperto è `claude/guida`, che tocca solo `docs/guida.md`. *Decisione mia:* la guida si aggiorna con le parole nuove solo dopo che quel ramo sarà unito in `main`, nella seconda tappa.
