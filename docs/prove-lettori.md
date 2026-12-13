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

Non provato. Sul Mac di prova (Intel, macOS 15.8) l'utente ha acceso «Consenti a VoiceOver di essere controllato con
AppleScript» e ha avviato VoiceOver una volta. Al secondo tentativo (13 dicembre sera) VoiceOver partiva, ma ogni
domanda da AppleScript («content of last phrase») restava senza risposta fino allo scadere del tempo (errore -1712,
anche con 280 secondi di attesa), per più di dieci minuti: la richiesta di consenso «Automazione» per osascript non è
stata accettata, o non è comparsa per un programma avviato da ssh nella sessione grafica. Ogni volta che VoiceOver
parte compare anche la sua schermata di benvenuto, che aspetta una scelta. Senza un modo di sentire che cosa dice,
la prova si è fermata prima di avviare Arnia.

## Rifare le prove

Il banco di prova sta fuori dal progetto (è legato a elitedesk, a NVDA installato e alla copia di Grillo):
un'attività pianificata nella sessione grafica avvia il lettore e Arnia, preme i tasti e scrive un passo per riga.
Grillo e NVDA si provano uno alla volta, mai insieme.
