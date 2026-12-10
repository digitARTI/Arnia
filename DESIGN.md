---
name: Arnia
description: Il telaino tenuto controluce. Un costruttore di agenti AI pensato prima per lo screen reader, con un'interfaccia visiva alla pari.
colors:
  shell: "#1f3b2d"
  shell-2: "#2a4a39"
  shell-fg: "#f4eed9"
  shell-muted: "#c3d3c5"
  shell-line: "#7a9c84"
  ground: "#e6ece3"
  surface: "#f9fbf7"
  surface-2: "#eef2eb"
  ink: "#23190f"
  ink-muted: "#4d5a4c"
  line: "#788877"
  line-soft: "#c3cec0"
  honey: "#d98e04"
  honey-ink: "#855000"
  honey-soft: "#f8e4b4"
  honey-glow: "rgb(242 168 29 / 45%)"
  on-honey: "#23190f"
  focus: "#855000"
  danger: "#9e3519"
  danger-soft: "#fbe8e1"
  ok: "#2d6638"
  ok-soft: "#e1efdf"
  wax: "#e9c97a"
  wax-line: "rgb(255 255 255 / 55%)"
  wax-deep: "#c99a48"
  frame: "#a87842"
  frame-dark: "#6f4a22"
  stage-light: "#fff6dc"
  pollen-words: "#b04a2e"
  pollen-words-ink: "#ffffff"
  pollen-guide: "#b9c46a"
  pollen-guide-ink: "#23190f"
  pollen-mind: "#9c3f66"
  pollen-mind-ink: "#ffffff"
  pollen-knowledge: "#4a6a8a"
  pollen-knowledge-ink: "#ffffff"
  pollen-paths: "#55702a"
  pollen-paths-ink: "#ffffff"
  pollen-guard: "#6b4c9a"
  pollen-guard-ink: "#ffffff"
  pollen-nest: "#2f7671"
  pollen-nest-ink: "#ffffff"
typography:
  headline:
    fontFamily: "'Atkinson Hyperlegible Next', system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 800
    letterSpacing: "-0.01em"
  title:
    fontFamily: "'Atkinson Hyperlegible Next', system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 800
  subtitle:
    fontFamily: "'Atkinson Hyperlegible Next', system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 700
  body:
    fontFamily: "'Atkinson Hyperlegible Next', system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "tnum"
  label:
    fontFamily: "'Atkinson Hyperlegible Next', system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
  help:
    fontFamily: "'Atkinson Hyperlegible Next', system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
  mono:
    fontFamily: "'Atkinson Hyperlegible Mono', ui-monospace, monospace"
    fontSize: "0.8125rem"
    fontWeight: 400
  stamp:
    fontFamily: "'Atkinson Hyperlegible Mono', ui-monospace, monospace"
    fontSize: "0.75rem"
    fontWeight: 600
  cell-name:
    fontFamily: "'Atkinson Hyperlegible Next', system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 800
  cell-type:
    fontFamily: "'Atkinson Hyperlegible Next', system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
rounded:
  radius: "0.875rem"
  radius-small: "0.5rem"
  stamp: "0.25rem"
  pill: "999px"
spacing:
  zone-gap: "0.875rem"
  control-height: "2.5rem"
components:
  bar-button:
    backgroundColor: "transparent"
    textColor: "{colors.shell-fg}"
    typography: "{typography.label}"
    rounded: "{rounded.radius-small}"
    padding: "0.375rem 0.75rem"
    height: "{spacing.control-height}"
  bar-button-hover:
    backgroundColor: "{colors.shell-2}"
  bar-primary:
    backgroundColor: "{colors.honey}"
    textColor: "{colors.on-honey}"
    typography: "{typography.label}"
    rounded: "{rounded.radius-small}"
    width: "11.5rem"
    height: "{spacing.control-height}"
  button:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.radius-small}"
    padding: "0.4375rem 0.875rem"
    height: "{spacing.control-height}"
  button-hover:
    backgroundColor: "{colors.surface-2}"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.radius-small}"
    padding: "0.4375rem 0.625rem"
    height: "{spacing.control-height}"
  zone:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.radius}"
    padding: "0.875rem 1rem 1rem"
  list-row:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.radius-small}"
    padding: "0.4375rem 0.5rem"
  list-row-selected:
    backgroundColor: "{colors.honey-soft}"
  problem:
    backgroundColor: "{colors.danger-soft}"
    textColor: "{colors.ink}"
    rounded: "{rounded.radius-small}"
    padding: "0.4375rem 0.875rem"
  result:
    backgroundColor: "{colors.honey-soft}"
    textColor: "{colors.ink}"
    rounded: "{rounded.radius-small}"
    padding: "0.75rem 0.875rem"
  dialog:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.radius}"
    padding: "1.125rem 1.25rem"
    width: "38rem"
  telaino-frame:
    backgroundColor: "{colors.wax}"
    width: "52rem"
