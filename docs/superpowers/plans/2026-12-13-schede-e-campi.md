# Schede e campi che compaiono quando servono — piano di lavoro

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Le parti lunghe di Arnia si dividono in schede in alto e ogni campo a vista ha un effetto con le scelte fatte.

**Architecture:** Ogni `FieldDef` dichiara la sua scheda (`tab`) e quando si vede (`shownWhen`); una funzione comune
(`fieldShown`, `visibleFields`) la leggono Proprietà, `validate` e il pulsante dei problemi. Un componente `Tabs`
comune sostituisce le due implementazioni di oggi (Impostazioni, pannello) e serve Proprietà, modulo
dell'automazione e guida. Per le automazioni il motore calcola dalla copia congelata che cosa il progetto può fare
(`ProjectNeeds`) e il modulo nasconde ciò che non serve.

**Tech Stack:** Electron, React 19, TypeScript, zod, Vitest + Testing Library + axe, Playwright `_electron`.

**Spec:** `docs/superpowers/specs/2026-12-13-schede-e-campi-design.md`

## Global Constraints

- Node v24: `export PATH=~/.nvm/versions/node/v24.21.0/bin:$PATH`.
- Le prove (vitest completo, e2e, build) girano su elitedesk, non sul Mac (richiesta della persona): bundle git +
  scp in `C:\Tests\arnia\_prove`, `git reset --hard` sul ramo del bundle, mai push. Sul Mac solo typecheck e eslint
  di singoli file e vitest di singoli file piccoli.
- Nessuna dipendenza nuova.
- Ogni testo in italiano e in inglese in `src/renderer/src/i18n.ts` (o nei testi delle automazioni,
  `src/renderer/src/automations/testi/schermate.ts`).
- Nel dubbio, a vista: un servizio sconosciuto o assente vale "non lo so" (`undefined`) e i campi si mostrano.
- Un campo nascosto tiene il suo valore; nascondere non cancella né cambia il file del progetto.
- Un campo nascosto non è mai obbligatorio e non dà problemi.
- Le schede: `role=tablist` / `tab` / `tabpanel`, frecce, Home/Fine, una sola scheda raggiungibile con Tab.
- Le prove sulla finestra vera non toccano mai `~/Documents/Arnia`.

## Review Focus

1. Un servizio che non c'è più (progetto aperto da un altro computer): i prezzi devono restare a vista.
2. Passando da un Agente su "Cosa può usare" a un Modello (che non ha quella scheda): si apre la prima scheda, il
   fuoco non si perde.
3. Modalità Semplice con un problema su un campo avanzato (prezzo mancante con limite di spesa): le impostazioni
   avanzate si mostrano da sé e il pulsante del problema porta al campo.
4. Il campo con il fuoco sparisce per una scelta (Condizione: "Parole" mentre si cambia il confronto da un altro
   controllo, o una scheda che si svuota): il fuoco resta sul controllo cambiato o va alla prima scheda.
5. Modifica di un'automazione con "Aggiorna alla versione attuale": tutto a vista, perché la versione nuova non è
   ancora letta.

Ogni punto ha la sua prova nel compito che possiede il codice.

---

### Task 1: La regola dei campi, nelle definizioni

**Files:**
- Modify: `src/shared/modules.ts` (FieldDef, ModuleDefinition, definizioni di model, agent, knowledge, loop, condition)
- Modify: `src/shared/graph.ts:73-125` (`validate`)
- Test: `tests/field-visibility.test.ts` (nuovo)

