# Prove con gli screen reader: Grillo e NVDA

Arnia è stata ascoltata su Windows (elitedesk) con NVDA e con Grillo, una scena alla volta, premendo tasti veri.
Per ogni passo si è registrato che cosa ha detto il lettore e, dalla porta di debug di Chromium, dov'era davvero il
fuoco, quale finestra era aperta e che cosa c'era nelle regioni che parlano. Prima giro: 13 dicembre 2026.

Le scene: zone (F6), Struttura, modifiche (aggiungi, rinomina, duplica, elimina, annulla, sposta, collega), finestre
(Tutti i comandi, Impostazioni, Guida), Proprietà e campi, esecuzione, approvazione umana, progetto ricevuto,
pagina Progetti, configurazione guidata, pannello Automazioni, Esc nelle finestre.

## Difetti di Arnia trovati e corretti

| Che cosa si sentiva | Perché | Prova |
|---|---|---|
| Dopo «Aggiungi modulo» il fuoco tornava sul modulo di partenza, e il nome nuovo finiva al modulo sbagliato con F2 | Due ritorni del fuoco a finestra chiusa (quello della finestra e quello dell'editor) arrivavano dopo la richiesta di fuoco sul modulo nuovo | `e2e/lettori.spec.ts` |
| Grillo troncava «Modulo duplicato…», «…eliminato», «…spostato» | L'annuncio partiva prima che il fuoco si spostasse | `tests/lettori.test.tsx` |
| «Collega» senza scelte diceva solo «Annulla, pulsante» | La frase che spiega non era la descrizione della finestra | `tests/lettori.test.tsx` |
| Le scorciatoie del pannello Automazioni dicevano solo «Ho capito» | Come sopra | `tests/panel.test.tsx` |
| In «Tutti i comandi» si sentiva «33 risultati, 6 risultati, 2 risultati» | Il conteggio cambiava a ogni lettera | `tests/lettori.test.tsx` |
| In «Aggiungi modulo» NVDA non diceva mai il numero dei risultati | La riga spariva con `display: none` quando era vuota: non era una regione che parla | `tests/stile.test.ts` |
| Ctrl+Invio non approvava da un pulsante della finestra di approvazione | Il tasto era legato solo al campo di testo | `tests/approval.test.tsx` |
| Progetti chiesto sulla pagina Progetti: fuoco perso | La pagina si ridisegnava e nessuno rimetteva il fuoco | `tests/shell.test.tsx` |
| Sulla pagina Progetti, Ctrl+N e poi Esc: fuoco perso | La finestra non sapeva più da dove si era partiti | `tests/shell.test.tsx` |
| Il Registro si riempiva di «Zona Proprietà», «Zona Registro»… | Ogni F6 finiva nella cronologia degli annunci | `tests/lettori.test.tsx` |

Trovato nello stesso giro, nelle prove della finestra vera: un file arrivato subito dopo l'attivazione di
un'automazione su cartella poteva essere preso per uno già presente e ignorato (`tests/trigger-file.test.ts`).

## Come si comportano i lettori (non difetti di Arnia)

- **NVDA ed Esc.** In un campo, in un elenco o su una scheda NVDA è in modalità focus: il primo Esc lo riporta alla
  modalità navigazione (solo un suono) e non arriva ad Arnia; il secondo chiude la finestra. Provato anche con la
  finestra dentro `role="application"`, con `aria-modal` e come `alertdialog`: non cambia. Su un pulsante basta un Esc.
- **Grillo** non dice il nome delle regioni entrando con F6, né il titolo e la descrizione delle finestre di dialogo
  (NVDA sì), e con le frecce non legge un testo in `role="document"` (la finestra «Che cosa può fare»).

## La sezione Documenti

Secondo giro, 13 dicembre 2026 sera, con NVDA e con Grillo su elitedesk. Un progetto nella cartella dei progetti, F6
fino alla sezione, «Collega cartella» su un archivio lungo da leggere (l'archivio di prova copiato otto volte, alcune
centinaia di note diverse e tre file che non si leggono: un PDF rovinato, un testo vuoto, un `.doc`), «Metti in
pausa» e «Riprendi» durante la lettura, la lettura ascoltata fino in fondo, «Non letti», «Carica file» con la
finestra di sistema di Windows, «Togli» su un file caricato con la sua conferma, «Rileggi tutto» annullato con Esc e
poi confermato, «Togli la cartella». A parte, un progetto con una cartella da autorizzare e «Autorizza».

> **Attenzione.** Questo giro è stato fatto con la regione degli annunci di allora, un annuncio per volta. Dopo le
> prove con VoiceOver gli annunci di uno stesso momento si dicono insieme: NVDA e Grillo sono stati riprovati solo
> sugli annunci (vedi «Riprova di NVDA e Grillo» più sotto). Il resto di questa sezione non è stato rifatto.

### Difetti di Arnia trovati e corretti

| Che cosa si sentiva | Perché | Prova |
|---|---|---|
| Dopo ogni Invio su un comando, «non disponibile», prima dell'annuncio (NVDA e Grillo) | Il pulsante con il fuoco diventava `aria-disabled` mentre la richiesta era in corso. Ora si segnano solo gli altri comandi | `tests/documents-ui.test.tsx` |
| Entrando con F6 il riepilogo («312 documenti pronti, …») NVDA lo diceva solo la prima volta, Grillo mai | Era la descrizione del gruppo dei comandi. Ora, quando il fuoco entra nella sezione da un altro punto dell'editor, si annuncia | `tests/documents-ui.test.tsx` |
| Chiusa una conferma, il fuoco passava un attimo dal corpo della pagina prima di tornare al pulsante | Tornava quando l'editor era ancora inert e ci riusciva solo al secondo tentativo. Ora l'editor torna attivo prima che la finestra si chiuda (visto nel registro del fuoco: dalla finestra dritto al pulsante) | `tests/documents-ui.test.tsx` |
| Dopo «Togli» confermato, il pulsante da cui si era partiti diceva «non disponibile» | Era `aria-disabled` mentre il comando confermato era in corso | `tests/documents-ui.test.tsx` |
| Con Grillo «Cartella … autorizzata su questo computer» non si sentiva | Il fuoco che passava subito dopo su «Togli» interrompeva l'annuncio. Ora dopo «Autorizza» e «Togli» prima si sposta il fuoco, poi si annuncia | `tests/documents-ui.test.tsx` |

### Come si comportano i lettori

- **F6** porta sul primo comando e, dopo la correzione, tutti e due dicono il riepilogo: Grillo «Collega cartella,
  pulsante», «318 documenti pronti, 3 non letti»; NVDA il riepilogo e poi «Documenti, regione, Comandi dei
  Documenti, gruppo, Collega cartella, pulsante».
- **Gli annunci della lettura** sono quelli voluti, con tutti e due: «Lettura dei documenti iniziata: 320 da
  leggere» all'inizio, poi uno al minuto («Documenti: 34 di 321», «Documenti: 75 di 321», …: con un archivio da
  quasi mille documenti NVDA ne ha detti quindici di fila in quindici minuti, sempre a 60 secondi l'uno dall'altro),
  e alla fine «Documenti pronti: 318, non letti: 3». Mai uno per file. In pausa silenzio; una lettura che parte
  mentre un'altra è in corso (un file caricato) non si annuncia di nuovo.
