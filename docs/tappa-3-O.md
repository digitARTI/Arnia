# Tappa 3, pacchetto O: l'innesco a orario

Che cosa è stato fatto del pacchetto O di `docs/tappa-3.md` (voce 3.4, sezione 5.1 e riga O della sezione 10), dove sta, che cosa devono collegare R, Y e U, e i limiti. Le decisioni della sezione 11 valgono su tutto il resto.

## In breve

- **Sei regole, nessuna sintassi:** ogni giorno, nei giorni feriali, nei giorni scelti, ogni mese (giorno 1–31 o l'ultimo), ogni N ore (1–24, a partire da un'ora), ogni N minuti (5–60). Ogni regola che ha delle ore ne accetta da 1 a 24.
- **Ora locale, ora legale compresa.** Un'ora che non esiste (marzo) parte al primo istante valido dopo, e un'ora che esiste due volte (ottobre) parte solo la prima volta. Il giorno 31 nei mesi più corti vale l'ultimo giorno. "Ogni N ore" e "ogni N minuti" contano ore reali, e il riepilogo lo dice.
- **Nel motore, una catena di timer di al massimo 60 secondi** per ogni automazione (30 s, e un timer preciso quando la scadenza è entro 60 s). Un timer in ritardo per la sospensione non sposta niente.
- **Esecuzioni perse:** dopo più di 2 minuti di ritardo l'occorrenza è persa. Con "Recupera una volta" parte **una** sola esecuzione, quante che siano le occorrenze perse, con `recuperata: sì`. Con "Salta" non parte niente e si annota il salto. Vale all'avvio (Arnia era spenta) e al risveglio.
- **Nessun doppione:** la chiave è `schedule:<istante UTC>`. Prima si chiama `fire`, poi si salva lo stato. Se il motore si ferma in mezzo, al riavvio l'esecuzione ha la stessa chiave e il vincolo `UNIQUE (automation_id, dedup_key)` la scarta.
- **Cambio di fuso** (un viaggio): si controlla a ogni giro, si ricalcola la prossima esecuzione e si annota.
- **Campi del modulo accessibili:** etichette visibili, errori legati al campo con `aria-describedby` e `aria-invalid`, fuoco sul primo errore al salvataggio, riepilogo con la prossima esecuzione a parole letto quando un campo perde il fuoco. Testi in italiano e in inglese. axe senza violazioni nelle due esperienze, per tutte e sei le regole.

## Dove sta