---

# Design System: Arnia

## Overview

**Creative North Star: "Il telaino controluce"**

Arnia è un telaino d'alveare tenuto davanti alla luce. Ogni modulo è una cella; quando l'agente lavora, il miele riempie le celle una dopo l'altra e quelle finite si chiudono con la cera. Il guscio è verde come un'arnia dipinta, il fondo è salvia imbiancata di giorno e bruno d'alveare di sera. Rifiutiamo la tela scura a puntini con i fili al neon, tipica dei costruttori di agenti.

La struttura è la verità. Disegni e movimento spiegano, non sostituiscono: tutto ciò che si vede esiste anche come testo nella Struttura, nel Registro o in una didascalia. Lo stesso documento ha due template d'interfaccia, scelti su `<html>`: `data-ui="visual"` (profondità, telaino 3D, movimento) e `data-ui="essential"` (documento piatto per lo screen reader, nessun movimento). Si passa dall'uno all'altro senza riavviare.

Tutto è locale: niente font, immagini o codice da remoto (CSP stretta). L'avvio veloce viene prima di ogni effetto.

**Key Characteristics:**
- Due template, stesso contenuto: `visual` ed `essential`.
- Miele solo per ciò che lavora, è scelto o va premuto.
- Un colore di polline per famiglia di moduli, sempre accanto al nome del tipo.
- La cella esagonale come segno unico, a ogni scala.
- Movimento solo in `visual`, solo senza `prefers-reduced-motion`, mai a vuoto.
- Contrasto forzato di Windows e zoom al 200% trattati come casi primari.

## Colors

Una palette d'alveare: verde arnia per il guscio, cera e legno per il telaino, miele come unico accento, sette pollini per i tipi di modulo.

### Primary
- **Miele** (`--honey`): esecuzione in corso, pulsante Esegui/Ferma, marchio, cella che lavora. Testo sopra: `--on-honey`.
- **Miele scuro** (`--honey-ink`): bordo della selezione, collegamenti già percorsi nel telaino, `accent-color` delle caselle, colore del cursore di testo.
- **Miele tenue** (`--honey-soft`): sfondo della riga selezionata, del Risultato e della selezione del testo.
- **Bagliore** (`--honey-glow`): alone della zona corrente e della cella in esecuzione.
- **Fuoco** (`--focus`): anello di fuoco, 3px pieno con 2px di distacco. Nella barra verde il fuoco usa `--honey`.

### Neutral
- **Guscio** (`--shell`, `--shell-2`, `--shell-fg`, `--shell-muted`, `--shell-line`): solo la barra in alto.
- **Fondo e superfici** (`--ground`, `--surface`, `--surface-2`): pagina, zone, hover e campi in sola lettura.
- **Inchiostro** (`--ink`, `--ink-muted`): testo principale bruno propoli e testo secondario.
- **Linee** (`--line`, `--line-soft`): bordi dei campi e bordi delle zone.

### Telaino
- **Cera** (`--wax`, `--wax-line`, `--wax-deep`): fondo del telaino, reticolo vuoto, bordo delle celle.
- **Legno** (`--frame`, `--frame-dark`): cornice del telaino, collegamenti non ancora percorsi.
- **Luce** (`--stage-light`): la luce dietro il telaino, in un gradiente radiale.

### Stati
- **Pericolo** (`--danger`, `--danger-soft`): errori, Problemi, celle fallite.
- **Riuscito** (`--ok`, `--ok-soft`): timbro dei passi riusciti nel Registro.

### Polline
Una famiglia per colore (vedi `pollen.ts`), ognuna con il suo testo `-ink`:
- `--pollen-words`: Input, Output.
- `--pollen-guide`: Istruzioni.
- `--pollen-mind`: Modello, Agente.
- `--pollen-knowledge`: Conoscenza.
- `--pollen-paths`: condizioni, instradamento, unione, trasformazione, ciclo (e ogni tipo non mappato).
- `--pollen-guard`: approvazione.
- `--pollen-nest`: sotto-progetto.