**Interfaces:**
- Produces:
  - `export type FieldTab = 'main' | 'tools' | 'costs' | 'failure'`
  - `export interface FieldContext { localProfile: (id: string) => boolean | undefined }`
  - `export const UNKNOWN_CONTEXT: FieldContext` (risponde sempre `undefined`)
  - `FieldDef.tab?: FieldTab` (assente = `'main'`), `FieldDef.shownWhen?: (config, ctx: FieldContext) => boolean`
  - `ModuleDefinition.mainTab?: Localized` — presente solo sui moduli a schede (model, agent: "Modello"/"Model";
    knowledge, loop: "Impostazioni"/"Settings")
  - `export const FIELD_TABS: { id: FieldTab; label: Localized }[]` — ordine e nomi: main (dal modulo), tools
    "Cosa può usare"/"What it can use", costs "Costi e riserva"/"Costs and backup", failure "Se non
    riesce"/"If it fails"
  - `export function fieldShown(f: FieldDef, config: Record<string, unknown>, ctx: FieldContext): boolean`
  - `export function visibleFields(def, config, ctx, opts: { advanced: boolean }): FieldDef[]`
  - `export function tabsOf(def, fields: FieldDef[]): FieldTab[]` — le schede che hanno almeno un campo in `fields`,
    nell'ordine di `FIELD_TABS`; `[]` per un modulo senza `mainTab`
  - `validate(project, registry, depth = 0, ctx: FieldContext = UNKNOWN_CONTEXT)` — un campo non `fieldShown` non è
    mai `missing-field`; la chiamata ricorsiva passa `ctx`.

Schede dei campi: model — main: profile, model, temperature, instructionsAs; costs: priceIn, priceOut,
backupProfile, backupModel, backupPriceIn, backupPriceOut, backupOnCap; failure: fields, retries, onError.
agent — main: profile, model, temperature, instructionsAs; tools: readFiles, writeFiles, folder, web, sourcesTitle,
servers, confirmWrites; costs: come model; failure: maxTurns, retries, onError. knowledge — main: folder, mode,
maxChars; failure: retries, onError. loop — main: project, split, parallel, maxItems; failure: retries, onError.
(`advancedModelFields` e `errorFields` sono condivisi: la scheda va messa dove sono definiti, così vale per tutti.)

Condizioni: priceIn/priceOut — `ctx.localProfile(profile) !== true`; backupModel, backupOnCap — `backupProfile`
non vuoto; backupPriceIn/Out — `backupProfile` non vuoto e `ctx.localProfile(backupProfile) !== true`;
condition.value — `test` non è `empty`/`notEmpty`; agent.folder — `readFiles || writeFiles`; confirmWrites —
`writeFiles`; sourcesTitle — `web`.

- [ ] **Step 1: Write the failing tests** in `tests/field-visibility.test.ts`:
  - `i prezzi non si vedono con un servizio sul computer`: `visibleFields(model, { profile: 'ollama' }, { localProfile: (id) => id === 'ollama' }, { advanced: true })` non contiene `priceIn`, `priceOut`.
  - `con un servizio sconosciuto i prezzi restano a vista` (Review Focus 1): stesso con `UNKNOWN_CONTEXT` → li contiene.
  - `la riserva mostra i suoi campi solo quando c'è`: senza `backupProfile` mancano backupModel, backupPriceIn, backupPriceOut, backupOnCap; con `backupProfile: 'ollama'` (locale) ci sono backupModel e backupOnCap ma non i prezzi della riserva.
  - `Condizione: le parole spariscono con "è vuoto"`: `{ test: 'empty' }` → niente `value`; `{ test: 'contains' }` → c'è.
  - `Agente: cartella, conferme e titolo delle fonti seguono le scelte`: tutto spento → mancano folder, confirmWrites, sourcesTitle; `writeFiles: true` → folder e confirmWrites; `web: true` → sourcesTitle.
  - `la modalità semplice toglie i campi avanzati`: `{ advanced: false }` per model → solo profile, model.
  - `tabsOf`: model avanzato → `['main','costs','failure']`; agent → `['main','tools','costs','failure']`; model semplice → `['main']`; subagent → `[]`; knowledge → `['main','failure']`.
  - `un campo nascosto non dà problemi`: progetto con un Agente `{ profile, model, readFiles: false, writeFiles: false }` e nessuna cartella → `validate` non dà `missing-field` per `folder` (già oggi vero: la prova resta come guardia); Condizione `{ test: 'contains', value: '' }` → `missing-field` `value`, con `test: 'empty'` → nessuno.
