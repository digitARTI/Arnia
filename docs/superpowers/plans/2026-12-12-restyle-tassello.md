# Restyle sul modello di Tassello: piano di lavoro

> **Per chi lavora come agente:** SOTTO-SKILL OBBLIGATORIA: usa superpowers:subagent-driven-development (consigliata) o superpowers:executing-plans per eseguire questo piano un compito alla volta. I passi usano le caselle (`- [ ]`).

**Obiettivo:** dare ad Arnia l'aspetto di un programma da scrivania della famiglia di Tassello, con il miele come unico accento, senza cambiare quello che sente lo screen reader.

**Architettura:** quasi tutto il lavoro sta in `src/renderer/src/style.css`. Il JSX cambia solo in quattro punti: la barra in alto perde due pulsanti, nasce una barra di stato (`StatusBar.tsx`), il polline sparisce dai componenti e il telaino mette un segno "!" sulle celle con un problema. La disposizione a griglia delle zone resta quella di oggi, con le stesse aree, e vale per tutte e due le esperienze.

**Tecnologie:** Electron, React 19, CSS puro, Vitest con Testing Library, Playwright con axe-core.

**Specifica:** `docs/superpowers/specs/2026-12-12-restyle-tassello-design.md` (da leggere insieme a questo piano).

## Vincoli generali

- Nessuna dipendenza nuova. Niente CI remota: tutto si verifica in locale (`npm run typecheck`, `npm test`, `npm run lint`, `npm run build && npm run e2e`).
- Si tocca solo `src/renderer/**`, `tests/**`, `e2e/**`, `DESIGN.md`, `docs/**`. Mai `src/main/**` né `src/shared/**`.
- WCAG 2.2 AA in chiaro e in scuro; `forced-colors` funzionante; zoom al 200% senza scorrimento orizzontale; `prefers-reduced-motion` rispettato.
- Ruoli, nomi accessibili, titoli, ordine di F6, annunci e scorciatoie restano identici. L'unica eccezione: Esperienza e Impostazioni passano dalla barra in alto (`group` "Comandi principali") alla barra di stato, con lo stesso nome.
- Il miele (`--accent`) dice solo "selezionato", "da premere" o "sta lavorando".
- Focus: contorno di 3px in `--accent-text` (`#855000` in chiaro, `#f7c457` in scuro), `outline-offset: 2px`.
- Lo zoom del testo (`root.style.fontSize` = `''`, `125%`, `150%` in `App.tsx:301`) deve continuare a funzionare. Quindi la radice resta al 100% e la base di 13px si ottiene con `body { font-size: 0.8125rem }`. Tutte le misure in `rem`/`em`, tranne bordi e raggi.

## Gettoni (valori di partenza, da ritoccare solo per passare AA)

| Gettone | Chiaro | Scuro |
|---|---|---|
| `--grout` (fuga) | `#ece6da` | `#15120d` |
| `--surface` | `#ffffff` | `#1e2026` |
| `--surface-2` | `#f3f2ef` | `#272a31` |
| `--hover` | `#ecebe7` | `#2f333c` |
| `--pressed` | `#e1dfd9` | `#3a3f49` |
| `--line` | `#e3e1dc` | `#363a44` |
| `--line-strong` | `#7c8493` | `#6b7280` |
| `--text` | `#161b26` | `#eef1f6` |
| `--text-2` | `#3e4757` | `#c9d0db` |
| `--text-3` | `#596374` | `#a3acbb` |
| `--accent` | `#d98e04` | `#f2a81d` |
| `--on-accent` | `#161b26` | `#161b26` |
| `--accent-text` / `--focus` | `#855000` | `#f7c457` |
| `--accent-soft` | `#f8e4b4` | `#3d2c0c` |
| `--danger` | `#b10e1c` | `#ff8a8a` |
| `--danger-soft` | `#fdecec` | `#3b2327` |
| `--ok` | `#2d6638` | `#7fd18b` |

Raggi: `--r-xs 4px`, `--r-sm 6px`, `--r 10px`, `--r-lg 12px`. `--gap 8px`. Ombra solo per dialoghi: `0 12px 32px rgb(20 24 34 / 18%), 0 2px 8px rgb(20 24 34 / 8%)` (in scuro `0 12px 32px rgb(0 0 0 / 55%)`). Carattere: `"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif`; monospazio `"Cascadia Mono", Consolas, ui-monospace, "SF Mono", Menlo, monospace`.

