---
name: Arnia
description: Un programma da scrivania della famiglia di Tassello. Riquadri chiari su una fuga calda, il miele come unico accento. Pensato prima per lo screen reader, con un'interfaccia visiva alla pari.
colors:
  grout: "#ece6da"
  surface: "#ffffff"
  surface-2: "#f3f2ef"
  hover: "#ecebe7"
  pressed: "#e1dfd9"
  line: "#e3e1dc"
  line-strong: "#7c8493"
  text: "#161b26"
  text-2: "#3e4757"
  text-3: "#596374"
  accent: "#d98e04"
  on-accent: "#161b26"
  accent-text: "#855000"
  accent-soft: "#f8e4b4"
  focus: "#855000"
  danger: "#b10e1c"
  danger-soft: "#fdecec"
  ok: "#2d6638"
  ok-soft: "#e1efdf"
  scrim: "rgb(16 22 34 / 16%)"
typography:
  base:
    fontFamily: "'Segoe UI Variable Text', 'Segoe UI', system-ui, -apple-system, 'Helvetica Neue', Arial, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.45
    fontFeature: "tnum"
  headline:
    fontSize: "0.9375rem"
    fontWeight: 700
  zone-title:
    fontSize: "0.8125rem"
    fontWeight: 700
  label:
    fontSize: "0.75rem"
    fontWeight: 600
  help:
    fontSize: "0.75rem"
    fontWeight: 400
  mono:
    fontFamily: "'Cascadia Mono', Consolas, ui-monospace, 'SF Mono', Menlo, monospace"
    fontSize: "0.6875rem"
  cell-name:
    fontSize: "17px"
    fontWeight: 700
  cell-type:
    fontSize: "14px"
    fontWeight: 400
rounded:
  r-xs: "4px"
  r-sm: "6px"
  r: "10px"
  r-lg: "12px"
spacing:
  gap: "0.5rem"
  control-height: "1.875rem"
components:
  tile:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.r-lg}"
  button:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.text}"
    typography: "{typography.base}"
    rounded: "{rounded.r-sm}"
    padding: "0.25rem 0.625rem"
    height: "{spacing.control-height}"
  button-hover:
    backgroundColor: "{colors.hover}"
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
  button-danger:
    textColor: "{colors.danger}"
    borderColor: "{colors.danger}"
  input:
    backgroundColor: "{colors.surface}"
    borderColor: "{colors.line-strong}"
    rounded: "{rounded.r-sm}"
    height: "{spacing.control-height}"
  list-row-selected:
    backgroundColor: "{colors.accent-soft}"
    borderColor: "{colors.accent-text}"
  dialog:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.r-lg}"
    width: "40rem"
---

# Design System: Arnia

## Overview

**Riferimento: Tassello.** Arnia appartiene alla stessa famiglia visiva di Tassello (`svitatlco.github.io/tassello`). La finestra è fatta di riquadri bianchi arrotondati che galleggiano su una fuga calda di 8px. Il carattere è quello di sistema e compatto, i pulsanti sono piatti e c'è un solo colore d'accento. Chi vede si trova davanti un programma da scrivania composto come se lo aspetta: barra in alto, tre colonne di riquadri, barra di stato in fondo.

La struttura resta la verità. Disegni e movimento spiegano e non sostituiscono: tutto ciò che si vede esiste anche come testo, nella Struttura, nel Registro o in una didascalia. Lo stesso documento ha due esperienze, scelte su `<html>`: `data-ui="visual"` (telaino in prospettiva, movimento) e `data-ui="essential"` (diagramma piatto, nessun movimento). La disposizione è la stessa e si passa dall'una all'altra senza riavviare.

Tutto è locale (CSP stretta) e non si carica nessun font: si usa quello di sistema, così anche l'avvio è più leggero.

**Caratteristiche:**
- Riquadri (`--surface`, `--r-lg`) sulla fuga (`--grout`), separati da `--gap`.
- Miele solo per ciò che lavora, è scelto o va premuto.
- Il tipo di modulo lo dicono il nome e l'etichetta, mai un colore.
- Pulsanti piatti; l'unico pieno è l'azione principale.
- Contrasto forzato di Windows e zoom al 200% trattati come casi primari.