- [ ] **Step 2: Run** `npx vitest run tests/field-visibility.test.ts` — Expected: FAIL (`visibleFields` non esiste).
- [ ] **Step 3: Implement** le interfacce sopra; `fieldNeeded` resta com'è; `validate` controlla `fieldShown(f, m.config, ctx) && fieldNeeded(f, m.config)`.
- [ ] **Step 4: Run** il file e `npx vitest run tests/graph.test.ts tests/modules.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `Schede e campi: la regola dei campi nelle definizioni`.

### Task 2: Un campo nascosto non ha effetto, e i problemi portano al campo

**Files:**
- Modify: `src/shared/module-card.ts` (tipo del contesto di `signsOf`, `projectSigns`)
- Modify: `src/renderer/src/App.tsx:218-230` (problemi), `:1350` (segni)
- Test: `tests/hidden-no-effect.test.ts` (nuovo), `tests/editor-problems.test.tsx` o il file di prova dei problemi esistente

**Interfaces:**
- Consumes: `FieldContext`, `validate(..., ctx)` (Task 1).
- Produces: in App un solo `fieldCtx: FieldContext = { localProfile: (id) => profiles.find((p) => p.id === id)?.local }`,
  usato da `validate`, `signsOf`, `visibleFields`. `signsOf` accetta `localProfile: (id) => boolean | undefined`
  (`undefined` = non sul computer, come oggi). I problemi `no-price` hanno `fieldId: 'priceIn'` e `backup-no-price`
  `fieldId: 'backupPriceIn'` quando il modulo è quello in cima (il nome non contiene ` › `).

- [ ] **Step 1: Write the failing tests** in `tests/hidden-no-effect.test.ts` (guardie: devono già passare, tranne dove il motore sbaglia):
  - `un prezzo scritto con un servizio sul computer non conta spesa`: `callCost` (src/shared/engine.ts) con servizio locale e prezzi dati → 0.
  - `modello e prezzi di riserva senza servizio di riserva non hanno effetto`: `backupOf({ backupModel: 'x', backupPriceIn: 5 })` → `null`.
  - `l'Agente senza file non riceve gli strumenti dei file né la cartella`: gli strumenti offerti per `{ readFiles: false, writeFiles: false, folder: '/tmp/x' }` non hanno `enabledBy` `readFiles`/`writeFiles` (usa la funzione di `src/shared/tools.ts` che sceglie gli strumenti); `powersOf` non dà righe `read`/`write` per quel modulo.
  - `il titolo delle fonti senza web non compare` nel risultato di un Agente che non ha letto pagine.
  E nella prova dei problemi dell'editor: `il problema del prezzo mancante porta al campo del prezzo` — con limite di spesa e un Modello in rete senza prezzo, il pulsante del problema nelle Proprietà mette il fuoco su `[data-field="priceIn"]`.
- [ ] **Step 2: Run** — Expected: le guardie del motore PASS (se una fallisce, correggere il motore: è il caso che lo spec chiede di sistemare); la prova del fuoco FAIL.
- [ ] **Step 3: Implement** `fieldCtx`, i `fieldId` dei problemi di prezzo, il tipo allargato di `signsOf`.
- [ ] **Step 4: Run** i file toccati, `tests/module-card.test.ts`, `tests/policy.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `Schede e campi: i campi nascosti senza effetto, i problemi di prezzo portano al campo`.

### Task 3: Il componente Tabs comune

**Files:**
- Create: `src/renderer/src/Tabs.tsx`
- Modify: `src/renderer/src/dialogs/SettingsDialog.tsx:62-118`, `src/renderer/src/panel/Panel.tsx:541-561`, `src/renderer/src/style.css`
- Test: `tests/tabs.test.tsx` (nuovo); `tests/settings-dialog.test.tsx`, `tests/panel.test.tsx` restano verdi

**Interfaces:**
- Produces:
  ```ts
  export function Tabs<T extends string>(props: {
    label: string
    tabs: { id: T; label: string }[]
    selected: T
    onSelect: (id: T) => void
    orientation: 'horizontal' | 'vertical'
    className?: string
    /** Mette data-autofocus sulla scheda scelta (Impostazioni). */
    autofocus?: boolean
    children: ReactNode // il contenuto del pannello della scheda scelta
  }): ReactNode
  ```
  Il `tabpanel` ha `aria-labelledby` della scheda scelta. Le frecce di entrambe le direzioni, Home e Fine spostano
  scheda e fuoco; un click sceglie senza spostare il fuoco. `className` serve a tenere `settings-tabs` e
  `panel-tabs` per lo stile di oggi. Le schede orizzontali vanno a capo quando non ci stanno (`flex-wrap`).

- [ ] **Step 1: Write the failing tests** in `tests/tabs.test.tsx`: ruoli e nomi; `ArrowRight` dall'ultima torna alla prima e sposta il fuoco; `Home`/`End`; solo la scheda scelta ha `tabIndex=0`; `aria-orientation` segue la proprietà; axe senza violazioni.
- [ ] **Step 2: Run** — Expected: FAIL (modulo non trovato).
- [ ] **Step 3: Implement** `Tabs` e sostituisci le due implementazioni (Impostazioni: verticale, orizzontale sotto i 40rem come oggi; pannello: orizzontale; la logica propria di `go(id)` del pannello resta in `onSelect`).
- [ ] **Step 4: Run** `tests/tabs.test.tsx tests/settings-dialog.test.tsx tests/panel.test.tsx tests/panel-target.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `Schede e campi: un solo componente per le schede`.

