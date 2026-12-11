# Tappa 3, pacchetto U: le schermate delle automazioni

Che cosa è stato fatto del pacchetto U di `docs/tappa-3.md` (sezione 10): le voci 3.8, 3.9, 3.10 e 3.11 dal lato dell'interfaccia, più le impostazioni della decisione 6. La specifica è la sezione 7; le decisioni della sezione 11 valgono su tutto il resto.

## In breve

- **Pannello Automazioni** in una finestra a sé (decisione 11.1): la stessa pagina dell'editor caricata con `?view=panel`. Titolo della finestra "Arnia: Automazioni", un titolo di primo livello, tre schede vere (`tablist`, frecce, Home, End; il fuoco parte dalla scheda scelta):
  - **Automazioni**: una tabella con didascalia ("3 automazioni, 2 attive"), intestazioni di colonna, il nome come intestazione di riga. Colonne: Nome, Progetto, Innesco (in parole), Stato (in parole, mai solo colore), Prossima esecuzione, Ultima esecuzione, Azioni. Azioni per riga: Attiva (un pulsante con `aria-pressed`), Modifica…, Esegui ora, Cronologia, Elimina…; il nome di ogni pulsante dice anche l'automazione ("Esegui ora Riepilogo mattino"). Sopra: Nuova automazione…, Metti in pausa tutte / Riprendi tutte, **Ferma tutto**, Impostazioni.
  - **Cronologia**: filtri (automazione, comprese "a mano"; esito; periodo; ricerca nel nome), tabella "Esecuzioni, dalla più recente" con Quando, Automazione, Innesco, Esito, Durata, Spesa, Dettagli; "Mostra altre 50". Il dettaglio sostituisce la tabella, con il fuoco sul titolo: riepilogo, che cosa ha ricevuto (campo per campo), il Registro ricostruito dagli eventi con le stesse parole del Registro dell'editor, **Esegui di nuovo**, **Copia registro**, **Torna alla cronologia** (il fuoco torna su Dettagli della stessa riga).
  - **Approvazioni**: il conteggio nel nome della scheda ("Approvazioni (2)"), un titolo che dice quante sono, una tabella (Automazione, Che cosa chiede, Da quando, Scade, Rispondi). Rispondi apre la finestra giusta: Approvazione umana con il testo intero e modificabile, Ingresso, passo per passo, conferma di sicurezza (finestra di sistema del principale, pacchetto S) e **effetto dall'esito sconosciuto** con tre scelte: Rifalla, Considerala fatta, Ferma l'esecuzione (il fuoco parte da Ferma, la scelta che non rifà niente). Dopo una risposta il fuoco va alla voce seguente, o al titolo "Nessuna approvazione in attesa".
