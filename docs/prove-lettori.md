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

## Rifare le prove

Il banco di prova sta fuori dal progetto (è legato a elitedesk, a NVDA installato e alla copia di Grillo):
un'attività pianificata nella sessione grafica avvia il lettore e Arnia, preme i tasti e scrive un passo per riga.
Grillo e NVDA si provano uno alla volta, mai insieme.