### Task 4: Le Proprietà a schede

**Files:**
- Modify: `src/renderer/src/zones/Properties.tsx`, `src/renderer/src/App.tsx` (stato della scheda, `goTo`, Proprietà), `src/renderer/src/i18n.ts`, `src/renderer/src/style.css`
- Test: `tests/properties-tabs.test.tsx` (nuovo), `tests/properties-card.test.tsx`

**Interfaces:**
- Consumes: `visibleFields`, `tabsOf`, `FIELD_TABS`, `fieldShown` (Task 1); `Tabs` (Task 3); `fieldCtx` (Task 2).
- Produces — nuove proprietà di `Properties`:
  - `fieldCtx: FieldContext`
  - `tab: FieldTab`, `onTab: (tab: FieldTab) => void` — la scheda scelta vive in App, una sola per tutti i moduli;
    se il modulo non ha quella scheda si mostra la prima (Review Focus 2).
  - `announce: (text: string) => void`
  - `onAddServer: () => void` — apre la finestra dei server MCP (`setMcpStep` all'elenco).
  - `moreOpen` resta; il pulsante diventa "Mostra le impostazioni avanzate" / "Nascondi le impostazioni avanzate"
    (`properties.more.show`, `properties.more.hide`; via le chiavi `.one`/`.other`). Le impostazioni avanzate si
    mostrano anche quando un problema del modulo è su un campo avanzato.
- `goTo` in App: se il campo cercato sta in un'altra scheda la sceglie; se è avanzato apre le impostazioni avanzate.

Comportamento:
- Sopra le schede, sempre: la scheda del modulo e i suoi problemi.
- Schede solo se `tabsOf(def, campi a vista).length >= 2`; altrimenti la colonna di oggi.
- Nome della scheda con problemi: `properties.tab.problems.one` "{tab}, 1 problema" / `.other` "{tab}, {n} problemi".
- Quando un cambiamento fa comparire o sparire campi: un annuncio `properties.shown` "Compaiono: {fields}." e/o
  `properties.hidden` "Non servono più: {fields}." Il fuoco resta sul controllo cambiato. Se la scheda scelta resta
  vuota, si sceglie la prima e il fuoco va alla sua scheda (Review Focus 4).
- Server MCP senza server: al posto del gruppo, una riga `mcp.field.none` (riscritta: "Nessun server su questo
  computer.") e un pulsante `mcp.field.add` "Aggiungi un server…".
- "Usa la riserva al limite" con riserva non locale senza prezzi: alla spiegazione si aggiunge
  `properties.backupOnCap.noPrice` "Con questa riserva non ha effetto: manca il suo prezzo."

- [ ] **Step 1: Write the failing tests** in `tests/properties-tabs.test.tsx`:
  - `un Modello in rete ha le schede Modello, Costi e riserva, Se non riesce` (modalità avanzata); `con Ollama la scheda Costi e riserva non ha i prezzi`.
  - `in modalità semplice un Modello è una colonna, senza schede, con "Mostra le impostazioni avanzate"`.
  - `la scheda scelta resta passando a un altro modulo che la ha, altrimenti la prima` (Agente su "Cosa può usare" → Modello: "Modello" scelta, fuoco non su `body`).
  - `un problema in un'altra scheda si legge sul nome della scheda e il suo pulsante la apre e porta al campo`.
  - `in modalità semplice un problema su un campo avanzato mostra le impostazioni avanzate` (Review Focus 3).
  - `scegliere un servizio di riserva annuncia i campi che compaiono, e il fuoco resta sulla scelta`.
  - `Condizione: scegliere "è vuoto" toglie le parole e lo annuncia`.
  - `senza server MCP c'è il pulsante "Aggiungi un server…"` che chiama `onAddServer`.
  - axe senza violazioni con le schede.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** `tests/properties-tabs.test.tsx tests/properties-card.test.tsx` e le prove dell'editor che usano "Mostra altri campi" (aggiornare il testo atteso) — Expected: PASS.
- [ ] **Step 5: Commit** `Schede e campi: le Proprietà a schede, i campi che compaiono quando servono`.

### Task 5: Che cosa il progetto di un'automazione può fare

**Files:**
- Modify: `src/shared/powers.ts`, `src/engine/automations.ts` (deps e `list()`), il punto dove il motore crea `Automations` (`src/engine/engine.ts`), `src/renderer/src/automations/api.ts` (`AutomationItem`)
- Test: `tests/project-needs.test.ts` (nuovo), la prova esistente dell'elenco delle automazioni nel motore

**Interfaces:**
- Produces:
  - `export interface ProjectNeeds { effects: boolean; review: boolean; spends: boolean }`
  - `export function projectNeeds(project: Project, localProfile: (id: string) => boolean | undefined): ProjectNeeds` —
    `effects`: un `powersOf` di tipo write, move, draft o server; `review`: un `review`; `spends`: un `model` (anche
    di riserva) il cui servizio non è sicuramente locale (`!== true`). Guarda anche dentro i progetti inclusi (lo
    fa già `powersOf`).
  - `AutomationItem.needs?: ProjectNeeds` — calcolato dal motore sulla copia congelata; `AutomationsDeps.local(id): boolean | undefined`.

- [ ] **Step 1: Write the failing tests**: `projectNeeds` per un progetto solo locale senza effetti → tutto falso; con "Salva in un file" → `effects`; con Approvazione → `review`; con un Modello in rete dentro un Sotto-agente → `spends`; servizio sconosciuto → `spends`. Nel motore: `list()` dà `needs` della copia congelata.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** i file — Expected: PASS.
- [ ] **Step 5: Commit** `Schede e campi: che cosa il progetto di un'automazione può fare`.

### Task 6: Il modulo dell'automazione a schede

**Files:**
- Modify: `src/renderer/src/automations/AutomationForm.tsx`, `src/renderer/src/automations/useEditorAutomations.tsx`, `src/renderer/src/panel/Panel.tsx:422` (proprietà nuove), `src/renderer/src/automations/testi/schermate.ts`, `src/renderer/src/style.css`
- Test: `tests/automation-form.test.tsx`

**Interfaces:**
- Consumes: `Tabs` (Task 3); `ProjectNeeds`, `projectNeeds`, `AutomationItem.needs` (Task 5).
- Produces: `AutomationForm` riceve `localProfile?: (id: string) => boolean | undefined` (l'editor lo passa dai suoi
  servizi; senza, "non lo so"). I bisogni del progetto: nuovo → `projectNeeds(project, localProfile ?? (() => undefined))`;
  modifica → `item.needs`; con "Aggiorna alla versione attuale" scelto, o `needs` assente → `null` = tutto a vista
  (Review Focus 5).

Composizione: sopra le schede, sempre, il nome e il progetto (con "Aggiorna alla versione attuale"). Schede:
`start` "Quando parte" (innesco, recupero degli orari persi, dati da passare) · `run` "Come gira" (esecuzioni
insieme, limiti di spesa, chiedi prima degli effetti) · `notify` "Avvisi" (notifiche, ore di attesa). Sotto le
schede, sempre: riepilogo e pulsanti.

Si nascondono (solo con `needs` non `null`): limiti di spesa se `!spends`, al loro posto
`auto.form.caps.none` "Questo progetto usa solo modelli sul computer: non spende."; "Chiedi prima…" se `!effects`;
ore di attesa e l'avviso `approval` se `!review && !(askEffects && effects)`. I valori nascosti si salvano com'erano.

Errori al salvataggio: si sceglie la scheda del primo errore (trigger → start; dayCap, monthCap → run; hours →
notify; name resta sopra), fuoco al campo, e se le schede con errori sono più d'una si annuncia
`auto.form.errorsIn` "Da correggere anche in: {tabs}." Le schede con errori hanno il nome come nelle Proprietà.

- [ ] **Step 1: Write the failing tests** in `tests/automation-form.test.tsx`: le tre schede e il riepilogo sempre a vista; progetto solo locale → niente limiti, c'è la riga "non spende"; progetto senza effetti né approvazioni → niente "Chiedi prima…", né ore di attesa, né avviso di approvazione; modifica con `needs` → nasconde, con "Aggiorna alla versione attuale" → tutto a vista; errore nel limite giornaliero salvando dalla scheda "Quando parte" → si apre "Come gira", fuoco sul campo, nome della scheda con "1 problema"; due schede con errori → annuncio "Da correggere anche in"; un limite scritto e poi nascosto si salva com'era.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** `tests/automation-form.test.tsx tests/panel.test.tsx tests/editor-automations.test.tsx` — Expected: PASS.
- [ ] **Step 5: Commit** `Schede e campi: il modulo dell'automazione a schede`.

### Task 7: Servizi AI noti senza indirizzo a vista, e la guida a schede

**Files:**
- Modify: `src/renderer/src/Dialog.tsx:300-340` (`FormDialog`: proprietà facoltativa `extra?: { label: string; onClick: () => void }`, un pulsante accanto ai campi), `src/renderer/src/dialogs/ServicesFlow.tsx:64-82`, `src/renderer/src/dialogs/HelpDialog.tsx`, `src/renderer/src/i18n.ts`
- Test: `tests/services.test.tsx`, `tests/help-dialog.test.tsx` (nuovo o esistente)

**Interfaces:**
- Consumes: `Tabs` (Task 3).
- Servizi: per un servizio noto i campi sono nome e chiave; il pulsante `svc.form.otherUrl` "Usa un indirizzo
  diverso…" aggiunge il campo dell'indirizzo, già compilato, e porta lì il fuoco. Se non si tocca, si salva
  l'indirizzo noto. "Altro servizio compatibile" mostra l'indirizzo come oggi.
- Guida: cinque schede orizzontali, una per parte (`help.{n}.h` come nome), il testo dentro il `tabpanel` con il
  suo titolo `h3`. Il fuoco all'apertura va alla prima scheda.

- [ ] **Step 1: Write the failing tests**: aggiungendo OpenAI non c'è il campo indirizzo e il servizio salvato ha `https://api.openai.com/v1`; "Usa un indirizzo diverso…" lo mostra e il valore cambiato si salva; "Altro servizio compatibile" ha l'indirizzo obbligatorio come oggi. Guida: cinque schede, le frecce cambiano parte, axe senza violazioni.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** i file — Expected: PASS.
- [ ] **Step 5: Commit** `Schede e campi: servizi noti senza indirizzo a vista, la guida a schede`.

### Task 8: Verifica, documenti e revisione

**Files:**
- Create: `e2e/schede.spec.ts`
- Modify: `DESIGN.md`, `PIANO.md`, il copione delle prove manuali (sezione Proprietà a schede)

- [ ] **Step 1:** `e2e/schede.spec.ts`: Proprietà di un Agente con le quattro schede, modulo dell'automazione,
  guida; schermate in chiaro, scuro, colori forzati e al 200% in `test-results/schermate-schede/`; axe senza
  violazioni; al 200% le schede vanno a capo e nessun controllo resta coperto (`elementFromPoint`).
- [ ] **Step 2:** su elitedesk: typecheck, lint, build, vitest tre giri (due in parallelo), e2e completo. Expected:
  tutto verde; le sole prove saltate sono le due note (pacchetto, cifratura da SSH).
- [ ] **Step 3:** guardare le schermate.
- [ ] **Step 4:** aggiornare `DESIGN.md` (schede, regola "nel dubbio, a vista", campi che compaiono) e `PIANO.md`.
- [ ] **Step 5:** revisione indipendente di tutto il ramo; correzioni con prova che fallisce prima; commit.
