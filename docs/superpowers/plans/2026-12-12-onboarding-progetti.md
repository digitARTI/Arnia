# Configurazione guidata e schermata Progetti — piano di lavoro

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Al primo avvio Arnia accoglie con una configurazione guidata in 5 passi; i progetti vivono in una cartella di Arnia e una pagina Progetti li elenca, crea, apre, rinomina, duplica ed elimina.

**Architecture:** Un nuovo componente radice `Shell` (renderer) sceglie una di tre pagine — `welcome`, `projects`, `editor` — e monta l'`App` di oggi solo per l'editor, con una `key` per progetto. Il processo principale riceve un modulo `projects.ts` che lavora solo su nomi di file dentro la cartella e, quando apre o crea un progetto, ne autorizza il percorso nello stesso insieme `approved` di `files.ts`: così Salva di oggi funziona senza cambiare. Rilevamento dello screen reader in `system-sr.ts`.

**Tech Stack:** Electron, React 19, TypeScript, zod, Vitest + Testing Library (jsdom), Playwright `_electron` + axe.

**Spec:** `docs/superpowers/specs/2026-12-12-onboarding-progetti-design.md`

## Global Constraints

- Node 24: ogni comando npm con `export PATH=~/.nvm/versions/node/v24.21.0/bin:$PATH`.
- Nessuna dipendenza nuova. Nessuna CI remota: verifica tutta in locale.
- Stile da `DESIGN.md`: riquadri sulla fuga, `--accent` solo per scelto/principale/al lavoro, pulsante principale `is-primary`, azioni secondarie piatte.
- WCAG 2.2 AA; axe senza violazioni in chiaro e scuro, nelle due esperienze; zoom 200% senza scorrimento orizzontale; colori forzati; nessun movimento nell'esperienza essenziale.
- Ogni cambio di pagina sposta il focus sul titolo (`h1`, `tabIndex={-1}`) e fa un annuncio cortese.
- Testi in `src/renderer/src/i18n.ts` in italiano e inglese; i menu in `src/main/texts.ts`.
- L'interfaccia passa al processo principale solo **nomi di file** della cartella, mai percorsi.
- Scorciatoia del comando Progetti: `Mod+Shift+K`.
- Variabili solo di sviluppo (lette con `devEnv`, come le altre): `ARNIA_PROGETTI` (cartella dei progetti), `ARNIA_CESTINO` (cartella al posto del cestino), `ARNIA_AVVIO=editor` (salta la scelta della pagina: editor con il progetto di sempre, per le prove e2e esistenti), `ARNIA_LETTORE=si|no` (risposta finta del rilevamento dello screen reader).

## Review Focus

1. Nomi di progetto strani — accenti, emoji, `/`, `..`, solo simboli, 200 caratteri, due progetti con lo stesso nome: il file nasce sempre valido e unico, il nome mostrato resta quello scritto.
2. Il cestino non riesce (disco di rete, Linux senza cestino): il file non si cancella per sempre; compare un messaggio con il passo successivo.
3. La cartella dei progetti manca o non si può scrivere (chiavetta tolta, cartella cancellata): la pagina Progetti lo dice e offre "Scegli un'altra cartella", senza bloccarsi.
4. Avvio con una bozza da recuperare di un progetto della cartella: si apre l'editor con la bozza e Salva scrive nel file giusto.
5. Con lo screen reader, nella configurazione guidata: cambiare lingua al passo 1 riscrive i testi senza perdere il focus; a ogni passo il focus è sul titolo e il passo si annuncia.

Ogni punto ha la sua prova nel compito che possiede il codice (indicata con **[RF n]**).

---

### Task 1 — Le basi condivise: impostazioni, formato del progetto, nomi dei file

**Files:**
- Modify: `src/shared/settings.ts`, `src/main/services.ts` (caricamento delle impostazioni)
- Modify: `src/shared/project.ts` (campo `template`)
- Create: `src/shared/project-files.ts`
- Modify: `src/shared/templates.ts`, `src/renderer/src/util.ts` (`template` e `id` nuovi)
- Test: `tests/project-files.test.ts`, `tests/settings.test.tsx` (aggiunte), `tests/project.test.ts` o il file che prova `loadProject`

