# Rapporto di qualità: lint, copertura, prove end-to-end

Stato al 10 dicembre 2026, dopo l'introduzione di ESLint, della copertura e delle prove end-to-end (PIANO.md, 1.24). Serve a chi corregge il codice: elenca che cosa i nuovi controlli hanno trovato e che cosa resta da decidere.

## Come si lanciano

| Controllo | Comando | In CI |
|---|---|---|
| Tipi | `npm run typecheck` | Blocca |
| Lint | `npm run lint:prepara` la prima volta, poi `npm run lint` | Solo avviso, finché gli errori qui sotto non sono corretti |
| Copertura | `npm run coverage` (rapporto HTML in `coverage/`) | Blocca sotto le soglie |
| Prove end-to-end | `npm run build`, poi `npm run e2e` | Blocca, su Windows, macOS e Linux |
| Pacchetto avviabile | `ARNIA_PACCHETTO=<eseguibile> npx playwright test e2e/pacchetto.spec.ts` | Nei tag di release |

Non c'è CI in remoto (decisione del 10 dicembre 2026): GitHub Actions è disattivato e i workflow partono solo a mano. La colonna "In CI" dice che cosa farebbe il workflow se venisse avviato; nella pratica questi comandi si eseguono in locale, su Mac e su Windows, prima di ogni commit.

Il lint vive in `tools/lint` con le sue dipendenze: le regole di typescript-eslint che leggono i tipi richiedono TypeScript fino alla 6.0, mentre il progetto è compilato con TypeScript 7. Quando typescript-eslint supporterà TypeScript 7 si potrà riportare tutto nella radice.

## Lint: errori per cartella

102 errori, nessun avviso. `src/main`, `src/shared`, `src/preload`, `e2e` e i file di configurazione sono puliti, comprese le promesse non attese (`no-floating-promises`) e le importazioni vietate in renderer e shared.

### src/renderer: 25 errori

| Regola | Quanti | Dove | Che cosa fare |
|---|---|---|---|
| jsx-a11y/no-noninteractive-element-to-interactive-role | 8 | App.tsx 2632, 2636, 2699, 2725; Chat.tsx 79, 83; Dialog.tsx 141, 145 | Sono `ul`/`li` con `role="tree"`, `treeitem`, `listbox`, `option`: lo schema ARIA è corretto, ma la regola strict vorrebbe `div`. Da decidere nel ridisegno: passare a `div` oppure spegnere la regola per questi elementi con un commento che spiega perché. |
| jsx-a11y/no-noninteractive-tabindex | 6 | App.tsx 1653, 1825, 1831, 2046, 2070, 2411 | Regioni e testi resi raggiungibili per F6 o per la lettura. Se servono solo a ricevere il fuoco da programma, `tabIndex={-1}` basta e la regola tace. |
| react-hooks/set-state-in-effect | 4 | App.tsx 250, 264, 408; Chat.tsx 45 | Stato derivato calcolato in un effetto: rende due volte. Da calcolare durante il rendering o con una `key`. |
| react-hooks/refs | 2 | App.tsx 1284, 2459 | Lettura di `ref.current` durante il rendering. |
| react-hooks/immutability | 1 | App.tsx 2475 | Modifica di un valore ricevuto come prop. |
| @typescript-eslint/no-misused-promises | 1 | App.tsx 2339 | Una funzione asincrona passata a un attributo che si aspetta `void`: un errore andrebbe perso. Avvolgere con `() => void fn()` e gestire l'errore. |
| jsx-a11y/click-events-have-key-events | 1 | App.tsx 2697 | Clic senza equivalente da tastiera sullo stesso elemento: verificare che la tastiera sia gestita dal contenitore. |
| jsx-a11y/no-noninteractive-element-interactions | 1 | Dialog.tsx 43 | Gestore di tasti su un elemento non interattivo (probabilmente il contenitore della finestra per Esc). |
| no-irregular-whitespace | 1 | App.tsx 227 | Uno spazio non standard nel sorgente. |

### tests: 77 errori

