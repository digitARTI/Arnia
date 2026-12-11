# Tappa 3, pacchetto S: la sicurezza delle automazioni

Che cosa è stato fatto del pacchetto S di `docs/tappa-3.md` (sezione 2.6, punti 3-6, sezione 8, riga S della sezione 10), dove sta, che cosa devono fare gli altri pacchetti e che cosa ricontrollare nella verifica 4.12. Le decisioni della sezione 11 valgono su tutto il resto, in particolare la 2.

## In breve

- **Nessuna esecuzione registrata si scarta più.** Prima, con il cancello pieno, si perdeva la più vecchia esecuzione a mano, anche se aspettava una risposta da ore. Ora, con il cancello pieno (256), le nuove si rifiutano (`busy`). Le esecuzioni finite le toglie `gate.end`; quando il motore si ferma, il cancello si svuota (`gate.engineStopped()`).
- **Conferme in coda.** Per un'automazione, e per qualsiasi esecuzione quando non c'è una finestra di Arnia aperta, una conferma non compare da sola e non si rifiuta: va in coda. La finestra di sistema si apre quando la persona sceglie la voce.
- **Pre-consenso monouso.** La risposta data dalla coda vale una volta sola, per quella esecuzione, quel punto del progetto (`site`) e quella richiesta esatta (impronta SHA-256 della richiesta intera, non solo dell'inizio mostrato). Due richieste uguali insieme non lo usano due volte. Un rifiuto dalla coda vale anche lui una volta.
- **Registro delle automazioni consentite.** Per attivare un'automazione, o aggiornarne la copia o l'innesco, serve una finestra di sistema con nome, innesco in righe e il riepilogo "Che cosa può fare". Se la persona consente, `autorizzazioni.json` (sezione `automations`) registra l'impronta di (codice, copia ripulita del progetto, innesco). `gate.begin` del motore è accettato solo se la copia mandata ha quella impronta.
- **Approvazioni accese di default.** In un'automazione ogni strumento con effetti esterni e ogni strumento di un server chiede, anche con "Scrivi senza chiedere" o "Consenti sempre". Per spegnerle in un'automazione serve una seconda finestra di sistema; riaccenderle non chiede nulla.
- **Dati degli inneschi non fidati.** Un'esecuzione partita da un innesco diverso dall'orario (email, webhook, file, o un tipo sconosciuto) parte con `web.readLocal`: chiede prima di ogni sito nuovo. Per i testi che vengono da fuori ci sono `wrapUntrusted` (un involucro che il testo non può chiudere) e `untrustedNotice` (la frase per il modello).
- **"Approvato" vale solo dopo una finestra di sistema (decisione 11.2).** Nella coda delle automazioni, un verdetto "Approvato" dell'Approvazione umana, anche dopo una correzione, arriva al motore solo dopo una conferma nativa che mostra l'inizio del testo (600 caratteri). Il rifiuto e le altre risposte di contenuto passano senza chiedere.

## Dove sta

| File | Che cosa |
|---|---|
| `src/shared/policy.ts` | `ApprovalQuestion.unattended` e `confirmEffects`, e in `needsApproval` la regola delle approvazioni di default. Poi `wrapUntrusted(source, attrs, body)` e `untrustedNotice(lang)`. |
| `src/main/gate.ts` | `begin(raw, BeginOptions)` con `kind`, `automationId`, `confirmEffects`, `untrusted`, `readLocal`. Senza espulsione. Poi la coda: `queued()`, `answerQueued(id)`, `engineStopped()`, il pre-consenso e il nuovo codice `needs-confirm`. `GateDeps.windowOpen`. Esporta `canonical` e `sha256`. Nuovi tipi di `Confirmation`: `automation`, `automation-effects`, `review`. |
| `src/main/grants.ts` | La sezione `automations` (`AutomationGrant`: `name`, `fingerprint`, `trigger`, `confirmEffects`), con `automation`, `setAutomation`, `removeAutomation`. Le voci rovinate nel file si ignorano. |
| `src/main/handlers/automations.ts` (nuovo) | `automation:activate`, `automation:effects`, `automation:forget`, `gateBegin`, `gateAuthorize`, `confirms:list`, `confirms:ask`, `pending:answer`. Più `automationFingerprint` e `triggerLines`. Non importa Electron. |
| `src/main/confirm.ts` | Il testo delle tre conferme nuove (con il tipo "avviso" per attivare e per spegnere le domande). |
| `tests/gate.test.ts`, `tests/handlers.test.ts`, `tests/policy.test.ts` | 36 prove nuove o cambiate (623 in tutto). |

### File della fondazione toccati, al minimo

Questi file non sono di S, ma senza un aggancio le misure non sarebbero raggiungibili. Nessuno dei pacchetti paralleli (R, O, Y, U) li possiede: chi unisce controlli i conflitti.

- `src/main/handlers/runs.ts`: `gate.begin` e `gate.authorize` del motore vanno a `deps.automations` (prima rispondevano `not-implemented`). `engineStopped` chiama anche `gate.engineStopped()`.
- `src/main/services.ts`: crea i gestori delle automazioni, passa `windowOpen` al cancello e registra i canali `automation:activate`, `automation:effects`, `automation:forget`, `confirms:list`, `confirms:ask`, `pending:answer`. Il preload non li espone ancora: lo fa U.
- `src/main/texts.ts`: i testi delle tre conferme nuove, in fondo ai blocchi `it` ed `en`.

## Come si usa (contratto per gli altri pacchetti)

**Attivare.** L'interfaccia chiama `automation:activate { id, name, trigger: { kind, … }, project }`. Il principale apre la finestra di sistema. Se la persona consente, registra l'impronta e manda al motore `automation.save { definition: { id, name, trigger, confirmEffects }, snapshot, ledger }`, dove `snapshot` è la copia ripulita. La risposta all'interfaccia è `{ ok: true, ledger }`, oppure `{ ok: false, code: 'refused' | 'invalid' | 'engine-stopped' }`.

**Eseguire.** Il motore manda `gate.begin { runId, project: snapshot, automationId, web? }`. Il principale risponde `{ ok: true }`, oppure `{ ok: false, code: 'not-allowed' }` (sempre lo stesso codice, qualunque cosa non torni) o `busy`. Dopo un riavvio del motore si rimanda `gate.begin` con lo stesso `runId` e, se l'esecuzione aveva già letto dati locali, con `web.readLocal: true`.

**Strumenti.** Il motore usa `tool.run` come oggi (il principale autorizza ed esegue), oppure `gate.authorize` (solo autorizza). Quando serve una conferma:
- `tool.run` risponde `{ ok: false, code: 'needs-confirm', message: <confirmId> }`;
- `gate.authorize` risponde `{ ok: false, code: 'needs-confirm', confirmId }` (oppure `{ ok: true }`, oppure `{ ok: false, code, message }`).

Il motore mette la domanda in `pending`, con `kind: 'confirm'`, e aspetta. Quando la persona sceglie la voce, il principale apre la finestra di sistema e manda `confirm.answer { pendingId: <confirmId>, allowed }`. Con `allowed: true` il motore **ripete la stessa richiesta**, con lo stesso `site` e gli stessi argomenti, e il pre-consenso la lascia passare una volta. Con `false` la ripetizione riceve `refused`.

## Per gli altri pacchetti

**R (affidabilità, `src/engine/*`)**
1. Gestire `needs-confirm` da `tool.run` / `gate.authorize`. Il codice della voce è in `message` (`tool.run`) o in `confirmId` (`gate.authorize`). Va salvato nella riga `pending` (`kind: 'confirm'`), così `confirm.answer { pendingId }` la trova. Dopo `allowed: true`, ripetere la richiesta **identica**: anche un solo argomento diverso, o un altro `site`, rimette la domanda in coda. Mandare sempre `site` nelle richieste delle automazioni.
2. `confirm.answer` oggi il motore lo ignora (`engine.ts`). Va gestito.
3. `pending.answer`: il motore deve rifiutare una risposta di tipo diverso dalla domanda (per esempio `true` o un testo per una domanda `review`). Il principale chiede la finestra di sistema solo se la risposta ha la forma del verdetto `{ approved: true, text }`. Se il motore accettasse un'altra forma per una `review`, uno script potrebbe aggirare la decisione 11.2.
4. Dopo un riavvio del motore: rimandare `gate.begin` con lo stesso `runId` e con `web.readLocal` ricostruito dal diario degli effetti. Il principale ha già tolto tutte le registrazioni. Le voci in coda e i pre-consensi delle automazioni restano.
5. Dopo un riavvio del **principale** coda e pre-consensi si perdono, e si sbaglia dal lato sicuro. Il motore deve ripetere `gate.authorize` per le righe `pending` di tipo `confirm` ancora aperte: riceverà una voce nuova, con un codice nuovo.
6. `automation.save` arriva dal principale (non dall'interfaccia), con `ledger` uguale all'impronta. `automation.remove` arriva anche da `automation:forget`.
7. Per i dati degli inneschi (`TriggerPayload.untrusted`), usare `wrapUntrusted` e aggiungere `untrustedNotice(lang)` alle istruzioni del modello. Si possono aggiungere anche al protocollo gli schemi di risposta di `gate.authorize` e `automation.save`: oggi passano da `generic`.

**O, C, W, E (inneschi)**
- Nell'innesco non vanno mai segreti (chiave del webhook, password IMAP). L'innesco intero si registra in `autorizzazioni.json` e fa parte dell'impronta. Nella finestra di sistema i campi che si chiamano `secret`, `token`, `password` o `key` si mostrano come `•••`, ma il loro valore resta nel file.
- I testi da fuori vanno passati con `wrapUntrusted('email' | 'webhook' | 'file', attributi, testo)`.
- `triggerLines` mostra il tipo e i campi così come sono, come "chiave: valore". Quando O avrà `describe(rule, lang)`, il principale potrà usarlo per l'orario: va calcolato dall'innesco vero, mai da un testo mandato dall'interfaccia.

**U (schermate)**
- Esporre nel preload: `activateAutomation` → `automation:activate`, `setAutomationEffects` → `automation:effects`, `forgetAutomation` → `automation:forget`, `listConfirms` → `confirms:list`, `askConfirm` → `confirms:ask` (apre la finestra di sistema e restituisce solo `{ ok, allowed }`), `answerPending` → `pending:answer`.
- `confirms:list` dà `{ id, runId, automationId?, kind, module, target, at }`: le voci della coda che sono conferme di sicurezza. Le domande di contenuto (Ingresso, Approvazione umana, passo per passo) sono invece nella `pending` del motore (R).
- Dopo "Approvato" può comparire la finestra di sistema, e il risultato può essere `{ ok: false, code: 'refused' }`: l'interfaccia deve dire che il verdetto non è stato dato.

**Y (sistema)**
- Il conteggio "Approvazioni in attesa" dell'icona è la somma di `confirms:list` (principale) e delle domande aperte del motore (`pending.changed`).
- La notifica di una conferma nuova in coda oggi non parte. Va mandata quando `gateAuthorize` (o `tool:run`) risponde `needs-confirm` per una voce nuova. Basta guardare se `gate.queued()` cresce, senza cambiare il cancello.

## Limiti onesti

- Coda e pre-consensi stanno nella memoria del principale. Si perdono se Arnia si chiude, e la persona viene richiesta (come vuole 2.6, punto 3).
- Senza espulsione, un'esecuzione a mano per cui non arriva mai `gate.end` resta registrata. Oggi `gate.end` arriva sempre: alla fine, dopo `run.stop` di una finestra chiusa, oppure con `engineStopped`. Dopo 256 esecuzioni rimaste aperte, le nuove si rifiutano con `busy` finché il motore non si riavvia.
- La coda ha al massimo 512 voci. Oltre, le richieste nuove si rifiutano (`refused`).
- `confirms:ask` senza nessuna finestra aperta apre la finestra di sistema da sola. Va bene perché l'ha chiesto la persona (dal pannello o dall'icona).
- Se il motore è fermo, l'attivazione registra comunque l'impronta ma risponde `engine-stopped`. L'automazione non parte finché il motore non riceve `automation.save`.
- Il riepilogo "Che cosa può fare" (`powerLines`) dice "senza chiedere" per un Agente con "Scrivi senza chiedere". Nell'automazione però si chiede comunque, finché le approvazioni di default sono accese: lo spiega la riga `automationAsks` nella finestra.
- Non c'è ancora un e2e delle automazioni: serve il motore di R e il pannello di U (`e2e/automazioni.spec.ts`, 9.3).
- Windows non è provato.

## Da ricontrollare nella verifica 4.12

1. Nessun canale dell'interfaccia porta a `confirm.answer`, `gate.begin` o `gate.authorize`. C'è una prova che lo controlla nei sorgenti (`tests/handlers.test.ts`, "confini per la verifica 4.12"). Va ricontrollato anche il preload di U.
2. Pre-consenso: monouso; legato a `runId`, `site` e impronta della richiesta intera; nessun doppio uso con richieste simultanee. Dopo `gate.end` niente resta. Dopo `engineStopped` restano solo quelli delle automazioni.
3. Registro: una copia cambiata nell'archivio del motore (anche solo una chiave dichiarata, come `confirmWrites` o `folder`) è rifiutata. Le chiavi non dichiarate si tolgono prima dell'impronta. Un'automazione tolta non parte. Aggiornare la copia chiede di nuovo e invalida la vecchia.
4. `autorizzazioni.json` modificato a mano: una voce `automations` malformata non autorizza nulla. Una voce scritta da un programma estraneo con un'impronta valida resta fuori dal modello di difesa, come oggi le cartelle.
5. Approvazioni di default: in un'automazione nessuno strumento con effetti esterni passa senza domanda, salvo che la persona le abbia spente con la seconda finestra. Le regole che chiedono comunque (progetti inclusi) restano valide anche a domande spente.
6. Decisione 11.2: "Approvato" non arriva al motore senza la finestra di sistema, e il motore (R) rifiuta risposte di forma diversa dalla domanda.
7. Dati non fidati: email, webhook e file partono con `readLocal`, e l'involucro di `wrapUntrusted` regge a tag in maiuscolo, con spazi o annidati, e ad attributi con virgolette. Va controllato che il motore lo usi davvero per ogni testo da fuori, insieme a `untrustedNotice`.
8. I segreti non devono stare nella definizione dell'innesco (vedi O, C, W, E), perché l'innesco finisce in `autorizzazioni.json`.
9. Una conferma senza finestra aperta va in coda e non compare da sola, anche per un'esecuzione a mano.
10. Limite di 256 registrazioni e di 512 voci: con un motore ostile non si blocca il principale. Va considerato che `busy` impedisce anche le esecuzioni a mano.

## Verifiche fatte (Mac, Node 24.21.0)

- `npm run typecheck`: nessun errore.
- `npm test`: 52 file, 623 prove, tutte verdi (587 prima del pacchetto).
- Ogni misura ha una prova che fallisce senza la modifica: verificato togliendo una misura alla volta dal codice (impronta, non fidati, verdetto 11.2, spegnere le approvazioni, attivazione, approvazioni nel `gate.begin`, coda, monouso, `site`, `readLocal` iniziale, espulsione, approvazioni di default, involucro).
- `npm run build`: riuscito.
- `npm run lint`: 158 errori e 1 avviso, come prima del pacchetto, nessuno nei file toccati.
- `npm run e2e`: 17 verdi più quella del pacchetto, saltata senza `ARNIA_PACCHETTO`. Al primo giro `accessibilita.spec.ts` (tema chiaro) è fallita una volta, perché axe non aveva controllato il contrasto ("contrasto controllato"). Ripetuta da sola e poi con tutta la serie è passata. Riguarda l'interfaccia, che questo pacchetto non tocca, ma va tenuta d'occhio: è una prova che fallisce a volte.