## Da guardare in revisione

1. **Zoom al 200% e testo "più grande" nelle Impostazioni**: la finestra principale a 640×450 con `fontSize 200%` non scorre in orizzontale e i pulsanti della barra di stato restano raggiungibili. È coperto dal compito 3 (e2e).
2. **Colori forzati di Windows**: con `forced-colors: active` la cella selezionata, la zona corrente e il pulsante principale restano distinguibili (bordi `Highlight`/`ButtonText`). Coperto dal compito 1 (prova sul CSS) e dalla passata manuale del compito 7.
3. **Esecuzione in corso**: con il pulsante Ferma attivo la barra in alto non cambia larghezza (larghezza minima fissa del principale) e la barra di stato dice "In esecuzione". Coperto dal compito 2.
4. **Nome del progetto lunghissimo**: il riquadro del progetto lo taglia con i puntini e mostra il nome intero in `title`; i comandi non vanno a capo sotto. Coperto dal compito 2.
5. **Tabella delle automazioni stretta**: a 1024px i quattro pulsanti di riga possono andare a capo, ma non si sovrappongono e restano tutti visibili. Coperto dal compito 5.

---

### Compito 1: gettoni, carattere e controlli di base

**File:**
- Modifica: `src/renderer/src/style.css` (`@font-face` alle righe 10–57, `:root` e tema scuro alle righe 59–165, controlli di base, `forced-colors`)
- Elimina: `src/renderer/src/fonts/` (tutta la cartella, `OFL.txt` compreso)
- Modifica: `DESIGN.md` (frontmatter `colors`, `typography`, `rounded`, `spacing`, `components`, e il testo che parla di verde, polline e Atkinson)
- Crea: `tests/stile.test.ts`

**Interfacce:**
- Produce: i gettoni della tabella qui sopra, con quei nomi esatti. Classi dei pulsanti: `button` (piatto), `.is-primary` (pieno in miele), `.is-danger`. I compiti successivi usano solo questi nomi.

- [ ] **Passo 1: scrivere la prova che fallisce** in `tests/stile.test.ts`. Legge `src/renderer/src/style.css` con `readFileSync` e controlla:
  - `it('non usa più i vecchi gettoni')`: nessuna corrispondenza per `/--(honey|shell|pollen|wax|frame|ground|ink)\b/`;
  - `it('non carica font')`: nessun `@font-face` e nessun `.woff2`;
  - `it('ha i gettoni nuovi in chiaro e in scuro')`: `--grout`, `--surface`, `--accent`, `--accent-text`, `--focus`, `--text`, `--line-strong` compaiono almeno due volte ciascuno;
  - `it('il focus è di 3px nel colore del focus')`: il CSS contiene `outline: 3px solid var(--focus)`;
  - `it('resta il supporto ai colori forzati')`: contiene `@media (forced-colors: active)`;
  - `it('la radice non fissa la dimensione del testo')`: la regola `:root` non contiene `font-size: 13px`, e `body` contiene `font-size: 0.8125rem`.
