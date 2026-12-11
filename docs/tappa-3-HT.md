# Tappa 3, pacchetti H e T: la riserva e i template di automazione

Che cosa è stato fatto dei pacchetti **H. Riserva** (voce 3.13) e **T. Template di automazione** (voce 3.15) di `docs/tappa-3.md`, dove sta, perché certe scelte, e i passi da aggiungere al copione delle prove a mano. Le decisioni della sezione 11 valgono su tutto il resto.

## In breve

- **Riserva.** Modello e Agente hanno tre campi nuovi, tra le opzioni avanzate: *Servizio di riserva*, *Modello di riserva* e la casella *Usa la riserva anche quando il limite di spesa è raggiunto*. Quando i tentativi falliscono, o quando si arriva al limite di spesa con la casella accesa, la chiamata passa alla riserva e il Registro lo dice (evento `fallback`). Una ripresa dopo un arresto rifà lo stesso percorso senza spendere due volte. Una riserva in rete senza prezzo noto, in un progetto con un limite di spesa, compare in Problemi.
- **Tre moduli che fanno una cosa sola:** *Salva file*, *Sposta file* e *Salva bozza email*. Ognuno chiede un solo strumento, sempre attraverso il cancello del processo principale, e sempre chiedendo il permesso.
- **Tre template di automazione nella galleria:** *Riepilogo giornaliero* (a orario), *Smistamento di una cartella* (su cartella) e *Risposta a email in bozza* (su nuova email). "Nuova automazione da questo progetto" parte già con l'innesco del template e con gli Ingressi collegati ai campi giusti. *Chiedi prima di ogni azione* resta accesa.
- **L'innesco email ha un campo nuovo, `rispondi_a`:** solo l'indirizzo del mittente, controllato con `checkAddress`, fuori dall'involucro dei dati non fidati. Il perché è più sotto.

## H. Riserva

**Campi.** `backupProfile` (con la voce vuota *Nessuna riserva*), `backupModel` (obbligatorio solo se c'è un servizio di riserva, con l'elenco dei modelli di quel servizio) e `backupOnCap`. Sono in `advancedModelFields`, quindi valgono per Modello e Agente. `backupOf(config)` (in `src/shared/modules.ts`) restituisce la riserva solo se servizio e modello ci sono entrambi.

**Quando si passa alla riserva** (`backupHelps` in `src/shared/engine.ts`):
- Dopo i tentativi di `errorPolicy`, per errori del servizio: risposte HTTP, servizio sconosciuto, errori che si possono riprovare, risposta con una struttura sbagliata.
- Al limite di spesa (`max-cost`) solo con la casella accesa.
- Mai per un errore fatale, né quando l'esecuzione è già divergente.
- La riserva ha i suoi tentativi. Si passa alla riserva una volta sola per modulo: se fallisce anche lei, l'errore resta.

