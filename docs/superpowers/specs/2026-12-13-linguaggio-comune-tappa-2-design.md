# Linguaggio comune, seconda tappa: le altre parti del programma

Data: 13 dicembre 2026. Segue [il design della prima tappa](2026-12-12-linguaggio-comune-design.md) (famiglie, scheda del modulo, parole, peso delle zone, miele), già in `main`. Analisi di partenza in [docs/redesign-analisi.md](../../redesign-analisi.md), sezioni 2.9–2.12.

## Perché

La prima tappa ha dato all'editor un linguaggio che si ripete: famiglie con colore e icona, la scheda "riceve → fa → consegna", i segni di sicurezza, "consegna a" e "strada". Il resto del programma non lo parla ancora. Le finestre sembrano tutte uguali, anche quelle in cui il progetto chiede qualcosa a te o in cui decidi se fidarti di un progetto. Le Impostazioni sono una colonna piatta. La pagina Progetti è una tabella generica. La configurazione guidata non mostra come funziona Arnia. Il pannello Automazioni ha di nuovo le istruzioni da tastiera scritte sullo schermo e simboli diversi per ogni innesco.

L'obiettivo è lo stesso della prima tappa: chi vede lo schermo riconosce gli stessi segni ovunque e impara il programma una volta sola; chi usa lo screen reader sente le stesse parole, senza annunci in più.

## Obiettivi

- Le finestre aperte da un modulo (Domanda, Approvazione) dicono da quale modulo arrivano, con la sua icona, e hanno un solo pulsante principale.
- "Che cosa può fare" usa i segni di sicurezza della scheda, calcolati sul progetto intero.
- Gli inneschi delle automazioni hanno icone nello stile delle famiglie, blu come la famiglia Parte.
- Impostazioni divise in gruppi; Progetti mostra di che cosa è fatto ogni progetto; la configurazione guidata presenta le famiglie.
- Il pannello Automazioni segue le regole dell'editor: niente istruzioni da tastiera a vista, un solo elemento che pesa per riga.

## Non obiettivi

- Nessun cambiamento a che cosa fa un'automazione, a come si salva un progetto o ai permessi. Si cambia come le cose si mostrano e si dicono.
- La guida (`docs/guida.md`, ramo `claude/guida`) resta ferma: l'utente l'ha messa da parte per ora.
- Le altre finestre (Tutti i comandi, Nuovo progetto, Server MCP, Servizi AI, Casi di prova) non cambiano, salvo la regola del peso dei pulsanti dove già c'è un pulsante principale.

## Anti-obiettivi (sarebbe un fallimento anche se funzionasse)

- Un segno di sicurezza che rassicura a torto, in "Che cosa può fare" o altrove.
- Lo screen reader che sente due volte il nome del modulo, o che non sente più qualcosa che sentiva prima.
- Il colore di una famiglia fuori dalle icone (regola della prima tappa). Unica eccezione decisa: nessuna.
- Il miele su qualcosa che non è azione, lavoro fatto o dove sei.

## Le scelte fatte nella conversazione

| Domanda | Scelta dell'utente |
| --- | --- |
| Come procedere | Prima i pezzi comuni, poi le parti |
| Intestazione delle finestre aperte da un modulo | A: l'icona del modulo in testa, colore solo sull'icona |
| "Che cosa può fare" | A: per argomento, con i segni in cima |
| Colore delle icone degli inneschi | A: blu della famiglia Parte |
| Impostazioni | B: i gruppi in un elenco a sinistra |
| Pagina Progetti e passo nuovo della configurazione guidata | Proposte mostrate senza obiezioni (vedi 5 e 6) |

## Approcci considerati

- **Prima i pezzi comuni, poi le parti (scelto).** Si decidono una volta l'intestazione delle finestre, la regola dei pulsanti, i segni del progetto e le icone degli inneschi, poi si applicano a tutte le parti.
- **Parte per parte.** Si partiva dalle finestre di sicurezza. Scartato: i pezzi comuni si sarebbero inventati strada facendo, con il rischio di farli in tre modi diversi, lo stesso motivo per cui la prima tappa è partita dal linguaggio.

