# Schede per le parti lunghe e campi che compaiono solo quando servono

Data: 2026-12-13. Continua il redesign del linguaggio comune (specs 2026-12-12 e 2026-12-13, tappa 2).

## Perché

Provando Arnia, la persona ha notato due cose che rendono il programma difficile da capire e da usare:

1. Quando una parte ha molto contenuto, tutto si sviluppa in verticale in un'unica colonna: non c'è una
   suddivisione che dica di che cosa è fatta quella parte e permetta di arrivare subito a ciò che serve.
2. Compaiono campi che, con le scelte fatte, non servono a niente: il caso tipico sono i prezzi di un modello
   quando il servizio è sul computer (Ollama), che non costa nulla.

Successo: aprendo le Proprietà di un modulo grande o il modulo di un'automazione, si capisce dai nomi delle schede
com'è fatto, si vede una parte alla volta, e ogni campo a vista ha un effetto con le scelte fatte.

## Obiettivi

- Le parti lunghe si dividono in schede in alto, con lo stesso comportamento delle Impostazioni.
- Un campo che con le scelte fatte non ha effetto non si mostra; ricompare appena serve.
- Una sola regola, scritta dove è definito il modulo, vale per le Proprietà, per i problemi e per il pulsante che
  porta a un campo.

## Non obiettivi

- Cambiare che cosa fanno i moduli o il motore, salvo dove un campo nascosto avrebbe ancora un effetto (vedi sotto).
- Ridisegnare le finestre a passi (servizi, server MCP, casi di prova): sono già divise in passi.
- Le Impostazioni: sono già a gruppi (tappa 2).

## Anti-obiettivi

- Un campo nascosto che genera un problema che la persona non vede e non può correggere.
- Un campo nascosto che continua ad avere effetto (per esempio un prezzo che fa contare una spesa).
- Schede su un modulo piccolo: due campi divisi in due schede sono peggio di una colonna corta.
- Perdere un valore: nascondere non cancella.

## Approcci considerati

- **A, nelle definizioni dei moduli (scelto dalla persona).** Ogni campo dichiara in `src/shared/modules.ts` la sua
  scheda e quando si vede. Proprietà, controllo dei problemi (`validate` in `src/shared/graph.ts`) e pulsante del
  problema leggono la stessa regola. Un modulo nuovo porta con sé le sue schede.
- **B, solo nell'interfaccia.** Una tabella nelle Proprietà. Più veloce, ma `validate` non la conoscerebbe: un campo
  obbligatorio nascosto darebbe un problema invisibile, e due posti da tenere d'accordo.

Il modulo dell'automazione, scritto a mano, usa in tutti e due i casi il componente a schede reso comune.

## Decisioni della persona

- Schede in alto, non sezioni ripiegabili.
- Divisione approvata:
  - **Modello:** Modello (servizio, modello, variabilità, come inviare le istruzioni) · Costi e riserva (prezzi,
    riserva, "usa la riserva al limite") · Se non riesce (tentativi, in caso di errore, risposta strutturata).
  - **Agente:** Modello · Cosa può usare (file, cartella, web, titolo delle fonti, server, conferme) · Costi e
    riserva · Se non riesce (passi massimi, tentativi, in caso di errore).
  - **Conoscenza, Per ogni elemento:** campi principali · Se non riesce.
  - **Nuova automazione / Modifica:** Quando parte · Come gira · Avvisi; riepilogo e "Salva e attiva" sempre a vista
    sotto le schede; salvando con un errore in un'altra scheda, Arnia porta lì e lo dice.
- Regole generali approvate:
  - Schede solo dove un modulo ha campi a vista in almeno due schede; i moduli piccoli restano come sono.
  - Sopra le schede restano sempre la scheda del modulo (riceve → fa → consegna) e i suoi problemi.
  - Un problema in una scheda non scelta si vede sul nome della scheda ("Riserva, 1 problema"); il pulsante del
    problema porta al campo, aprendo la sua scheda.
  - La modalità Semplice nasconde le schede e i campi avanzati, al posto di "Mostra altri N campi".
  - Un campo nascosto tiene il suo valore.
- Campi che spariscono quando non servono:
  - Modello e Agente: i prezzi con un servizio sul computer; modello, prezzi e "usa la riserva al limite" finché non
    c'è un servizio di riserva; i prezzi della riserva con una riserva sul computer.
  - Agente: la cartella se non legge né scrive file; le conferme di scrittura se non scrive; il titolo delle fonti
    se non usa il web.
  - Automazione: i limiti di spesa se il progetto usa solo modelli sul computer.

## Il design

### 1. Nelle definizioni

`FieldDef` riceve due proprietà facoltative:

- `tab`: l'identificativo della scheda (`'main' | 'tools' | 'costs' | 'failure'`). Senza, `main`.
- `shownWhen(config, ctx)`: vero se il campo ha effetto con questa configurazione. Senza, sempre vero.
  `ctx` è `{ localProfile(id): boolean | undefined }`: `undefined` vuol dire "non lo so" (per esempio nel motore,
  o con un servizio che non c'è più), e in quel caso il campo si mostra (nel dubbio, a vista).

I nomi delle schede stanno in un elenco unico nelle definizioni (`FIELD_TABS`, con `label: Localized`), nell'ordine
in cui compaiono: Modello (o il nome principale del modulo: "Impostazioni" per Conoscenza e Per ogni elemento),
Cosa può usare, Costi e riserva, Se non riesce. Il nome della scheda principale si dichiara per tipo di modulo.

Una funzione comune `visibleFields(def, config, ctx, mode)` dà i campi a vista; `fieldNeeded` resta, ma un campo
non a vista non è mai obbligatorio. `validate` usa la stessa funzione: un campo nascosto non dà problemi.

### 2. Un campo nascosto non ha effetto

Per ogni campo che si nasconde, chi costruisce verifica nel motore che con quella condizione il valore non conti, e
dove conta lo fa ignorare:
- i prezzi di un servizio sul computer non fanno contare spesa;
- i prezzi e il modello di riserva senza servizio di riserva non hanno effetto;
- cartella, conferme e titolo delle fonti dell'Agente con le opzioni spente non hanno effetto;
- i limiti di spesa di un'automazione con soli modelli sul computer non hanno effetto (il controllo della spesa
  avviene già solo prima delle chiamate a modelli in rete: `src/engine/spend.ts`).

Una prova per ciascuno.

### 3. Le Proprietà

- Sopra: la scheda del modulo e i suoi problemi, come oggi.
- Sotto: le schede, se il modulo ha campi a vista in almeno due schede; altrimenti la colonna di oggi.
- Il componente a schede è quello delle Impostazioni, reso comune (`role=tablist`, frecce, Home/Fine, una scheda
  alla volta in un `tabpanel` etichettato); qui sempre in alto, in fila.
- Passando a un altro modulo resta scelta la scheda con lo stesso identificativo, se il modulo la ha; altrimenti la
  prima. Così chi confronta i costi di più modelli resta su "Costi e riserva".
- Una scheda con problemi lo dice nel nome che si vede e si sente: "Costi e riserva, 1 problema".
- Modalità Semplice: si vedono solo i campi non avanzati; una scheda che resta vuota non c'è. Resta, in fondo, il
  pulsante per mostrare anche le impostazioni avanzate di questo modulo (oggi "Mostra altri N campi"), che diventa
  "Mostra le impostazioni avanzate" e fa comparire le schede in più. Un problema su un campo avanzato le mostra da sé.
- Quando una scelta fa comparire o sparire campi, lo si dice una volta, in modo cortese: "Compaiono: Prezzo del
  testo inviato, Prezzo del testo ricevuto." / "Non servono più: …". Il fuoco resta sul controllo appena cambiato.

### 4. Il modulo dell'automazione

