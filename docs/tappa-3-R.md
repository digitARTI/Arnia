# Tappa 3, pacchetto R: affidabilità

Resoconto del pacchetto R di `docs/tappa-3.md`: voci 3.10 (parte del motore), 3.11 e 3.12 di PIANO.md, i limiti di spesa del giorno e del mese, la pulizia e la rotazione dell'archivio. Le decisioni della sezione 11 valgono su tutto: 11.5 (le esecuzioni a mano interrotte non riprendono da sole, le automazioni sì), 11.6 (valori predefiniti) e 11.7 ("Ferma tutto" ferma anche le esecuzioni a mano).

## In breve

- **Ripetizione delle chiamate ai modelli (4.1).** Ogni chiamata si registra in `llm_calls`, sia il risultato sia l'errore. Alla ripresa la stessa chiamata restituisce ciò che era registrato, senza rete. Se la richiesta è diversa da quella registrata, l'esecuzione si ferma con "ripresa non possibile".
- **Diario degli effetti (4.2).** Ogni strumento e ogni Conoscenza passa da `effects`. Per un'azione con effetti esterni l'intento va su disco prima di chiedere al principale. Un esito registrato si restituisce senza rifare nulla. `write_file` salva percorso e impronta del contenuto, per poterlo controllare dopo un arresto.
- **Ripresa in 10 passi (4.3).** All'avvio del motore le esecuzioni a mano diventano "interrotte". Quelle delle automazioni riprendono da sole: con al massimo 3 riprese, poi errore con notifica. Un effetto di cui non si sa l'esito diventa **sconosciuto** e non si ritenta mai da solo. La persona sceglie fra Rifalla, Considerala fatta e Ferma l'esecuzione.
- **Tempo massimo salvato (4.4).** Il tempo rimasto si salva a ogni `onBudget` e ogni 30 secondi di lavoro. Le attese della persona non contano, e alla ripresa si riparte da lì.
- **Coda delle domande (4.5).** Ogni domanda è una riga di `pending`, anche nelle esecuzioni a mano. Le domande delle automazioni non aprono finestre: vanno in coda, con una notifica, e sopravvivono a un riavvio. Dopo `pending_hours` (72) scadono e l'esecuzione si ferma: una domanda senza risposta non diventa mai un sì.
- **Concorrenza, valvola, limiti di spesa, Ferma tutto (4.6).**
- **Conservazione (3.4, 3.5).** Una volta al giorno, senza esecuzioni in corso, si tolgono le esecuzioni oltre i 30 giorni. Oltre i 500 MB si tolgono anche prima, dalla più vecchia. Poi si fa la copia del giorno.

## Dove sta