---

## 1. Le finestre aperte da un modulo

Valgono per la finestra **Domanda** (un modulo Domanda chiede un testo durante l'esecuzione), **Approvazione** (un'Approvazione umana aspetta la tua risposta) e la finestra di **Passo per passo** (che parla sempre di un modulo). Valgono nell'editor e nella coda "Da approvare" del pannello Automazioni, che apre le stesse finestre. *Decisione mia: nel pannello oggi la voce in attesa porta solo l'id del modulo; il processo principale deve aggiungere anche nome e tipo del modulo, così l'intestazione è la stessa.*

**Moduli dentro un progetto incluso:** l'intestazione è del modulo che chiede davvero (l'Approvazione umana interna, `via`), e sotto aggiunge "in {nome del Sotto-agente}". *Decisione mia: chi risponde deve sapere quale domanda sta approvando.*

**L'intestazione** (scelta A):
- in alto, piccola: l'icona della famiglia del modulo (`FamilyIcon`), il nome del modulo e sotto "tipo · famiglia" (per esempio "Controllo" e sotto "Approvazione umana · Decide la strada"). Se il nome è uguale al tipo, sotto c'è solo la famiglia, come nella scheda;
- sotto, grande, il titolo della finestra è la domanda vera: per Domanda la frase del campo "Domanda da mostrare", per Approvazione il campo "messaggio" ("Va bene questo testo?"). Se il campo è vuoto, il titolo di oggi;
- il colore della famiglia sta solo sull'icona.

**Per lo screen reader:** il nome della finestra (`aria-labelledby`) è la domanda; la descrizione della finestra (`aria-describedby`, da aggiungere al componente `Dialog`, che oggi ha solo `aria-labelledby`) è solo "Da Controllo, Approvazione umana.". L'intestazione a vista è `aria-hidden`, così il modulo si sente una volta sola. Il fuoco va dove va oggi (il campo da compilare o da controllare).

- **Approvazione:** il paragrafo del messaggio di oggi sparisce, perché il messaggio è diventato il titolo; il campo resta "Testo da controllare. Puoi correggerlo." e non ha più il messaggio come descrizione. Con il messaggio vuoto il titolo è il testo di oggi (`review.default`).
- **Domanda:** la domanda è il titolo; il campo si chiama "La tua risposta", così la domanda non si sente due volte.
- **Passo per passo:** l'intestazione è del modulo del passo; il titolo resta quello di oggi.