- Schede: Quando parte (innesco, dati da passare; con l'innesco email anche account, cartella e filtri) · Come gira
  (esecuzioni insieme, limiti di spesa) · Avvisi (notifiche; *decisione mia*: anche le ore di attesa delle domande, che riguardano quando Arnia smette di
  aspettarti).
- Sotto le schede, sempre a vista: il riepilogo e i pulsanti.
- Salvando con errori: si apre la scheda del primo errore, il fuoco va al campo, e si dice quante schede hanno
  errori se sono più di una. I nomi delle schede con errori lo dicono come nelle Proprietà.
- I limiti di spesa compaiono solo se il progetto (la copia congelata) usa un modello in rete; altrimenti al loro
  posto una riga dice "Questo progetto usa solo modelli sul computer: non spende."

### 5. Prove

- Unità: `visibleFields` per ogni condizione della lista; `validate` non dà problemi su campi nascosti; ogni
  "nessun effetto" del punto 2.
- Interfaccia: schede da tastiera (frecce, Home/Fine, Tab nel pannello), scheda tenuta tra moduli, problema in
  un'altra scheda, annuncio dei campi che compaiono, modalità Semplice, automazione con errore in un'altra scheda.
- Finestra vera: schermate in chiaro, scuro, colori forzati e al 200%; axe senza violazioni. Le prove girano su
  elitedesk, non sul Mac (richiesta della persona).

## Domande del revisore e come le ho risolte (decisioni mie)

- **Dove stanno le schede.** Nelle Proprietà e nel modulo dell'automazione stanno sempre in alto, in fila, come ha
  scelto la persona; quando non ci stanno in larghezza vanno a capo. Il componente comune prende l'orientamento
  come proprietà; le Impostazioni restano come sono (elenco a sinistra, in fila sotto i 40rem).
- **Quali moduli hanno le schede.** Ogni tipo di modulo dichiara le sue schede (nessuna regola automatica):
  Modello, Agente, Conoscenza e Per ogni elemento, come approvato. Sotto-agente e gli altri moduli restano a colonna
  unica, con i campi "Se non riesce" in fondo come oggi: niente schede su un modulo piccolo.
- **Quale progetto decide se i limiti di spesa si vedono.** Quello che girerà: la copia congelata, oppure la
  versione nuova se è scelto "Aggiorna alla versione attuale". Se la finestra non può sapere se i servizi sono sul
  computer (per esempio il pannello, che non conosce i servizi), i limiti si mostrano: nel dubbio, a vista. Il
  pannello riceve dal principale l'elenco dei servizi sul computer, così da poter decidere davvero.
- **`validate` e la modalità.** I problemi non dipendono dalla modalità Semplice o Avanzata: un campo avanzato
  obbligatorio dà il suo problema anche in Semplice, ed è così che la sua scheda si mostra da sé. `validate` riceve
  solo il contesto dei servizi; i suoi chiamanti (quattro in `App.tsx` e la chiamata ricorsiva) lo passano.
- **"Non lo so" sui servizi.** Un servizio che non c'è più, o non si conosce, vale come "non lo so" (`undefined`):
  i campi si mostrano. `module-card.ts`, `App.tsx` e `unpricedModels` si allineano a questa regola.
- **I problemi di prezzo mancante** (`no-price`, `backup-no-price` da `shared/policy.ts`) ricevono il campo a cui
  si riferiscono (`priceIn`, `backupPriceIn`): il loro pulsante porta al campo e alla sua scheda, e contano nel nome
  della scheda.
- **"Nessun effetto" nel motore** è già vero per prezzi locali, riserva incompleta e titolo delle fonti: il lavoro è
  scrivere le prove; per cartella e file dell'Agente con le opzioni spente va verificato e, se serve, corretto.

## Seconda ricognizione, campo per campo (decisioni mie, da approvare)

La prima stesura copriva solo i campi legati ai costi e alla riserva. Rifatta la ricognizione su ogni campo di ogni
modulo e su ogni finestra scritta a mano, si aggiungono questi casi.

**Campi che non hanno effetto con le scelte fatte**
- **Condizione:** "Parole" con "è vuoto" o "non è vuoto": il confronto non le usa. Si nasconde.
- **Agente, Server MCP:** senza server configurati sul computer oggi compare un gruppo vuoto con "Nessun server".
  Diventa una riga con il pulsante "Aggiungi un server…", che apre la finestra dei server.
- **Modello e Agente, "Usa la riserva al limite":** con una riserva in rete senza prezzo non parte mai. Il campo si
  vede, ma la sua spiegazione lo dice in quel caso ("Con questa riserva non ha effetto: manca il prezzo").
- **Automazione, "Chiedi prima di ogni azione con effetti esterni":** si nasconde se il progetto non ha moduli con
  effetti (salvare o spostare file, bozza email, Agente che scrive, server MCP).
- **Automazione, "Se nessuno risponde a una domanda entro…" e l'avviso "Quando chiede un'approvazione":** si nascondono
  se il progetto non può mai fermarsi a chiedere (nessuna Approvazione, nessuna conferma degli effetti).
- **Servizi AI, aggiunta di un servizio noto** (OpenAI, Anthropic, Google, OpenRouter): l'indirizzo è già giusto e
  non va toccato, ma oggi è un campo a vista. Si mostra solo per "Altro servizio compatibile"; per gli altri resta
  modificabile dietro un pulsante "Usa un indirizzo diverso…".

**Campi che restano a vista apposta**
- Nelle Impostazioni, "Dettaglio degli annunci" e "Leggi la risposta mentre arriva" servono a chi usa uno screen
  reader. Non si nascondono in base al riconoscimento dello screen reader, che può sbagliare: restano nel loro
  gruppo "Lettura e annunci".

**Parti lunghe oltre Proprietà e automazione**
- **La guida (Aiuto):** cinque parti di testo una sotto l'altra. Diventa a schede, una per parte, con lo stesso
  componente; per lo screen reader restano titoli navigabili dentro ogni scheda.
- **Tre implementazioni di schede diverse** (Impostazioni, pannello Automazioni, e ora Proprietà e automazione):
  il componente comune sostituisce anche quella del pannello, così tasti, annunci e aspetto sono identici ovunque.
- **Registro e elenco delle scorciatoie:** restano come sono. Il Registro è un racconto in ordine di tempo, con il
  risultato già in evidenza; le scorciatoie hanno già il filtro di ricerca.

## Lasciato a chi costruisce

- I nomi esatti delle proprietà e dei testi, nel tono di Arnia.
- In quale scheda vanno i campi non elencati sopra, seguendo il senso dei nomi delle schede.
- La forma esatta dei nomi delle schede con problemi a vista (pallino, numero) purché si legga anche con i colori
  forzati.