## Colors

Base neutra fredda su una fuga calda appena tinta di miele, come Tassello tinge la fuga del suo accento.

### Accento
- **Miele** (`--accent`): azione principale (Esegui/Ferma, pulsanti `.primary`/`.is-primary`), cella che lavora, bordo della zona corrente, marchio. Testo sopra: `--on-accent`.
- **Miele scuro** (`--accent-text`, `--focus`): anello di fuoco, bordo della selezione, collegamenti percorsi, `accent-color` di caselle e pulsanti di scelta. Passa AA su `--surface`.
- **Miele tenue** (`--accent-soft`): sfondo del Risultato, delle celle che hanno lavorato e della riga della tabella a fuoco. La riga scelta di un elenco non ha il fondo di miele: ha un filetto a sinistra.

### Famiglie dei moduli
Ogni modulo appartiene a una famiglia (`src/shared/families.ts`), e ogni famiglia ha un colore smorzato e un'icona (`FamilyIcon` in `experience/Icons.tsx`). Le famiglie, nell'ordine in cui scorre un progetto: **Parte** (`--fam-starts`, blu), **Pensa** (`--fam-thinks`, viola), **Decide la strada** (`--fam-paths`, arancio), **Agisce** (`--fam-acts`, verde), **Risponde** (`--fam-answers`, ocra), **Componi e riusa** (`--fam-compose`, grigio). Ognuna ha anche la variante tenue `--fam-<id>-soft` per il fondo dell'icona, di giorno e di sera. Il colore sta solo sulle icone dei moduli: mai su testi, bordi di zona o pulsanti. Ogni colore regge 3:1 sul suo fondo (`tests/family-colors.test.ts`); con i colori forzati le icone diventano `CanvasText` su `Canvas` con un bordo.

### Neutri
- **Fuga** (`--grout`): lo sfondo della finestra, tra i riquadri.
- **Superfici** (`--surface`, `--surface-2`, `--hover`, `--pressed`): riquadri, pulsanti a riposo, hover, pressione.
- **Testo** (`--text`, `--text-2`, `--text-3`): principale, secondario (etichette), terziario (aiuti, intestazioni di tabella).
- **Linee** (`--line`, `--line-strong`): divisori e bordi tenui; bordi dei campi e celle del telaino.

### Stati
- **Pericolo** (`--danger`, `--danger-soft`): errori, Problemi, "Ferma tutto", celle con un problema o fallite.
- **Riuscito** (`--ok`, `--ok-soft`): timbro dei passi riusciti, interruttore acceso.

### Sera
Con `prefers-color-scheme: dark` o `data-theme="dark"`: `--grout` #15120d, `--surface` #1e2026, `--surface-2` #272a31, `--hover` #2f333c, `--line` #363a44, `--line-strong` #6b7280, `--text` #eef1f6, `--text-2` #c9d0db, `--text-3` #a3acbb, `--accent` #f2a81d, `--accent-text` e `--focus` #f7c457, `--accent-soft` #3d2c0c, `--danger` #ff8a8a, `--ok` #7fd18b. Con `data-theme="light"` si forza il giorno.

### Contrasto (WCAG 1.4.3)
Ogni testo regge 4.5:1 in tutti e due i temi e in tutte e due le esperienze. Lo controllano axe in `e2e/finestra-principale.spec.ts`, `e2e/accessibilita.spec.ts` ed `e2e/pannello-automazioni.spec.ts`. Il testo SVG del telaino sta su `--surface` o su `--accent` con `--on-accent`.

### Regole
**La regola del miele.** Il miele vuol dire azione e lavoro: il pulsante Esegui, ciò che ha lavorato (le celle che hanno finito, il Risultato) e il contorno di dove sei. La riga scelta ha solo un filetto. I colori delle famiglie stanno solo sulle icone, il rosso solo sui problemi. Un elemento ambrato che non è nessuna di queste cose è un errore.