**Interfaces — Produces:**
- `Settings` riceve `onboarded: boolean` (predefinito `false`), `projectsDir: string | null` (`null`), `lastProject: string | null` (`null`), `migrated: boolean` (`false`); `mergeSettings` li accetta (`projectsDir` solo stringa assoluta non vuota ≤ 1024 caratteri o `null`; `lastProject` solo se `isProjectFile`).
- In `services.ts`: se `settings.json` esiste ma non contiene `onboarded`, vale `true` (chi usa già Arnia non rivede il benvenuto).
- `projectSchema` riceve `template: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/).optional()`.
- `src/shared/project-files.ts`:
  - `PROJECT_EXT = '.arnia.json'`
  - `slugOf(name: string): string` — minuscole, accenti tolti (NFD), tutto ciò che non è `[a-z0-9]` diventa `-`, trattini ripetuti uniti e tolti ai lati, massimo 60 caratteri; vuoto → `'progetto'`.
  - `uniqueFileName(name: string, existing: readonly string[]): string` — `slugOf(name) + PROJECT_EXT`, poi `-2`, `-3`… prima dell'estensione finché non è libero (confronto senza maiuscole).
  - `isProjectFile(file: unknown): file is string` — stringa, finisce in `.arnia.json`, nessun `/`, `\`, `..`, nessun carattere di controllo, ≤ 80 caratteri.
  - `uniqueName(name: string, existing: readonly string[]): string` — `"Nuovo progetto"`, `"Nuovo progetto 2"`… sui nomi mostrati.
  - `newProjectId(): string` — `'p-' + 12 caratteri [a-z0-9]` da `crypto.getRandomValues`.
- `emptyProject(name)` usa `newProjectId()`. Ogni `Template.project` ha `template: <id del template>`; `initialProject()` ha `template: 'assistente'`. (L'esempio guidato è `examples/assistente.arnia.json`, quello che Arnia apre oggi al primo avvio.)

- [ ] **Step 1: prove che falliscono** in `tests/project-files.test.ts`:
  - `slugOf('Riassunto email')` → `'riassunto-email'`; `slugOf('Perché è così?')` → `'perche-e-cosi'`; `slugOf('🐝/..')` → `'progetto'`; `slugOf('a'.repeat(200)).length` ≤ 60. **[RF 1]**
  - `uniqueFileName('Prova', ['prova.arnia.json', 'PROVA-2.arnia.json'])` → `'prova-3.arnia.json'`. **[RF 1]**
  - `isProjectFile('a.arnia.json')` vero; falso per `'../a.arnia.json'`, `'a/b.arnia.json'`, `'a\\b.arnia.json'`, `'a.json'`, `'..arnia.json'` se contiene `..`, `42`.
  - `uniqueName('Nuovo progetto', ['Nuovo progetto'])` → `'Nuovo progetto 2'`.
  - `newProjectId()` rispetta la regex degli id e due chiamate differiscono.
  - in `settings.test.tsx`: `mergeSettings(DEFAULT_SETTINGS, { onboarded: true, projectsDir: '/x', lastProject: '../a.arnia.json' })` → `onboarded` vero, `projectsDir` `'/x'`, `lastProject` `null`.
  - `loadProject` accetta un progetto con `template: 'riassunto'` e rifiuta `template: 'A B'`.
  - `emptyProject('x').id !== emptyProject('y').id`; ogni `templates('it')[i].project.template === templates('it')[i].id`.
- [ ] **Step 2:** `npx vitest run tests/project-files.test.ts tests/settings.test.tsx` → FAIL (modulo assente / campi assenti).
- [ ] **Step 3:** implementare quanto sopra. In `useEditorAutomations.tsx:16` la ricerca del preset passa a `x.id === project.template`.
- [ ] **Step 4:** `npm test` → tutto verde (correggere le prove esistenti che si aspettavano `id: 'nuovo-agente'` solo se provano proprio quel valore).
- [ ] **Step 5:** commit `Progetti: impostazioni nuove, campo template, nomi dei file e id unici`.

### Task 2 — Il processo principale: la cartella dei progetti

**Files:**
- Create: `src/main/projects.ts` (logica pura su una cartella, provabile) e la registrazione dei gestori IPC
- Modify: `src/main/files.ts` (esporta il contesto condiviso: `approved`, `origins`, `remember`, `recent`/`setRecent`), `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/src/services.ts` (tipi e `bridgeServices`), `src/main/origins.ts` (`copy`)
- Test: `tests/projects-store.test.ts`, `tests/origins.test.ts` (aggiunta)

**Interfaces — Produces:**
- `ProjectEntry = { file: string; name: string; modified: number; modules: number | null }` (`modules` `null` se il file non si legge come progetto; allora `name` è il nome del file senza estensione).
- `createProjectStore(opts: { dir: () => string; trash: (path: string) => Promise<void>; origins: Origins; approve: (path: string) => void })` con:
  - `list(): Promise<{ ok: true; entries: ProjectEntry[] } | { ok: false; code: 'missing' | 'unreadable' }>` — ordinati per `modified` decrescente; crea la cartella se è quella predefinita e manca.
  - `create(project: Project): Promise<{ file: string; path: string }>` — `uniqueFileName(project.name, …)`, scrittura in due tempi, `origins.saved`, `approve`.
  - `open(file: string): Promise<{ file: string; path: string; text: string; origin: Origin | null } | null>` — `null` se `!isProjectFile` o manca; `approve`.
  - `rename(file: string, name: string): Promise<{ file: string } | null>` — scrive il nuovo `name` nel progetto e rinomina il file; `origins` segue il nuovo percorso.
  - `duplicate(file: string): Promise<{ file: string } | null>` — copia con `id: newProjectId()`, `name: uniqueName(name + ' (copia)', …)`, fidata.
  - `trash(file: string): Promise<{ ok: true } | { ok: false }>` — mai `rm`: se `trash` rifiuta, il file resta. **[RF 2]**
  - `importCopy(sourcePath: string): Promise<{ file: string } | { error: 'not-a-project' | 'too-big' }>` — copia con `id` nuovo; provenienza ereditata (`origins.copy(source, dest)`).
  - `migrate(recent: string[]): Promise<{ copied: number; map: Record<string, string> }>` — copia i recenti fuori dalla cartella che esistono e si leggono come progetti, **con lo stesso id**, provenienza ereditata; restituisce la mappa vecchio → nuovo percorso.
- `Origins.copy(from: string, to: string): void` — se `from` è `this-computer`, ricorda `to` come tale; altrimenti niente (resta "ricevuto").
- IPC (`projects:*`) e preload `window.arnia.projects = { list, create, open, rename, duplicate, trash, importFrom, dir, chooseDir }`. `importFrom()` apre la finestra di sistema e chiama `importCopy`. `chooseDir()` sceglie una cartella e salva `settings.projectsDir`. La cartella vale `devEnv('ARNIA_PROGETTI') ?? settings.projectsDir ?? join(app.getPath('documents'), 'Arnia')`; il cestino è `shell.trashItem`, o in sviluppo uno spostamento in `ARNIA_CESTINO`.
- La migrazione gira una volta (al primo `projects:list` con `settings.migrated === false`): poi `setRecent` con i percorsi nuovi, `settings.migrated = true`, e il numero copiato torna una sola volta in `list` come `migrated?: number`.

- [ ] **Step 1: prove che falliscono** in `tests/projects-store.test.ts` (cartella temporanea con `mkdtempSync`, `trash` finto, `Origins` su un file temporaneo):
  - `create` di due progetti chiamati `Prova` → file `prova.arnia.json` e `prova-2.arnia.json`; `list` li dà entrambi con `name: 'Prova'`. **[RF 1]**
  - `open('../fuori.arnia.json')` → `null`; `open('assente.arnia.json')` → `null`.
  - `rename('prova.arnia.json', 'Nuovo nome')` → file `nuovo-nome.arnia.json`, dentro `name: 'Nuovo nome'`, il vecchio file non c'è più.
  - `duplicate` → id diverso dall'originale, nome `"Prova (copia)"`.
  - `trash` con un `trash` finto che rifiuta → `{ ok: false }` e il file è ancora lì. **[RF 2]**
  - `importCopy` di un file "ricevuto" → la copia è "received"; di un file salvato da Arnia → "this-computer"; `id` nuovo.
  - `migrate([fuori, dentro, assente])` → copia solo `fuori`, stesso `id`, `copied: 1`.
  - `list` con `dir` che punta a una cartella non predefinita inesistente → `{ ok: false, code: 'missing' }`. **[RF 3]**
  - un file `rotto.arnia.json` non JSON compare con `modules: null`.
- [ ] **Step 2:** `npx vitest run tests/projects-store.test.ts tests/origins.test.ts` → FAIL.
- [ ] **Step 3:** implementare store, `Origins.copy`, gestori IPC, preload, tipi in `services.ts`.
- [ ] **Step 4:** `npx vitest run tests/projects-store.test.ts tests/origins.test.ts` → PASS; `npm run typecheck` → 0.
- [ ] **Step 5:** commit `Progetti: la cartella dei progetti nel processo principale`.

### Task 3 — Il rilevamento dello screen reader

**Files:**
- Create: `src/main/screen-reader.ts`
- Modify: `src/main/index.ts` o `services.ts` (gestore `system:screen-reader`), `src/preload/index.ts`, `src/renderer/src/services.ts`
- Test: `tests/screen-reader.test.ts`

**Interfaces — Produces:**
- `detectScreenReader(platform: NodeJS.Platform, run: (cmd: string, args: string[]) => Promise<string>): Promise<boolean | null>`:
  - `darwin`: `defaults read com.apple.universalaccess voiceOverOnOffKey` → `'1'` vero, `'0'` falso.
  - `win32`: `powershell -NoProfile -Command` con `Add-Type` su `SystemParametersInfo(0x0046, …)` (SPI_GETSCREENREADER) → stampa `True`/`False`.
  - altro, errore o uscita inattesa → `null`. Timeout di 3 s nel `run` reale (`execFile`).
- Preload `window.arnia.screenReader(): Promise<boolean | null>`; con `ARNIA_LETTORE=si|no` risponde vero/falso senza chiedere al sistema.

- [ ] **Step 1: prove che falliscono:** darwin `'1\n'` → `true`; darwin con `run` che rifiuta → `null`; win32 `'True'` → `true`, `'False'` → `false`; `linux` → `null` senza chiamare `run`.
- [ ] **Step 2:** `npx vitest run tests/screen-reader.test.ts` → FAIL.
- [ ] **Step 3:** implementare.
- [ ] **Step 4:** stessa prova → PASS.
- [ ] **Step 5:** commit `Avvio: riconoscere lo screen reader dalle impostazioni del sistema`.

### Task 4 — Le tre pagine: Shell, avvio, comando Progetti, menu File

**Files:**
- Create: `src/renderer/src/Shell.tsx`, `src/renderer/src/start-page.ts`
- Modify: `src/renderer/src/main.tsx` (monta `Shell` al posto di `App`), `src/renderer/src/App.tsx` (props nuove), `src/renderer/src/experience/AppBar.tsx` (pulsante Progetti), `src/shared/commands.ts` (`projects`, `saveCopy` al posto di `saveAs`), `src/main/menu.ts`, `src/main/texts.ts`, `src/renderer/src/i18n.ts`
- Modify: `e2e/support/arnia.ts` (`ARNIA_AVVIO=editor` predefinito; opzione `pagina?: 'automatica'` per non passarlo)
- Test: `tests/start-page.test.ts`, `tests/shell.test.tsx`, `tests/experience.test.tsx` (pulsanti della barra)

**Interfaces — Consumes:** Task 1 (`Settings`), Task 2 (`window.arnia.projects.open`).
**Interfaces — Produces:**
- `startPage(input: { onboarded: boolean; hasDraft: boolean; lastProjectOpens: boolean; forceEditor: boolean }): 'welcome' | 'editor' | 'projects'` — `forceEditor` → editor; poi l'ordine del design (non onboarded → welcome; bozza → editor; ultimo progetto → editor; altrimenti projects).
- `Shell` tiene `page` e `opened: { project: Project; path: string | null; file: string | null; origin?: Origin | null } | null`; espone a figli `goProjects()`, `openInEditor(opened)`, `goWelcome()`; a ogni cambio di pagina mette il focus su `h1[data-page-title]` e annuncia il titolo.
- `App` riceve `opened` (sostituisce `initial` + percorso), `onProjects: () => void`. `App` chiama `onProjects` dopo aver risolto le modifiche non salvate con la domanda di oggi. Quando apre un progetto dalla cartella salva `settings.lastProject = file`.
- Comando `projects` (`Mod+Shift+K`, scope globale, nel menu File in cima e nell'elenco dei comandi); pulsante **Progetti** nella barra in alto prima di "Tutti i comandi". `new` e `open` portano alla pagina Progetti (`new` con la richiesta del nome già aperta); `saveAs` diventa `saveCopy` ("Salva una copia…", `Mod+Shift+S`): scrive con la finestra di sistema e **non** cambia il file aperto.

- [ ] **Step 1: prove che falliscono:** i 4 casi di `startPage` più `forceEditor`; `Shell` con servizi finti: `onboarded: false` mostra il titolo "Benvenuto in Arnia" con il focus; il pulsante Progetti della barra porta alla pagina Progetti e il focus va sul suo titolo; i nomi dei pulsanti della barra diventano `['Progetti','Tutti i comandi','Aggiungi modulo','Esegui']`. **[RF 4]** `startPage({ onboarded: true, hasDraft: true, lastProjectOpens: false, forceEditor: false })` → `'editor'`.
- [ ] **Step 2:** `npx vitest run tests/start-page.test.ts tests/shell.test.tsx tests/experience.test.tsx` → FAIL.
- [ ] **Step 3:** implementare. Finché i Task 5 e 6 non esistono, le pagine sono un riquadro con il solo titolo.
- [ ] **Step 4:** `npm test` → verde; `npm run build && npm run e2e` → verde (le prove esistenti partono nell'editor grazie a `ARNIA_AVVIO=editor`).
- [ ] **Step 5:** commit `Interfaccia: le pagine Benvenuto, Progetti ed Editor, con il comando Progetti`.

### Task 5 — La pagina Progetti

**Files:**
- Create: `src/renderer/src/pages/ProjectsPage.tsx`, `src/renderer/src/pages/relative-date.ts`
- Modify: `src/renderer/src/style.css`, `src/renderer/src/i18n.ts`, `src/renderer/src/dialogs/ProjectDialogs.tsx` (riuso della scelta del modello e della descrizione)
- Create: `e2e/progetti-pagina.spec.ts`
- Test: `tests/projects-page.test.tsx`, `tests/relative-date.test.ts`

**Interfaces — Consumes:** Task 2 (`window.arnia.projects`), Task 4 (`Shell.openInEditor`), Task 1 (`uniqueName`, `emptyProject`, template).
**Interfaces — Produces:** `ProjectsPage(props: { t; lang; services; announce; onOpen: (opened) => void; initialAction?: 'new' })`; `relativeDate(ms: number, now: number, lang: Lang): string` — "oggi 18:40", "ieri", "3 dic" / "today 6:40 PM", "yesterday", "Dec 3".

Layout come nel design: barra in alto (marchio, `h1` "Progetti", **Nuovo progetto** `is-primary`, **Apri da un'altra posizione**), riquadro centrale con **Cerca un progetto** e la tabella (`role="grid"` come la tabella delle automazioni, colonne Nome / Ultima modifica / Moduli, frecce, Invio apre, F2 rinomina, Canc elimina), azioni in fila sotto, barra di stato in fondo. Stato vuoto con **Nuovo progetto** e **Apri l'esempio**. Errore di cartella con **Scegli un'altra cartella**. Conferma di eliminazione nella finestra di dialogo di oggi. "Apri l'esempio" riapre il progetto con `template: 'assistente'` se c'è, altrimenti lo crea.

- [ ] **Step 1: prove che falliscono** (servizi finti in memoria):
  - la tabella elenca i progetti con i nomi delle colonne; Freccia giù + Invio chiama `onOpen` con il secondo;
  - **Nuovo progetto** → richiesta del nome con proposta `"Nuovo progetto"` e la scelta Vuoto / Da un modello / Da una descrizione; Vuoto → `create` con `id` nuovo e `onOpen`;
  - F2 → rinomina; Canc → conferma "Spostare «X» nel cestino?" → `trash`; con `trash` che risponde `{ ok: false }` compare un messaggio e la riga resta **[RF 2]**;
  - `list` → `{ ok: false, code: 'missing' }` → testo con **Scegli un'altra cartella** **[RF 3]**;
  - cartella vuota → stato vuoto; **Apri l'esempio** due volte non crea due copie;
  - `migrated: 3` → annuncio "Ho copiato qui 3 progetti…" una volta;
  - `relativeDate` per oggi, ieri, un'altra data, in it ed en.
- [ ] **Step 2:** `npx vitest run tests/projects-page.test.tsx tests/relative-date.test.ts` → FAIL.
- [ ] **Step 3:** implementare.
- [ ] **Step 4:** stesse prove → PASS; `npm test` → verde.
- [ ] **Step 5: e2e** `e2e/progetti-pagina.spec.ts` con `ARNIA_PROGETTI` e `ARNIA_CESTINO` temporanee e `pagina: 'automatica'`: dall'editor, Progetti → crea "Prova" → editor → Salva → Progetti → c'è "Prova" → rinomina → duplica → elimina (il file è nella cartella del cestino) → apri; axe in chiaro e scuro, visiva ed essenziale; zoom 200% a 640×450 senza scorrimento orizzontale; schermate in `test-results/schermate-onboarding/progetti-*.png`. `npm run build && npx playwright test e2e/progetti-pagina.spec.ts` → PASS.
- [ ] **Step 6:** guardare le schermate; commit `Interfaccia: la pagina Progetti`.

### Task 6 — La pagina Benvenuto (configurazione guidata)

**Files:**
- Create: `src/renderer/src/pages/WelcomePage.tsx`
- Modify: `src/renderer/src/style.css`, `src/renderer/src/i18n.ts`, menu Aiuto (`src/shared/commands.ts` comando `welcome` "Configurazione guidata", `src/main/menu.ts`)
- Create: `e2e/benvenuto.spec.ts`
- Test: `tests/welcome-page.test.tsx`

**Interfaces — Consumes:** Task 3 (`screenReader()`), Task 2 (`projects.create`/`list`), Task 4 (`Shell`), servizi di oggi (`setSettings`, `listModels('ollama')`, `saveService`, `testService`).
**Interfaces — Produces:** `WelcomePage(props: { t; lang; settings; services; announce; onDone: (opened | null) => void; again: boolean })`.

Riquadro centrato (max 40rem): "Passo N di 5", `h1` del passo, contenuto, poi **Indietro** / **Salta questo passo** / **Avanti** (`is-primary`; al passo 5 **Inizia**), sotto il collegamento **Salta la configurazione**. Ogni scelta chiama subito `setSettings`. Passi e contenuti come nel design. Fine o salto → `setSettings({ onboarded: true })`. Con `again: true` l'ultimo passo dice **Torna ai progetti** e non crea progetti.

- [ ] **Step 1: prove che falliscono:**
  - passo 1: scegliere English cambia i testi in inglese e il focus resta sul titolo del passo **[RF 5]**;
  - passo 2: con `screenReader()` → `true` è proposta Essenziale e c'è la frase sullo screen reader; con `null` nessuna scelta proposta;
  - passo 4: con `listModels('ollama')` che dà 2 modelli → "Ollama è sul tuo computer, con 2 modelli"; con errore → le due scelte (chiave / dopo) e il campo chiave con la prova;
  - Avanti e Indietro spostano il focus sul titolo e annunciano "Passo N di 5" **[RF 5]**;
  - **Salta la configurazione** → `setSettings({ onboarded: true })` e `onDone(null)`;
  - passo 5 con l'esempio → `onDone` con il progetto `template: 'assistente'`.
- [ ] **Step 2:** `npx vitest run tests/welcome-page.test.tsx` → FAIL.
- [ ] **Step 3:** implementare.
- [ ] **Step 4:** stessa prova → PASS; `npm test` → verde.
- [ ] **Step 5: e2e** `e2e/benvenuto.spec.ts`: `settings.json` con `{ lang: 'it', onboarded: false }`, `ARNIA_LETTORE=si`, `pagina: 'automatica'`: 5 passi con la tastiera → editor con l'esempio; riavvio → niente benvenuto; axe a ogni passo in chiaro e scuro; zoom 200%; schermate `test-results/schermate-onboarding/benvenuto-*.png`. → PASS.
- [ ] **Step 6:** guardare le schermate; commit `Interfaccia: la configurazione guidata al primo avvio`.

### Task 7 — Verifica completa, documenti, revisione

**Files:**
- Modify: `DESIGN.md` (pagine Benvenuto e Progetti), `PIANO.md` (voce nuova), `docs/guida.md` solo se è già in main (altrimenti una nota alla sessione della guida)
- Modify: `e2e/accessibilita.spec.ts` se serve per includere le pagine nuove

- [ ] **Step 1:** `npm run typecheck` → 0; `npm test` → verde; `npm run build` → OK; `npm run e2e` → verde; `npm run lint` → nessun errore nuovo oltre `testing-library/no-node-access`.
- [ ] **Step 2:** guardare tutte le schermate in `test-results/schermate-onboarding/`, chiaro e scuro, colori forzati emulati.
- [ ] **Step 3:** aggiornare i documenti; commit `Progetti e configurazione guidata: verifica e documenti`.