### Sera
Con `prefers-color-scheme: dark` (o `data-theme="dark"`) cambiano: `--shell` #0f2219, `--ground` #15120d, `--surface` #201b14, `--surface-2` #2a231a, `--ink` #f3e9cf, `--ink-muted` #cdbf9d, `--line` #8d7d60, `--line-soft` #4a3f2e, `--honey` #f2a81d, `--honey-ink` e `--focus` #f7c457, `--honey-soft` #4a3410, `--on-honey` #1b140b, `--danger` #f29274, `--ok` #93cf8c, `--wax` #8a6420, `--frame` #6b4a26, `--stage-light` #6e4c12. I pollini restano uguali. `data-theme="light"` forza il giorno.

### Contrasto (WCAG 1.4.3)
Ogni testo regge 4.5:1 in tutti e due i temi e in tutte e due le esperienze (che usano gli stessi token). Le coppie che axe non sa misurare da solo (testo SVG sopra forme, sfondi sfumati), verificate a mano:
- Celle del telaino, `--pollen-*` con il suo `-ink`: da 5.3:1 (`nest`) a 9.2:1 (`guide`), uguali di giorno e di sera.
- Cella in esecuzione, `--honey` / `--on-honey`: 6.4:1 di giorno, 9.0:1 di sera. Cella finita, tappo di cera / #3a2a10: almeno 9.5:1.
- Cella saltata, `--surface-2` / `--ink-muted`: 6.4:1 e 8.5:1.
- Diagramma piatto: `--ink` e `--ink-muted` su `--surface` (16.6 e 7.0 di giorno, 14.1 e 9.4 di sera) e su `--honey-soft` (13.8 e 5.8; 9.7 e 6.4).
- Narrazione: #f8eed4 su bruno all'86%, almeno 9.7:1 anche sulla luce più chiara della scena.

### Named Rules
**La regola del miele.** Il miele compare solo per tre cose: ciò che sta lavorando, ciò che è scelto, l'azione principale. Se un elemento ambrato non è nessuna delle tre, è sbagliato. Per questo nessun colore dei moduli somiglia al miele, e la cella che lavora ha anche un bordo scuro spesso.

**La regola del polline.** Un colore per famiglia di moduli, mai l'unico segnale: il nome del tipo è sempre scritto accanto. In `essential` e nel contrasto forzato il polline sparisce o diventa `CanvasText`, e non si perde nulla.

**La regola del timbro.** Stato ed errore non sono mai solo colore: bordo tratteggiato, punto esclamativo, testo del passo.

## Typography

**Testo:** Atkinson Hyperlegible Next (`--font-ui`, ripiego `system-ui, sans-serif`), peso variabile 200–800, normale e corsivo.
**Mono:** Atkinson Hyperlegible Mono (`--font-mono`, ripiego `ui-monospace, monospace`) per tasti, timbri e anteprime.

Entrambi i font stanno in `src/renderer/src/fonts`, divisi in latin e latin-ext, con `font-display: swap`. Scelti per la leggibilità con ipovisione. Numeri tabellari ovunque.

### Hierarchy
- **Headline** (800, 1.25rem, -0.01em): il nome "Arnia" nella barra.
- **Title** (800, 1rem): titolo di ogni zona, preceduto dall'esagono; 1.125rem nelle finestre.
- **Subtitle** (700, 1rem): sottosezioni.
- **Body** (400, 1rem, interlinea 1.5): testo corrente. Le guide si fermano a 68ch.
- **Label** (600, 1rem): etichette, pulsanti, legende.
- **Help** (400, 0.9375rem): aiuto sotto i campi, Registro.
- **Mono** (0.8125rem): `kbd`; 0.75rem nella barra. **Stamp** (600, 0.75rem) per i timbri del Registro.
- **Cell name / Cell type** (800 17px / 400 14px): testo dentro le celle del telaino, colore `--pollen-ink`.

## Layout

Una griglia di zone con passo `0.875rem` (gap e margine), ogni zona con padding `0.875rem 1rem 1rem`. Tutti i controlli sono alti almeno 2.5rem.