**La regola della scheda.** Un modulo si presenta sempre con la stessa scheda (`zones/ModuleCard.tsx`): icona e famiglia, poi *Riceve*, *Fa*, *Consegna*, poi i segni (*Chiede il permesso*, *Usa internet o il computer*, *Resta sul computer*). I segni si calcolano dai dati veri del modulo (`signsOf` in `src/shared/module-card.ts`), mai da una tabella scritta a mano: nella libreria valgono per il tipo e sono al condizionale, nelle Proprietà valgono per il modulo così com'è configurato.

**Le parole.** Un collegamento si dice "consegna a". Un'uscita di un modulo che sceglie la strada (Condizione, Smista, Approvazione, "Non riesce") si dice *strada*. La fine è "qui finisce"; un modulo già elencato sopra è "consegna anche a … , già sopra". I moduli di inizio e fine si chiamano Domanda e Risposta; i nomi già dati nei progetti non si toccano.

**La regola del segno.** Uno stato non è mai solo colore. La cella scelta ha un contorno spesso; quella che lavora è piena e ha un bordo scuro; quella con un problema ha il bordo tratteggiato e un "!"; un campo sbagliato ha il bordo tratteggiato e il messaggio con il "!".

## Typography

**Testo:** il carattere di sistema (`--font-ui`: Segoe UI Variable su Windows, San Francisco sul Mac). **Mono:** `--font-mono` (Cascadia Mono, Consolas, SF Mono, Menlo).

La radice del documento resta al 100%, perché la dimensione del testo delle Impostazioni la porta al 125% o al 150%. La base di 13px sta su `body` (`0.8125rem`) e tutte le misure sono in `rem`/`em`, quindi ingrandendo cresce tutto insieme.

- **Headline** (700, 0.9375rem): "Arnia", titoli delle finestre.
- **Titolo di zona** (700, 0.8125rem) con un divisore sotto.
- **Base** (400, 0.8125rem, interlinea 1.45): testo, pulsanti (600).
- **Etichetta** (600, 0.75rem, `--text-2`): `label`, `legend`.
- **Aiuto** (400, 0.75rem, `--text-3`): aiuto sotto i campi, pillole della barra di stato.
- **Mono** (0.6875rem): `kbd`.
- **Celle del telaino** (700 17px / 400 14px).

## Layout

`main` è una colonna di riquadri con `--gap` di spazio e di margine: barra in alto, zone, barra di stato.