Tutti `testing-library/no-node-access`: le prove usano `container.querySelector`, `.closest()`, `.parentElement` invece delle query per ruolo e nome. Distribuzione: templates 12, app 11, approval 6, powers 6, run 6, chat 4, errors 4, knowledge-ui 4, sub 4, cases 3, usage 3, agent 2, closing 2, control 2, mcp-ui 2, step 2, describe 1, services 1, settings 1, variables 1. Conviene correggerle insieme al ridisegno dell'interfaccia, perché sono proprio le prove che si romperanno quando cambierà la struttura del DOM.

## Copertura

Prima misura: righe 82,6%, rami 75,4%, istruzioni 80,5%, funzioni 77,2% (esclusa `src/main/prova-tasti.ts`, la prova manuale). Soglie iniziali: righe 80, rami 75. I rami sono appena sopra la soglia.

A 0%: `src/main/index.ts` (dentro ci sono ancora le prove ARNIA_PROVA, ormai sostituite da `e2e/`), `src/main/services.ts`, `src/preload/index.ts`, `src/renderer/src/main.tsx`; `src/renderer/src/services.ts` all'8%. Questi file sono esercitati dalle prove end-to-end, che però non entrano nella misura. Le soglie per cartella (per esempio `src/shared` a 95% righe e 89% rami, già raggiunti oggi) si alzano quando il codice delle altre sessioni si è assestato.

## Prove end-to-end

15 prove in `e2e/` (una, `pacchetto.spec.ts`, parte solo con `ARNIA_PACCHETTO`). Sul Mac, in locale, passano tutte; in 3 giri completi più 42 ripetizioni delle prove di esecuzione c'è stato un solo fallimento, non riprodotto (il fuoco non è arrivato sul campo della domanda dopo F5 entro 10 secondi). In CI ogni prova ha un secondo tentativo, e i tentativi riusciti al secondo giro compaiono come "flaky" nel rapporto.

Scelte:

- L'app è avviata da `out/` con una cartella dei dati temporanea (`ARNIA_DATI`) e la lingua forzata a italiano.
- Le finestre di sistema per aprire, salvare e scegliere cartelle sono sostituite con `electronApp.evaluate()`, senza le variabili ARNIA_FILE e ARNIA_CARTELLA.
- Il modello è un finto servizio compatibile OpenAI (`e2e/support/finto-modello.ts`) che risponde in streaming e, quando può, chiede di scrivere un file.
- Gli elementi si scelgono per ruolo e nome accessibile; le scorciatoie usano `ControlOrMeta`, cioè Cmd sul Mac.

### Che cosa hanno trovato

1. **axe, `label-content-name-mismatch` (WCAG 2.5.3, 16 elementi).** Le opzioni della Libreria moduli e i nodi della Struttura hanno un nome accessibile con il punto ("Ingresso. Chiede…") e un testo visibile senza ("Ingresso Chiede…"). Per ora è una violazione nota, annotata nel rapporto delle prove: una violazione nuova fa fallire la prova. Va tolta da `NOTE` in `e2e/accessibilita.spec.ts` quando il renderer la corregge.
2. **axe, contrasto da verificare a mano.** In Chromium vero il contrasto è controllato e passa, ma 8 elementi della schermata principale e 3 della Guida rapida risultano "incerti" (di solito testo sopra sfondi sovrapposti). Sono annotati, non fanno fallire.
3. **Fuoco dopo l'eliminazione di un modulo.** Dopo Canc il fuoco passa per un attimo al documento e poi torna nella Struttura: un F6 premuto in quell'istante finisce nella zona sbagliata. La prova aspetta che il fuoco torni; per una persona è difficile accorgersene, ma uno screen reader potrebbe annunciare il documento.
4. **Cmd+A nel campo di rinomina, sul Mac.** Inviato da Playwright non seleziona il testo (il comando passa dal menu Modifica di macOS, che le prove non attraversano). La prova sostituisce il testo con `fill()`; con la tastiera vera, su un Mac, va verificato a mano nella prova con VoiceOver.

## Pacchetti

`npm run pacchetto:mac` produce dmg e zip per arm64 e x64 con firma ad-hoc; `npm run pacchetto:win` l'installatore NSIS assistito (x64 e arm64). Il renderer è minificato (da 1,06 MB a 523 KB) e l'archivio dell'app contiene solo `out/` (632 KB invece di 14 MB). Manca un'icona: si usa quella di Electron.