- **«Non letti».** NVDA dice «Non letti: 3, pulsante, non espanso», poi «espanso»; con la freccia giù legge
  «Non letti, elenco con 3 elementi» e una voce per riga, con il motivo in parole («appunti-vuoti.txt, in …: senza
  testo», «…: file rovinato», «…: formato non letto»). **Grillo** dice «Non letti: 3, pulsante, compresso», poi
  «espanso», ma con le frecce non legge l'elenco (come il testo della finestra «Che cosa può fare»): con Grillo i
  nomi e i motivi per ora non si raggiungono.
- **«Metti in pausa» / «Riprendi».** Il pulsante cambia nome sotto il fuoco: Grillo dice il nome nuovo, NVDA no.
  Con tutti e due si sente «Lettura dei documenti in pausa.» e «… ripresa.».
- **Le conferme** («Rileggere tutti i documenti?», «Togliere lettera-condominio.txt?»): NVDA dice titolo e testo,
  Grillo solo «Annulla, pulsante» (come per le altre finestre). Il fuoco parte da «Annulla»; Esc chiude al primo
  colpo (è su un pulsante) e il fuoco torna a «Rileggi tutto».
- **Il fuoco dopo i comandi.** «Collega cartella», «Carica file», «Metti in pausa» e «Rileggi tutto» lo lasciano dove
  è. «Autorizza» lo porta al «Togli» della stessa cartella; «Togli» (cartella o file) alla voce seguente, o al titolo
  dell'elenco se era l'ultima («Cartelle collegate: 0, intestazione livello 3»).
- **«Carica file»** apre la finestra di sistema («Apri, dialogo, Nome file:»), letta da tutti e due; chiusa, il fuoco
  torna su «Carica file» e si sente «1 file caricato: Arnia lo legge adesso.».
- **Togliere la cartella durante una lettura**: NVDA dice anche «Documenti pronti: 0, non letti: 0» (la lettura è
  finita davvero) prima di «Cartella … scollegata».