- **`visual`, da 72rem:** la pagina è alta quanto la finestra e ogni zona scorre da sola. Tre colonne: `minmax(15rem, 19rem)` | `1fr` | `minmax(17rem, 22rem)`. A sinistra Libreria (max 24rem) sopra Struttura; al centro il telaino sopra il Registro; a destra Proprietà sopra Problemi. Senza diagramma il Registro prende il centro.
- **`essential`, da 60rem:** due colonne che scorrono come un documento, senza altezze fisse. Libreria a sinistra; Struttura, Proprietà, Problemi a destra; Registro e Diagramma sotto, a tutta larghezza.
- **Sotto queste larghezze:** una colonna.
- **Zoom al 200% o finestra bassa** (`max-height: 34rem` o `max-width: 40rem`): niente scorrimenti dentro scorrimenti. Conversazione, guide, ricevuto, elenchi nelle finestre e Libreria si allungano; scorre la finestra intera. La barra in alto smette di essere `sticky` e nasconde le scorciatoie.

La barra in alto non è una zona: F6 la salta e i suoi comandi hanno scorciatoie e stanno nell'elenco dei comandi.

## Elevation & Depth

Profondità leggera e tonale, solo in `visual`.

**Shadow Vocabulary**
- `--shadow` (giorno: `0 1px 2px rgb(35 25 15 / 8%), 0 6px 18px -8px rgb(35 25 15 / 22%)`): ogni zona.
- Zona corrente: `0 0 0 3px var(--honey-glow), var(--shadow)` e bordo `--honey-ink`.
- Finestre: `0 24px 60px -20px rgb(0 0 0 / 45%)` su un velo `rgb(20 15 8 / 55%)`.
- Telaino: cornice con `inset 0 0 0 2px var(--frame-dark), 0 2px 0 var(--frame-dark), 18px 26px 40px -18px rgb(60 35 5 / 45%)`.

Il telaino è l'unica scena 3D: `perspective: 1300px`, inclinato (`rotateX(10deg)`, `rotateY(-8deg)`), con tre strati a profondità diverse (cera -1px, celle 22px, ape 48px). La parallasse al puntatore muove solo la cornice.

**La regola del documento piatto.** In `essential` nessuna ombra: bordi di 2px in `--line`, la zona corrente ha bordo e anello di 2px in `--focus`.

## Shapes

- Zone e finestre: `--radius` (0.875rem). Controlli, righe, Risultato, palco: `--radius-small` (0.5rem). Timbri 0.25rem, etichetta "non salvato" a pillola.
- Bordi da 1.5px quasi ovunque (2px in `essential` e nelle finestre).
- **L'esagono** è il segno unico: titolo delle zone, righe di Libreria e Struttura (`clip-path` esagonale, 1rem × 1.125rem), celle del telaino, marchio. In grande e in piccolo è sempre la stessa cella.
- Le celle non si spostano mai tra uno stato e l'altro: cambia solo il riempimento.

## Components

### Barra in alto
Verde, densa, sempre a portata di mouse. Marchio (cella color miele con ape), "Arnia", nome del progetto e "non salvato". A destra: Comandi, Aggiungi, Cambia esperienza e Impostazioni (`bar-button`, trasparenti con bordo `--shell-line`, hover `--shell-2`), poi Esegui (`bar-primary`, miele). Esegui e Ferma si danno il cambio nello stesso posto e con la stessa larghezza (11.5rem): la barra non si muove. Le scorciatoie in `kbd` sono `aria-hidden`.

### Pulsanti
Superficie chiara, bordo `--line`, peso 600, alti 2.5rem. Hover: `--surface-2` e bordo `--ink-muted`. Disabilitato: opacità 0.65. Fuoco: anello 3px `--focus`.

### Campi
Larghi quanto il contenitore, bordo 1.5px `--line`, alti 2.5rem. Errore: bordo `--danger` **tratteggiato** e messaggio `.field-error` con il "!" in un cerchio. Sola lettura: `--surface-2`.

### Elenchi e albero
Righe con padding `0.4375rem 0.5rem`. Hover `--surface-2`. Selezione: `--honey-soft` con bordo `--honey-ink`. In `visual` l'esagono del polline sta a sinistra (disegnato dal foglio di stile, non letto); in `essential` sparisce. Nell'albero si incornicia solo la riga, non il ramo.

### Zone
Sezioni su `--surface` con titolo e piccolo esagono `--line`; la zona corrente lo colora di miele.

### Problemi e Registro
Problemi: pulsanti a tutta larghezza su `--danger-soft` con bordo `--danger`. Registro: il Risultato su `--honey-soft`; i passi sono righe con un timbro mono ruotato di -3° (verde riuscito, rosso fallito, muto saltato), nascosto agli screen reader perché il testo dice già com'è andato. Niente scompare.