- [ ] **Passo 2:** `npx vitest run tests/stile.test.ts`. Atteso: FAIL.
- [ ] **Passo 3: riscrivere i gettoni.** Togliere tutti gli `@font-face`. Rinominare in tutto il file `--honey`→`--accent`, `--honey-ink`→`--accent-text`, `--honey-soft`→`--accent-soft`, `--on-honey`→`--on-accent`, `--ink`→`--text`, `--ink-muted`→`--text-2`, `--ground`→`--grout`, `--line-soft`→`--line`, e il vecchio `--line`→`--line-strong`. `--honey-glow` si toglie: la zona corrente usa un bordo, non l'alone. Togliere `--shell*`, `--pollen*`, `--wax*`, `--frame*` e `--stage-light`; le regole del telaino che li usano si sistemano provvisoriamente con `--surface-2` e `--line-strong`, poi le rifà il compito 4. Aggiungere i valori della tabella per `:root`, per il tema scuro automatico e per `[data-theme='dark']`.
- [ ] **Passo 4: controlli di base.** `button`: senza bordo, sfondo trasparente, `--r-sm`, `min-height: 1.75rem` (≥ 24px), padding `0.25rem 0.625rem`, hover su `--hover`, pressione su `--pressed`. `.is-primary`: sfondo `--accent`, testo `--on-accent`, grassetto. `.is-danger`: testo `--danger`, hover `--danger-soft`. Campi (`input`, `select`, `textarea`): bordo 1px `--line-strong`, `--r-sm`, `min-height: 1.75rem`. `label`/`legend`: 0.75rem semigrassetto `--text-2`. `fieldset`: bordo 1px `--line`, `--r`. `:focus-visible` con `outline: 3px solid var(--focus); outline-offset: 2px`. Nei `forced-colors`, `.is-primary` ha `border: 2px solid ButtonText`. Bisogna poi cercare nel JSX le classi che oggi fanno da pulsante principale o di pericolo (`bar-primary`, `danger`…) e aggiungere `is-primary` / `is-danger`, senza togliere le classi che le prove usano.
- [ ] **Passo 5: eliminare la cartella dei font** e verificare che `npm run build` passi (nessun import la usa più).
- [ ] **Passo 6:** `npx vitest run tests/stile.test.ts && npm test && npm run typecheck`. Atteso: tutto PASS.
- [ ] **Passo 7: aggiornare `DESIGN.md`** con gettoni, carattere e componenti nuovi. Togliere la storia del guscio verde e del polline, e tenere il miele come unico accento.
- [ ] **Passo 8: commit** con il messaggio `Interfaccia: gettoni e controlli sul modello di Tassello, il miele unico accento`.

### Compito 2: barra in alto a riquadri e barra di stato

**File:**
- Modifica: `src/renderer/src/experience/AppBar.tsx`
- Crea: `src/renderer/src/experience/StatusBar.tsx`
- Modifica: `src/renderer/src/App.tsx` (montaggio alle righe 1192–1205)
- Modifica: `src/renderer/src/i18n.ts` (chiavi `it` ed `en`)
- Modifica: `src/renderer/src/style.css` (`.app-bar`, `.status-bar`)
- Modifica: `tests/experience.test.tsx`
- Crea: `tests/status-bar.test.tsx`

**Interfacce:**
- Consuma: `.is-primary` e i gettoni del compito 1. `actions.automations`, `actions.experience` e `actions.settings` da `App.tsx`. `RunView['status']` da `experience/runView.ts`.
- Produce:
  ```ts
  export type BarCommand = 'palette' | 'add' | 'run' | 'stop'
  export type StatusCommand = 'experience' | 'automations' | 'settings'
  export function StatusBar(props: {
    t: Translate
    run: RunView['status'] | 'waiting'
    problems: number
    ui: Settings['ui']
    hint: string                // il testo di zones.hint, mostrato discreto
    onCommand: (command: StatusCommand) => void
  }): JSX.Element
  ```
  Nuove chiavi i18n (it / en): `status.label` "Barra di stato" / "Status bar"; `status.idle` "Pronto" / "Ready"; `status.running` "In esecuzione" / "Running"; `status.waiting` "In attesa di te" / "Waiting for you"; `status.problems.none` "Nessun problema" / "No problems"; `status.problems.one` "1 problema" / "1 problem"; `status.problems.other` "{n} problemi" / "{n} problems"; `status.automations` "Automazioni" / "Automations". Per `done`, `stopped` e `failed` la barra dice `status.idle`, perché il risultato lo annuncia già il Registro.

- [ ] **Passo 1: scrivere le prove che falliscono.**
  - In `tests/experience.test.tsx`, la prova "la barra in alto ha nomi chiari…" controlla anche che i pulsanti del gruppo "Comandi principali" siano esattamente, in ordine, `/Tutti i comandi/`, `/Aggiungi modulo/`, `/Esegui/`.
  - In `tests/status-bar.test.tsx`:
    - `it('ha Esperienza, Automazioni e Impostazioni con i nomi di prima')`: `getByRole('group', { name: 'Barra di stato' })` contiene i pulsanti `Passa all’esperienza essenziale`, `Automazioni`, `Impostazioni`; cliccare il primo porta `document.documentElement.dataset.ui` a `'essential'` e il nome diventa `Passa all’esperienza visiva`.
    - `it('dice lo stato e i problemi senza essere una regione live')`: il testo contiene `Pronto` e il numero dei problemi del progetto di prova; nessun antenato del footer e nessun suo discendente ha `aria-live` o `role="status"`.
    - `it('F6 la salta')`: premendo F6 dalla prima zona per sei volte, il fuoco non è mai dentro `footer.status-bar` (stesso schema della prova F6 in `tests/experience.test.tsx:144`).
    - `it('un nome di progetto lunghissimo non spinge via i comandi')`: con un progetto di 200 caratteri, `.project-name` ha `title` uguale al nome intero.