- **Chiusa una conferma** (Esc o confermando) NVDA dice ancora «fuori di gruppo, fuori di regione, principale punto
  di riferimento, Comandi principali, gruppo, pulsante, Aggiungi modulo» e poi «Documenti, regione, …, Rileggi tutto,
  pulsante». Il fuoco nella pagina va dritto dalla finestra al pulsante (registrato con un ascoltatore di focusin), e
  Grillo dice solo «Rileggi tutto, pulsante»: è NVDA che rilegge la pagina quando l'editor smette di essere inert.
  Perché succeda qui e non con le finestre dell'editor non l'abbiamo capito: resta da guardare.
- Grillo salta il trattino basso nei percorsi («C:\Tests\arnia\prove\…»); NVDA lo dice.

### VoiceOver (Mac)

Terzo giro, 13 dicembre 2026 notte, sul Mac di prova (Intel, macOS 15.8) con VoiceOver: le stesse scene di NVDA e
Grillo, con la finestra di sistema delle cartelle e dei file sostituita da quella delle prove e-2-e. La voce si legge
da AppleScript («content of last phrase», l'ultima frase detta: il braille non è stato guardato) attraverso un
Terminale della sessione grafica, che ha il consenso «Automazione» per VoiceOver. I tasti arrivano alla pagina, non a
VoiceOver: nessun comando di VoiceOver (Ctrl+Opzione+…) è stato premuto. Solo per l'elenco «Non letti» il cursore di
VoiceOver è stato spostato da AppleScript («move right»). Una frase sostituita da un'altra prima di essere letta non
compare nel registro: «si sente» qui vuol dire «è stata l'ultima frase di VoiceOver almeno un momento».

Difetti trovati e corretti:

| Che cosa si sentiva | Perché | Prova |
|---|---|---|
| Dopo «Collega cartella» solo «Cartella … collegata», mai «Lettura dei documenti iniziata» | I due annunci arrivano a pochi millisecondi: il secondo sostituiva il primo nella regione prima che VoiceOver lo leggesse | `tests/documents-ui.test.tsx` |
| Dopo «Autorizza» solo «Cartella … autorizzata», mai «Lettura dei documenti iniziata» | Lo stesso, nell'altro ordine | `tests/documents-ui.test.tsx` |
| (Con la prima correzione) Grillo diceva il primo annuncio due volte: «A», poi «A B» | La prima correzione metteva ogni annuncio in un elemento suo, in una regione non atomica, e Grillo la rilegge tutta. Ora gli annunci si raccolgono per 300 ms e si dicono insieme, in un elemento solo di una regione atomica | `tests/documents-ui.test.tsx` |

Come si comporta:

- **F6** porta su «Collega cartella, pulsante, Comandi dei Documenti, gruppo» e poi dice il riepilogo («318 documenti
  pronti, 3 non letti»).
- **Gli annunci della lettura**: «Lettura dei documenti iniziata: 320 da leggere Cartella … collegata: Arnia ne
  legge i documenti.» (i due annunci di fila, in quest'ordine: lo stato della lettura arriva prima della risposta
al comando), poi uno al minuto («Documenti: 27 di 321», «Documenti: 59 di 321», …,
  sempre a 60 secondi) e alla fine «Documenti pronti: 318, non letti: 3». Mai uno per file. In pausa silenzio.
- **«Metti in pausa» / «Riprendi»**: VoiceOver dice il nome nuovo sotto il fuoco («Riprendi») e poi «Lettura dei
  documenti in pausa.»; al contrario «Metti in pausa», «Lettura dei documenti ripresa.».
- **«Non letti»**: «Non letti: 3, contratto, pulsante», poi «espanso». Con Tab si passa al comando seguente (le voci
  non sono comandi); con il cursore di VoiceOver si legge «elenco Non letti, 3 elementi» e una voce per riga con il
  motivo in parole: «appunti-vuoti.txt, in …: senza testo, 1 di 3», «preventivo-rovinato.pdf, …: file rovinato»,
  «vecchia-lettera.doc, …: formato non letto».
- **Le conferme**: «Togliere lettera-condominio.txt? finestra di dialogo con 4 elementi, Annulla, pulsante»; Esc la
  chiude e si sente solo «Rileggi tutto, pulsante, Comandi dei Documenti, gruppo» (niente «Aggiungi modulo» come con
  NVDA). Confermata la rilettura: «Rilettura di tutti i documenti avviata.» e «Lettura dei documenti iniziata: 320 da
  leggere».
- **Il fuoco dopo i comandi** va dove va con gli altri lettori, e si sente prima del messaggio: «Togli la cartella …,
  pulsante», poi «… autorizzata su questo computer.»; dopo l'ultimo «Togli» «livello intestazione 3, Cartelle
  collegate: 0», poi «… scollegata: i suoi file restano dove sono.».
- **«Carica file»**: «Lettura dei documenti iniziata: 1 da leggere 1 file caricato: Arnia lo legge adesso.», poi
  «Documenti pronti: 319, non letti: 3».
- Fermo su un pulsante per qualche secondo, VoiceOver aggiunge il suo suggerimento («Per fare clic su questo
  pulsante, premi Controllo-Opzione-Spazio»), anche durante la lettura: è di VoiceOver.

Le frasi qui sopra sono state sentite con la prima correzione (ogni annuncio in un elemento suo). Quella finale li
raccoglie in un elemento solo, e VoiceOver non è stato riprovato: il ponte con il Terminale non c'era più. Un
annuncio in un elemento nuovo è il caso che VoiceOver ha sempre letto bene (pausa, ripresa, avanzamento). Non provata
neanche la finestra di sistema vera di «Collega cartella» e «Carica file» (nelle prove è sostituita).

### Riprova di NVDA e Grillo

13 dicembre 2026 notte, su elitedesk, solo gli annunci: «Collega cartella», inizio, pausa e ripresa, avanzamento, fine
e «Autorizza». La prima prova (ogni annuncio in un elemento suo, regione non atomica) era andata bene con NVDA (un
annuncio per volta, nessuno ripetuto). Grillo invece rileggeva tutta la regione: dopo «Autorizza» diceva «Cartella …
autorizzata su questo computer.» e poi «Cartella … autorizzata su questo computer. Lettura dei documenti iniziata: 21
da leggere». Con la correzione finale, tutti e due:

- **«Autorizza»**: NVDA dice «Togli la cartella …, pulsante», poi «Cartella … autorizzata su questo computer.
  Lettura dei documenti iniziata: 21 da leggere», una frase sola. Grillo dice lo stesso, senza ripetere niente.
- **«Collega cartella»**: su Windows l'inizio della lettura arriva più di 300 ms dopo la risposta, quindi si sentono
  due frasi: «Cartella … collegata: Arnia ne legge i documenti.» e poi «Lettura dei documenti iniziata: 320 da
  leggere». Sul Mac l'inizio arrivava prima, ed è per questo che VoiceOver sentiva «iniziata… collegata».
- **Avanzamento** a 19, 79 e 139 secondi («Documenti: 37 di 321», …), poi la fine («Documenti pronti: 318, non
  letti: 3»). Pausa, silenzio e ripresa come prima.

## La sezione Memoria

14 dicembre 2026, su elitedesk, con NVDA 2026.3.2 e con Grillo (la copia di `main` delle prove), uno alla volta. Un
progetto nella cartella dei progetti con Domanda, Ricordi (quaderno «clienti»), Salva nella memoria (quaderno «idee»)
e Risposta, e un archivio preparato prima dell'avvio con sei ricordi: quattro in «clienti» (due di prova, uno scritto a
mano, uno di un'automazione), due in «principale»; «idee» lo nominano solo i moduli. Le scene: F6 fino alla sezione, le
frecce sui quaderni e sui ricordi, «Nuovo quaderno» chiuso con Esc, il quaderno ancora vuoto, «Leggi e modifica» con
Ctrl+Invio, Elimina con Canc e dal pulsante, annullato con Esc e confermato, anche sull'ultima voce, la ricerca,
«Mostra tutti i ricordi», «Cancella i ricordi delle prove», «Rinomina» e poi Ctrl+Z e Ctrl+Y, i suggerimenti dei
quaderni nelle Proprietà di Ricordi. Accanto alla voce, dalla porta di debug, dove stava il fuoco; per le eliminazioni
anche ogni focusin e focusout.

### Difetti di Arnia trovati e corretti

| Che cosa si sentiva | Perché | Prova |
|---|---|---|
| NVDA: entrati nei ricordi, le frecce leggevano «pulsante, Leggi e modifica il ricordo del …», «Elimina il ricordo del …» e il fuoco restava sulla prima voce; Invio apriva il ricordo sotto il cursore di NVDA, non quello scelto | In un elenco semplice NVDA resta in modalità navigazione e le frecce non arrivano ad Arnia. Ora i ricordi sono una griglia (una riga per ricordo: la cella del testo e quella dei due pulsanti) e NVDA passa in modalità focus | `tests/memory-zone.test.tsx` |
| Tutti e due: la voce col fuoco diceva anche i nomi dei suoi pulsanti, con la data tre volte («…: Richiesta: qual è l’indirizzo del condominio? Leggi e modifica il ricordo del 14 dic 2026, 12:30 Elimina il ricordo del 14 dic 2026, 12:30, 1 di 4») | Il nome della voce veniva da tutto il suo contenuto. Ora il fuoco è sulla cella del testo, che si chiama solo con il testo | `tests/memory-zone.test.tsx` |
| NVDA, nella finestra del ricordo: a ogni lettera scritta ridiceva tutta la descrizione («Origine: … Al massimo 8000 caratteri … Adesso: 84. Invio va a capo, Ctrl più Invio salva.», poi 85, 86, …) | Il conteggio dei caratteri era nella descrizione del campo. Ora sta in una riga sua, che si vede ma non descrive il campo | `tests/memory-zone.test.tsx` |
| Dopo un ricordo eliminato o «Cancella i ricordi delle prove» il fuoco passava dal corpo della pagina prima di arrivare alla voce vicina o al quaderno | La voce (o il pulsante «Cancella i ricordi delle prove», che sparisce con le prove) toglieva il fuoco e solo al disegno dopo il fuoco si spostava. Ora si sposta nello stesso disegno (effetto di layout) | `tests/memory-zone.test.tsx` |
| Grillo, nella griglia (con la prima correzione): «…, non selezionato» a ogni riga | Le celle di una griglia si possono scegliere. Ora la riga attiva è scelta (la scelta segue il fuoco, come nei quaderni) e Grillo dice solo il testo | `tests/memory-zone.test.tsx` |
| Grillo, dopo «Cancella i ricordi delle prove» (con una prima correzione che spostava il fuoco prima di rileggere i quaderni): il quaderno due volte, «clienti, 4 ricordi, 2 di prova» e poi «clienti, 2 ricordi» | Il fuoco arrivava sul quaderno prima che cambiasse il conteggio. Con lo spostamento nello stesso disegno si sente una volta, già aggiornato | `tests/memory-zone.test.tsx` |

### Come si comportano i lettori (sull'ultima versione)

- **F6** porta sul quaderno scelto. NVDA: «Memoria, regione, Quaderni: 3, elenco, clienti, 4 ricordi, 2 di prova, 1 di
  3»; Grillo: «clienti, 4 ricordi, 2 di prova, 1 di 3» (senza il nome della regione, come sempre).
- **I quaderni** con le frecce, tutti e due: «idee, usato dai moduli, ancora vuoto, 2 di 3», «principale, 2 ricordi,
  3 di 3»; sull'ultimo la freccia giù tace; Inizio torna a «clienti». Sul quaderno vuoto Tab passa da «Nuovo ricordo»,
  «Rinomina» (non c'è «Elimina quaderno») alla ricerca e poi alle Proprietà; che non ha ricordi lo dice solo il nome
  del quaderno.
- **I ricordi**: Invio sul quaderno porta alla griglia. NVDA: «Ricordi di clienti, tabella, Frecce per passare da un
  ricordo all’altro, Invio per leggerlo e modificarlo, Canc per eliminarlo., 14 dic 2026, 12:46, esecuzione
  dall’editor, prova: Richiesta: qual è l’indirizzo del condominio?, riga 1, colonna 1», poi con le frecce il testo e
  «riga 2», «riga 3»…; Tab: «colonna 2, Leggi e modifica il ricordo del …, pulsante», «Elimina il ricordo del …,
  pulsante». Grillo dice solo il testo, senza la posizione (con l'elenco di prima diceva «1 di 4») e senza la frase
  d'aiuto.
- **«Leggi e modifica»**: NVDA dice titolo, «form», il campo, l'origine, il limite e il testo; scrivendo, solo le
  lettere. Grillo solo «Testo del ricordo, campo di testo, …» (non dice titolo e descrizione delle finestre). Ctrl+Invio
  salva: il fuoco torna sulla cella e si sente «Ricordo salvato.».
- **Elimina** (Canc sulla cella o il pulsante della riga): NVDA «Eliminare questo ricordo?, dialogo, Il ricordo del …,
  «…», si cancella per sempre., Annulla, pulsante»; Grillo «Annulla, pulsante». Esc chiude al primo colpo (il fuoco è su
  un pulsante) e torna da dove si era partiti. Confermato: il fuoco va alla riga seguente, o alla precedente se era
  l'ultima, e si sente «Ricordo eliminato.».
- **La ricerca**: «1 ricordo trovato per «caldaia».», con tutti e due; il fuoco resta nel campo; «Mostra tutti i
  ricordi» lo riporta nel campo. Senza soglia di somiglianza, anche «zzzz» trova «4 ricordi»: è la ricerca del modulo
  Ricordi, che dà sempre i più vicini (voluto, ma chi ascolta può non aspettarselo).
- **«Cancella i ricordi delle prove»**: NVDA titolo e «Si cancellano per sempre 2 ricordi di prova. Gli altri ricordi
  restano.», Grillo «Annulla, pulsante». Confermato: «clienti, 2 ricordi, 1 di 3» e «2 ricordi di prova cancellati da
  clienti.».
- **«Rinomina»**: NVDA dice titolo e testo della finestra («Il quaderno ha 4 ricordi, che passano al nome nuovo. Il
  nome cambia anche in questi moduli del progetto: Ricordi. …») e il campo con il nome selezionato. Dopo Invio tutti e
  due dicono un attimo «Rinomina, pulsante» (il fuoco torna al pulsante mentre si aspetta la risposta), poi il quaderno
  «clienti abituali, 4 ricordi, 2 di prova» e «Quaderno clienti rinominato clienti abituali. Aggiornato 1 modulo: salva
  il progetto.». Lo stesso passaggio dal pulsante si sente dopo «Cancella i ricordi delle prove» con Grillo
  («Cancella i ricordi delle prove, pulsante»): lasciato com'è.
- **Ctrl+Z dopo «Rinomina»** (il revisore temeva un doppio annuncio): tutti e due dicono le due frasi una volta
  ciascuna, in quest'ordine, senza interrompersi: «Annullato: nuovo nome del quaderno clienti nei moduli.» e «I moduli
  usano di nuovo il quaderno clienti; i ricordi restano in clienti abituali. Per riportarli, rinomina clienti abituali
  in clienti.». Sono due cose diverse (che cosa è stato annullato, e che i ricordi non sono tornati): restano tutte e
  due. Grillo ridice anche il quaderno col fuoco, perché cambia la posizione («clienti abituali, …, 2 di 4»: «clienti»
  torna nell'elenco come quaderno dei moduli ancora vuoto). Ctrl+Y: «Ripetuto: nuovo nome del quaderno clienti nei
  moduli.», senza la seconda frase.
- **I suggerimenti nelle Proprietà di Ricordi**: NVDA «Quaderno, casella combinata, con completamento automatico,
  modificabile, Il nome del quaderno dei ricordi. …, clienti»; Grillo «Quaderno, casella combinata, clienti». Con il
  campo vuoto, le frecce scorrono i suggerimenti ma **nessuno dei due li legge** (NVDA dice «vuoto», Grillo niente);
  Invio sceglie e si sente il nome scelto («principale»). Difetto aperto: l'elenco dei suggerimenti di Chromium
  (`datalist`) non arriva ai lettori; per sentirlo servirebbe una casella combinata fatta da Arnia. Il nome si può
  sempre scrivere, e i quaderni si leggono nella sezione Memoria.
- Grillo legge il campo vuoto «Quanti ricordi» come «casella numerica, 0» (il valore è vuoto: vale 5).
- **NVDA dopo una finestra chiusa** rilegge la pagina («fuori di tabella, fuori di regione, principale punto di
  riferimento, Comandi principali, gruppo, pulsante, Aggiungi modulo, Memoria, regione, …»), come nei Documenti, e dopo
  un'eliminazione confermata comincia con «Prova memoria — Arnia, documento, sconosciuto» (sull'ultima versione ogni
  volta; dopo Esc no). Il registro del fuoco dice che il
  fuoco va dalla finestra alla cella da cui si era partiti e poi alla vicina, senza mai passare dal corpo della pagina:
  è NVDA che rilegge quando l'editor smette di essere inert. Aperto, come per i Documenti.
- In un campo NVDA si tiene il primo Esc (vedi sopra); su un pulsante ne basta uno.

Dopo queste prove (correzioni della revisione finale) nella griglia dei ricordi destra e sinistra passano dal testo ai
pulsanti della riga, la sezione annuncia quando il testo di un ricordo arriva al limite di caratteri, e se i quaderni
non si rileggono dopo una cancellazione il fuoco va al titolo dei quaderni: provati con le prove automatiche e, i
primi due, con VoiceOver (sotto), non con NVDA e Grillo.

### VoiceOver

14 dicembre 2026 sera, sul Mac di prova (Intel, macOS 15.8) con VoiceOver, sul codice di 5213472 e poi con le due
correzioni qui sotto (acdb2a1). Come per i Documenti: Arnia avviata da Playwright nella sessione grafica, con un
archivio preparato prima dell'avvio come per NVDA e Grillo (lo stesso progetto, gli stessi sei ricordi); i tasti
arrivano alla pagina, non a VoiceOver; la voce si legge da AppleScript («content of last phrase») attraverso il ponte
nel Terminale. Solo per il Registro il cursore di VoiceOver è stato spostato da AppleScript («move right»). Le scene
sono quelle di NVDA e Grillo, più destra e sinistra nella griglia, il limite dei caratteri, la stessa ricerca rifatta e
le note della Memoria nel Registro dopo un'esecuzione (F5). Non provati: i suggerimenti dei quaderni nelle Proprietà.

#### Difetti trovati e corretti

| Che cosa si sentiva | Perché | Prova |
|---|---|---|
| Eliminato un ricordo, prima della voce vicina: «vuoto, Ricordi di clienti, tabella» (dal tasto Canc) o «pulsante, Ricordi di clienti, tabella» (dal pulsante Elimina) | La conferma si chiudeva subito e riportava il fuoco alla riga eliminata, che spariva un attimo dopo (registro del fuoco: 10 ms sulla riga). Ora la conferma resta aperta finché il principale risponde e si chiude nello stesso disegno che toglie la riga, senza riportare il fuoco a chi l'ha aperta (`returnFocus` di `Dialog`) | `tests/memory-zone.test.tsx` |
| Il secondo «Ricordo eliminato.» di fila non si sentiva, e neanche la stessa ricerca rifatta («4 ricordi trovati per «zzzz».» con Invio di nuovo) | Il testo della regione non cambiava (un elemento nuovo con la stessa frase non basta). Svuotare la regione per 30 ms prima di riscriverla, come fa l'annunciatore dell'app, non bastava: VoiceOver taceva ancora. Ora la frase uguale alla precedente ha in fondo uno spazio indivisibile, una volta sì e una no | `tests/memory-zone.test.tsx` |

Riprovati con VoiceOver dopo le correzioni: le eliminazioni (dal tasto Canc, dal pulsante, l'ultima riga) e la stessa
ricerca rifatta. Ora si sente la voce vicina e poi «Ricordo eliminato.» ogni volta, e la ricerca rifatta si ridice.

#### Come si comporta (sull'ultima versione)

- **F6** porta sul quaderno scelto: «clienti, 4 ricordi, 2 di prova, selezionato (1 di 3), Memoria, regione».
- **I quaderni** con le frecce: «idee, usato dai moduli, ancora vuoto, selezionato (2 di 3)», «principale, 2 ricordi,
  selezionato (3 di 3)»; sull'ultimo la freccia giù tace, e dopo un attimo VoiceOver aggiunge il suo «selezionabile
  (null), posizione attuale, all'interno di: riquadro elenco.» (il «(null)» è di VoiceOver). Inizio torna a «clienti».
  Sul quaderno vuoto Tab passa da «Nuovo ricordo, pulsante, Comandi del quaderno idee, gruppo», «Rinomina», «Cerca nel
  quaderno idee …» e «Cerca» alle Proprietà.
- **I ricordi**: Invio sul quaderno porta alla griglia: «14 dic 2026, 17:15, esecuzione dall'editor, prova: Richiesta:
  qual è l'indirizzo del condominio? (1 di 2) Ricordi di clienti, tabella 2 colonne, 4 righe». Con le frecce solo il
  testo e «(1 di 2)», che è la colonna: **VoiceOver non dice mai a che riga si è** (NVDA dice «riga N», Grillo niente).
  Aperto. Sull'ultima riga la freccia giù tace.
- **Destra e sinistra**: destra dalla cella del testo «Leggi e modifica il ricordo del …, pulsante», ancora destra
  «Elimina il ricordo del …, pulsante», in fondo tace; sinistra torna indietro allo stesso modo, sul testo tace. Su e
  giù da un pulsante passano alla cella del testo della riga vicina.
- **«Leggi e modifica»** (Invio sulla cella o il pulsante): «Ricordo del 13 dic 2026, 19:24, finestra di dialogo con 2
  elementi, Testo del ricordo, Origine: esecuzione dall'editor, prova. Ultima modifica: …. Al massimo 8000 caratteri:
  oltre, il testo si taglia. Invio va a capo, Ctrl più Invio salva., campo di testo modificabile» e il testo. Scrivendo
  si sentono le lettere e le parole, mai il conteggio. Ctrl+Invio: la cella («…, Ricordi di clienti, tabella 2
  colonne, 4 righe») e poi «Ricordo salvato.». Esc con il testo cambiato chiude senza chiedere (il testo si perde).
- **Il limite dei caratteri**: incollati 7995 caratteri e poi una lettera per volta, alla quinta (8000) si sente una
  volta «Raggiunto il limite di 8000 caratteri: il testo oltre si taglia.», tra la lettera e la parola; oltre, solo le
  lettere.
- **Elimina**: «Eliminare questo ricordo? finestra di dialogo con 4 elementi, Annulla, pulsante». Esc torna alla cella
  o al pulsante da cui si era partiti, ridetti con la tabella. Confermato: la voce vicina («…, Ricordi di clienti,
  tabella 2 colonne, 3 righe») e poi «Ricordo eliminato.».
- **La ricerca**: «1 ricordo trovato per «caldaia».» e poi VoiceOver ridice il campo («caldaia»); «Mostra tutti i
  ricordi» riporta nel campo («caldaia, Cursore alla fine del testo, Cerca nel quaderno clienti, …»). Tab sui
  risultati: «…, Risultati per «caldaia», tabella 2 colonne, 1 riga». Tre volte su quindici ricerche l'annuncio non si
  è sentito: arrivava insieme al suggerimento di VoiceOver sul campo («campo di testo, posizione attuale. Per
  inserire del testo in questo campo, scrivi. …»), detto un secondo dopo l'ultima lettera, e VoiceOver diceva solo
  quello. Non sempre (la stessa ricerca, altre volte, si sente prima o dopo il suggerimento): aperto.
- **«Cancella i ricordi delle prove»**: «Cancellare i ricordi delle prove di clienti? finestra di dialogo con 4
  elementi, Annulla, pulsante». Confermato: «clienti, 2 ricordi, selezionato (1 di 3), Memoria, regione» e «2 ricordi di
  prova cancellati da clienti.». In uno dei due giri, prima, un attimo di «pulsante, Comandi del quaderno clienti,
  gruppo» (come il pulsante di partenza con Grillo).
- **«Rinomina»**: il campo con il nome selezionato («clienti selezionato»; titolo e testo della finestra non si
  sentono: VoiceOver comincia subito dal campo). Dopo Invio: «clienti abituali, 4 ricordi, 2 di prova, selezionato (1
  di 3)» e «Quaderno clienti rinominato clienti abituali. Aggiornato 1 modulo: salva il progetto.». Niente «Rinomina,
  pulsante» in mezzo.
- **Cmd+Z dopo «Rinomina»**: «Quaderni: 4» (il titolo dell'elenco cambia), «Annullato: nuovo nome del quaderno clienti
  nei moduli.» e «I moduli usano di nuovo il quaderno clienti; i ricordi restano in clienti abituali. Per riportarli,
  rinomina clienti abituali in clienti.», una volta ciascuna. Cmd+Maiusc+Z: «Quaderni: 3», «Ripetuto: nuovo nome del
  quaderno clienti nei moduli.».
- **Il Registro dopo un'esecuzione** (F5, «caldaia»): «Esecuzione avviata.», poi «Esecuzione terminata. Risposta:
  <memory notebook="clienti"> [11 dicembre 2026, automazione «Posta del mattino»] Il signor Rossi … </memory>»: nel
  progetto di prova i Ricordi vanno dritti alla Risposta, e l'involucro per il modello si legge com'è. Il fuoco resta
  sul quaderno, che si rilegge in silenzio (5 ricordi, 3 di prova: il salvataggio automatico). F6 fino al Registro:
  «Registro, regione» e la risposta. Con il cursore di VoiceOver: «livello intestazione 3, Passi dell'ultima
  esecuzione», «elenco 4 elementi», «Domanda. 1 di 4», «Ha prodotto: caldaia», «Ricordi. 2 di 4», «Ha ricevuto:
  caldaia Ha prodotto: <memory …> … 1 ricordo dal quaderno clienti.», «Salva nella memoria. 3 di 4», «Ha ricevuto:
  caldaia Salvato nel quaderno idee.», «Risposta. 4 di 4». La nota della Memoria si sente in fondo al passo.
- Fermo per qualche secondo su un pulsante o un campo, VoiceOver aggiunge il suo suggerimento («Per fare clic su questo
  pulsante, premi Controllo-Opzione-Spazio.»), come nei Documenti.

Nota sul banco: in un giro la finestra davanti era un'altra (non di Arnia) e VoiceOver leggeva quella; la scena è
stata rifatta. L'annunciatore dell'app (`App.tsx`) usa ancora lo svuotamento di 30 ms per una frase uguale alla
precedente, che con la Memoria VoiceOver non sentiva: non provato con VoiceOver fuori dalla Memoria.

## Rifare le prove

Il banco di prova sta fuori dal progetto (è legato a elitedesk, a NVDA installato e alla copia di Grillo):
un'attività pianificata nella sessione grafica avvia il lettore e Arnia, preme i tasti e scrive un passo per riga.
Grillo e NVDA si provano uno alla volta, mai insieme. Per la Memoria l'archivio con i ricordi si prepara prima
dell'avvio con le migrazioni vere del ramo (`src/engine/migrations.ts`) e qualche riga scritta direttamente.