- **Da 72rem, tutte e due le esperienze:** `main` è alto quanto la finestra e ogni zona scorre da sola, con il titolo che resta in cima. Tre colonne: `minmax(16rem, 20rem)` | `1fr` | `minmax(18rem, 23rem)`; righe `1.5fr` | `0.5fr` | `minmax(11rem, 34%)`. A sinistra Moduli sopra Struttura; al centro il diagramma, la zona più grande (circa due terzi dell'altezza), con il Registro sotto; a destra le Proprietà a tutta altezza. Problemi c'è solo quando ci sono problemi, e allora prende il fondo della colonna di destra (classe `.has-problems`). Senza diagramma il Registro prende il centro.
- **Sotto i 72rem:** una colonna e la pagina scorre.
- **Zoom al 200% o finestra bassa** (`max-height: 34rem` o `max-width: 40rem`): niente scorrimenti dentro scorrimenti e le scorciatoie si nascondono.

L'ordine nel DOM (e quindi di F6) è Moduli, Struttura, Proprietà, Problemi (solo se ce ne sono), Registro, Diagramma. Se Problemi sparisce mentre il fuoco è dentro, il fuoco va alle Proprietà: la griglia li dispone con le aree, senza cambiare l'ordine. La barra in alto e la barra di stato non sono zone e F6 le salta.

## Elevation & Depth

Piatto. I riquadri non hanno ombra, perché si staccano dalla fuga. L'ombra (`--shadow`) c'è solo per le finestre di dialogo, sopra una velatura leggera (`--scrim`). Il telaino è l'unica scena in prospettiva, solo in `visual`: leggermente inclinato, con la parallasse al puntatore e tre strati (cera, celle, ape).

## Shapes

Raggi `--r-xs` 4px, `--r-sm` 6px (controlli, righe), `--r` 10px (riquadri interni, fieldset), `--r-lg` 12px (riquadri e finestre). Bordi di 1px. L'esagono resta solo nel marchio, nell'intestazione del pannello e nelle celle del telaino.

## Components

### Barra in alto
Tre riquadri: il marchio con "Arnia", il progetto (nome tagliato con i puntini e intero nel `title`, "modifiche non salvate" sotto) e il gruppo "Comandi principali" con Tutti i comandi, Aggiungi modulo ed Esegui/Ferma. Il nome del progetto è un titolo (1.0625rem, 700), senza riquadro. Esegui è pieno in miele e ha una larghezza minima fissa, così il cambio con Ferma non sposta niente. Le scorciatoie non si scrivono sui pulsanti: stanno nel `title`.

### Barra di stato
Un `footer` con il gruppo "Barra di stato". A sinistra le pillole dello stato (Pronto / In esecuzione / In attesa di te) e dei problemi: con problemi il conteggio è un pulsante che porta al primo. Il suggerimento sui tasti non si vede: per lo screen reader sta sopra le zone. A destra Esperienza, Automazioni e Impostazioni. Non è una regione live: gli annunci restano quelli di sempre.

### Pulsanti
Piatti: `--surface-2`, senza bordo, `--r-sm`, alti 1.875rem. Hover `--hover`, pressione `--pressed`. Principale (`.primary`, `.is-primary`): `--accent`. Pericolo (`.is-danger`, `.panel-stop`): testo e bordo `--danger`. Fuoco: anello di 3px `--focus` con 2px di distacco.

### Campi
Bordo 1px `--line-strong`, alti 1.875rem. Errore: bordo `--danger` tratteggiato e `.field-error` con il "!". Le etichette delle caselle e dei pulsanti di scelta sono testo normale accanto al controllo.

### Elenchi e albero
Righe compatte; hover `--hover`; selezione `--surface-2` con un filetto di miele a sinistra. Nell'albero si incornicia solo la riga. La zona Moduli raggruppa i moduli per famiglia, una riga per modulo (icona, nome, cosa fa in breve) e sotto la scheda del modulo scelto; "Aggiungi modulo" è la stessa libreria dentro una finestra. Nella Struttura ogni riga ha l'icona della famiglia, il tipo se diverso dal nome, "consegna a …" e, sotto un modulo che sceglie la strada, la pastiglia della strada.

### Zone
Riquadri `--surface` con il titolo su un divisore. La zona corrente ha un bordo interno di 2px in miele.

- **Proprietà:** in cima la scheda del modulo, poi i problemi di quel modulo (pulsanti che portano al campo), poi i campi. Modello, Agente, Conoscenza e Per ogni elemento dividono i campi in schede in fila (Modello o Impostazioni, Cosa può usare, Costi e riserva, Se non riesce); la scheda scelta resta passando a un altro modulo, e un problema si conta sul nome della sua scheda. Un campo che con le scelte fatte non ha effetto non si mostra (i prezzi con un servizio sul computer, la riserva senza servizio di riserva, la cartella di un Agente che non tocca file…) e ricompare quando serve, annunciato; nel dubbio si vede. La regola sta nelle definizioni dei moduli, e la segue anche il controllo dei problemi. La modalità Semplice nasconde le impostazioni avanzate dietro "Mostra le impostazioni avanzate"; un problema su una di esse le mostra da sé.

### Schede
Un solo componente (`Tabs.tsx`) per Proprietà, modulo dell'automazione, guida, Impostazioni e pannello: frecce, Home e Fine, la scheda scelta sottolineata in miele scuro; in fila e a capo quando non c'è spazio, a sinistra solo nelle Impostazioni. Con i colori forzati la scheda scelta ha un contorno di sistema. Nel modulo dell'automazione (Quando parte, Come gira, Avvisi) nome, progetto, riepilogo e pulsanti stanno fuori dalle schede; salvando con un errore si apre la sua scheda, e se ce ne sono in altre lo si dice.
- **Registro:** il Risultato in un riquadro di miele tenue, poi i passi con l'icona della famiglia e un pallino di stato (miele fatto, rosso fallito); la parola dello stato è disegnata dal CSS e lo screen reader non la sente due volte.

### Pannello Automazioni
Testata, schede e foglio come riquadri. La scheda scelta è sottolineata in miele. Tabella compatta: intestazioni 0.75rem `--text-3`, divisori `--line`, riga a fuoco `--accent-soft` con un filetto. Le azioni di riga (interruttore Attiva, Modifica…, Esegui ora, Cronologia, Elimina…) sono pulsanti piatti e trasparenti: pesa solo l'interruttore. Da 80rem stanno su una riga sola, sotto vanno a capo senza sovrapporsi. Il progetto sta sotto il nome dell'automazione, in piccolo. Ogni innesco ha la sua icona (orologio, cartella, busta, anello di catena) nel blu della famiglia Parte, nella tabella, nella finestra della nuova automazione e nella Cronologia. Lo stato è un pallino con la parola accanto: pieno in miele se lavora o aspetta, pieno nel colore dello stato altrimenti; con i colori forzati vuoto per spenta e saltata, `Highlight` per in corso. "Ferma tutto" è l'unico pulsante di pericolo. Le istruzioni da tastiera non si vedono: le sente lo screen reader, e F1 o il comando Scorciatoie le aprono in una finestra.

### Pagine Benvenuto e Progetti
La finestra principale ha tre pagine: Benvenuto (la configurazione guidata), Progetti ed Editor. A ogni cambio di pagina il focus va sull'`h1` della pagina, che si annuncia.

- **Progetti:** la stessa barra in alto dell'editor (marchio, titolo "Progetti", Nuovo progetto in miele, Apri da un'altra posizione) e la stessa barra di stato (Esperienza, Automazioni, Impostazioni). Al centro un riquadro largo al massimo 56rem: ricerca, poi una tabella vera (Nome, Fatto di, Ultima modifica, Moduli) con lo stile del pannello Automazioni. Il nome di ogni riga è un pulsante che apre il progetto, con sotto in piccolo la descrizione (che è anche la descrizione accessibile del pulsante). "Fatto di" mostra le icone delle famiglie dei moduli del progetto, nell'ordine in cui scorre, e le dice a parole in testo nascosto; un file che non si legge dice "non si legge"; le frecce passano da una riga all'altra, F2 rinomina, Canc chiede conferma e sposta nel cestino. Sotto la tabella, in fila, le azioni sulla riga scelta (Apri, Rinomina, Duplica, Elimina). In fondo al riquadro, discreta, la cartella dei progetti.
- **Benvenuto:** un riquadro centrato sulla fuga, largo al massimo 40rem. In alto il marchio e "Passo N di 6" (`--text-3`); poi l'`h1` del passo, che contiene anche il passo in testo nascosto. Le scelte sono riquadri con bordo `--line`: quella scelta ha il bordo in miele. Le note (screen reader rilevato, stato di Ollama) stanno su `--accent-soft`. In basso, su un divisore: Indietro a sinistra, Salta questo passo e Avanti (in miele) a destra; sotto, un collegamento discreto "Salta la configurazione".
- **Passo 5, "Come è fatto un progetto":** una frase, il percorso più semplice (Domanda → Modello → Risposta, con le icone) e le sei famiglie in una griglia di due colonne, ognuna con icona, nome e una riga su che cosa fa. Sotto 40rem una colonna sola.
- Con i colori forzati: il riquadro e le scelte hanno il bordo `CanvasText`, la scelta fatta un contorno `Highlight`.