| File | Che cosa fa |
|---|---|
| `src/shared/schedule.ts` | Funzioni pure, senza librerie di date. `parseRule` (zod, stretto), `parseTime` (`8`, `8:30`, `08.30`), `nextAfter(rule, afterUtc, timeZone)`, `withAnchor`, `describe(rule, lang)`, `describeInstant`, `atInstant`, `localDay`, `summary`. Le ore locali si leggono con `Intl.DateTimeFormat` nel fuso, e l'istante di un'ora locale si trova provando gli scarti del fuso. |
| `src/engine/triggers/schedule.ts` | `createScheduleTrigger(options)` e `factory` (registrata in `triggers/index.ts`, che non è cambiato). L'innesco ha in più `wake()` e `nextDue()`. |
| `src/renderer/src/automations/ScheduleFields.tsx` | `ScheduleFields` (i campi) e `MissedField` ("Se il computer era spento o in sospensione"). |
| `src/renderer/src/automations/testi/orario.ts` | I testi dei campi, chiavi `auto.schedule.…`. Le frasi sulla regola stanno in `shared/schedule.ts`, perché servono anche al motore. |
| `tests/schedule.test.ts` | 26 prove del modello: Roma (28 marzo e 31 ottobre 2027), New York (14 marzo e 7 novembre 2027), Lord Howe (scarti di mezz'ora), Calcutta, giorno 31, 29 febbraio, fine anno, ore reali attraverso il cambio, frasi in italiano e in inglese. |
| `tests/scheduler.test.ts` | 19 prove dell'innesco con un orologio finto: catena di timer, ritardo sotto i 2 minuti, sospensione con recupero e con salto, risveglio doppio, Arnia spenta due giorni, riavvio senza perdite, regola cambiata, arresto tra `fire` e salvataggio, cambio di fuso, ora legale a Roma e a New York, fine mese, regola non valida, errore del distributore, `stop`. |
| `tests/schedule-fields.test.tsx` | 13 prove dei campi: valori di partenza, ore scritte a mano, errori, fuoco, più ore, giorni, mese, ore e minuti, una regola riaperta, inglese, axe nelle due esperienze, esecuzioni saltate. |

### La regola salvata (`automations.trigger_json`)

```ts
{ repeat: 'daily' | 'weekdays', times: ['08:30', …] }
{ repeat: 'days', days: [1, 3, 5], times: [...] }          // 0 domenica … 6 sabato
{ repeat: 'monthly', day: 1…31 | 'last', time: '09:00' }
{ repeat: 'hours', every: 1…24, from: '08:00', anchor: <ms UTC> }
{ repeat: 'minutes', every: 5…60, anchor: <ms UTC> }
```

Le ore sono testi `HH:MM`, ora locale. `anchor` è l'istante da cui si contano le ore reali. I campi lo fissano al salvataggio: per "ogni N ore" l'ora di partenza di oggi, per "ogni N minuti" la mezzanotte di oggi, così "ogni 15 minuti" cade alle :00, :15, :30 e :45.

### Lo stato dell'innesco (`trigger_state.json`)

`{ v: 1, rule, tz, nextDue, lastFired }`. Se la regola salvata cambia, si riparte dalla prossima occorrenza dopo adesso, senza recuperi.

### I dati verso il progetto

`quando` ("venerdì 11 dicembre alle 8:30", con l'anno se non è quello in corso), `giorno` (`AAAA-MM-GG` locale, utile per i nomi dei file come `riepilogo-AAAA-MM-GG.md`), `recuperata` (`sì` o `no`). `untrusted: false`.

## Che cosa devono collegare gli altri pacchetti

### R (distributore e cronologia)

1. **Creare l'innesco con le opzioni**, non con la `factory` nuda, che va bene solo per le prove:
   ```ts
   createScheduleTrigger({
     timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone, // il predefinito
     lang: () => <la lingua delle impostazioni>,                        // predefinito 'it'
     note: (automation, note) => <una riga nella cronologia>,
   })
   ```
2. **`note`** riceve `{ kind: 'skipped', due, count, text }` oppure `{ kind: 'zone', from, to, text }`. Per `skipped` scrivere una riga in `runs` con `status = 'skipped'`, `trigger_json` con `due` e `count`, e il testo pronto ("Saltata alle 8:30: computer spento o in sospensione.", con "e altre N volte" se le occorrenze erano di più). Per `zone` basta una riga nella cronologia o nel registro del motore. `TriggerContext` non ha un modo per farlo, e `types.ts` non è di O: per questo c'è l'opzione.
3. **`ctx.fire(payload, 'schedule:<ms>')`:** il vincolo `UNIQUE (automation_id, dedup_key)` è la difesa contro i doppioni dopo un arresto. Le prove lo danno per scontato.
4. **`ctx.state`** legge e scrive `trigger_state` con `JSON`. Lo stato si salva dopo ogni scadenza.
5. **"Prossima esecuzione" della tabella:** `trigger.nextDue()` (ms UTC, oppure null), in parole con `describeInstant(due, tz, lang, Date.now())`. La colonna "Innesco in parole" è `describe(rule, lang)`.
6. Se `ctx.fire` lancia un'eccezione, l'innesco chiama `ctx.fail('schedule-fire', messaggio)` e va avanti con la catena. Una regola non valida dà `ctx.fail('schedule-invalid', …)` e l'innesco non parte.

### Y (risveglio dalla sospensione)

Al `resume` di `powerMonitor`, inoltrato al motore come `system`, chiamare **`wake()`** su ogni innesco a orario attivo: il controllo parte subito. Senza `wake()` l'innesco se ne accorge lo stesso entro 30 secondi, al primo timer dopo il risveglio. Utile anche su `unlock-screen` e sul cambio di fuso del sistema, se Electron lo segnala.

### U (modulo dell'automazione)

- `ScheduleFields` riceve `value` (la regola salvata, oppure null per una nuova) e chiama `onChange` con la regola quando i campi sono validi, **con null quando non lo sono**. Una regola nuova parte da "Ogni giorno alle 8:30" e la manda subito con `onChange`. Con null il modulo non deve salvare.
- I campi devono stare dentro il `<form>` del modulo. Al `submit` mostrano tutti gli errori e mettono il fuoco sul primo (`[aria-invalid="true"]`). U, se il valore è null, non deve spostare il fuoco altrove.
- Il riepilogo è un `<p role="status" aria-live="polite">` dentro il gruppo. Le prove dell'editor che leggono "l'ultimo `role=status`" non lo vedono, perché sta nella finestra Automazioni.
- `MissedField` è il campo "Se il computer era spento o in sospensione", con valori `catch-up` (predefinito) e `skip`, da mettere nel modulo per gli inneschi a orario. Il valore va in `automations.missed`.
- I campi accettano due proprietà facoltative, `now` e `timeZone`, solo per le prove.

## Scelte diverse dal documento, e perché

1. **Una catena di timer per automazione**, non un controllo unico nel motore. L'interfaccia `Trigger` è per automazione, e così ogni innesco si ferma da solo con `stop()`. Ogni timer dura al massimo 60 s, e le prove lo controllano.
2. **Il recupero parte con l'occorrenza più recente**, non con la prima persa: `quando` dice per esempio "oggi alle 8:30" e non "tre giorni fa". La riga del salto, invece, dice la prima occorrenza persa e quante sono.
3. **L'ancora di "ogni N ore" e "ogni N minuti" è nella regola.** Senza ancora fissa, "ore reali" non avrebbe un punto di partenza.
4. **Le frasi sulla regola sono in `shared/schedule.ts`**, in italiano e in inglese, perché le usa anche il motore (salti, campo `quando`, notifiche). I nomi dei giorni e dei mesi vengono da `Intl`.
5. **Ogni N minuti si sceglie da un elenco** (5, 10, 15, 20, 30, 45, 60), e così le ore (da 1 a 24) e il giorno del mese: niente numeri da scrivere. Il modello accetta qualsiasi N da 5 a 60.

## Limiti onesti

- **Il collegamento a R e a Y non è fatto.** Il distributore risponde ancora `not-implemented`, e nessuno chiama `wake()`. Le prove usano un contesto finto.
- **Niente e2e:** finché U non c'è, i campi non compaiono in nessuna finestra. axe gira nelle prove jsdom (`axe-core`), non in Chromium vero.
- **Il fuso del processo del motore.** Node legge `TZ` all'avvio, e un cambio di fuso del sistema con il motore acceso potrebbe non arrivare a `Intl` finché il motore non riparte. L'innesco lo nota al primo controllo dopo il riavvio. Da provare con un cambio di fuso vero, su Mac e su Windows.
- Con "ogni N ore" e N che non divide 24 (per esempio 5), "a partire dalle 8" vale solo per il primo giorno: dopo le ore scorrono (8, 13, 18, 23, 4, …). È quello che vuol dire "ore reali", ma il riepilogo lo dice solo per il cambio dell'ora legale.
- Le prove sui fusi dipendono dai dati ICU di Node ed Electron: Node 24 e Electron 45 hanno l'ICU completo.

## Verifiche fatte (Mac, Node 24.21.0)

- `npm run typecheck`: nessun errore.
- `npm test`: 55 file, 645 prove, tutte verdi (587 di prima più 58 nuove).
- `npm run build`: riuscito.
- `npm run lint`: 158 errori e 1 avviso, come prima del pacchetto. I file di O non ne hanno. Nel worktree `tools/lint/node_modules` mancava: ho usato quello del checkout principale con un collegamento temporaneo, poi tolto.
- `npm run e2e`: 17 prove verdi più quella del pacchetto, saltata senza `ARNIA_PACCHETTO`. Al primo giro `e2e/accessibilita.spec.ts` (tema chiaro) è fallita una volta su "contrasto controllato" (axe aveva messo il contrasto tra gli incerti). Rilanciata da sola e poi con tutto il resto è verde. Quella prova non tocca i file di O.

## Da provare sulla macchina Windows

1. `npm test`: in particolare `tests/schedule.test.ts` e `tests/scheduler.test.ts`, che dipendono dai dati dei fusi di `Intl`.
2. Dopo l'unione con R e Y: un'automazione "ogni 5 minuti", il computer in sospensione per 20 minuti, poi al risveglio una sola esecuzione `recuperata: sì`. Con "Salta", nessuna esecuzione e una riga "Saltata".
3. Con NVDA, nel modulo di U: "Ripeti" si legge come elenco, "Alle ore" con il suo aiuto, l'errore di un'ora sbagliata si sente uscendo dal campo, e il riepilogo si sente una volta sola quando un campo perde il fuoco.