- [ ] **Passo 2:** `npx vitest run tests/status-bar.test.tsx tests/experience.test.tsx`. Atteso: FAIL.
- [ ] **Passo 3: `AppBar`.** Togliere i pulsanti `experience` e `settings` e la prop `ui`. Struttura a tre riquadri: `.bar-tile.brand` (marchio e `h1`), `.bar-tile.project` (nome con `title` e `text-overflow: ellipsis`, stato "modifiche non salvate" sotto, in piccolo), `.bar-tile.bar-actions` (il gruppo). Il pulsante Esegui/Ferma ha `is-primary` e una `min-width` fissa.
- [ ] **Passo 4: `StatusBar`.** È un `<footer className="status-bar">` con un `<div role="group" aria-label={t('status.label')}>` che contiene a sinistra le pillole di testo (stato, problemi, suggerimento `aria-hidden="true"`) e a destra i tre pulsanti. Il pulsante Esperienza usa `bar.toEssential` / `bar.toVisual` e Impostazioni usa `bar.settings`, così i nomi restano quelli di prima.
- [ ] **Passo 5: `App.tsx`.** Montare `StatusBar` come ultimo figlio di `<main>`, dopo `.zones`. `run` vale `'waiting'` se c'è `inputRequest || review || stepAsk || unknownAsk`, altrimenti `runView.status`; `problems` è `problems.length`. Il `<p className="zones-hint">` resta dov'è, ma diventa `visually-hidden`: per lo screen reader non cambia nulla.
- [ ] **Passo 6: CSS.** `main` diventa una colonna flessibile alta `100vh` con `gap: var(--gap)` e `padding: var(--gap)`, su sfondo `--grout`. `.bar-tile` e la barra di stato hanno sfondo `--surface` e `--r`. La barra di stato è alta circa 2rem e i suoi pulsanti sono piatti.
- [ ] **Passo 7:** `npm test && npm run typecheck`. Atteso: PASS. Aggiornare le altre prove che cercavano Esperienza o Impostazioni nel gruppo "Comandi principali" (`grep -rn "Comandi principali" tests e2e`).
- [ ] **Passo 8: commit** con il messaggio `Interfaccia: barra in alto a riquadri e barra di stato`.

### Compito 3: zone a riquadri e una sola disposizione

**File:**
- Modifica: `src/renderer/src/style.css` (zone, righe 265–335)
- Crea: `e2e/finestra-principale.spec.ts`

**Interfacce:**
- Consuma: i gettoni del compito 1 e la struttura di `main` del compito 2. Gli aiuti `avviaArnia`, `chiudiArnia`, `finiteLeAnimazioni` e `apriProgetto` vengono da `e2e/support/arnia.ts`.

- [ ] **Passo 1: scrivere la prova e2e** `e2e/finestra-principale.spec.ts`. Per ogni `ui` (`visual`, `essential`) e ogni `tema` (`light`, `dark`), con `reducedMotion: 'reduce'` e un progetto d'esempio aperto:
  - axe senza violazioni nuove (stessa funzione `controlla` e stesse `NOTE` di `e2e/accessibilita.spec.ts`, da spostare in `e2e/support/axe.ts` e importare da tutti e due i file);
  - schermata in `test-results/schermate-finestra/principale-${ui}-${tema}.png`;
  - a 1440×900, i riquadri delle zone `library`, `properties` e `diagram` hanno un `top` uguale con tolleranza di 1px, e `library.right < diagram.left < properties.left`.

  In più `test('al 200% la finestra scorre in verticale e mai in orizzontale')`: a 640×450 con `fontSize = '200%'`, `document.documentElement.scrollWidth <= clientWidth`; il pulsante `Impostazioni` della barra di stato, una volta che ha il fuoco, è `toBeInViewport()`; schermata `principale-zoom-200.png`.
