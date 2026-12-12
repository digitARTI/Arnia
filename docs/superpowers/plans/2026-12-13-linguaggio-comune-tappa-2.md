# Linguaggio comune, seconda tappa: piano di lavoro

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** portare il linguaggio della prima tappa (famiglie, segni, peso dei pulsanti) nelle finestre aperte da un modulo, in "Che cosa può fare", nelle Impostazioni, nella pagina Progetti, nella configurazione guidata e nel pannello Automazioni.

**Architecture:** prima i pezzi comuni (segni del progetto e segno "approva", intestazione del modulo nelle finestre, peso dei pulsanti, icone degli inneschi), poi ogni parte li usa. Il processo principale cambia solo per mandare più dati (nome e tipo del modulo nella coda, descrizione e tipi nell'elenco dei progetti). Nessun cambiamento a ciò che un progetto o un'automazione fa.

**Tech Stack:** Electron, React 19, TypeScript, zod, Vitest + Testing Library + axe-core, Playwright `_electron`.

**Spec:** `docs/superpowers/specs/2026-12-13-linguaggio-comune-tappa-2-design.md` (segue `docs/superpowers/specs/2026-12-12-linguaggio-comune-design.md`).

## Global Constraints

- Node v24 per le prove: `export PATH=~/.nvm/versions/node/v24.21.0/bin:$PATH`.
- Nessuna dipendenza nuova.
- Le prove e2e non toccano mai `~/Documents/Arnia` (usano `cartellaTemporanea`).
- Il colore di una famiglia sta solo sulle icone; le icone degli inneschi usano `--fam-starts` / `--fam-starts-soft`.
- Il miele (`.is-primary`) va solo sulla risposta normale di una finestra, sul lavoro fatto e su dove sei.
- Un segno di sicurezza non rassicura mai a torto: nel dubbio vale il segno più prudente.
- Ogni icona nuova è `aria-hidden`; nessun nome di modulo si sente due volte.
- Testi in italiano e inglese in `src/renderer/src/i18n.ts` (e `automations/testi/schermate.ts` per il pannello).
- Prima della fine: `npm run typecheck`, `npm run lint` (solo l'avviso ammesso `no-node-access`), `npm test`, `npm run build`, `npm run e2e`.

## Review Focus

1. **Un progetto misto** (un Agente con "Scrivi senza chiedere" e un Salva in un file che chiede): in "Che cosa può fare" non compare "Chiede il permesso". Prova nel compito 2.
2. **Un'Approvazione dentro un progetto incluso** che chiede dal pannello: l'intestazione è dell'Approvazione interna con "in {Sotto-agente}", non del Sotto-agente. Prova nel compito 4.
3. **Le Impostazioni aperte dal pannello** (senza cartella dei progetti né Servizi AI): il gruppo "Progetti e servizi" non compare, e il tablist resta valido per axe. Prova nel compito 6.
4. **Un progetto illeggibile nella pagina Progetti** (`modules: null`): la colonna "Fatto di" è vuota e dice "non si legge", senza errori. Prova nel compito 7.
5. **Un'intestazione con un nome lunghissimo al 200%**: non scorre di lato e non copre il titolo. Prova e2e nel compito 9.

---

### Task 1: I segni del progetto e il segno "approva"

**Files:**
- Modify: `src/shared/module-card.ts` (tipo `Sign`, `ORDER`, `signsOfType`, nuova `projectSigns`)
- Modify: `src/renderer/src/experience/Icons.tsx` (`IconSign` con `'review'`)
- Modify: `src/renderer/src/i18n.ts` (`sign.review`, `sign.review.maybe`)
- Test: `tests/module-card.test.ts`

**Interfaces:**
- Produces: `type Sign = 'asks' | 'review' | 'network' | 'local'`; `ORDER = ['asks', 'review', 'network', 'local']`.
- Produces: `projectSigns(project: Project, ctx: { localProfile: (id: string) => boolean; freeServer: (server: string, inner: boolean) => boolean }): Sign[]`. `freeServer` dice se quel server ha almeno uno strumento che agisce senza chiedere.

- [ ] **Step 1: Scrivere le prove che falliscono** in `tests/module-card.test.ts`:
  - `signsOfType('approval')` contiene `'review'`.
  - `projectSigns`, con `localProfile = (id) => id === 'ollama'` e `freeServer = () => false`:
    - un progetto con solo un Modello su `ollama` → `['local']`;
    - un progetto con un Salva bozza email → contiene `'network'`, non `'local'`;
    - un Modello senza servizio (`profile: ''`) → `['network']`;
    - un Modello dentro un Sotto-agente, su un servizio in rete → contiene `'network'`;
    - Salva in un file (chiede) e Agente con `writeFiles: true, confirmWrites: 'always'` → non contiene `'asks'`;
    - solo Salva in un file → contiene `'asks'`;
    - un Agente con `servers: ['conti']` e `freeServer = () => true` → non contiene `'asks'`;
    - un'Approvazione umana → contiene `'review'`.
- [ ] **Step 2: Lanciarle.** `npx vitest run tests/module-card.test.ts`. Expected: FAIL (`projectSigns` non esiste, `'review'` mancante).
- [ ] **Step 3: Scrivere il codice.**
  - `'network'` e `'local'` vengono dall'unione di `signsOf` su ogni modulo. `signsOf` scende già nei Sotto-agenti.
  - `'asks'` viene da `powersOf(project)`: tra le voci che agiscono (`write`, `move`, `draft`, e `server` quando `freeServer(server, inner)`), almeno una c'è e ognuna ha `asks === true`. Un `server` con `freeServer` falso non agisce senza chiedere e non conta.
  - `'review'` c'è se c'è una voce `review`.
  - Icona `review` in `IconSign`: una mano aperta, oppure una spunta in un cerchio, nello stile delle altre (`viewBox 0 0 20 20`, tratto).
  - Testi:
    - `sign.review`: "Si ferma per farti approvare" / "Stops for your approval";
    - `sign.review.maybe`: "Si ferma per farti approvare" (non è condizionale) / "Stops for your approval".
- [ ] **Step 4: Lanciarle.** Expected: PASS. Poi `npx vitest run tests/module-card-view.test.tsx tests/module-chooser.test.tsx`. Expected: PASS: la scheda dell'Approvazione ora mostra il segno; aggiornare solo i testi attesi se una prova lo elenca.
- [ ] **Step 5: Commit** "Linguaggio comune 2: i segni del progetto e il segno approva".

### Task 2: "Che cosa può fare" per argomento

**Files:**
- Modify: `src/renderer/src/dialogs/PowersDialog.tsx`
- Modify: `src/renderer/src/i18n.ts` (chiavi `powers.*`)
- Modify: `src/renderer/src/style.css` (`.powers-signs`, `.powers-line`)
- Test: `tests/powers.test.tsx` (le prove della finestra, da riga ~250)

**Interfaces:**
- Consumes: `projectSigns` (Task 1), `IconSign`, `FamilyIcon` (`experience/Icons.tsx`), `familyOf` (`shared/families.ts`).
- Produces: la stessa firma di `powersDialog(ctx)` di oggi.

- [ ] **Step 1: Riscrivere le prove della finestra** in `tests/powers.test.tsx`, al posto di quelle su `.brief`:
  - con il progetto `rich()`, che scrive senza chiedere, la riga dei segni (`.powers-signs`, testo) è esattamente "Si ferma per farti approvare. Usa internet o il computer.";
  - i titoli `h3`, in ordine, sono solo le sezioni con qualcosa da dire, tra "Usa modelli AI", "Legge file", "Scrive o sposta file", "Prepara bozze di email", "Legge pagine web", "Usa server MCP", "Si ferma e chiede a te", e poi "Limiti";
  - ogni riga di oggi c'è ancora, una volta sola: confrontare l'elenco dei `li` con le righe attese, compresa "modello non scelto" e "server mancante";
  - `single({})` mostra "Resta sul computer." e una riga `.powers-none` "Non legge né scrive file, non legge pagine web, non usa server MCP.";
  - `single({ profile: '' })` (modello senza servizio) mostra "Usa internet o il computer.";
  - un progetto con Salva in un file e un Agente "Scrivi senza chiedere" non mostra "Chiede il permesso";
  - il pulsante è "Ho capito", ha `is-primary` e chiude;
  - axe senza violazioni; il focus va sul testo (come oggi).
- [ ] **Step 2: Lanciarle.** `npx vitest run tests/powers.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Scrivere il codice.**
  - Il calcolo delle righe resta quello di oggi: modelli, server, `files`, bozze, web, approvazioni. Cambiano due cose:
    - un modello senza servizio dice "nessun servizio scelto: non si sa ancora dove andranno i dati";
    - le righe dei modelli remoti dicono "usa un servizio in rete".
  - Gruppi: `models` (sempre, se ci sono modelli), `read`, `write` (scrittura e spostamento), `mail`, `web`, `servers`, `review`. Ognuno compare solo se ha righe. Poi `limits`, sempre.
  - I gruppi vuoti tra `read`/`write`, `web` e `servers` diventano una sola frase `.powers-none`, costruita dalle parti che mancano.
  - Ogni riga che nomina un modulo mostra davanti `FamilyIcon` del suo tipo. Per sapere il tipo, `powersOf` deve dare anche `type` in ogni `Power`: aggiungere `type: string` alla base in `src/shared/powers.ts`, senza cambiare `powerLines`.
  - La riga dei segni: le pastiglie dei segni del progetto, con il testo `sign.*`, unite da ". " e chiuse da un punto.
  - `freeServer` viene da `mcpServers`: un server ha uno strumento che agisce senza chiedere se `shown(tool) === 'always'` (la funzione che il file ha già). Un server che manca conta come non libero.
  - `localProfile` viene da `profiles` (`local === true`).
  - Togliere `.brief` e le chiavi `powers.brief*`. Nuove chiavi: `powers.h.models`, `powers.h.read`, `powers.h.write`, `powers.h.mail`, `powers.h.web`, `powers.h.servers`, `powers.h.review`, `powers.none.*`, `powers.ok` ("Ho capito" / "Got it").
- [ ] **Step 4: Lanciarle.** Expected: PASS. Poi `npx vitest run tests/powers.test.tsx tests/module-card.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** "Linguaggio comune 2: Che cosa può fare per argomento".

### Task 3: L'intestazione del modulo e il peso dei pulsanti nelle finestre

**Files:**
- Create: `src/renderer/src/dialogs/ModuleHeader.tsx`
- Modify: `src/renderer/src/Dialog.tsx` (`Dialog`, `PromptDialog`, `ReviewDialog`, `StepDialog`)
- Modify: `src/renderer/src/dialogs/RunDialogs.tsx`
- Modify: `src/renderer/src/i18n.ts` (`dialog.from`, `dialog.from.inner`, `input.answer`)
- Modify: `src/renderer/src/style.css` (`.module-header`, `.dialog-actions .is-danger`, etichetta della revisione)
- Test: `tests/run-dialogs.test.tsx` (nuovo)

**Interfaces:**
- Produces: `type AskingModule = { name: string; type: string; inside?: string }`. `inside` è il nome del Sotto-agente esterno.
- Produces: `ModuleHeader(props: { t: Translate; lang: Lang; module: AskingModule }): JSX.Element`. È `aria-hidden` e mostra `FamilyIcon`, il nome e "tipo · famiglia" (solo la famiglia se il nome è uguale al tipo), più "in {inside}".
- Produces: `fromText(t, lang, module: AskingModule): string`, cioè "Da Controllo, Approvazione umana." oppure "Da Controllo, Approvazione umana, in Revisore.".
- Produces: `Dialog` accetta `header?: ReactNode` (sopra l'`h2`) e `description?: string` (un `<p className="visually-hidden">` collegato con `aria-describedby`).
- Produces: `ReviewDialog`, `StepDialog` e `PromptDialog` accettano `module?: AskingModule`.
  - `ReviewDialog`: con `module` il titolo è `message` (o `review.default` se vuoto), il paragrafo del messaggio sparisce e la `textarea` è descritta solo dai tasti.
  - `PromptDialog`: con `module` il titolo è la domanda e l'etichetta è `input.answer` ("La tua risposta" / "Your answer").

- [ ] **Step 1: Scrivere le prove** in `tests/run-dialogs.test.tsx`:
  - `ReviewDialog` con `module={{ name: 'Controllo', type: 'approval' }}` e `message: 'Va bene questo testo?'`:
    - `getByRole('dialog', { name: 'Va bene questo testo?' })` ha come descrizione accessibile "Da Controllo, Approvazione umana.";
    - "Controllo" compare una volta sola nell'albero accessibile;
    - Approva ha `is-primary`; Ferma l'esecuzione ha `is-danger`;
    - l'ordine dei pulsanti nel DOM è Approva, Rifiuta, Ferma (come oggi).
  - `ReviewDialog` con `message: ''`: il titolo è il testo di `review.default`.
  - `ReviewDialog` con `inside: 'Revisore'`: la descrizione è "Da Controllo, Approvazione umana, in Revisore.".
  - `PromptDialog` con `module={{ name: 'Domanda', type: 'input' }}` e domanda "Di che cosa parliamo?":
    - il dialogo si chiama "Di che cosa parliamo?";
    - il campo si chiama "La tua risposta";
    - Conferma è `is-primary`.
  - Il nome uguale al tipo (`{ name: 'Approvazione umana', type: 'approval' }`) dà la descrizione "Da Approvazione umana, Decide la strada.".
  - axe senza violazioni per tutte e tre.
- [ ] **Step 2: Lanciarle.** `npx vitest run tests/run-dialogs.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Scrivere il codice.**
  - In `RunDialogs.tsx`:
    - `module` si ricava dal progetto per `stepAsk`, `review` e `inputRequest`;
    - per `review.via` il nome è l'ultimo pezzo di `via` (separatore " › "), il tipo è `review.viaType` (Task 4) e `inside` è il nome del modulo esterno.
  - CSS:
    - `.dialog-actions .is-danger { color: var(--danger); border: 1px solid var(--danger); background: transparent; margin-inline-end: auto; order: -1 }`: va a sinistra solo con il CSS;
    - i pulsanti non primari sono piatti.
  - La `label` della revisione mette l'etichetta in un blocco sopra il campo (`display: block; margin-bottom`). La prova a vista è nel compito 9.
- [ ] **Step 4: Lanciarle.** Expected: PASS. Poi `npx vitest run` di tutto. Expected: PASS: aggiornare solo i titoli attesi nelle prove che aprivano Domanda o Approvazione.
- [ ] **Step 5: Commit** "Linguaggio comune 2: le finestre dicono da quale modulo arrivano".

### Task 4: Nome e tipo del modulo dove servono (coda del pannello, progetti inclusi)

**Files:**
- Modify: `src/shared/engine.ts` (`ReviewRequest.viaType?: string`; dove si passa `via`, riga ~507)
- Modify: `src/shared/protocol.ts` (righe ~82–84: `name` e `type` facoltativi nei payload `input`, `review`, `step`; `viaType` in `reviewRequest`)
- Modify: `src/engine/runner.ts` (righe ~85, ~92, ~104: aggiungere `name` e `type` dal `spec.project`)
- Modify: `src/renderer/src/panel/Panel.tsx` (righe ~425–470: passare `module`)
- Test: `tests/engine.test.ts` o il file che oggi prova `via` (cercare `via:` in `tests/`); `tests/panel.test.tsx`

**Interfaces:**
- Consumes: `AskingModule` (Task 3).
- Produces: nei payload della coda `name?: string` e `type?: string`. Senza questi campi (voci salvate prima) il pannello mostra la finestra senza intestazione, come oggi.

- [ ] **Step 1: Scrivere le prove.**
  - Un progetto con un Sotto-agente "Revisore" che contiene un'Approvazione "Controllo": la richiesta che arriva a `host.review` ha `via` che finisce con "Controllo" e `viaType === 'approval'`.
  - In `tests/panel.test.tsx`, una voce `review` con `name: 'Controllo', type: 'approval'` apre una finestra descritta "Da Controllo, Approvazione umana.".
  - Una voce senza `name` apre la finestra con il titolo di oggi.
  - Il protocollo accetta un payload `review` con `name` e `type` e rifiuta un `type` che non è un codice.
- [ ] **Step 2: Lanciarle.** Expected: FAIL.
- [ ] **Step 3: Scrivere il codice.** In `engine.ts`, quando `request.via` manca, `viaType` è il `type` di `sub.modules.find((m) => m.id === innerId)`; altrimenti resta quello della richiesta interna.
- [ ] **Step 4: Lanciarle.** Expected: PASS. Poi `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit** "Linguaggio comune 2: nome e tipo del modulo nella coda e dai progetti inclusi".

### Task 5: Il pannello Automazioni

**Files:**
- Modify: `src/renderer/src/experience/Icons.tsx` (`TriggerIcon`)
- Modify: `src/renderer/src/panel/AutomationsTab.tsx` (righe ~85–101), `src/renderer/src/panel/HistoryTab.tsx` (~347), `src/renderer/src/automations/AutomationForm.tsx` (la scelta dell'innesco)
- Modify: `src/renderer/src/panel/Panel.tsx` (righe ~502 e ~543: suggerimenti; `PANEL_COMMANDS` con `'shortcuts'`; finestra dei tasti)
- Modify: `src/renderer/src/style.css` (togliere `.trigger-kind::before`; stato a pallino; azioni piatte)
- Test: `tests/panel.test.tsx`

**Interfaces:**
- Produces: `TriggerIcon(props: { kind: 'schedule' | 'file' | 'email' | 'webhook' })`: `aria-hidden`, classe `trigger-icon`, colori `--fam-starts`.

- [ ] **Step 1: Scrivere le prove** in `tests/panel.test.tsx`:
  - ogni riga della tabella ha un `svg.trigger-icon` dentro la cella Innesco, e il nome accessibile della cella è solo il testo dell'innesco;
  - il testo "Frecce per cambiare sezione" esiste, ma dentro un elemento `.visually-hidden`;
  - la colonna Progetto non c'è più; il nome accessibile della cella del nome è "Riepilogo mattino, progetto Riepilogo giornaliero";
  - il tasto delle Scorciatoie apre una finestra "Scorciatoie del pannello" che elenca Ferma tutto e F6;
  - il pulsante Ferma tutto ha `is-danger`, le azioni di riga non hanno `is-primary`;
  - axe senza violazioni.
- [ ] **Step 2: Lanciarle.** Expected: FAIL.
- [ ] **Step 3: Scrivere il codice.**
  - Icone: orologio, cartella, busta, due anelli. Lo stato `[data-state]::before` diventa un cerchio pieno di `0.6rem` (verde `--ok`, miele per `running`/`queued`, `--line-strong` per spenta, pausa, saltata, fermata e rifiutata, `--danger` per l'errore) al posto del `clip-path` esagonale, in tutto il pannello. I colori forzati restano come oggi.
  - "Ferma tutto" ha `is-danger` con le stesse regole del Task 3.
- [ ] **Step 4: Lanciarle.** Expected: PASS. Poi `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit** "Linguaggio comune 2: il pannello Automazioni".

### Task 6: Le Impostazioni a gruppi

**Files:**
- Modify: `src/renderer/src/dialogs/SettingsDialog.tsx`
- Modify: `src/renderer/src/i18n.ts` (`settings.group.*`, `settings.services`, `settings.done`)
- Modify: `src/renderer/src/App.tsx` (riga ~1278: `onServices`)
- Modify: `src/renderer/src/style.css` (`.settings-layout`, `.settings-tabs`)
- Test: `tests/settings-dialog.test.tsx` (nuovo)

**Interfaces:**
- Produces: `SettingsDialog` accetta `onServices?: () => void`. Il pulsante "Servizi AI…" c'è solo se `onServices` esiste.
- Produces: `type SettingsGroup = 'general' | 'look' | 'reading' | 'projects' | 'automations'`. L'ultimo gruppo usato si ricorda in una variabile di modulo, solo per la sessione.

- [ ] **Step 1: Scrivere le prove:**
  - `getByRole('tablist', { name: 'Impostazioni' })` ha `aria-orientation="vertical"` e i tab Generale, Aspetto, Lettura e annunci, Progetti e servizi, più Automazioni solo con `automations`;
  - senza `projects` e senza `onServices` il tab Progetti e servizi non c'è;
  - all'apertura il fuoco è sul tab Generale; Freccia giù va su Aspetto, che mostra Esperienza, Tema, Dimensione del testo e Mostra il diagramma, e nasconde Lingua;
  - il `tabpanel` si chiama come il tab;
  - "Servizi AI…" chiama `onServices`;
  - il pulsante "Fatto" ha `is-primary` e chiude;
  - riaprire la finestra riparte dall'ultimo gruppo usato;
  - axe senza violazioni con e senza Automazioni.
- [ ] **Step 2: Lanciarle.** Expected: FAIL.
- [ ] **Step 3: Scrivere il codice.**
  - Il tablist segue lo schema ARIA: `tabindex` mobile, e frecce, Inizio e Fine.
  - In `App.tsx`, `onServices` chiude le Impostazioni e apre i servizi come il comando del menu. Shell e Panel non lo passano.
  - Sotto i `40rem` di larghezza l'elenco va sopra, in orizzontale.
- [ ] **Step 4: Lanciarle.** Expected: PASS. Poi `npx vitest run tests/settings.test.tsx tests/automation-settings.test.tsx tests/settings-automations.test.ts`. Expected: PASS, aggiornando solo i passi che cercavano una scelta senza aprire il suo gruppo.
- [ ] **Step 5: Commit** "Linguaggio comune 2: le Impostazioni a gruppi".

### Task 7: La pagina Progetti

**Files:**
- Modify: `src/shared/project-files.ts` (`ProjectEntry.description?: string`, `ProjectEntry.types?: string[]`)
- Modify: `src/main/project-store.ts` (riga ~70)
- Modify: `src/renderer/src/pages/ProjectsPage.tsx` (righe ~321–347)
- Modify: `src/renderer/src/i18n.ts` (`projects.col.made`, `projects.made.unreadable`)
- Test: `tests/projects-store.test.ts`, `tests/projects-page.test.tsx`

**Interfaces:**
- Consumes: `FAMILIES`, `familyOf` (`shared/families.ts`), `FamilyIcon`.
- Produces: `familiesOf(types: string[]): Family[]`, nell'ordine di `FAMILIES`, senza doppioni, in `src/shared/families.ts`.

- [ ] **Step 1: Scrivere le prove:**
  - lo store elenca un progetto con `description: 'Scrive una bozza'` e moduli input, model, output: la voce ha `description` e `types: ['input', 'model', 'output']`; una descrizione vuota non c'è;
  - `familiesOf(['output', 'input', 'model', 'model'])` dà `['starts', 'thinks', 'answers']`;
  - nella pagina, la cella "Fatto di" contiene un testo nascosto "parte, pensa, risponde" e tre `svg` `aria-hidden`;
  - il pulsante del nome ha come descrizione accessibile la descrizione del progetto;
  - una voce con `modules: null` ha la cella "Fatto di" con "non si legge" e nessuna icona;
  - axe senza violazioni.
- [ ] **Step 2: Lanciarle.** Expected: FAIL.
- [ ] **Step 3: Scrivere il codice.** La descrizione sta sotto il pulsante, in `.project-desc`, con un `id` collegato dal pulsante con `aria-describedby`.
- [ ] **Step 4: Lanciarle.** Expected: PASS.
- [ ] **Step 5: Commit** "Linguaggio comune 2: la pagina Progetti dice di che cosa è fatto un progetto".

### Task 8: La configurazione guidata, "Come è fatto un progetto"

**Files:**
- Modify: `src/renderer/src/pages/WelcomePage.tsx` (`type Step = 1 | 2 | 3 | 4 | 5 | 6`; il nuovo passo 5; il vecchio 5 diventa 6)
- Modify: `src/renderer/src/i18n.ts` (le chiavi `welcome.5.*` diventano `welcome.6.*`; le nuove `welcome.5.title`, `welcome.5.text`, `welcome.5.path`, `family.hint.*`)
- Test: `tests/welcome-page.test.tsx`, `e2e/benvenuto.spec.ts` (riga ~78: "passo 6 di 6")

**Interfaces:**
- Consumes: `FAMILIES`, `FamilyIcon`.

- [ ] **Step 1: Scrivere le prove:**
  - dal passo 4, Avanti porta a "Come è fatto un progetto, passo 5 di 6";
  - il passo ha un elenco di 6 voci, la prima "Parte: da dove comincia: una domanda, un orario, un file";
  - Salta questo passo porta al passo 6, "Il primo progetto";
  - con `again` il passo 6 dice il testo di oggi.
- [ ] **Step 2: Lanciarle.** Expected: FAIL.
- [ ] **Step 3: Scrivere il codice.** Usare i testi della spec, sezione 6. La griglia ha due colonne, e una sola sotto i `40rem`.
- [ ] **Step 4: Lanciarle.** Expected: PASS. Poi `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit** "Linguaggio comune 2: la configurazione guidata presenta le famiglie".

### Task 9: Verifica, schermate e documenti

**Files:**
- Create: `e2e/linguaggio-2.spec.ts`
- Modify: `DESIGN.md`, `docs/prove-manuali.md` (una sezione nuova dopo la §43)

- [ ] **Step 1: Scrivere la prova e2e:**
  - un progetto con un'Approvazione umana chiamata con 60 caratteri, eseguito al 200% (`textSize: 'larger'`): la finestra non scorre di lato (`scrollWidth <= clientWidth`) e l'etichetta "Testo da controllare" è tutta sopra il campo (il `bottom` dell'etichetta è sotto il `top` del campo o uguale);
  - schermate in `test-results/schermate-linguaggio-2/` di: Approvazione, Domanda, Che cosa può fare, Impostazioni (Aspetto), Progetti, passo 5 della configurazione guidata e pannello Automazioni. Per ognuna: tema chiaro, tema scuro e colori forzati.
- [ ] **Step 2: Lanciarla e guardare le schermate.** `npx playwright test e2e/linguaggio-2.spec.ts`. Expected: PASS. Nelle schermate niente di tagliato o coperto, e colori delle famiglie solo sulle icone.
- [ ] **Step 3: Aggiornare i documenti.**
  - `DESIGN.md`: intestazione delle finestre, peso dei pulsanti, segno approva, icone degli inneschi, Impostazioni a gruppi.
  - `docs/prove-manuali.md`: NVDA e VoiceOver su Approvazione, Che cosa può fare, Impostazioni e passo 5.
- [ ] **Step 4: Verifica completa.** `npm run typecheck && npm run lint && npm test && npm run build && npm run e2e`. Expected: tutto verde, con solo l'avviso ammesso `no-node-access`. Inoltre `~/Documents/Arnia` ha le stesse voci di prima.
- [ ] **Step 5: Commit** "Linguaggio comune 2: verifica e documenti".