**Il peso dei pulsanti** (regola per tutte le finestre):
- un solo pulsante in miele, la risposta normale (Approva, Conferma, "Ho capito"): è quello che parte con Ctrl+Invio o Invio, come oggi;
- le alternative (Rifiuta, Annulla) sono pulsanti piatti, accanto, a destra;
- ciò che interrompe tutto (Ferma l'esecuzione) sta a sinistra, staccato dagli altri, con testo e bordo rosso (`.is-danger`);
- l'ordine nel DOM resta quello di oggi se lo cambia l'ordine di Tab: si sposta solo con il CSS. *Decisione mia: l'ordine di Tab non cambia, chi lo conosce non lo deve reimparare.*

**Da correggere:** nella finestra Approvazione l'etichetta "Testo da controllare. Puoi correggerlo." finisce mezza coperta dal bordo del campo; deve stare tutta sopra il campo, anche al 200%.

## 2. "Che cosa può fare"

È la finestra di `dialogs/PowersDialog.tsx`, che si apre con un progetto arrivato da un altro computer (e dal comando omonimo). Si calcola da `src/shared/powers.ts`.

**In cima, i segni del progetto** (sotto la frase "Questo progetto non è stato creato su questo computer…"): le stesse pastiglie della scheda (`IconSign` e i testi `sign.*`), certe e non al condizionale, calcolate sul progetto intero, compresi i progetti inclusi. *Decisioni mie, con la regola della prima tappa: nel dubbio il segno è quello più prudente.*
- "Usa internet o il computer" se almeno un modulo, anche in un progetto incluso, ha quel segno con `signsOf`: un modello o agente senza servizio scelto, con un servizio non sul computer o non configurato qui, con una riserva in rete, con pagine web o server MCP, e ogni Salva bozza email (`dataMayLeaveDevice`);
- "Resta sul computer" solo se nessuno di questi;
- "Chiede il permesso" solo se il progetto fa qualcosa che agisce (scrive, sposta, prepara bozze, usa strumenti MCP che agiscono) **e ogni** di queste azioni chiede prima. Se anche una sola agisce senza chiedere (un Agente con "Scrivi senza chiedere", uno strumento MCP impostato su "sempre"), il segno non c'è, e la sezione lo dice: "Scrive file senza chiedere".
- **nuovo segno "Si ferma per farti approvare"** se c'è almeno un'Approvazione umana. Vale anche nella scheda del modulo Approvazione umana (nella Libreria e nelle Proprietà) e si aggiunge al tipo `Sign`. Icona: un lucchetto aperto o una mano; la sceglie il costruttore nello stile di `IconSign`.

I segni del progetto **non si calcolano da una tabella a parte**: o dall'unione di `signsOf` sui moduli, o da `powers`, ma la scheda, i segni del progetto e le sezioni devono dire la stessa cosa sullo stesso progetto. Una prova lo controlla su progetti con moduli misti. Oggi `PowersDialog` tratta un modello senza servizio come "non manda dati fuori" e `signsOf` come rete: vale `signsOf`, la riga della sezione lo dice ("Scrive la bozza: nessun servizio scelto, non si sa ancora dove andranno i dati").

**Sotto, per argomento** (scelta A):
- solo le sezioni che hanno qualcosa da dire, una per argomento, con un titolo che è una frase: "Usa modelli AI" (tutti i modelli, anche quelli sul computer, e quelli senza servizio), "Legge file", "Scrive o sposta file", "Prepara bozze di email", "Legge pagine web", "Usa server MCP" (anche quelli che mancano su questo computer), "Si ferma e chiede a te";
- ogni riga compare **una volta sola**, nella sezione del suo argomento; dove una riga manda dati fuori lo dice nel testo ("usa un servizio in rete", "manda la bozza alla casella di posta"). Non c'è una sezione "Manda dati fuori": lo dice già il segno in cima. *Decisione mia: niente da sentire due volte, e nessuna riga di oggi va persa.*
- ogni riga cita un modulo con la sua icona di famiglia, il nome, "· tipo", e sotto che cosa fa;
- ciò che il progetto **non** fa sta in una riga sola ("Non legge né scrive file, non legge pagine web, non usa server MCP."), invece delle sezioni vuote di oggi;
- **Limiti** resta in fondo, sempre.

**Per lo screen reader:** il titolo della finestra resta "Che cosa può fare {progetto}". Subito dopo si sente la riga dei segni come frase ("Usa internet o il computer. Si ferma per farti approvare."), al posto della riga "In breve" di oggi, che sparisce. Le sezioni hanno titoli veri (`h3`), così si salta da una all'altra. Le icone sono `aria-hidden`.

**Pulsante:** uno solo, in miele, "Ho capito" al posto di "Chiudi".

## 3. Le icone degli inneschi

Quattro icone nuove nello stile di `FAMILY_PATHS` (tratto 1.75, 20×20, angoli tondi), in `experience/Icons.tsx` accanto alle famiglie:

| Innesco (`kind`) | Testo di oggi | Icona |
| --- | --- | --- |
| `schedule` | A orario | un orologio |
| `file` | Su file o cartella | una cartella |
| `email` | Nuova email | una busta |
| `webhook` | Webhook locale | due anelli di catena |

**Colore** (scelta A): blu della famiglia Parte (`--fam-starts`, fondo `--fam-starts-soft`), perché un innesco fa partire il progetto come il modulo Domanda. Con i colori forzati, come le icone delle famiglie: `CanvasText` su `Canvas` con un bordo.

**Dove compaiono:** nella colonna Innesco della tabella Automazioni (al posto dei simboli di oggi), nella scelta "Che cosa la fa partire" della finestra della nuova automazione, e nella Cronologia accanto all'innesco di ogni esecuzione. Sono sempre `aria-hidden`: il testo dell'innesco c'è già.

## 4. Impostazioni

Oggi: nove scelte in una colonna (`dialogs/SettingsDialog.tsx`), più la sezione Automazioni e gli account di posta, tutto con lo stesso peso, con la fine tagliata. Diventano gruppi (scelta B, elenco a sinistra):

| Gruppo | Scelte |
| --- | --- |
| Generale | Lingua, Modalità |
| Aspetto | Esperienza, Tema, Dimensione del testo, Mostra il diagramma |
| Lettura e annunci | Dettaglio degli annunci, Leggi la risposta mentre arriva |
| Progetti e servizi | Cartella dei progetti (con Cambia cartella…), un pulsante "Servizi AI…" che apre la finestra dei servizi che oggi sta solo nel menu |
| Automazioni | Tutto ciò che oggi sta nella sezione Automazioni delle Impostazioni (`AutomationSettings`: avvio all'accesso, resta attiva, esecuzioni, cronologia, porta del webhook, notifiche, pulizia) e gli account di posta (`MailAccounts`) |

*Decisioni mie, dopo la rilettura del codice:*
- *le Impostazioni hanno anche la sezione Automazioni e gli account di posta: diventano un quinto gruppo, "Automazioni", presente solo dove c'è oggi (quando i servizi delle automazioni esistono);*
- *le Impostazioni si aprono da tre posti (editor, pagina Progetti, pannello Automazioni). La cartella dei progetti c'è dove c'è oggi; "Servizi AI…" c'è solo nella finestra dell'editor, l'unica che sa aprire i servizi. Un gruppo che resterebbe vuoto non compare;*
- *"Servizi AI…" chiude le Impostazioni e apre i servizi, come il comando del menu; chiusi i servizi il fuoco torna dove era prima di aprire le Impostazioni.*

**A vista:** a sinistra l'elenco dei gruppi, a destra solo le scelte del gruppo aperto, con il suo titolo. Il gruppo scelto ha il filetto di miele come la riga scelta di un elenco. La finestra è larga abbastanza da non tagliare niente; se l'altezza non basta, scorre solo la parte destra. Al 200% o sotto i 40rem di larghezza l'elenco va sopra le scelte, in orizzontale.

**Per lo screen reader e la tastiera:** l'elenco è un `tablist` verticale (`aria-orientation="vertical"`), ogni gruppo un `tab`, le scelte un `tabpanel` con il nome del gruppo. Frecce su e giù cambiano gruppo; Tab entra nelle scelte. All'apertura il fuoco va sul gruppo "Generale" (non più sulla Lingua). La frase "Ogni scelta vale subito e viene ricordata." resta, sotto il titolo. *Decisione mia: la finestra si riapre sull'ultimo gruppo usato nella stessa sessione, non tra un avvio e l'altro.*

**Pulsante:** "Fatto" in miele al posto di "Chiudi", in basso a destra.

## 5. Pagina Progetti

Nella tabella di `pages/ProjectsPage.tsx`:
- sotto il nome di ogni progetto, in piccolo (`--text-3`), la sua descrizione, se c'è. Sta fuori dal pulsante del nome; per lo screen reader è la descrizione del pulsante (`aria-describedby`), così non si ripete in ogni cella della riga;
- una colonna nuova **"Fatto di"** tra Nome e Ultima modifica: le icone delle famiglie dei moduli del progetto (solo quelli del progetto, non dei progetti inclusi: un Sotto-agente conta come Componi e riusa), una per famiglia, nell'ordine in cui scorre un progetto (Parte, Pensa, Decide la strada, Agisce, Risponde, Componi e riusa). Lo screen reader la legge come testo: "parte, pensa, decide la strada, risponde" (le icone sono `aria-hidden`, accanto c'è un testo nascosto);
- la colonna Moduli resta;
- la riga scelta ha il filetto di miele, come negli elenchi dell'editor.

Per saperlo, l'elenco dei progetti (`ProjectEntry` in `src/shared/project-files.ts`, riempito da `src/main/project-store.ts`) deve portare anche la descrizione e i tipi dei moduli: oggi porta solo il loro numero. Il processo principale legge già il file.

## 6. Configurazione guidata: "Come è fatto un progetto"

In `pages/WelcomePage.tsx`, prima dell'ultimo passo ("Il primo progetto"), un passo nuovo, saltabile come gli altri. I passi diventano sei ("Passo 5 di 6").

- Titolo: "Come è fatto un progetto".
- Una frase: "Un progetto è una fila di moduli. Ognuno riceve qualcosa, lo lavora e lo consegna al successivo."
- Il percorso più semplice, con le icone: Domanda → Modello → Risposta.
- Le sei famiglie in una griglia di due colonne (una sola al 200%), ognuna con icona, nome e una riga che dice che cosa contiene. Testi proposti: Parte, "da dove comincia: una domanda, un orario, un file"; Pensa, "i modelli AI e ciò che sanno"; Decide la strada, "sceglie dove va il testo, o chiede a te"; Agisce, "scrive file, sposta, prepara email: prima chiede"; Risponde, "mostra il risultato"; Componi e riusa, "unisce testi, riusa altri progetti".
- Per lo screen reader: un elenco vero (`ul`), ogni voce "Parte: da dove comincia…".
- Niente da scegliere: i pulsanti sono Indietro, Salta questo passo e Avanti, come negli altri passi.

Chi riapre la configurazione dal menu Aiuto la attraversa tutta, come oggi. *Decisione mia: nessun comando separato per rivedere solo questo passo, per non aggiungere voci di menu; si può aggiungere dopo se serve.*

## 7. Pannello Automazioni

Oltre alle icone degli inneschi (sezione 3):
- **le istruzioni da tastiera escono dallo schermo:** la riga accanto al titolo ("Frecce per cambiare sezione. F6 passa…") e quella in fondo ("Ferma tutto: Cmd+Maiusc+Punto…") diventano testo per lo screen reader (sopra il contenuto, come `zones-hint` nell'editor). Oggi il pannello non ha un Aiuto: *decisione mia, il pannello riceve il comando Scorciatoie (lo stesso tasto dell'editor), che apre l'elenco dei suoi tasti, così chi vede lo schermo e usa la tastiera non le perde;*
- **le azioni di riga restano in fila**, come scelto nel restyle, ma piatte (`background: transparent`); pesa solo l'interruttore Attiva. "Ferma tutto" resta l'unico pulsante con il bordo rosso;
- **lo stato** è un pallino con la parola accanto: verde Attiva, grigio Spenta e In pausa, rosso con il testo in rosso per un errore. Prende il posto degli esagoni **in tutto il pannello** (tabella, Cronologia, dettagli di un'esecuzione), perché sono le stesse regole `[data-state]`: in esecuzione e in coda in miele, fermata e rifiutata in grigio. La parola c'è sempre, il colore non è mai da solo. *Decisione mia: un segno solo per lo stato in tutto il pannello.*
- **il progetto** va sotto il nome dell'automazione, in piccolo, invece che in una colonna sua. Lo screen reader, nella cella del nome, sente "Riepilogo mattino, progetto Riepilogo giornaliero".

## 8. Documenti e prove

- `DESIGN.md`: finestre aperte da un modulo, peso dei pulsanti, segno "Si ferma per farti approvare", icone degli inneschi, Impostazioni a gruppi.
- `docs/prove-manuali.md`: una sezione con NVDA e VoiceOver per Approvazione, "Che cosa può fare", Impostazioni (tablist verticale) e il passo nuovo della configurazione guidata.
- Schermate in chiaro, scuro, colori forzati e al 200% di ogni parte cambiata, come nella prima tappa.

## 9. Cosa resta al costruttore

- Il disegno esatto delle quattro icone degli inneschi e di quella del segno nuovo, nello stile delle famiglie.
- Le parole precise dei titoli delle sezioni di "Che cosa può fare" in inglese.
- Come passare i tipi dei moduli all'elenco dei progetti (campo nuovo nel dato che il processo principale già manda).
- Le misure della finestra Impostazioni, purché niente si tagli e al 200% non ci sia scorrimento orizzontale.