| File | Che cosa fa |
|---|---|
| `src/engine/replay.ts` | `replayChat`: avvolge la porta `chat`. Calcola `requestHash` (profilo, modello, temperatura, messaggi, strumenti, `json`). Registra risultato, spesa del giorno e costo dell'esecuzione in **una** transazione. Una risposta oltre 1 MB si salva troncata, e alla ripresa ferma. |
| `src/engine/journal.ts` | `journalTool`: intento, esito, ripetizione, argomenti diversi (fermata), effetto sconosciuto (domanda). `hasSideEffects` (ogni strumento di un server e gli integrati con `sideEffects`), `verifyOf` (solo `write_file` dentro la cartella). |
| `src/engine/recovery.ts` | `planRecovery` (passi 2-6), `settleIntents` (passo 5), `resumePoint` (passo 8), `fileVerifier`, `unknownQuestion`. |
| `src/engine/pending.ts` | `PendingQueue`: chiede o ritrova la domanda già fatta (esecuzione, punto, tipo), aspetta, controlla la forma della risposta per tipo, annulla le domande di un'esecuzione, le fa scadere, le elenca. |
| `src/engine/concurrency.ts` | Solo decisioni: `onArrival` (in fila, saltata, fila piena: 10), `canStart`, `limitOf` (1 oppure fino a 3), `globalLimit` (1-5, predefinito 2). |
| `src/engine/spend.ts` | Giorno e mese in ora locale. `capReached`, `spendGuard` (prima di ogni chiamata in rete; con un limite impostato un servizio senza prezzo non si interroga), `firstNotice` (una notifica per limite e periodo, ricordata nell'archivio). |
| `src/engine/automations.ts` | La classe `Automations`. Salva le automazioni (schema zod `automationDefinition`), le elenca, le cancella, le accende e le spegne, gestisce pausa, "Esegui ora", accensione degli inneschi con il loro `TriggerContext` (stato, chiavi viste, `fire`, `fail`) e il **distributore** `dispatch`, con `pump`, ripresa e fine. |
| `src/engine/retention.ts` (nuovo) | `pruneArchive` e `retentionDays`. Non è nella riga R della sezione 10, ma il compito comprende la pulizia: è un file nuovo, che nessun altro pacchetto tocca. |
| `src/engine/engine.ts` | Il collegamento: porte avvolte per ogni esecuzione, ripresa all'avvio, esecuzione delle automazioni (`launch`), battito interno ogni 30 s (tempo rimasto, scadenze, manutenzione), nuovi messaggi gestiti. |
| `src/engine/store.ts` | Le funzioni del dominio per le tabelle già create dalla fondazione, in un blocco "Pacchetto R". Lo schema non cambia: nessuna migrazione. |

### Cambiamenti fuori dai file della riga R

Erano necessari per collegare il pacchetto. Sono piccoli e nessun pacchetto parallelo li tocca. **Da guardare all'unione.**

- `src/shared/engine.ts`, tre cambiamenti:
  1. `ModelCall` ha `priceIn` e `priceOut`, così il motore conta la spesa della chiamata nella stessa transazione del risultato.
  2. `callCost` è esportata, ed è la stessa formula che c'era prima.
  3. Un errore dell'ospite con `code: 'max-cost'` o `'replay-diverged'` ferma il modulo senza tentativi e senza la strada "Se fallisce". `'replay-diverged'` arriva come errore `module` con `cause.code`, così l'interfaccia non ha bisogno di un testo nuovo.
- `src/engine/runner.ts`, due cambiamenti:
  1. `kind: 'automation'`: un Ingresso senza dato dell'innesco chiede alla coda.
  2. Un errore di strumento con `fatal: true` resta fatale. Serve alla divergenza e a "Ferma l'esecuzione".
- `tests/engine-process.test.ts`: il finto principale risponde a `gate.begin`. `pending.list` non è più `not-implemented`.

## Che cosa risponde il motore (protocollo, nessun cambiamento allo schema)

| Messaggio | Risposta |
|---|---|
| `hello` | `{ schema, recovering }`: `recovering` è vero se ci sono automazioni da riprendere. |
| `automation.save` | `{ ok: true, id }` oppure `{ ok: false, errors }`. Per `definition` vedi `automationDefinition` in `automations.ts`. `snapshot` è il progetto ripulito. |
| `automation.remove`, `.setEnabled` | `{ ok }` |
| `automation.runNow` | `{ ok: true, runId }` oppure `{ ok: false, code }`. Parte anche con l'automazione spenta o in pausa, ma con valvola, limiti di spesa e concorrenza. |
| `automations.list` | `{ items: AutomationItem[], paused }` |
| `automations.pause` | Nessuna risposta: spegne o riaccende gli inneschi e, alla ripresa, fa partire le esecuzioni in fila. |
| `history.query` | `{ rows, next }`, dalla più recente. `cursor` è il `next` di prima. Il filtro di testo cerca nel nome del progetto e nel dettaglio. |
| `pending.list` | `{ items: PendingItem[] }` (`id`, `runId`, `automationId`, `site`, `kind`, `question`, `createdAt`, `expiresAt`) |
| `pending.answer` | `{ ok }`. Vale solo per `input`, `review`, `step` e `unknown-effect` (`'redo'`, `'done'`, `'stop'`). Mai per `confirm`. |
| `confirm.answer` | Nessuna risposta. Vale solo per `confirm`. |
| `runs.stopAll` | `{ stopped }`: le esecuzioni in corso, anche a mano, più quelle tolte dalla fila. Poi le automazioni vanno in pausa. |

Il motore manda `notify` (`approval` per una domanda in coda, `error` per un errore, per la valvola, per un limite di spesa e per troppe riprese), `pending.changed { count }` e `automations.changed`.

Impostazioni lette da `hello` e da `config.update`:

- `settings.maxAutomationRuns` (1-5, predefinito 2);
- `settings.historyDays` (7, 30, 90, 365 o `'always'`, predefinito 30).

U le deve usare con questi nomi, oppure dire quali preferisce.

## Limiti onesti

- **Le prove sono state scritte dopo il primo codice, non prima.** Il primo commit ha il codice, i seguenti le prove. Per controllare che le prove della ripresa colgano davvero un effetto doppio, ho rotto apposta il giornale (niente ripetizione di `done`) e il recupero (niente stato "sconosciuto"): le prove sono diventate rosse in tutti e due i casi, e il codice è tornato com'era.
- **Un effetto eseguito ma perso prima della risposta** resta il caso scoperto (4.3). Diventa "sconosciuto" e lo decide la persona. Per `write_file` la verifica dell'impronta lo trova fatto.
- **Un effetto fermato con Ferma mentre lavora** resta registrato come intento. Dalla decisione 11 (vedi `docs/tappa-3-rifiniture-motore.md`) "Riprendi" lo decide come dopo un arresto: verificato fatto, oppure sconosciuto e si chiede. Non si rifà più da solo.
- **"Riprendi" a mano usa il diario se l'esecuzione era "interrotta" da un arresto o "fermata" con Ferma**, e la copia del progetto è identica (decisione 11; prima solo dopo un arresto). Dopo una modifica al progetto, o dopo un'esecuzione finita in errore, il modulo che era a metà si rifà come prima del pacchetto. Per gli errori è voluto: riprendere serve proprio a ritentare.
- **La domanda su un effetto sconosciuto, nelle esecuzioni a mano**, oggi arriva alla finestra come Approvazione umana: "approva" vuol dire Rifalla, "rifiuta" vuol dire Ferma. "Considerala fatta" c'è solo dalla coda (`pending.answer`). Serve una finestra vera di U (vedi sotto).
- **Gli eventi ripetuti del modulo a metà non sono segnati `replayed`.** C'è l'evento `recovered` all'inizio della ripresa, con i moduli tenuti. Il testo ripetuto di un modello arriva come un solo spezzone.
- **La spesa** si registra solo per le chiamate riuscite. Una chiamata ripetuta dal registro non si conta due volte. Le chiamate senza prezzo con limite impostato si rifiutano prima di partire, come per il limite del progetto.
- **`gate.begin` oggi risponde `not-implemented` nel principale vero.** Le esecuzioni delle automazioni nell'app finiscono quindi "rifiutate" finché S non lo riempie. Le prove usano un finto principale che risponde `{ ok: true }`.
- **Senza archivio** (file non apribile, oppure di una versione più recente) il motore usa un archivio in memoria. Le esecuzioni a mano funzionano, ma niente resta salvato. Con `'newer'` le automazioni restano vuote.
- **Il tempo rimasto** si scrive ogni 30 secondi di lavoro: dopo un arresto se ne perdono al massimo 30. Il tempo con Arnia spenta non conta.
- **La pulizia** gira solo quando nessuna esecuzione è in corso, al primo battito di un giorno nuovo. Il tetto dei 500 MB misura il file senza il WAL e senza i ricordi della Memoria (PIANO 2.20), che non si cancellano mai da soli. Il pannello può leggere `meta['pruned-over-cap']`, ma per ora nessun messaggio lo espone.
- **Notifiche**: titolo e testo sono in italiano e in inglese dentro il motore. Nessuna preferenza per automazione (`notify_json`) è applicata: arrivano solo errori e approvazioni, come dice la decisione 11.6.
- **"Esegui ora"** passa sopra la pausa e l'automazione spenta. Mi è sembrato giusto per una richiesta esplicita della persona. Se l'autore preferisce di no, basta una riga in `runNow`.

## Per gli altri pacchetti

### S (sicurezza)

- **`gate.begin`** arriva con `runId`, `project` (la copia congelata), `automationId` e, alla ripresa, `web: { readLocal }`. `readLocal` è vero se l'innesco porta dati non fidati, o se un effetto già fatto legge dati locali (`readsLocalData`). Risposta `{ ok: true }` oppure `{ ok: false, code }`: un rifiuto diventa un'esecuzione `refused` con `detail = code`. Alla fine il motore manda `gate.end`.
- **Conferme senza finestre:** per un'automazione, se `tool.run` risponde `{ ok: false, code: 'needs-confirm', message }`, il motore apre una domanda `confirm` in coda (`question: { request, question: message }`) e manda la notifica. Dopo `confirm.answer { allowed: true }` ripete **una volta** `tool.run` con lo stesso `site`, e lì il principale deve trovare il pre-consenso. Con `false` il modello riceve il rifiuto. È la forma che ho scelto perché la fondazione usa `tool.run` invece di `gate.authorize`: se S preferisce un'altra forma, cambia solo `Engine.tool`.
- **Approvazione umana delle automazioni (decisione 11.2):** il motore accetta `pending.answer` per `review` così com'è. La conferma nativa di "Approvato" la deve fare il principale prima di inoltrare `pending.answer`.
- `confirm.answer` vale solo per le domande `confirm`, e `pending.answer` mai per quelle: c'è una prova.

### O (a orario) e gli altri inneschi

- Il distributore accende ogni innesco con `TRIGGER_FACTORIES[kind]()` e `start(ctx)`. Nel contesto ci sono:
  - `clock`: l'orologio del motore, finto nelle prove;
  - `state.get` e `state.set` (`trigger_state`);
  - `seen(key)` (`trigger_seen`, atomico);
  - `fire(payload, dedupKey)`;
  - `fail(code, detail)`: l'automazione va in errore e arriva una notifica.
- L'innesco si spegne con `stop()` quando l'automazione si spegne, si salva di nuovo, si cancella, va in errore o in pausa (anche con Ferma tutto). Si riaccende quando la pausa finisce.
- `fire` passa da `dispatch`. La stessa `dedupKey` non fa partire una seconda esecuzione (indice unico di `runs`). Il dato `fields` va agli Ingressi secondo `inputs` (Ingresso → nome del campo).
- `next_due` in `automations` non lo scrive nessuno: se serve al pannello, O può aggiungere una funzione in `store.ts` oppure usare `state`.
- Il messaggio `system` (`resume`, `suspend`, `timezone`) oggi si ignora nel motore. Se O ne ha bisogno, va instradato agli inneschi in `Engine.handle`.

### Y (sistema)

- I `notify` del motore hanno `kind`, `title`, `body` e, se ci sono, `automationId` e `runId`. Oggi `handlers/runs.ts` li ignora: vanno consegnati con `notify.ts`. Il numero per "Approvazioni in attesa (n)" arriva con `pending.changed { count }`.
- `runs.stopAll` fa già tutto Ferma tutto nel motore. L'annuncio "Fermate {n} esecuzioni. Automazioni in pausa…" usa `stopped` della risposta.
- `shutdown`: le esecuzioni delle automazioni in corso restano `interrupted` e riprendono al prossimo avvio.

### U (schermate)

- **Pannello Automazioni:**
  - per la tabella: `automations.list` (`AutomationItem`: nome, progetto, innesco, attiva, stato e motivo, ultima partenza, in corso, in fila, limiti) e `paused`;
  - per il modulo di modifica: `automationDefinition`.
- **Cronologia:** `history.query` a pagine (stati `queued`, `running`, `waiting`, `done`, `error`, `stopped`, `interrupted`, `skipped`, `refused`) e, per il dettaglio, `history.run`. I `detail` da tradurre sono:
  - `day-cap`, `month-cap`, `busy`, `queue-full`, `stop-all`, `expired`, `removed`;
  - `too-many-recoveries`, `engine-stopped`, `shutdown`, `invalid-snapshot`;
  - i codici di rifiuto di `gate.begin`.

  Lo stato dell'automazione ha anche `too-many-runs` e `trigger-failed`.
- **Coda delle approvazioni:** `pending.list` e `pending.answer`. Servono finestre per `input`, `review` (con la conferma nativa di S per "Approvato") e `unknown-effect`. Quest'ultima ha la domanda "Arnia si è fermata mentre {modulo} stava usando {strumento}. Non sa se l'azione è avvenuta." e tre pulsanti: Rifalla (`'redo'`), Considerala fatta (`'done'`), Ferma l'esecuzione (`'stop'`). `question` ha `moduleId`, `tool`, `server` e `args`.
- **Esecuzioni a mano:** quando U ha la finestra per `unknown-effect`, conviene aggiungere quel tipo a `runAsk` in `src/shared/protocol.ts` e togliere il ponte "come Approvazione" in `Engine.askUnknown` e `Engine.answer`. Oggi l'interfaccia tratta ogni tipo che non conosce come un passo per passo, e senza `received` si romperebbe: per questo non l'ho aggiunto.
- Il Registro può mostrare l'evento `recovered` ("Ripresa dopo un arresto: i passi seguenti di {modulo} sono ricostruiti senza ripetere azioni").
- Impostazioni: `maxAutomationRuns` e `historyDays` (vedi sopra).

## Verifiche fatte (Mac, Node 24.21.0)

- `npm run typecheck`: nessun errore.
- `npm test`: 55 file, 631 prove, tutte verdi. Le nuove sono `tests/replay.test.ts` (14), `tests/recovery.test.ts` (10), `tests/automations-r.test.ts` (18) e 2 casi in `tests/engine-process.test.ts`.
- `npm run build`: riuscito.
- `npm run lint`: 158 errori, come su `main` prima del pacchetto. Nessun errore nei file del pacchetto.
- `npm run e2e`: 17 prove verdi, più quella del pacchetto saltata senza `ARNIA_PACCHETTO`.

Come le prove simulano gli arresti:

- **Nello stesso processo** (`tests/fixtures/motore-r.ts`): il motore si abbandona a metà, senza scrivere più nulla, e un motore nuovo si apre sullo stesso archivio. Così si prova ogni punto del diario: prima dell'intento, dopo l'intento, dopo l'effetto ma prima dell'esito, dopo l'esito.
- **Con il processo vero** (`tests/engine-process.test.ts`): `SIGKILL` subito dopo l'intento di una scrittura, e con una domanda aperta dopo le risposte del modello.

## Da provare sulla macchina Windows

1. `npm test`, in particolare `tests/engine-process.test.ts`: `SIGKILL` su Windows termina il processo in un altro modo. Va visto che l'archivio nel WAL resti leggibile e che la ripresa chieda dell'effetto sconosciuto.
2. `tests/recovery.test.ts` usa cartelle temporanee vere e la verifica dell'impronta di `write_file`. Vanno controllati percorsi con `\` e lettere di unità: `verifyOf` usa `path.resolve` e `relative`.
3. I limiti di spesa contano i giorni in ora locale (`dayKey`). Il cambio dell'ora legale va provato con l'orologio di sistema spostato, come nella prova di una settimana.
4. Con l'app vera, quando S e Y saranno uniti: un'automazione con un'Approvazione umana, il computer spento a forza (o "Arnia motore" chiuso da Gestione attività) mentre aspetta, poi la riapertura. La domanda deve essere ancora in coda e la risposta deve completare l'esecuzione senza rifare la scrittura.
5. Con NVDA, dopo U: la domanda sull'effetto sconosciuto si legge per intero e i tre pulsanti si raggiungono con Tab.
