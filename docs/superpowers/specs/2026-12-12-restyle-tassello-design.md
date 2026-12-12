# Restyle dell'interfaccia sul modello di Tassello

Data: 12 dicembre 2026. Stato: bozza da approvare.

## Perché

Ai primi test chi vede trova l'interfaccia di Arnia brutta da guardare. L'accessibilità va bene, ma l'aspetto è quello di un modulo web: testo a 16px e controlli alti 40px dappertutto, ogni pulsante con un bordo marcato (pesano tutti uguale), troppi colori (guscio verde, miele, sette pollini, cera) e una finestra fatta a fasce invece che a riquadri. Chi vede si aspetta che un programma sia composto in un certo modo. Come riferimento la persona ha scelto Tassello (`~/Progetti/Personal/tassello`, sito svitatlco.github.io/tassello): riquadri arrotondati che galleggiano su uno sfondo con una fuga di 8px, carattere di sistema compatto, pulsanti piatti, un solo colore d'accento, barra di stato in basso.

## Obiettivi

- Arnia deve sembrare un programma da scrivania curato, della stessa famiglia visiva di Tassello.
- Il miele diventa l'unico colore d'accento, su una base neutra (grigi freddi come in Tassello).
- La finestra principale si ricompone come un'applicazione: barra in alto a riquadri, tre colonne di riquadri, barra di stato in basso.
- Il pannello delle automazioni e tutte le finestre di dialogo prendono la stessa pelle e diventano compatti.

## Cosa non si fa