### Finestre
`--surface`, bordo 1px `--line`, `--r-lg`, `--shadow`, al massimo 40rem e 84vh. Riquadri interni (anteprima, conversazione, conferme) con bordo 1px `--line` e `--r`.

- **Finestre aperte da un modulo** (Domanda, Approvazione, Passo per passo, anche nella coda "Da approvare" del pannello): in testa l'icona del modulo, il suo nome e sotto, piccoli, il tipo e la famiglia; dentro un progetto incluso anche "in {Sotto-agente}". Il titolo è la domanda vera. Lo screen reader sente il titolo e poi "Da {nome}, {tipo}." come descrizione; l'intestazione visiva è nascosta per non ripeterla.
- **Peso dei pulsanti:** in ogni finestra un solo pulsante in miele, la risposta normale (Approva, Conferma, Ho capito, Fatto). Le alternative accanto, piatte. "Ferma l'esecuzione" va a sinistra, staccata, con testo e bordo `--danger`.
- **Che cosa può fare:** in cima i segni del progetto intero (le pastiglie della scheda del modulo, compreso "Si ferma per farti approvare"), poi solo le sezioni che hanno qualcosa da dire, ogni modulo con la sua icona, poi i limiti e una riga sola per ciò che il progetto non fa. Nel dubbio vale il segno più prudente.
- **Impostazioni:** i gruppi (Generale, Aspetto, Lettura e annunci, Progetti e servizi, Automazioni) in un elenco verticale di schede a sinistra; la scelta ha `--surface-2` e un filetto di miele scuro a sinistra. Un gruppo vuoto non compare. Il fuoco parte dal gruppo aperto l'ultima volta in questa sessione. Sotto 40rem le schede vanno in fila sopra le scelte. Con i colori forzati la scheda scelta è `Highlight`.

