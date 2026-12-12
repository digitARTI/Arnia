# Linguaggio comune, prima tappa (editor): piano di implementazione

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** dare all'editor di Arnia il linguaggio comune approvato: sei famiglie di moduli con colore e icona, la scheda "riceve → fa → consegna", le parole nuove (consegna a, strada, Domanda, Risposta), il nuovo peso delle zone e la regola del miele.

**Architecture:**
- I dati del linguaggio stanno in `src/shared/`: famiglie, schede e segni. Sono funzioni pure, provate senza interfaccia.
- L'interfaccia li usa con pochi componenti condivisi: `FamilyIcon`, `ModuleCard` e `ModuleChooser`. Libreria, Aggiungi modulo, Struttura, diagramma, Proprietà e Registro li riusano.
- Le parole cambiano in `i18n.ts` e nelle etichette di `modules.ts`, senza toccare il formato dei progetti.

**Tech Stack:** Electron, React 19, TypeScript, Vitest con Testing Library, Playwright `_electron` con axe.

**Spec:** `docs/superpowers/specs/2026-12-12-linguaggio-comune-design.md` (approvato). Analisi: `docs/redesign-analisi.md`.

## Global Constraints

- Node v24: `export PATH=~/.nvm/versions/node/v24.21.0/bin:$PATH` prima di ogni comando npm/npx.
- Nessuna dipendenza nuova. Nessuna CI remota: tutto si verifica in locale (`npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, `npm run e2e`).
- Il formato dei progetti non cambia: `type` dei moduli (`input`, `output`, …), id delle porte (`yes`, `no`, `first`, `second`, `other`, `approved`, `rejected`, `error`) e campi restano identici. I nomi dati dall'utente ai moduli non si toccano.
- Le prove e2e non toccano mai `~/Documents/Arnia`: `ARNIA_PROGETTI` punta sempre a una cartella temporanea.
- Lint: valgono le regole react-hooks del compilatore. Gli unici errori ammessi sono i `testing-library/no-node-access` già presenti nelle prove.
- Ogni segno visivo nuovo ha un equivalente a parole, e niente si capisce solo dal colore. Contrasto: almeno 3:1 per icone e segni, 4.5:1 per il testo, nel tema chiaro e in quello scuro. Con i colori forzati le icone sono in `CanvasText`.
- Lo screen reader dice la famiglia nella scheda e nei titoli dei gruppi della Libreria. Nelle righe della Struttura, negli annunci del diagramma e nei passi del Registro la dice solo con `verbosity === 'detailed'`.
- I segni ("Chiede il permesso", "Usa internet o il computer", "Resta sul computer") si calcolano dai dati del modulo (`permissions`, `sideEffects`, `dataMayLeaveDevice`, servizio scelto, progetto incluso). Nessuna tabella scritta a mano.
- Il miele (`--accent*`) vuol dire solo tre cose: Esegui e azione principale; ciò che ha lavorato (celle finite, risultato); dove sei (contorno del modulo scelto e del fuoco). Le righe scelte nelle liste hanno un filetto a sinistra, non un riempimento.
- Ordine di F6 invariato: library, structure, properties, problems, log, diagram. Una zona che non c'è viene saltata.
- I testi italiani seguono lo stile dei testi esistenti: frasi brevi, seconda persona, niente gergo.

## Review Focus

1. **Segni che cambiano con la configurazione:**
   - un Modello che passa da un servizio sul computer a uno in rete deve cambiare subito il segno nelle Proprietà, da "Resta sul computer" a "Usa internet o il computer";
   - un Sotto-agente il cui progetto incluso contiene "Salva in un file" deve mostrare "Chiede il permesso";
   - un Agente con "Può scrivere file" spento non deve mostrarlo.
2. **Problemi che spariscono con il fuoco dentro:** si corregge l'ultimo problema mentre il fuoco è nella zona Problemi, e la zona sparisce. Il fuoco va al campo appena corretto, oppure alla zona Proprietà, e mai al `body`.
3. **Nomi lunghi e testo grande:** un modulo con un nome di 60 caratteri, al 200% e con una finestra di 640px. Le righe della Libreria e della Struttura e le pastiglie delle strade vanno a capo, senza scorrimento orizzontale e senza testo coperto.
4. **Tema scuro e colori forzati:** le sei icone di famiglia sono distinguibili e rispettano il contrasto nel tema scuro; con i colori forzati restano visibili come icone `CanvasText`.
5. **Progetti vecchi:** un progetto salvato con moduli chiamati "Ingresso" e "Uscita" si apre identico e si esegue. Il tipo si mostra come "Domanda" e "Risposta". Il modulo "Ingresso" mostra "Ingresso · Domanda", e il nome dell'utente non cambia.

---

### Task 1: Le famiglie (dati, gettoni, icone)

**Files:**
- Create: `src/shared/families.ts`
- Modify: `src/renderer/src/experience/Icons.tsx` (aggiungere `FamilyIcon`)
- Modify: `src/renderer/src/style.css` (gettoni `--fam-*` giorno e sera, regola per i colori forzati)
- Test: `tests/families.test.ts`, `tests/family-colors.test.ts`

**Interfaces:**
- Produces:
  - `type Family = 'starts' | 'thinks' | 'paths' | 'acts' | 'answers' | 'compose'`;
  - `FAMILIES: readonly { id: Family; label: Localized }[]`, nell'ordine della spec;
  - `familyOf(type: string): Family`;
  - `FamilyIcon({ family }: { family: Family })`: svg `aria-hidden`, con classe `fam-icon fam-<id>`.

- [ ] **Step 1: prove che falliscono.** In `tests/families.test.ts`:
  - `FAMILIES.map(f => f.label.it)` vale `['Parte', 'Pensa', 'Decide la strada', 'Agisce', 'Risponde', 'Componi e riusa']`, e l'inglese `['Starts', 'Thinks', 'Picks the path', 'Acts', 'Answers', 'Compose & reuse']`;
  - ogni tipo in `builtinModules` ha una famiglia, e le famiglie corrispondono alla tabella della spec, sezione 1. Per esempio `familyOf('router') === 'paths'`, `familyOf('saveFile') === 'acts'`, `familyOf('loop') === 'compose'`, `familyOf('knowledge') === 'thinks'`;
  - un tipo sconosciuto dà `'compose'`.

  In `tests/family-colors.test.ts`:
  - legge `src/renderer/src/style.css` e ne estrae, per il blocco del giorno (`:root {`) e per quello della sera (`:root:not([data-theme='light'])` dentro `prefers-color-scheme: dark`, e `[data-theme='dark']`), i valori `--fam-<id>` (segno) e `--fam-<id>-soft` (fondo) delle sei famiglie;
  - controlla che ogni segno abbia un contrasto di almeno 3:1 sia sul suo fondo sia su `--surface`;
  - la funzione di contrasto (luminanza relativa WCAG) sta nella prova.
- [ ] **Step 2:** `npx vitest run tests/families.test.ts tests/family-colors.test.ts`. Expected: FAIL (modulo mancante, gettoni assenti).
- [ ] **Step 3: il codice.**
  - Scrivere `families.ts`, con la mappa tipo → famiglia presa dalla tabella della spec.
  - Aggiungere i gettoni in `style.css`: per il giorno i valori della spec; per la sera, gli stessi toni schiariti per il segno e scuriti per il fondo, fino a passare la prova.
  - Aggiungere `@media (forced-colors: active) { .fam-icon { color: CanvasText; background: Canvas; } }`.
  - Aggiungere `FamilyIcon` in `Icons.tsx`, con sei disegni al tratto (`viewBox 0 0 20 20`, lo stesso tratto delle altre icone), dalle idee della spec: freccia che entra, scintilla, bivio, documento con freccia, bandiera, due blocchi uniti.
  - Il fondo dell'icona è `var(--fam-<id>-soft)`, il segno `var(--fam-<id>)`, gli angoli `var(--r-xs)`.
- [ ] **Step 4:** stesse prove. Expected: PASS.
- [ ] **Step 5: commit** "Linguaggio comune: le famiglie dei moduli".

### Task 2: La scheda del modulo e i segni

**Files:**
- Create: `src/shared/module-card.ts`
- Create: `src/renderer/src/zones/ModuleCard.tsx`
- Modify: `src/renderer/src/i18n.ts` (chiavi `card.*`, `sign.*`)
- Test: `tests/module-card.test.ts`, `tests/module-card-view.test.tsx`

**Interfaces:**
- Consumes: `familyOf`, `FAMILIES`, `FamilyIcon` (Task 1); `definitionOf`, `embedded`, `builtinModules` (`src/shared/modules.ts`).
- Produces:
  - `type Card = { receives: Localized; does: Localized; delivers: Localized; short: Localized }`;
  - `cardOf(type: string): Card`;
  - `type Sign = 'asks' | 'network' | 'local'`;
  - `signsOfType(type: string): Sign[]`, il caso peggiore, per la Libreria;
  - `signsOf(module: { type: string; config: Record<string, unknown> }, ctx: { localProfile: (id: string) => boolean }): Sign[]`, per le Proprietà;
  - `ModuleCard({ t, lang, type, name?, signs, conditional })`: la scheda visibile, più un testo per lo screen reader.

- [ ] **Step 1: prove che falliscono** in `tests/module-card.test.ts`:
  - Ogni tipo in `builtinModules` ha una scheda con `receives`, `does`, `delivers` e `short` non vuoti, in it e in en.
  - `cardOf('condition').delivers.it` contiene `strada Sì` e `No`.
  - `signsOfType`:
    - `saveFile` contiene `'asks'` e `'local'`;
    - `model` contiene `'network'`;
    - `emailDraft` contiene `'asks'` e `'network'`;
    - `condition` è vuoto, perché "Resta sul computer" si mostra solo per Conoscenza e per la famiglia Agisce.
  - `signsOf` per Modello:
    - con un servizio che `localProfile` riconosce come locale dà `['local']`;
    - con un servizio in rete dà `['network']`.
  - `signsOf` per Agente:
    - con `config.write === false` non contiene `'asks'`;
    - con `config.write === true` sì. Il nome del campo va verificato in `modules.ts`, nella definizione `agent`.
  - `signsOf` per Sotto-agente, con `config.project` uguale a un progetto che contiene un `saveFile`, contiene `'asks'`. I segni dei progetti inclusi si sommano senza ripetizioni.

  In `tests/module-card-view.test.tsx`:
  - `ModuleCard` per `condition` mostra il titolo, la riga "Decide la strada" e le tre righe Riceve / Fa / Consegna;
  - il testo nascosto per lo screen reader è "Condizione, decide la strada. Riceve un testo. Fa: controlla se è vero ciò che chiedi. Consegna il testo, sulla strada Sì oppure No.";
  - con `conditional: true` il segno `asks` si legge "Può chiedere il permesso"; con `false` si legge "Chiede il permesso";
  - con `name="Salva il riassunto"` il titolo è il nome e la riga sotto è "Salva in un file · Agisce";
  - axe non trova violazioni.
- [ ] **Step 2:** `npx vitest run tests/module-card.test.ts tests/module-card-view.test.tsx`. Expected: FAIL.
- [ ] **Step 3: il codice.**
  - I testi delle schede partono dalla tabella della spec, sezione 2. Si correggono solo dove contraddicono il comportamento del modulo in `modules.ts`.
  - I segni si calcolano dai dati:
    - `asks` se `sideEffects` oppure se il modulo può scrivere file (`files.write`);
    - `network` se `dataMayLeaveDevice`, oppure se usa un servizio non locale;
    - `local` solo per `knowledge` e per la famiglia `acts`, se non c'è `network`.
  - Nelle Proprietà, Agente e Modello guardano la configurazione: il servizio scelto e il campo di scrittura.
  - `ModuleCard` mostra le tre righe come `<dl>`, e i segni come pastiglie con icona `aria-hidden` e testo visibile. Il testo per lo screen reader è un `<p className="visually-hidden">`, e le righe visibili sono `aria-hidden`, così la scheda si sente una volta sola.
- [ ] **Step 4:** stesse prove. Expected: PASS.
- [ ] **Step 5: commit** "Linguaggio comune: la scheda del modulo e i segni".

### Task 3: Libreria "Moduli" e Aggiungi modulo con un solo componente

**Files:**
- Create: `src/renderer/src/zones/ModuleChooser.tsx`
- Modify: `src/renderer/src/zones/Library.tsx` (diventa un involucro di `ModuleChooser`)
- Modify: `src/renderer/src/dialogs/ModuleDialogs.tsx` (`addDialog` usa `ModuleChooser` dentro `Dialog`)
- Modify: `src/renderer/src/i18n.ts` (`zone.library` → "Moduli" / "Modules", `library.*`)
- Modify: `src/renderer/src/style.css`
- Test: modificare `tests/library.test.tsx` (o il file che prova la Libreria oggi: `grep -l "Cerca un modulo" tests`) e le prove di "Aggiungi modulo"

**Interfaces:**
- Consumes: `FAMILIES`, `familyOf`, `FamilyIcon`, `cardOf`, `signsOfType`, `ModuleCard`.
- Produces: `ModuleChooser({ lang, t, onAdd, autoFocusSearch? })`.

- [ ] **Step 1: prove che falliscono.**
  - La zona si chiama "Moduli".
  - L'elenco (`listbox`) contiene un gruppo (`role="group"`, `aria-label`) per ogni famiglia, nell'ordine, e ogni opzione è nel gruppo della sua famiglia.
  - Ogni opzione ha come nome accessibile "Nome. riga breve", per esempio "Condizione. manda il testo su una di due strade".
  - Sotto l'elenco c'è la scheda del modulo scelto, che cambia con le frecce, con i segni al condizionale.
  - La ricerca filtra anche dentro le famiglie, e i gruppi vuoti spariscono.
  - Il suggerimento sui tasti è collegato con `aria-describedby` ma non si vede (classe `visually-hidden`).
  - Invio aggiunge il modulo, come oggi.
  - "Aggiungi modulo" (Cmd+Maiusc+A) apre una finestra con lo stesso elenco a gruppi e la stessa scheda. Invio aggiunge il modulo e chiude la finestra, Esc chiude senza aggiungere.
  - Le prove di oggi su ricerca, conteggio annunciato, Freccia giù dalla ricerca ed Esc che svuota restano e passano.
- [ ] **Step 2:** `npx vitest run <file delle prove toccate>`. Expected: FAIL.
- [ ] **Step 3: il codice.**
  - Spostare la logica di `Library.tsx` (ricerca, ordine dei risultati, tasti, conteggio annunciato) in `ModuleChooser`, aggiungendo i gruppi per famiglia e la scheda sotto.
  - Le frecce scorrono le opzioni in ordine attraverso i gruppi; Home e Fine vanno alla prima e all'ultima.
  - Riga visibile: `FamilyIcon`, il nome in grassetto, e sotto `card.short` in `--text-2`.
  - La riga scelta ha un filetto miele a sinistra (`box-shadow: inset 3px 0 0 var(--accent)`) e lo sfondo `--surface-2`, non `--accent-soft`.
  - `addDialog` sostituisce `ChoiceDialog` con il `Dialog` di sempre, che contiene `ModuleChooser` con la ricerca a fuoco.
- [ ] **Step 4:** prove della Step 1. Poi `npm test`. Expected: PASS. Le prove che cercano la vecchia "Libreria moduli" si aggiornano a "Moduli".
- [ ] **Step 5: commit** "Linguaggio comune: la Libreria dei moduli a famiglie, anche in Aggiungi modulo".

### Task 4: Le parole

**Files:**
- Modify:
  - `src/shared/modules.ts`: etichette di `input`, `output` e delle porte; descrizioni che citano Ingresso, Uscita o "Se sì";
  - `src/renderer/src/i18n.ts`;
  - `src/shared/templates.ts`, `src/shared/describe.ts`, `examples/*.arnia.json`: solo i nomi di moduli uguali a "Ingresso" o "Uscita" e i testi che li citano;
  - `src/main/*`, per i testi dei menu che citano i collegamenti, se ce ne sono: `grep -rn "Invia\|Collega" src/main`.
- Test: tutte le prove unitarie ed e2e che cercano le parole vecchie.

**Interfaces:**
- Produces: le stringhe della spec, sezione 3. Le chiavi i18n restano le stesse; cambia il valore.

- [ ] **Step 1: prove che falliscono.** Prima si aggiornano le prove che fissano le parole:
  - `describeNode`:
    - un modulo con una sola strada dice "consegna a: Modello";
    - una Condizione dice "strada Sì: consegna a Bozza; strada No: consegna a Riepilogo";
    - un rimando dice "consegna anche a Modello, già sopra";
    - un modulo senza seguito dice "qui finisce".
  - `diagramDescription` dice "Domanda consegna a Modello."
  - `builtinModules.get('input').label.it === 'Domanda'` e `output` → `'Risposta'`; in inglese `Question` e `Answer`.
  - Le porte di `condition` sono "Sì" e "No"; quelle di `router` sono "1", "2" e "Altrimenti"; `ERROR_PORT` è "Non riesce".
  - Un progetto con un modulo chiamato "Ingresso" (fixture già esistente o nuova) si apre con il nome invariato. Nella Struttura si legge "Ingresso. Domanda. consegna a: …".
- [ ] **Step 2:** `npm test`. Expected: le prove nuove FAIL.
- [ ] **Step 3: il codice.** Cambiare i valori in it e in en, in un passaggio solo:
  - "Invia a" diventa "consegna a" (en "passes to"), e così `goto.to`, `diagram.link`, `structure.*` e `disconnect.*`;
  - "porta" e "ingresso" come parola diventano "riceve";
  - "Se sì / Se no" diventano strada Sì / No; "Prima / Seconda strada" diventano strada 1 / 2, e così le etichette "Parole della strada 1";
  - "Fine del flusso" diventa "qui finisce";
  - Ingresso diventa Domanda e Uscita diventa Risposta, in tutti i testi che parlano del tipo (per esempio `chat.needs`, `run.doneNoOutput`, `variables.help`).

  Nei modelli e negli esempi si rinominano solo i moduli chiamati esattamente "Ingresso" o "Uscita". `describe.ts` propone i nomi nuovi.
- [ ] **Step 4:** `npm test` e `npm run e2e`. Expected: PASS, dopo aver aggiornato i testi attesi nelle prove esistenti. Ogni prova cambiata deve cambiare solo le parole, non quello che controlla.
- [ ] **Step 5: commit** "Linguaggio comune: consegna a, strade, Domanda e Risposta".

### Task 5: Struttura a vista

**Files:**
- Modify: `src/renderer/src/zones/Tree.tsx`, `src/renderer/src/App.tsx` (`describe`, nuova prop), `src/renderer/src/style.css`
- Test: le prove della Struttura (`grep -l "treeitem" tests`), più una nuova `tests/tree-view.test.tsx`

**Interfaces:**
- Consumes: `familyOf`, `FamilyIcon`, `FAMILIES`.
- Produces:
  - `Tree` riceve `view: (node: OutlineNode) => { family?: Family; name: string; type?: string; next: string; paths: { label: string; to: string }[] }`;
  - `describe` resta il nome accessibile.

- [ ] **Step 1: prove che falliscono** in `tests/tree-view.test.tsx`:
  - ogni `treeitem` mostra a vista l'icona di famiglia, il nome e, in piccolo, il seguito ("consegna a Modello", "2 strade", "qui finisce");
  - le strade di una Condizione sono pastiglie "Sì" e "No", ognuna davanti al modulo a cui porta;
  - il nome accessibile resta quello di `describeNode`;
  - con `verbosity: 'detailed'` il nome accessibile comincia con "Nome, famiglia." (per esempio "È urgente?, decide la strada.");
  - con `normal` la famiglia non c'è;
  - il tipo compare solo se è diverso dal nome.
- [ ] **Step 2:** `npx vitest run tests/tree-view.test.tsx`. Expected: FAIL.
- [ ] **Step 3: il codice.**
  - `describeNode` aggiunge la famiglia solo con `detailed`.
  - `Tree` disegna la riga visibile `aria-hidden`, con la frase in `aria-label` come oggi.
  - Il rimando a vista è in corsivo `--text-3`.
  - La riga scelta ha un filetto, non un riempimento miele; il fuoco ha il contorno miele scuro.
- [ ] **Step 4:** prove della Struttura. Expected: PASS.
- [ ] **Step 5: commit** "Linguaggio comune: la Struttura con famiglie e strade".

### Task 6: Diagramma

**Files:**
- Modify: `src/renderer/src/experience/Telaino.tsx`, `src/renderer/src/zones/Diagram.tsx`, `src/renderer/src/style.css`
- Test: le prove del telaino e del diagramma (`grep -l "telaino\|diagramDescription" tests`)

- [ ] **Step 1: prove che falliscono.**
  - Ogni cella del telaino contiene l'icona della famiglia sopra il nome (`[data-family]` sulla cella).
  - La riga del tipo c'è solo se il tipo è diverso dal nome.
  - La narrazione ("Premi F5…") e la didascalia sono nel DOM per lo screen reader, ma con classe `visually-hidden`.
  - Nel diagramma piatto dell'esperienza essenziale cambia solo la didascalia, con le parole nuove.
  - Con `verbosity: 'detailed'` la didascalia aggiunge la famiglia dopo il nome ("Classifica, pensa, consegna a …").
- [ ] **Step 2:** prove del diagramma. Expected: FAIL.
- [ ] **Step 3: il codice.**
  - Disegnare l'icona di famiglia in SVG dentro la cella, con `use` oppure un percorso copiato da `FamilyIcon`, colore `var(--fam-<id>)`.
  - Le celle restano bianche finché non lavorano e si riempiono di miele quando hanno finito, come oggi.
  - Dalla cella scelta si toglie il riempimento: resta solo il contorno `--accent-text`.
  - Le frecce dei collegamenti usano `--line-strong` su un tondo `--surface`.
- [ ] **Step 4:** prove del diagramma. Expected: PASS.
- [ ] **Step 5: commit** "Linguaggio comune: il diagramma con le famiglie".

### Task 7: Proprietà

**Files:**
- Modify: `src/renderer/src/zones/Properties.tsx`, `src/renderer/src/App.tsx`, `src/renderer/src/i18n.ts`, `src/renderer/src/style.css`
- Test: le prove delle Proprietà (`grep -l "Proprietà di" tests`), più `tests/properties-card.test.tsx`

**Interfaces:**
- Consumes: `ModuleCard`, `signsOf`.
- Produces: `Properties` riceve in più:
  - `problems: { text: string; fieldId?: string }[]`;
  - `signs: Sign[]`;
  - `moreOpen: boolean`;
  - `onMore: () => void`.

- [ ] **Step 1: prove che falliscono.**
  - In cima alle Proprietà c'è la `ModuleCard` del modulo, con il nome dato nel progetto e i segni calcolati dalla configurazione.
  - **[RF 1]** Cambiando il servizio di un Modello da locale a remoto, il segno passa da "Resta sul computer" a "Usa internet o il computer" senza ricaricare.
  - I problemi del modulo sono subito sotto la scheda, come pulsanti che portano al campo (come in Problemi).
  - In modalità semplice, con campi avanzati nascosti, c'è un pulsante "Mostra altri N campi" (`aria-expanded`). Lo stesso pulsante li nasconde di nuovo.
  - La scelta vale per quel modulo finché il programma resta aperto: si cambia modulo, si torna, ed è ancora aperta.
  - In modalità avanzata i campi partono aperti.
  - La descrizione lunga in cima sparisce.
- [ ] **Step 2:** prove delle Proprietà. Expected: FAIL.
- [ ] **Step 3: il codice.**
  - `App` tiene `const [moreOpen, setMoreOpen] = useState<ReadonlySet<string>>(new Set())`, con gli id dei moduli.
  - I testi: `properties.more.show.one/other` ("Mostra 1 altro campo" / "Mostra altri {n} campi") e `properties.more.hide` ("Nascondi i campi in più").
- [ ] **Step 4:** prove delle Proprietà. Expected: PASS.
- [ ] **Step 5: commit** "Linguaggio comune: le Proprietà con la scheda e i problemi del modulo".

### Task 8: Registro

**Files:**
- Modify: `src/renderer/src/zones/LogZone.tsx`, `src/renderer/src/App.tsx` (passa i tipi dei moduli dei passi), `src/renderer/src/style.css`
- Test: le prove del Registro (`grep -l "Passi dell" tests`)

- [ ] **Step 1: prove che falliscono.**
  - Il risultato sta in cima, con un titolo e il testo in `1rem`.
  - Ogni passo mostra l'icona di famiglia del suo modulo.
  - Lo stato del passo è scritto a parole ("fatto", "non riuscito", …) accanto al nome, in `--text-2`. Il pallino è miele per "fatto", rosso per "non riuscito" e grigio per "saltato".
  - Non c'è più `data-stamp` in monospazio.
  - Con `detailed` il testo del passo dice anche la famiglia.
- [ ] **Step 2:** prove del Registro. Expected: FAIL.
- [ ] **Step 3: il codice.** `RunStep` ha già `name`. Il tipo si ricava da `project.modules` con l'id del modulo del passo, se il passo lo porta; altrimenti l'icona non si mostra.
- [ ] **Step 4:** prove del Registro. Expected: PASS.
- [ ] **Step 5: commit** "Linguaggio comune: il Registro".

### Task 9: Peso delle zone, Problemi solo quando servono, barre, miele

**Files:**
- Modify: `src/renderer/src/style.css`, `src/renderer/src/App.tsx`, `src/renderer/src/experience/StatusBar.tsx`, `src/renderer/src/experience/AppBar.tsx`, `src/renderer/src/i18n.ts`
- Modify: `e2e/finestra-principale.spec.ts` (la disposizione)
- Test: `tests/zones.test.tsx` (nuova), e le prove di F6 (`grep -l "F6" tests`)

- [ ] **Step 1: prove che falliscono.**
  - Senza problemi la zona Problemi non c'è, e F6 va da Proprietà a Registro.
  - Con problemi c'è, e F6 la raggiunge.
  - **[RF 2]** Con il fuoco dentro Problemi, si corregge l'ultimo problema. La zona sparisce e il fuoco sta sul campo corretto, oppure sulla zona Proprietà, non sul `body`.
  - Il conteggio dei problemi nella barra di stato è un pulsante: con problemi porta al primo, senza problemi è un testo.
  - Il suggerimento su F6 non è più visibile nella barra di stato; resta il testo nascosto `zones-hint` sopra le zone.
  - Nella barra in alto le scorciatoie (`kbd.bar-keys`) non ci sono; il comando le ha nel `title`.
  - In `e2e/finestra-principale.spec.ts`, a 1440×900:
    - il diagramma è la zona più grande;
    - il Registro sta sotto il diagramma, con la stessa x e la stessa larghezza;
    - le Proprietà occupano tutta l'altezza della colonna di destra.
- [ ] **Step 2:** `npx vitest run tests/zones.test.tsx`. Expected: FAIL.
- [ ] **Step 3: il codice.**
  - Le aree della griglia: `'library diagram properties' 'structure diagram properties' 'structure log properties'`. Con problemi: `'structure log problems'` nell'ultima riga della colonna destra.
  - Proporzioni: il diagramma prende circa i due terzi dell'altezza.
  - `App` rende `ZoneSection zone="problems"` solo se `problems.length > 0`. Quando la zona sparisce con il fuoco dentro, si sposta il fuoco prima che si smonti, oppure in un effetto che controlla `document.activeElement === document.body`.
  - Il nome del progetto nella barra in alto non ha più il riquadro del campo: è un titolo, con il peso del testo.
  - Regola del miele nel CSS: togliere `--accent-soft` dalle righe scelte di liste e alberi; tenerlo per celle finite, risultato e azione principale.
- [ ] **Step 4:** `npm test`, poi `npm run build && npx playwright test e2e/finestra-principale.spec.ts`. Expected: PASS.
- [ ] **Step 5: commit** "Linguaggio comune: il peso delle zone e il miele".

### Task 10: Verifica, documenti, schermate

**Files:**
- Modify: `DESIGN.md` (famiglie, scheda, parole, zone, miele), `PIANO.md` (una voce), `docs/prove-manuali.md` (una sezione: Libreria, Struttura e scheda con NVDA e VoiceOver)
- Test: una prova e2e `e2e/linguaggio.spec.ts`

- [ ] **Step 1: prova e2e.**
  - Schermate della finestra con un progetto di 6 moduli di famiglie diverse: visiva ed essenziale, chiaro e scuro, colori forzati, e al 200% con 640×450.
  - axe pulito in ogni combinazione.
  - **[RF 3]** Un modulo con un nome di 60 caratteri non causa scorrimento orizzontale al 200%.
  - **[RF 4]** Nel tema scuro e con i colori forzati le icone di famiglia sono visibili (bounding box non nulla, colore calcolato diverso dal fondo).
  - **[RF 5]** Si apre una copia di `e2e/progetti/bozza.arnia.json`, o una fixture con moduli "Ingresso" e "Uscita": i nomi restano e l'esecuzione arriva alla fine.
- [ ] **Step 2:** `npm run build && npx playwright test e2e/linguaggio.spec.ts`. Expected: PASS. Guardare le schermate una per una.
- [ ] **Step 3: documenti.** Aggiornare `DESIGN.md`, `PIANO.md` e `docs/prove-manuali.md`. La guida (`docs/guida.md`) non si tocca: è sul ramo `claude/guida` e si aggiorna nella seconda tappa.
- [ ] **Step 4: verifica completa.** `npm run typecheck`, `npm run lint` (solo errori `no-node-access` ammessi), `npm test`, `npm run build`, `npm run e2e`. Poi `ls ~/Documents | grep -c '^Arnia$'` deve valere quanto prima delle prove.
- [ ] **Step 5: commit** "Linguaggio comune: verifica e documenti".