### Finestre
Bordo 2px `--ink`, max 38rem e 84vh. Conversazione come registro di articoli: quello a fuoco prende `--honey-soft` e il filetto `--honey-ink`.

### Il telaino (componente firma, solo `visual`)
Una `figure`: il disegno è `aria-hidden`, la `figcaption` porta la stessa descrizione testuale del diagramma piatto. La scena cede altezza alla didascalia (minimo 8rem, il telaino si adatta): la zona non deve scorrere, perché nel telaino nulla prende il fuoco e con la tastiera non si scorrerebbe. Cornice in legno `--frame` (0.875rem), fondo di cera con il reticolo vuoto. Ogni cella: bordo `--wax-deep`, riempimento `--pollen`, testo `--pollen-ink`.
- Scelta: bordo `--honey-ink` con tratto `--ink` di 3px.
- Problema: bordo `--danger` tratteggiato.
- In esecuzione: riempimento `--honey` con bagliore, testo `--on-honey`.
- Finita: tappo di cera chiara sopra.
- Fallita: bordo `--danger` pieno. Saltata: riempimento pieno `--surface-2`, testo `--ink-muted` (6.4:1 di giorno, 8.5:1 di sera), bordo tratteggiato con opacità 0.45. Niente polline trasparente sotto il testo: sulla cera scendeva a 3:1.
- Collegamenti: archi tratteggiati in `--frame-dark`; quelli percorsi diventano pieni in `--honey-ink`.
- Sotto, la striscia di narrazione (testo chiaro su bruno 86%) dice a parole il passo in corso.

In `essential` al suo posto c'è il diagramma piatto: rettangoli `--surface`, selezione `--honey-soft`, problema tratteggiato.

### Movimento
Solo dentro `:root[data-ui='visual']` e `prefers-reduced-motion: no-preference`; altrove `animation` e `transition` sono spenti con `!important`. Curva `--ease` (`cubic-bezier(0.2, 0.8, 0.2, 1)`), 160–240ms per gli stati. Ape: un volo di 0.9s lungo il collegamento a ogni passo, poi svanisce. Pulsazione di Esegui e bagliore della cella solo mentre lavorano davvero. Cambio di template con una sola View Transition.

### Contrasto forzato
Bordi in `CanvasText`, selezione in `Highlight`/`HighlightText`, zona corrente con contorno `Highlight`. Esagoni e marchio in `CanvasText`. Telaino piatto: niente cera, niente inclinazione, niente ombre; cella in esecuzione in `Highlight`. Esegui in `ButtonText` su `ButtonFace`.

## Do's and Don'ts

### Do:
- **Do** usare i token per nome (`--honey`, `--pollen-mind`, `--focus`) invece di esadecimali sciolti; oggi fanno eccezione solo ape, tappo di cera, narrazione e ombre del telaino.
- **Do** accoppiare ogni `--pollen-*` al suo `--pollen-*-ink` per il testo sopra.
- **Do** scrivere il nome del tipo accanto a ogni colore di polline.
- **Do** mettere ogni nuova animazione dentro `@media (prefers-reduced-motion: no-preference)` e `:root[data-ui='visual']`.
- **Do** dare a ogni disegno `aria-hidden="true"` e un equivalente testuale (didascalia, testo del passo, nome del tipo).
- **Do** aggiungere la regola `forced-colors: active` per ogni nuovo elemento colorato.
- **Do** verificare a 200% di zoom: un solo scorrimento, barra non incollata.
- **Do** tenere i controlli alti almeno 2.5rem e il fuoco a 3px `--focus`.

### Don't:
- **Don't** usare il miele per decorare, per i link o per gli avvisi: solo esecuzione, selezione, azione principale.
- **Don't** affidare uno stato al solo colore: errore = tratteggio e testo, passo = timbro e frase.
- **Don't** far partire movimento da solo: si muove solo ciò che la persona ha chiesto o che riporta lavoro vero.
- **Don't** spostare o ridimensionare le celle tra uno stato e l'altro, né far saltare la barra quando Esegui diventa Ferma.
- **Don't** aggiungere ombre, 3D o esagoni decorativi in `essential`.
- **Don't** caricare font o risorse da remoto.
- **Don't** fare la tela scura a puntini con i fili al neon.
- **Don't** mettere scorrimenti dentro scorrimenti quando lo zoom è forte.