- [ ] **Passo 2:** `npm run build && npx playwright test e2e/finestra-principale.spec.ts`. Atteso: FAIL sulla disposizione dell'esperienza essenziale (oggi scorre come un documento).
- [ ] **Passo 3: CSS delle zone.** `section` diventa un riquadro: sfondo `--surface`, nessun bordo, `--r-lg`, nessuna ombra, padding `0.5rem 0.75rem`. `section > h2` passa a 0.8125rem grassetto, si toglie `::before` (il pallino esagonale) e prende un divisore 1px `--line` sotto. `section[data-current]` ha `box-shadow: inset 0 0 0 2px var(--accent)`; nei `forced-colors` diventa `outline: 2px solid Highlight`. `.zones` ha `gap: var(--gap)`, senza padding proprio (lo dà `main`), con `flex: 1; min-height: 0`. Le regole `@media (min-width: 72rem)` oggi scritte per `:root[data-ui='visual']` valgono per tutte e due le esperienze (togliere il prefisso), e il blocco `:root[data-ui='essential'] .zones` a due colonne si elimina. Sotto i 72rem: una colonna, `main` con `height: auto` e scorrimento della pagina.
- [ ] **Passo 4:** `npm run build && npx playwright test e2e/finestra-principale.spec.ts e2e/accessibilita.spec.ts e2e/tasti.spec.ts`. Atteso: PASS.
- [ ] **Passo 5: commit** con il messaggio `Interfaccia: le zone come riquadri sulla fuga, stessa disposizione nelle due esperienze`.

### Compito 4: via il polline, telaino neutro con i segni degli stati

**File:**
- Elimina: `src/renderer/src/experience/pollen.ts`
- Modifica: `src/renderer/src/experience/Telaino.tsx:12,175–200`, `src/renderer/src/zones/Tree.tsx:9,25,128`, `src/renderer/src/zones/Library.tsx:4,98`
- Modifica: `src/renderer/src/style.css` (telaino, righe 449–515; diagramma statico, righe 436–447; ogni regola su `[data-pollen]`)
- Modifica: `tests/experience.test.tsx`

- [ ] **Passo 1: scrivere le prove che falliscono** in `tests/experience.test.tsx`:
  - `it('nessun colore di polline')`: dopo il render, `document.querySelector('[data-pollen]')` è `null`;
  - `it('una cella con un problema ha il segno ! oltre al colore')`: con un progetto che ha un problema sul modulo X, `figure.telaino [data-module="X"] .cell-mark` esiste e ha testo `!`, mentre le celle senza problemi non hanno `.cell-mark`.
- [ ] **Passo 2:** `npx vitest run tests/experience.test.tsx`. Atteso: FAIL.
- [ ] **Passo 3: codice.** Togliere `pollenOf` e gli attributi `data-pollen`. In `Telaino.tsx`, dentro il `<g>` della cella, quando `props.troubled.has(c.id)`, aggiungere `<text className="cell-mark" x={c.cx + R * 0.55} y={c.cy - R * 0.45} textAnchor="middle">!</text>`.
- [ ] **Passo 4: CSS del telaino.**
  - Palco: sfondo `--surface-2`. Cornice e cera: grigi caldi tenui (`--line` e `--surface-2`), senza legno.
  - `.cell-rim`: `--surface` con bordo `--line-strong`.
  - `.is-selected .cell-rim`: bordo `--accent` di 5px.
  - `.run-running` e `.is-current .cell-fill`: `--accent`, con `.cell-name` in `--on-accent`.
  - `.has-problem .cell-rim`: bordo `--danger` di 3px; `.cell-mark`: grassetto `--danger`.
  - Testi `.cell-name` e `.cell-type` nel carattere di sistema.
  - Il diagramma statico (`.diagram-node`) segue le stesse regole.
  - Api invariate.
- [ ] **Passo 5:** `npm test && npm run typecheck && npm run lint`. Atteso: PASS.
- [ ] **Passo 6: commit** con il messaggio `Interfaccia: il telaino senza polline, ogni stato con un segno oltre al colore`.

### Compito 5: pannello delle automazioni