- **Ferma tutto** dal pannello, dal menu e da Cmd/Ctrl+Maiusc+Punto: ferma le esecuzioni e mette in pausa; l'annuncio va nella regione urgente con lo stesso testo della notifica di Y ("Fermate 2 esecuzioni. Automazioni in pausa: le riattivi dal pannello o dal menu dell'icona.").
- **Modulo di un'automazione** (nuova dal progetto aperto, o modifica): Nome; Progetto (copia congelata, con "Aggiorna alla versione attuale del progetto" in modifica); Che cosa la fa partire (quattro scelte; i campi dell'innesco sono quelli dei pacchetti O, C, W, E, e un innesco senza campi dice "arriva presto"); recupero delle esecuzioni perse (O); Ingressi (che campo dell'innesco riceve ogni Ingresso del progetto); se parte mentre è già in corso (in fila, saltala, insieme fino a 3); limiti di spesa al giorno e al mese (virgola o punto, vuoto = senza limite); chiedi prima delle azioni con effetti esterni (spegnerla chiede la seconda finestra di sistema di S); notifiche; ore prima che una domanda senza risposta fermi l'esecuzione; un **riepilogo in una frase** legato al pulsante Salva. Errori legati al campo, fuoco sul primo errore, nessun salvataggio a metà.
- **Impostazioni, sezione Automazioni** (decisione 6), nella finestra del progetto e nel pannello: Avvia Arnia all'accesso al computer (con lo stato vero del sistema: da consentire sul Mac, spento da Windows, non disponibile), Alla chiusura della finestra continua a lavorare, Esecuzioni automatiche insieme al massimo (1-5), Conserva la cronologia per (7, 30, 90 giorni, un anno, sempre), Notifiche per le automazioni nuove, **Togli automazioni e avvio all'accesso…**. `keepRunningWhenClosed`, `maxAutomationRuns`, `historyDays` e `notify` ora sopravvivono a `mergeSettings`.
- **Menu Automazioni** (tra Agente e Vista): Pannello automazioni (Cmd/Ctrl+Maiusc+U), Cronologia delle esecuzioni (Cmd/Ctrl+Maiusc+H), Approvazioni in attesa (Cmd/Ctrl+Maiusc+J), Nuova automazione da questo progetto, Metti in pausa o riprendi le automazioni, Ferma tutto (Cmd/Ctrl+Maiusc+Punto). Ferma tutto anche nel menu Agente, sotto Ferma. "Togli automazioni e avvio all'accesso…" nel menu Aiuto, che chiama il principale (non l'interfaccia).
- **Dalla finestra del progetto**: un'approvazione nuova si annuncia una volta, cortese, con il tasto per raggiungerla ("Un'approvazione aspetta. Ctrl+Maiusc+J apre la coda."); un conteggio che scende tace.

## Dove sta

| File | Che cosa fa |
|---|---|
| `src/shared/settings.ts` | `keepRunningWhenClosed`, `maxAutomationRuns`, `historyDays`, `notify`, con i loro controlli in `mergeSettings`. |
| `src/shared/commands.ts` | Sei comandi nuovi: `automations`, `history`, `approvals`, `newAutomation`, `pauseAutomations`, `stopAll`. |
| `src/main/menu.ts` | Il menu Automazioni, Ferma tutto nel menu Agente, la voce di pulizia nel menu Aiuto (`MenuHooks.cleanup`). |
| `src/preload/index.ts` | I canali di S, di Y e dei collegamenti (sotto). |
| `src/renderer/src/automations/api.ts`, `bridge.ts` | I tipi e un ponte prudente: un canale che manca o una risposta storta diventano "non disponibile", mai un'eccezione. Il ponte traduce l'innesco nella forma dei collegamenti (`{ kind, ...campi }`). |
| `src/renderer/src/automations/words.ts`, `testi/schermate.ts` | Le parole: stato, motivo di un errore, innesco, esito, durata, spesa; tutti i testi in italiano e in inglese. |
| `src/renderer/src/automations/AutomationForm.tsx` | Il modulo. |
| `src/renderer/src/automations/AutomationSettings.tsx` | La sezione Automazioni delle Impostazioni (`dialogs/SettingsDialog.tsx` la mostra se ci sono i servizi). |
| `src/renderer/src/automations/useEditorAutomations.tsx` | I comandi del menu Automazioni nella finestra del progetto, il modulo dal progetto aperto, l'avviso delle approvazioni (`App.tsx` lo usa). |
| `src/renderer/src/panel/` | Il pannello: `Panel.tsx` (finestra, schede, annunciatore, comandi, finestre di risposta), `AutomationsTab.tsx`, `HistoryTab.tsx`, `PendingTab.tsx`, `replay.ts` (Registro dagli eventi), `tableKeys.ts` (frecce tra le righe), `target.ts` (l'indirizzo `?view=panel&tab=…`). |
| `src/renderer/src/main.tsx` | Con `?view=panel` disegna il pannello invece dell'editor. |
| `src/renderer/src/style.css` | Lo stile del pannello, in fondo al file. |
| `tests/` | `settings-automations`, `commands-automations`, `preload-automations`, `automation-bridge`, `automation-words`, `automation-form`, `automation-settings`, `editor-automations`, `panel`, `panel-target`; dati finti in `tests/fixtures/automazioni-finte.ts`, aiuti in `tests/fixtures/pagina.ts`. |
| `e2e/pannello-automazioni.spec.ts` | Tastiera, fuoco, annunci, axe con il contrasto e schermate in Chromium vero. **Non** `e2e/automazioni.spec.ts`: quel nome l'hanno già preso i collegamenti nel loro ramo. |

## Accessibilità: le scelte

- **Tabelle vere, non griglie ARIA.** Gli screen reader hanno già i comandi delle tabelle (Ctrl+Alt+frecce, VO+frecce, T per saltare); una griglia li toglierebbe. Per chi usa la tastiera senza screen reader, freccia su e giù su un pulsante di riga portano allo stesso pulsante della riga vicina.
- **Un solo annunciatore** con due regioni (cortese e urgente), come l'editor. Si annuncia ciò che la persona ha fatto e gli errori nuovi del motore, una volta; gli aggiornamenti dal motore non si annunciano.
- **Fuoco prevedibile:** all'apertura sulla scheda scelta, o sul primo Rispondi se il pannello si apre dalle approvazioni; dopo l'eliminazione sul primo pulsante della riga vicina; dopo una risposta sulla voce seguente; chiusa una finestra, torna dove era.
- **F6** gira tra schede, comandi e contenuto, come le zone dell'editor.
- **Stato mai solo colore:** la parola c'è sempre; accanto una cella esagonale piena (attiva, riuscita), vuota (spenta, in attesa), rossa (errore), miele con bordo scuro (in corso). Il miele solo per la scheda scelta, la riga a fuoco e l'azione principale (regola del miele di `DESIGN.md`).
- **Visiva ed essenziale:** in essenziale niente ombre, bordi da 2px, niente esagono nel titolo; movimento solo in visiva senza riduzione del movimento. Contrasto forzato: bordi `CanvasText`, scelta e riga a fuoco in `Highlight`, interruttore in `Highlight`/`HighlightText`.
- **Zoom al 200%:** la pagina scorre tutta insieme; la sola eccezione è la tabella larga, che scorre di lato nel suo riquadro (eccezione delle tabelle di dati in WCAG 1.4.10): ridisegnarla a schede le toglierebbe la semantica di tabella in Safari.
- **Scorciatoie:** tutte con Cmd/Ctrl+Maiusc, nessuna con Insert, Bloc Maiusc o Ctrl+Opzione; `tests/commands-automations.test.ts` controlla che non si scontrino con le altre, su Mac e altrove.

## Scostamenti dalla specifica, e perché

1. **Un'attivazione rifiutata lascia il modulo aperto** invece di salvare l'automazione spenta: il principale (S) non salva niente se la persona dice no nella finestra di sistema, e un modulo che si chiude perderebbe quello che ha scritto. Il messaggio lo dice ("Automazione non attivata: non l'hai consentita nella finestra di sistema. Il modulo resta aperto.").
2. **Nel pannello le conferme di sicurezza vengono da `confirms:list`**, non da `pending:list`: le apre solo il principale, con una finestra di sistema (S); i collegamenti hanno fatto lo stesso.
3. **Le notifiche nelle Impostazioni sono i valori di partenza delle automazioni nuove**; ogni automazione ha poi le sue caselle nel modulo.
4. **Nessuna scorciatoia per singola scheda** (Cmd+1/2/3): Cmd/Ctrl+Maiusc+U, H e J portano già alle tre schede, anche dalla finestra del progetto.

## Per i collegamenti

Il ramo dei collegamenti (`claude/elated-pare-70f869`, `docs/tappa-3-collegamenti.md`) ha già nel principale `automations:list`, `automation:enabled`, `automation:run-now`, `automations:pause`, `runs:stop-all`, `history:query`, `history:run`, `pending:list` e `automation:activate` con `options`. Il preload di questo ramo li usa con quella forma (`automation:enabled` con `{ id, on }`, l'innesco come `{ kind, ...campi }`). Mancano ancora, e il pannello li usa già con un ripiego:

1. **`panel:open`** (`ipcRenderer.send`, argomento `{ view: 'automations' | 'history' | 'pending' | 'new', automationId?, runId? }`): apre o porta in primo piano la seconda finestra, con lo stesso preload, caricando `index.html?view=panel&tab=<automations|history|pending|new>&automation=<id>&run=<id>` (vedi `src/renderer/src/panel/target.ts`). Se è già aperta, le manda **`panel:target`** con lo stesso oggetto. `openTarget` di `index.ts` (Y) va sostituito con questo: `{ view: 'panel' }` → `automations`, `{ view: 'pending' }` → `pending` (il pannello mette il fuoco sul primo Rispondi), `{ view: 'history', automationId, runId }` → `history`. Oggi, senza il canale, i comandi del menu Automazioni non aprono niente.
2. **`automations:changed`** (evento verso tutte le finestre, senza argomenti) quando il motore manda `automations.changed`: il pannello rilegge l'elenco.
3. **`pending:count`** (evento, un numero) con la somma di `pending.changed` e delle conferme in coda, come il numero dell'icona: il pannello rilegge la coda e la finestra del progetto annuncia un'approvazione nuova.
4. **`automation:options`** (`{ id, sourcePath, inputs, missed, concurrency, maxParallel, notify, dayCapUsd, monthCapUsd, maxRunsDay, pendingHours }` → `{ ok }`): salvare solo le scelte di un'automazione, che non cambiano che cosa può fare, senza la finestra di sistema. Finché manca, il modulo le manda con un'attivazione (`project: null`), che chiede di nuovo la conferma.
5. **`automation:activate` con `project: null`** = tieni la copia già consentita (modifica di nome o innesco senza "Aggiorna"). Finché il principale lo rifiuta, la modifica di nome o innesco senza "Aggiorna" non si salva, e il modulo lo dice.
6. **`history:rerun`** (`runId` → `{ ok, runId }`): "Esegui di nuovo" con gli stessi dati. Finché manca, il pulsante dice "non disponibile".
7. **`history:run` con `snapshot`** (la copia congelata dell'esecuzione): il Registro del dettaglio mostra i nomi dei moduli invece dei codici.
8. **`history:query` con `filter.manual: true`** (solo le esecuzioni a mano): oggi il filtro si fa nel ponte, e una pagina può risultare più corta.
9. **Menu Aiuto:** passare `{ cleanup }` a `buildMenu(lang, shortcuts, send, hooks)` in `index.ts`, con la funzione di Y che apre le sue due conferme. Senza, la voce non compare.
10. **`maxAutomationRuns` e `historyDays`** delle Impostazioni vanno al motore (`settings:set` → `sendConfig`).
11. **`unknown-effect`:** la finestra con Rifalla, Considerala fatta e Ferma c'è (`UnknownEffectDialog` in `Panel.tsx`) e risponde con `pending:answer` e `'redo' | 'done' | 'stop'`. Per le esecuzioni a mano nell'editor va aggiunta a `runAsk` in `protocol.ts`, come scrivono i collegamenti.
12. **`automations:list` con `{ ok: false, code }`:** il ponte oggi lo legge come elenco vuoto. Va distinto, perché il pannello dica "Le automazioni non rispondono" invece di "Nessuna automazione".

Per Y: `keepRunningWhenClosed` ora c'è, la prova `test.fixme` di `e2e/sistema.spec.ts` si può accendere.

## Limiti onesti

- **I canali del pannello non sono veri in questo ramo**: le prove unitarie e l'e2e del pannello usano dati finti (l'e2e finge i canali nel processo principale e apre la seconda finestra da sé). Quando i collegamenti e U sono insieme, va rifatta una prova sulle automazioni vere del motore.
- **Windows non è provato.**
- **La finestra di sistema per le conferme** e l'avvio all'accesso vero si provano solo a mano.
- **I campi degli inneschi file, webhook ed email** sono dei pacchetti C, W, E: se in questo ramo non ci sono, il modulo dice "arriva presto".
- Le impostazioni cambiate nel pannello non arrivano subito alla finestra del progetto aperta (e viceversa): valgono alla prossima apertura.
- `automation:effects` cambia il registro ma non l'`askEffects` dell'elenco del motore (lo dicono i collegamenti): il modulo può mostrare il valore vecchio.

## Verifiche fatte (Mac, Node 24.21.0)

- `npm run typecheck`: nessun errore.
- `npm test`: 73 file, 869 prove, tutte verdi (+79 di questo pacchetto).
- `npm run build`: riuscito.
- `npm run lint`: 158 errori e 1 avviso, come prima; nessuno nei file di questo pacchetto. (Nel worktree mancava `tools/lint/node_modules`: collegamento temporaneo a quello del checkout principale, poi tolto.)
- `npm run e2e`: 30 verdi e 2 saltate già prima (il pacchetto senza `ARNIA_PACCHETTO`, e la `test.fixme` di Y su `keepRunningWhenClosed`, che ora si può accendere); 7 nuove in `e2e/pannello-automazioni.spec.ts`, con axe (WCAG 2.2 AA e best practice, contrasto compreso) senza violazioni nelle tre schede e nel modulo, in visiva ed essenziale, chiaro e scuro.
- **Schermate** guardate una per una in `test-results/schermate-automazioni/` (le rigenera l'e2e): tre schede e modulo × visiva ed essenziale × chiaro e scuro, più lo zoom al 200%. Corretti dopo averle viste: nomi spezzati a metà parola, la cella "spenta" disegnata male, il titolo "Quando parte" ripetuto nel modulo, i pulsanti a scelta non allineati.

## Da aggiungere al copione manuale (`docs/prove-manuali.md`)

Prima di tutto, con i collegamenti uniti: un progetto salvato con un Agente che scrive un file, e un'automazione "ogni 5 minuti" creata dal menu Automazioni → Nuova automazione da questo progetto.

### Per tutti gli screen reader

1. **Creare.** Menu Automazioni → Nuova automazione da questo progetto. Il fuoco è su Nome, che dice anche "Come la trovi nella tabella e nelle notifiche". Tab fino a "Che cosa la fa partire": quattro pulsanti di scelta, "A orario" scelto. I campi dell'orario seguono. Cancellare l'ora e scrivere "boh", Salva: si sente l'errore dell'ora e il fuoco è lì. Correggere. Il pulsante "Salva e attiva" legge anche il riepilogo in una frase. Salvare: "Arnia chiede conferma con una finestra di sistema.", poi la finestra di sistema. Dopo il sì: "Riepilogo attiva." e, se è la prima, la proposta dell'avvio all'accesso.
2. **Il pannello.** Cmd/Ctrl+Maiusc+U. Si sente "Arnia: Automazioni", il titolo, e il fuoco è sulla scheda Automazioni. Frecce destra e sinistra cambiano scheda. Tab entra nei comandi, poi nella tabella. Con i comandi delle tabelle dello screen reader, la didascalia "N automazioni, M attive", le intestazioni di colonna e il nome della riga si leggono a ogni cella.
3. **Attiva.** Sul pulsante "Attiva Riepilogo mattino" si sente "attivato" o "premuto". Spazio lo spegne: il fuoco resta lì e si sente "Riepilogo mattino spenta.". Freccia giù porta allo stesso pulsante della riga sotto.
4. **Ferma tutto.** Cmd/Ctrl+Maiusc+Punto, da qualunque punto: "Fermate N esecuzioni. Automazioni in pausa…" subito, interrompendo la lettura. Il pulsante accanto ora dice "Riprendi tutte".
5. **Cronologia.** Cmd/Ctrl+Maiusc+H. I filtri sono un gruppo "Filtri"; cambiare Esito annuncia quante esecuzioni ci sono. Dettagli su una riga: il fuoco va sul titolo "Riepilogo mattino, …". Leggere il riepilogo (lista di definizioni) e il Registro. "Torna alla cronologia": il fuoco torna su Dettagli della stessa riga.
6. **Approvazioni.** Aspettare una conferma di scrittura. Dalla finestra del progetto si sente una volta "Un'approvazione aspetta. Cmd/Ctrl+Maiusc+J apre la coda.". Cmd/Ctrl+Maiusc+J: il fuoco è sul primo "Rispondi". Invio: la finestra di sistema. Dopo il sì: "Consentito. Nessuna approvazione in attesa." e il fuoco sul titolo della coda.
7. **Impostazioni.** Cmd/Ctrl+Virgola, Tab fino alla sezione Automazioni (titolo di terzo livello). Ogni scelta dice "Impostazione salvata.". La casella dell'avvio all'accesso dice anche lo stato del sistema.
8. **Visiva ed essenziale.** Cmd/Ctrl+Maiusc+E nella finestra del progetto, poi riaprire il pannello: stessi nomi, stessi annunci, stesso ordine di Tab.

### Specifico per ognuno

- **NVDA:** in modalità navigazione T salta alla tabella, Ctrl+Alt+frecce tra le celle; la scheda scelta si legge "selezionato". Controllare che Ctrl+Maiusc+Punto non sia intercettato da altre app.
- **JAWS:** T e Ctrl+Alt+frecce come sopra; nelle schede JAWS passa da solo in modalità moduli: le frecce devono cambiare scheda senza Insert+Z.
- **Assistente vocale (Windows):** Assistente vocale+frecce nella tabella; controllare che l'interruttore si legga "Attiva Riepilogo mattino, pulsante interruttore, attivato".
- **VoiceOver (Mac):** VO+Cmd+T salta alle tabelle, VO+frecce tra le celle; Ctrl+Opzione+Maiusc+Giù per entrare nella tabella. Le scorciatoie Cmd+Maiusc passano dal menu nativo: controllare che funzionino anche con il fuoco nel pannello. Il menu Automazioni si raggiunge con VO+M.
- **Grillo:** stessi passi 1-8, con i comandi di tabella di Grillo; annotare se la regione urgente interrompe la lettura come negli altri.

### Contrasto e zoom

- **Contrasto elevato di Windows** (Alt sinistro+Maiusc sinistro+Stamp): la scheda scelta e la riga a fuoco in colore di evidenziazione; l'interruttore acceso pieno; la cella dello stato visibile.
- **Zoom 200%** (Cmd/Ctrl+più): niente scorrimento dentro scorrimento tranne la tabella larga, che scorre di lato; i comandi in alto restano raggiungibili.
- **Riduci movimento** (Mac: Accessibilità > Schermo; Windows: Effetti di animazione spenti): nessuna transizione dell'interruttore.