- Non si cambia niente di quello che sente lo screen reader: ruoli, nomi accessibili, titoli, ordine di F6, annunci, scorciatoie. L'unica eccezione voluta: Esperienza e Impostazioni passano dalla barra in alto a quella di stato, con gli stessi nomi.
- Non si tocca `src/main/**` (il menu nativo resta com'è) né `src/shared/**`.
- Non si aggiungono dipendenze.
- Non si copia il CSS di Tassello: la struttura HTML è diversa. Si prende il linguaggio visivo, non il codice.

## Cosa lo renderebbe un fallimento anche se "funziona"

- Una regressione di accessibilità: contrasti sotto AA, focus meno visibile di oggi, colori forzati di Windows rotti, zoom al 200% che taglia contenuti o fa scorrere in orizzontale.
- Un avvio più lento.
- Il miele usato per decorare: deve continuare a dire solo "selezionato", "da premere" o "sta lavorando".

## Vincoli

- WCAG 2.2 AA; temi chiaro e scuro (automatico, più `data-theme` forzato); `forced-colors`; `prefers-reduced-motion`; zoom del testo al 200%.
- CSP stretta: niente font remoti.
- Due esperienze, `data-ui="visual"` ed `essential`, scambiabili senza riavvio.
- Le prove esistenti (`tests/*.test.tsx`, `e2e/*.spec.ts`, axe) devono restare verdi. Le prove che dipendono da classi CSS o dalla struttura dei contenitori si aggiornano, ma senza indebolire quello che controllano.
- I file sono di proprietà della sessione arnia-ui (`src/renderer/**`).

## Approcci considerati

1. **Solo la pelle**: nuovi colori, caratteri e controlli in `style.css`, senza toccare la struttura. Veloce e a basso rischio, ma la finestra resta a fasce.
2. **Pelle e composizione (scelto dalla persona)**: la pelle di 1, più la ricomposizione della finestra principale e del pannello delle automazioni come un'applicazione. Tocca qualche contenitore JSX, ma non quello che si sente.
3. Portare il CSS di Tassello così com'è: scartato, perché il DOM è diverso e si porterebbe dietro codice che non serve.

## Decisioni prese con la persona

- **Restyle con composizione** (approccio 2).
- **Azioni delle automazioni**: pulsanti piatti in fila, niente menu.
- **Del vecchio stile resta solo il miele.** Il verde del guscio sparisce. Il polline dei moduli sparisce: il tipo di modulo lo dicono l'icona e l'etichetta, come già oggi per lo screen reader. L'esagono resta solo nel marchio.

## Il disegno

### Pelle (gettoni in `style.css`, aggiornare anche `DESIGN.md`)

- **Base neutra come in Tassello.** Chiaro: fuga `#ece6da` (un grigio caldo appena tinto di miele, come Tassello tinge la fuga del suo accento), riquadri `#fff`, `surface-2 #f3f2ef`, hover `#ecebe7`, linee `#e3e1dc` e `#7c8493` per quelle forti, testo `#161b26 / #3e4757 / #596374`. Scuro: fuga quasi nera tinta di miele, riquadri `#1e2026`, testo `#eef1f6`. Valori di riferimento: le variabili di `:root` di Tassello Grafica.
- **Miele**: i gettoni `--honey`, `--honey-ink`, `--honey-soft`, `--honey-glow` e `--on-honey` si rinominano in `--accent`, `--accent-text`, `--accent-soft` e `--on-accent` in tutto il CSS e in `DESIGN.md` (*decisione mia*: lo stesso nome di Tassello). `--accent` resta il miele di oggi (`#d98e04` chiaro, `#f2a81d` scuro), con il testo scuro sopra. `--accent-text` per il miele usato come testo su fondo chiaro deve passare AA (si parte da `#855000`). `--accent-soft` per le righe selezionate.
- **Carattere**: quello di sistema (`"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, …`), base 13px come Tassello, monospazio di sistema. Atkinson Hyperlegible non si carica più: i file dei font escono dal pacchetto, così l'avvio è più leggero.
- **Misure**: raggi 4, 6, 10 e 12px; fuga 8px; controlli alti circa 28–30px; zona cliccabile minima 24×24 (WCAG 2.5.8).
- **Pulsanti**: piatti, senza bordo, con hover e pressione. Quello principale di ogni contesto è pieno in miele. I pulsanti di pericolo hanno il testo rosso e lo sfondo rosso tenue all'hover.
- **Campi**: bordo sottile `--line`, che diventa forte all'hover. Le etichette sopra il campo in 12–13px semigrassetto.
- **Focus**: resta com'è oggi, cioè un contorno di 3px in `--accent-text` (`#855000` in chiaro, `#f7c457` in scuro), con 2px di distacco. *Decisione mia*: Tassello usa il colore del testo, ma lo spessore e il colore attuali sono più evidenti e non si scende sotto.
- **Ombre**: solo su finestre di dialogo e popup (`--shadow` di Tassello). I riquadri sono piatti sulla fuga.
- **Alto contrasto**: `forced-colors` resta supportato come oggi. Se costa poco si aggiunge anche un `data-contrast="high"` come in Tassello, ma non è obbligatorio.

### Composizione della finestra principale

```
[▦ Arnia] [Nome progetto · Non salvato]            [Comandi Ctrl+K] [Aggiungi] [▶ Esegui]
┌ Moduli ───────┐ ┌──────────── Diagramma ────────────┐ ┌ Proprietà ───────┐
│               │ │                                   │ │                  │
├ Struttura ────┤ │                                   │ │                  │
│               │ ├ Registro ─────────────────────────┤ ├ Problemi ────────┤
└───────────────┘ └───────────────────────────────────┘ └──────────────────┘
[Pronto] [2 problemi] [Esperienza: visiva]                 [Automazioni] [Impostazioni]
```

- **Barra in alto** (`AppBar`): tre gruppi di riquadri sulla fuga, come in Tassello. Un riquadro marchio, il riquadro del progetto con nome e stato su due righe, e a destra i comandi con l'azione principale Esegui/Ferma piena in miele. Nell'HTML resta l'`h1` e il gruppo con `aria-label`; nel gruppo restano Comandi, Aggiungi ed Esegui/Ferma, nello stesso ordine (Esperienza e Impostazioni vanno nella barra di stato, vedi sotto). Le scorciatoie restano in `<kbd>` nascosti allo screen reader e si possono mostrare più discreti.
- **Niente riga di menu in pagina**: Arnia ha già il menu nativo (`src/main/menu.ts`), e Tassello ha la sua barra dei comandi solo perché vive nel browser.
- **Zone**: restano le sei sezioni di `ZoneSection`, nello stesso ordine nel DOM e quindi per F6. Diventano riquadri sulla fuga, con un'intestazione compatta (titolo `h2` di 12–13px in grassetto, il pallino esagonale si toglie) e corpo che scorre per conto suo. La zona corrente si segnala con un bordo in miele di 2px, senza alone.
- **Disposizione larga** (≥ 72rem), uguale per le due esperienze: le aree come oggi nell'esperienza visiva (Moduli e Struttura a sinistra, Diagramma e Registro al centro, Proprietà e Problemi a destra), con la fuga di 8px e l'altezza della finestra.
- **Senza diagramma** (`settings.diagram` falso): come oggi, il Registro prende tutta la colonna centrale.
- **Esperienza essenziale**: stessa pelle e stessa disposizione larga. Cambia solo che il diagramma è quello statico (`Diagram`) e niente si muove. *Decisione mia*: oggi l'essenziale scorre come un documento a due colonne, ma per chi vede conviene la stessa composizione, mentre per lo screen reader la disposizione non cambia niente.
- **Sotto i 72rem e allo zoom al 200%**: i riquadri si impilano in una colonna e la pagina scorre. Niente altezze fisse, niente scorrimento orizzontale.
- **Barra di stato** (nuova, in fondo a `main`): a sinistra il testo dello stato dell'esecuzione (Pronto / In esecuzione / In attesa) e il conteggio dei problemi; a destra tre pulsanti: Esperienza (lo stesso pulsante di oggi, con lo stesso nome: "Passa all'esperienza essenziale/visiva"), Automazioni e Impostazioni. *Decisione mia*: è un `footer` con pulsanti normali, non è una zona e F6 la salta come la barra in alto. Il testo di stato **non** è una regione live: gli annunci restano quelli di oggi, così lo screen reader non sente doppioni. *Decisione mia*: Impostazioni ed Esperienza si spostano dalla barra in alto a quella di stato, e in alto restano Comandi, Aggiungi ed Esegui. Il gruppo della barra in alto perde due pulsanti, che si ritrovano nella barra di stato con lo stesso nome; le prove relative (per esempio `tests/experience.test.tsx`, `e2e/tasti.spec.ts`) si aggiornano.
- **Il suggerimento** "F6 passa tra le zone…" (`.zones-hint`) esce dalla vista e passa nella barra di stato come testo discreto; per lo screen reader resta dov'è oggi.

### Il telaino (esperienza visiva)

Resta come diagramma, ma prende la tavolozza nuova: celle neutre con il bordo `--line-strong`. Ogni stato ha anche un segno che non è il colore (WCAG 1.4.1). *Decisione mia*: la cella selezionata ha un contorno spesso in miele; quella che lavora è riempita di miele e ha l'ape sopra; quella con un problema ha il bordo rosso e un segno "!" nell'angolo. Cornice e cera diventano grigi caldi tenui invece del legno. Le api restano, con il miele come oggi. Il tipo di modulo nella cella si dice con l'icona e il testo, non più con il colore del polline.

### Pannello delle automazioni (`panel/**`)

- La testata del pannello (`.panel-head`) oggi è verde come il guscio: diventa una barra neutra come quella della finestra principale.
- Le schede (Automazioni / Cronologia / Approvazioni) diventano schede compatte stile Tassello: testo 13px e la scheda attiva sottolineata in miele.
- La tabella diventa compatta: righe di circa 36px, intestazioni in 12px grigio, testo che non va a capo dove si può.
- Le azioni di riga (*decisione della persona*): restano l'interruttore Attiva e i quattro pulsanti di oggi (Modifica…, Esegui ora, Cronologia, Elimina…), con gli stessi nomi e nello stesso ordine, ma piatti e piccoli, su una riga sola quando c'è spazio. Lo screen reader e lo spostamento con le frecce (`panel/tableKeys.ts`) non cambiano.
- "Ferma tutto" resta un pulsante di pericolo ben visibile.

### Finestre di dialogo e moduli

Riquadro bianco con raggio 12px e ombra Tassello, sopra una velatura. Titolo 15–16px grassetto, campi compatti, `fieldset` con legenda in 12–13px semigrassetto e bordo leggero, pulsanti in fondo a destra con l'azione principale in miele.

## Lasciato a chi costruisce

- I valori esatti dei colori, purché passino AA, controllato con uno script o con axe in chiaro e in scuro.
- L'ordine dei lavori. Consigliato: prima i gettoni e i controlli di base (ne beneficia tutto), poi la barra in alto e la barra di stato, poi le zone, poi il telaino, poi pannello e dialoghi.
- Le icone delle schede e della barra di stato, dal set che c'è già in `Icons.tsx`.
- Rigenerare le schermate in `test-results/schermate-automazioni` e farne di nuove della finestra principale (chiaro, scuro, essenziale, zoom 200%) per il confronto prima e dopo.

## Verifica

- `npm run typecheck`, `npm test`, `npm run lint`, `npm run e2e` (con axe) verdi, in locale: niente CI remota.
- Schermate prima e dopo della finestra principale e del pannello, in chiaro e in scuro, in tutte e due le esperienze e allo zoom al 200%.
- Una passata manuale su Windows (elitedesk) con i colori forzati attivi.