**File:**
- Modifica: `src/renderer/src/style.css` (pannello, righe 636–760)
- Modifica: `src/renderer/src/panel/AutomationsTab.tsx:108` (solo classi, se servono)
- Modifica: `e2e/pannello-automazioni.spec.ts`

- [ ] **Passo 1: scrivere la prova che fallisce** in `e2e/pannello-automazioni.spec.ts`: `test('a 1440px le azioni di una riga stanno su una riga sola')`. Nella riga di "Riepilogo mattino" l'interruttore e i quattro pulsanti hanno tutti lo stesso `boundingBox().y`, con tolleranza di 2px. Poi, a 1024px, nessuna coppia di questi pulsanti ha i riquadri sovrapposti.
- [ ] **Passo 2:** `npm run build && npx playwright test e2e/pannello-automazioni.spec.ts`. Atteso: FAIL.
- [ ] **Passo 3: CSS.**
  - `.panel` usa la stessa fuga e gli stessi riquadri della finestra principale.
  - `.panel-head` diventa una barra neutra a riquadro, senza verde.
  - `.panel-tabs [role=tab]`: 0.8125rem; la scheda con `aria-selected=true` ha una sottolineatura di 2px `--accent` e il testo `--text`, le altre `--text-2`.
  - Tabella: righe con padding verticale 0.375rem, intestazioni 0.75rem `--text-3`, divisori 1px `--line`, `white-space: nowrap` sulle colonne brevi (Stato, date).
  - `.row-actions`: `display: flex; flex-wrap: wrap; gap: 0.25rem`, pulsanti piatti piccoli; via la `min-width: 17rem`.
  - "Ferma tutto" resta `.is-danger` con bordo 1px `--danger`, perché deve vedersi anche quando è a riposo.
- [ ] **Passo 4:** `npx playwright test e2e/pannello-automazioni.spec.ts e2e/pannello-vero.spec.ts`. Atteso: PASS, con le schermate rigenerate in `test-results/schermate-automazioni/`.
- [ ] **Passo 5: commit** con il messaggio `Interfaccia: il pannello delle automazioni compatto`.

### Compito 6: finestre di dialogo e moduli

**File:**
- Modifica: `src/renderer/src/style.css` (`.backdrop`, `dialog`/`[role=dialog]`, `.dialog-actions`, `.chat`, `.preview`, `.form-summary`, `.mail-confirm`, `.unknown-args`, `.field-error`)

- [ ] **Passo 1:** prendere come riferimento le schermate attuali dei dialoghi, generate da `e2e/accessibilita.spec.ts` (Impostazioni, Guida rapida, Tutti i comandi) e dal modulo del pannello.
- [ ] **Passo 2: CSS.**
  - Velatura `rgb(16 22 34 / 16%)` in chiaro e `rgb(0 0 0 / 45%)` in scuro.
  - Finestra con sfondo `--surface`, `--r-lg`, l'ombra dei dialoghi, padding `1rem 1.25rem`, larghezza massima `40rem`.
  - Titolo 0.9375rem grassetto.
  - `.dialog-actions` allineata a destra, con l'azione principale `is-primary`.
  - Riquadri interni (`.chat`, `.preview`, `.mail-confirm`, `.unknown-args`) con bordo 1px `--line` e `--r`.
- [ ] **Passo 3:** `npm run build && npx playwright test e2e/accessibilita.spec.ts e2e/pannello-automazioni.spec.ts`. Atteso: PASS, nessun contrasto sotto AA.
- [ ] **Passo 4: commit** con il messaggio `Interfaccia: finestre di dialogo e moduli sul modello di Tassello`.

### Compito 7: verifica completa e prima/dopo

- [ ] **Passo 1:** `npm run typecheck && npm test && npm run lint && npm run build && npm run e2e`. Atteso: tutto verde.
- [ ] **Passo 2:** su elitedesk (Windows, `C:\Tests\arnia`) aprire Arnia con il contrasto elevato di Windows attivo e controllare a vista: zona corrente, cella selezionata, pulsante principale, scheda attiva del pannello. Annotare l'esito in `docs/rapporto-qualita.md`.
- [ ] **Passo 3:** mandare alla persona le schermate dopo (finestra principale chiara e scura, essenziale, zoom 200%, pannello).
- [ ] **Passo 4: commit** con il messaggio `Restyle: verifica e rapporto`.