**La riserva non ha campi di prezzo** (vero alla consegna di H; dopo la decisione 7 dell'11 dicembre 2026 li ha, vedi sotto). Il pacchetto chiedeva tre campi. Per questo la riserva conta come gratuita: una riserva *sul computer* gira anche al limite di spesa, perché non costa. Una riserva *in rete* sotto un limite di spesa non avrebbe un prezzo da contare: compare in Problemi (`backup-no-price`, "la riserva … non ha un prezzo"), così la persona lo vede prima di eseguire. Una chiamata gratuita non fa scattare di nuovo il limite del progetto (`spend` salta il controllo quando il costo è 0).

**Ripresa (pacchetto R).** Una chiamata fermata dal limite di spesa ora si scrive in `llm_calls` come fallita (`max-cost`, con la causa) prima di lanciare l'errore. Alla ripresa `replayChat` la ritrova e rifà lo stesso percorso: si passa alla riserva di nuovo, senza una seconda chiamata al servizio principale. La chiamata alla riserva ha un suo `request_hash` (profilo e modello sono nella chiave), quindi si rigioca anche lei senza ripagare.

**Altro.** Il riepilogo "Che cosa può fare" ha una riga per la riserva ("se non riesce, usa il servizio di riserva …"). Il principale dà al motore anche la chiave del servizio di riserva (`profilesOf` in `src/main/handlers/runs.ts`), e solo per i progetti che lo nominano.

## T. Template di automazione

### I tre moduli

| Modulo | Strumento | Dove agisce | Che cosa controlla |
|---|---|---|---|
| Salva file (`saveFile`) | `write_file`, eseguito dal principale come per l'Agente | la sua cartella | un nome semplice (`plainName`): niente cartelle, niente `..`, niente caratteri che Windows non accetta |
| Sposta file (`moveFile`) | `move_file`, nuovo, eseguito dal motore dopo `gate.authorize` | sottocartelle della sua cartella | file dentro la cartella (anche risolvendo i collegamenti), mai un collegamento, sottocartella creata se manca, **mai sostituire** un file che c'è già |
| Salva bozza email (`emailDraft`) | `save_draft`, nuovo, eseguito dal motore dopo `gate.authorize` | la casella dell'innesco email | un solo destinatario (`checkAddress`), salva nella cartella Bozze con `\Draft` (`saveDraft` del pacchetto E); non manda niente |

- `MODULE_TOOLS` in `src/shared/tools.ts` (con `enabledBy: 'module'`): un Agente non può chiedere questi strumenti. In `allowedUse` (`src/shared/policy.ts`) un modulo con un effetto preciso può chiedere solo il suo strumento (`MODULE_TOOL`), nella sua cartella; la bozza senza cartella.
- **Il motore esegue da sé `move_file` e `save_draft`** (`src/engine/tools.ts`), ma solo dopo il sì del cancello: `Engine.tool` manda `gate.authorize`. Il principale decide come per `tool.run` (modulo, cartella autorizzata, conferma). Con `needs-confirm` la conferma va in coda e la richiesta identica si ripete dopo il sì (come in S). La bozza usa la casella dell'automazione: l'account dell'innesco email, con la password chiesta al principale (`secret.get imap`), come fa già l'innesco. Così la password non passa per altre strade.
- **Diario degli effetti (R).** `verifyOf` per `move_file` registra `{ kind: 'move', from, to }`. Dopo un arresto, `fileVerifier` dice `done` se il file è arrivato e non è più dov'era: lo spostamento non si ripete. `save_draft` non ha una verifica: dopo un arresto a metà diventa un effetto sconosciuto, con la domanda alla persona (come uno strumento di un server).
- **Nessuna ripartenza per uno spostamento proprio.** `ownWrite` dell'innesco su cartella ora guarda anche le destinazioni degli spostamenti delle ultime 24 ore (`store.movedFiles`). Un file spostato in una sottocartella osservata (innesco ricorsivo) non fa ripartire l'automazione.
- **Conferme.** La finestra di sistema e la voce in coda dicono "Sposta file: da … a …" e "Salva bozza: a …, oggetto …, testo …".

### Il campo `rispondi_a` dell'innesco email

Che cosa è: l'indirizzo del mittente e basta, per esempio `mario@esempio.it`, oppure vuoto. Il valore:
- si ricava solo da `From`, e solo se c'è un mittente solo con un indirizzo che passa `checkAddress`. `Reply-To` non conta, apposta: l'indirizzo è quello che la persona vede come mittente, e un `Reply-To` diverso è un trucco comune delle truffe;
- al lancio dell'esecuzione il motore lo ricontrolla con `checkAddress` e, se non passa, lo svuota. Così vale anche per un valore che arriva da una cronologia vecchia o da un errore altrove.

**Perché fuori dall'involucro.** Tutti gli altri campi di un'email sono dati non fidati e restano dentro `<email …>`. `rispondi_a` serve come destinatario di *Salva bozza email*. Un destinatario deve essere un indirizzo e niente altro: dentro l'involucro non lo sarebbe, e scartare l'involucro lato modulo vorrebbe dire fidarsi di qualcosa che non si è controllato. Qui invece il controllo è stretto e fatto due volte (alla lettura e al lancio). Un indirizzo valido non può contenere spazi, a capo, `<`, `>`, virgolette né virgole, quindi non può aprire o chiudere un involucro né portare più di qualche parola attaccata. In più va al modulo Bozza, non a un modello. Il rischio che resta è piccolo: chi collega `rispondi_a` a un Modello gli passa un indirizzo scritto da chi ha mandato l'email. È un dato breve e controllato, ma resta scelto da fuori. La prova sta in `tests/trigger-email.test.ts` e `tests/strumenti-motore.test.ts`.

### I tre template

Tutti in `src/shared/templates.ts`, con `automation: { kind, config, inputs }`. Il modello e le cartelle restano da scegliere: dipendono dal computer. L'annuncio dopo la scelta lo dice e spiega come attivare l'automazione.

| Template | Innesco | Che cosa fa | Che cosa può fare |
|---|---|---|---|
| Riepilogo giornaliero | giorni feriali alle 8:30; `giorno` → Giorno | Conoscenza (tutta la cartella) → Modello → Approvazione umana → Salva file `riepilogo-AAAA-MM-GG.md` | legge la sua cartella; scrive lì solo il riepilogo, chiedendo; si ferma per l'approvazione |
| Smistamento di una cartella | file nuovi in una cartella, non ricorsivo; `percorso` → File, `testo` → Contenuto | Modello risponde fattura, documento o altro → Smista → nome fisso (Fatture, Documenti, Da guardare) → Sposta file | sposta file solo in quelle sottocartelle, chiedendo; mai sostituire |
| Risposta a email in bozza | nuova email; `testo`, `rispondi_a`, `oggetto`, `id` | Modello scrive la risposta → Approvazione umana (correggibile) → Salva bozza email con "Re: " e `In-Reply-To` | una bozza nella casella dell'innesco, chiedendo; non manda niente |

- **Approvazione umana di default.** In tutti e tre ogni effetto chiede il permesso: è la regola delle automazioni (S), e per i tre moduli vale anche con *Chiedi prima di ogni azione* spenta (non hanno "Scrivi senza chiedere"). Riepilogo e Risposta hanno anche un'Approvazione umana del testo.
- **Smistamento: il modello sceglie solo tra tre strade.** Il nome della sottocartella non viene dal modello: lo scrive il template. Un file con istruzioni nascoste nel testo può al massimo farlo finire nella sottocartella sbagliata delle tre.
- **Galleria.** I template di automazione sono in fondo alla stessa galleria (`templateDialog`), come opzioni con nome e descrizione. La descrizione comincia con "Automazione a orario:", "Automazione su cartella:", "Automazione su nuova email:".
- **Nuova automazione.** `useEditorAutomations` riconosce un progetto nato da un template di automazione (stesso `id`) e apre il modulo con `preset`: tipo di innesco, sua configurazione iniziale e campi degli Ingressi. La persona sceglie ancora cartella o account e conferma con la finestra di sistema.
- **Il riepilogo dei permessi** (`powersOf`, `powerLines`, la finestra "Che cosa può fare") ha i tipi nuovi `move` e `draft`, e Salva file vale come `write`. La finestra di sistema che attiva l'automazione dice quindi anche spostamenti e bozze.

### La prova che non possono fare altro

`tests/template-confinati.test.ts` prende i tre template come li usa la persona (modello e cartella scelti), li registra come automazione nel cancello vero (`ToolGate`) e prova **ogni modulo con ogni strumento che esiste**: i sei integrati, i due nuovi, la Conoscenza e lo strumento di un server MCP. Ogni strumento si prova con la cartella giusta, con un'altra cartella autorizzata e senza cartella. Passa solo:
- Riepilogo: Conoscenza nella sua cartella (senza chiedere: legge e basta) e `write_file` del modulo Salva, chiedendo;
- Smistamento: `move_file` del modulo Sposta, chiedendo;
- Risposta: `save_draft` del modulo Bozza, senza cartella, chiedendo.

Nessun sito (`fetch_url` non passa mai), nessuna scrittura in più, nessun server. Le righe del riepilogo dei permessi sono controllate parola per parola.

## Dove sta

| File | Che cosa |
|---|---|
| `src/shared/modules.ts` | campi della riserva, `backupOf`; moduli `saveFile`, `moveFile`, `emailDraft` |
| `src/shared/engine.ts` | evento `fallback`, `backupHelps`, passaggio alla riserva; esecuzione dei tre moduli |
| `src/engine/replay.ts` | la chiamata bloccata dal limite si registra |
| `src/shared/tools.ts` | `MODULE_TOOLS`, `usesFolder`, `plainName` |
| `src/shared/policy.ts` | `allowedUse` con `MODULE_TOOL`; `unwrapUntrusted`; `unpricedBackups` |
| `src/shared/protocol.ts` | risposta a `gate.authorize` |
| `src/engine/tools.ts` (nuovo) | `move_file` e `save_draft` nel motore |
| `src/engine/engine.ts` | `gate.authorize` per gli strumenti del motore; `rispondi_a` senza involucro |
| `src/engine/journal.ts`, `src/engine/recovery.ts` | verifica di uno spostamento |
| `src/engine/store.ts`, `src/engine/automations.ts` | `movedFiles`, `ownWrite` |
| `src/engine/mail/parse.ts` | `rispondi_a` |
| `src/main/gate.ts`, `src/main/confirm.ts`, `src/main/texts.ts`, `src/main/handlers/automations.ts` | conferme `move` e `draft` |
| `src/main/handlers/runs.ts` | la chiave del servizio di riserva |
| `src/shared/templates.ts` | i tre template e `AutomationPreset` |
| `src/shared/powers.ts`, `src/renderer/src/dialogs/PowersDialog.tsx` | poteri `move` e `draft` |
| `src/renderer/src/automations/AutomationForm.tsx`, `useEditorAutomations.tsx`, `triggers.ts` | `preset`, campo `rispondi_a` |
| `src/renderer/src/App.tsx`, `zones/Properties.tsx`, `run/events.ts`, `i18n.ts` | modelli della riserva, Problemi, Registro, testi |
| `tests/riserva.test.ts`, `tests/moduli-effetti.test.ts`, `tests/strumenti-motore.test.ts`, `tests/template-confinati.test.ts` (nuovi) | le prove nuove; altre in `errors`, `replay`, `templates`, `automation-form`, `trigger-email`, `recent`, `settings` |
| `e2e/template-automazione.spec.ts` (nuovo) | dal template all'automazione attiva e allo spostamento |

## Verifica in locale (Node 24.21.0)

- `npm run typecheck`: nessun errore.
- `npm test`: 1133 prove, tutte passano.
- `npm run build`: riuscito.
- `npm run lint`: 158 errori, gli stessi di prima (nessuno nuovo). Nel worktree serve un collegamento temporaneo `tools/lint/node_modules` alla cartella del checkout principale, tolto dopo.
- `npm run e2e`: 34 prove passano, 1 saltata (`pacchetto.spec.ts`, che parte solo con ARNIA_PACCHETTO). La prova nuova `e2e/template-automazione.spec.ts` passa: sceglie il template dalla galleria, completa modello e cartella nelle Proprietà, apre "Nuova automazione da questo progetto" (già su cartella, Ingressi collegati, *Chiedi prima* accesa), sceglie la cartella e attiva. Poi un file nuovo: lo spostamento chiede in coda, la persona consente, il file è in "Da guardare" e il modello è stato chiamato una volta sola.

Nessuna CI in remoto. Nessuna dipendenza nuova.

## Passi da aggiungere al copione delle prove a mano

Da copiare in `docs/prove-manuali.md` (che è della sessione P: qui non si tocca), con lo screen reader acceso.

**Riserva**
1. In un Modello apri le opzioni avanzate. Senti *Servizio di riserva* con la voce *Nessuna riserva*, *Modello di riserva* e la casella *Usa la riserva anche quando il limite di spesa è raggiunto*.
2. Metti come servizio principale uno che non risponde (per esempio Ollama spento) e come riserva uno che risponde. Esegui. Dopo i tentativi il Registro dice "Passa alla riserva" con il nome del servizio, e il risultato arriva.
3. Metti un limite di spesa al progetto e come riserva un servizio in rete. In Problemi senti che la riserva non ha un prezzo.
4. Con il limite di spesa raggiunto e la casella accesa, e una riserva sul computer, l'esecuzione continua sulla riserva. Con la casella spenta si ferma al limite.

**Template di automazione**
5. Ctrl+Maiusc+N: in fondo alla galleria ci sono *Riepilogo giornaliero*, *Smistamento di una cartella* e *Risposta a email in bozza*. Ognuno si legge con nome e descrizione, e la descrizione dice che è un'automazione e che cosa può fare.
6. Scegli *Smistamento di una cartella*. L'annuncio dice che è un'automazione e come attivarla. In Problemi restano il modello e la cartella di *Sposta il file*: completali.
7. Menu Automazioni, *Nuova automazione da questo progetto*: l'innesco è già *Su file o cartella*, l'Ingresso *File* riceve `percorso` e *Contenuto* riceve `testo`, *Chiedi prima di ogni azione* è accesa. Scegli la cartella e salva: la finestra di sistema elenca anche "sposta file in sottocartelle della cartella …, chiedendo ogni volta".
8. Metti un file di testo nella cartella. Arriva l'avviso di un'approvazione in attesa. Nella coda la voce dice "Sposta file: da … a …". Consenti: il file è nella sottocartella e l'automazione non riparte.
9. Metti nella sottocartella un file con lo stesso nome di uno che c'è già e ripeti: lo spostamento non sostituisce, e l'esecuzione finisce con un errore che lo dice.
10. *Risposta a email in bozza* con un account email: arriva un'email, l'Approvazione umana mostra la risposta, la correggi, poi la conferma dice "Salva bozza: a …". Nella cartella Bozze del programma di posta c'è la bozza, con "Re: " e nella stessa conversazione. Non è stata mandata.
11. Nella finestra dell'automazione, tra i campi da collegare agli Ingressi dell'innesco email c'è `rispondi_a`.
12. *Riepilogo giornaliero*: con "Esegui ora" dal pannello, la risposta da approvare arriva in coda. Dopo il sì, la scrittura chiede ancora, e nella cartella c'è `riepilogo-AAAA-MM-GG.md`.

## Limiti e cose da sapere

- ~~La riserva conta come gratuita.~~ Superato dalla decisione 7 dell'11 dicembre 2026 (`docs/tappa-3.md`, sezione 12): la riserva ha due campi facoltativi tra le proprietà avanzate, il prezzo della riserva per il testo inviato e per quello ricevuto, e la sua spesa conta per i limiti.
- *Salva bozza email* funziona solo in un'automazione su nuova email: usa quella casella. Eseguito a mano (F5) finisce con un errore che lo spiega (`no-account`).
- Lo Smistamento osserva la cartella senza sottocartelle. Con l'innesco ricorsivo lo spostamento non fa ripartire l'automazione (`ownWrite`), ma i file già nelle sottocartelle sarebbero file nuovi da smistare.
- Il campo `rispondi_a` è vuoto quando il mittente non è uno solo o non ha un indirizzo valido: la bozza allora non parte, e l'errore lo dice.