### Il telaino (solo `visual`)
Una `figure`: il disegno è `aria-hidden` e la `figcaption` dice la stessa cosa a parole. Palco `--surface-2`, cornice `--line`, cera `--grout`. Celle `--surface` con bordo `--line-strong`.
- Scelta: contorno `--accent` di 6px.
- Problema: bordo `--danger` tratteggiato e "!" in alto a sinistra.
- In esecuzione: piena di `--accent`, testo `--on-accent`, bordo `--text` di 5px.
- Finita: tappo `--accent-soft`. Fallita: bordo `--danger` pieno. Saltata: `--surface-2` con bordo tratteggiato.
- Collegamenti tratteggiati in `--line-strong`, pieni in `--accent-text` quando sono stati percorsi.
- La narrazione è una striscia `--text` su cui il testo è `--surface`.

In `essential` c'è il diagramma piatto: si adatta alla larghezza della zona e non scorre per conto suo.

### Movimento
Solo dentro `:root[data-ui='visual']` e `prefers-reduced-motion: no-preference`, con la curva `--ease`, 160–240ms. Ape lungo il collegamento a ogni passo e pulsazione di Esegui solo mentre si lavora davvero.

### Contrasto forzato
Riquadri, campi e pulsanti con bordo `CanvasText`. Selezione in `Highlight`/`HighlightText`, zona corrente con contorno `Highlight`. Pulsante principale `ButtonText` su `ButtonFace` con bordo. Telaino piatto in `Canvas`/`CanvasText`; il "!" in `CanvasText`.

## Do's and Don'ts

### Do:
- **Do** usare i gettoni per nome (`--accent`, `--surface`, `--focus`); fanno eccezione solo ape e marchio.
- **Do** mettere ogni nuova parte dentro un riquadro sulla fuga, non su un fondo colorato.
- **Do** mettere ogni nuova animazione dentro `prefers-reduced-motion: no-preference` e `:root[data-ui='visual']`.
- **Do** dare a ogni disegno `aria-hidden="true"` e un equivalente testuale.
- **Do** aggiungere la regola `forced-colors: active` per ogni nuovo elemento colorato.
- **Do** presentare un modulo nuovo con la scheda e l'icona della sua famiglia, e dire i collegamenti con "consegna a".
- **Do** verificare al 200%: un solo scorrimento, niente scorrimento orizzontale.
- **Do** tenere le misure in `rem`: la dimensione del testo delle Impostazioni deve ingrandire tutto.

### Don't:
- **Don't** usare il miele per decorare, per i link o per gli avvisi.
- **Don't** usare i colori delle famiglie fuori dalle icone dei moduli.
- **Don't** affidare uno stato al solo colore.
- **Don't** dare un bordo a ogni pulsante: solo l'azione principale si distingue.
- **Don't** mettere una dimensione di testo sulla radice del documento.
- **Don't** caricare font o risorse da remoto.
- **Don't** far partire movimento da solo.
- **Don't** mettere scorrimenti dentro scorrimenti quando lo zoom è forte.
