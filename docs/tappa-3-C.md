# Tappa 3, pacchetto C: l'innesco su cartella

Che cosa è stato fatto del pacchetto C di `docs/tappa-3.md` (voce 3.5, sezione 5.2 e riga C della sezione 10), dove sta, che cosa devono collegare le sessioni "collegamenti" e U, e i limiti. Le decisioni della sezione 11 valgono su tutto il resto.

## In breve

- **`fs.watch` ricorsivo** sulla cartella scelta: FSEvents sul Mac, ReadDirectoryChangesW su Windows. L'evento dice solo che qualcosa è cambiato. Prima si osserva, poi si legge la cartella, così nessun file arrivato in mezzo si perde.
- **Un file scritto a metà non parte.** Dopo l'evento si aspetta mezzo secondo, poi si legge `lstat` ogni secondo finché dimensione e data di modifica restano uguali per 2 secondi. Dopo 10 minuti di cambiamenti si annota una riga ("continua a cambiare"), e si continua ad aspettare: il file parte quando si ferma. Su Windows un file ancora aperto da chi lo scrive non si legge, e si riprova.
- **Nessun doppione.** La chiave è `file:<percorso relativo>|<dimensione>|<data>|<sha256>` (l'impronta per i file fino a 50 MB, altrimenti `-`). Va in `trigger_seen` con `ctx.seen` e al distributore come `dedupKey`. Prima di salvare, l'impronta si calcola e poi si rilegge `lstat`: se il file è cambiato intanto, si riaspetta.
- **Le scritture dell'automazione non la fanno ripartire.** Un file con lo stesso percorso e la stessa impronta di una scrittura di Arnia (dal diario degli effetti) entra nell'elenco di base senza partire. Se la persona poi lo cambia, parte.
- **Arnia spenta.** A ogni avvio (e con `rescan()` dopo il risveglio) si confronta la cartella con l'elenco di base in `trigger_state`. Con "Recupera" parte un'esecuzione per ogni file nuovo o cambiato, con `recuperata: sì`. Con "Salta" non parte niente e si annota quanti erano.
- **Al primo avvio** i file già presenti si ignorano (predefinito) oppure si considerano, a scelta.
- **Si ignorano** nascosti (anche dentro cartelle nascoste come `.git`), file di sistema (`.DS_Store`, `Thumbs.db`, `desktop.ini`), temporanei (`~$*`, `.tmp`, `.part`, `.crdownload`, `.download`, `.swp`, `.lock`), collegamenti simbolici (non si seguono) e cartelle. Una cartella spostata dentro porta con sé i suoi file, che partono uno per uno.
- **Filtri per tipo o estensione:** tutti i file, documenti, immagini, file di testo, oppure le estensioni scritte dalla persona ("PDF, .txt; md").
- **Raffica:** al massimo 30 file al minuto per automazione. Gli altri aspettano in fila, e nessuno si perde: l'elenco di base si aggiorna solo dopo la partenza.
- **Il contenuto è un dato non fidato.** Il campo `testo` arriva nell'involucro `<file name="…">` di `wrapUntrusted` (`docs/tappa-3-S.md`), e il carico ha `untrusted: true`.
- **Campi accessibili:** etichette visibili, errori legati al campo con `aria-describedby` e `aria-invalid`, fuoco sul primo errore al salvataggio, testi in italiano e in inglese. axe senza violazioni nelle due esperienze.

## Dove sta

| File | Che cosa fa |
|---|---|
| `src/engine/triggers/file.ts` | `createFileTrigger(options)` e `factory` (già registrata in `triggers/index.ts`, che non è cambiato). Poi `parseFileConfig`, `ignoredName`, `cycleRisk`, `normalizeExtension`, `FILE_TYPES`. L'innesco ha in più `rescan()`, `tracking()` e `settle()` (gli ultimi due per le prove). |
| `src/renderer/src/automations/FileFields.tsx` | `FileFields`: i campi del modulo. |
| `src/renderer/src/automations/testi/cartella.ts` | I testi dei campi, chiavi `auto.file.…`. I testi del motore (errori, note, campi `evento` e `recuperata`) stanno in `file.ts`, perché l'interfaccia non li vede. |
| `tests/trigger-file.test.ts` | 28 prove dell'innesco con cartelle temporanee vere, `fs.watch` vero e un orologio finto: configurazione, cartella sparita, nomi da ignorare, rischio di ciclo, file nuovo con i suoi campi, file scritto a metà, file che non si ferma, ignorati, estensioni, immagini, sottocartelle, cartella spostata dentro, nuovo e cambiato, file tolto e rimesso, scritture proprie, testo fino a 1 MB, inglese, primo avvio, Arnia spenta con recupero e con salto, riavvio tra esecuzione e salvataggio, cartella cambiata, `rescan`, raffica di 35 file, errore del distributore, `stop`. |
| `tests/trigger-file-fields.test.tsx` | 10 prove dei campi: valori di partenza, scelta della cartella e annullamento, errore al salvataggio e fuoco, configurazione riaperta, ogni campo, estensioni con errori, inglese, axe nelle due esperienze. Ogni valore mandato dai campi passa da `parseFileConfig` del motore. |

### La configurazione salvata (`automations.trigger_json`)

```ts
{
  folder: '/Users/…/Arnia/In arrivo',   // assoluta, dalla finestra di sistema
  recursive: false,                     // "Anche nelle sottocartelle"
  when: 'new' | 'new-or-changed',       // "Parte quando"
  types: 'all' | 'documents' | 'images' | 'text' | 'extensions',
  extensions: ['pdf', 'txt'],           // solo con 'extensions': minuscole, senza punto
  existing: 'ignore' | 'include',       // "Al primo avvio"
}
```

`parseFileConfig` è stretto: una chiave in più, una cartella relativa o `extensions` vuoto con `types: 'extensions'` danno `null`. Nessun segreto nella configurazione, che finisce in `autorizzazioni.json` (vedi S).

### Lo stato dell'innesco (`trigger_state.json`)

`{ v: 1, scope, files: { "<percorso relativo>": [dimensione, data] } }`. `scope` è la cartella con "anche nelle sottocartelle": se cambiano, l'elenco riparte da capo, senza recuperi. Cambiare "Parte quando" o i tipi non lo tocca. L'elenco tiene al massimo 20.000 file.

### I dati verso il progetto

| Campo | Che cosa |
|---|---|
| `percorso` | Il percorso assoluto del file. |
| `nome` | Il nome del file. |
| `cartella` | La cartella che contiene il file (una sottocartella, se è lì). |
| `evento` | `nuovo` o `cambiato` (in inglese `new`, `changed`). |
| `recuperata` | `sì` se il file è arrivato con Arnia spenta, altrimenti `no`. |
| `testo` | Il contenuto nell'involucro `<file name="…">…</file>`, solo per i file di testo fino a 1 MB (UTF-8, UTF-16 con il segno iniziale, la codifica occidentale di Windows). Vuoto per gli altri. |

Il campo principale, per la modalità semplice, è `testo` se c'è, altrimenti `percorso`. Lo sceglie U.

## Che cosa devono collegare gli altri

### "Collegamenti" (motore, `src/engine/**`)

1. **Creare l'innesco con le opzioni**, non con la `factory` nuda, che va bene solo per le prove:
   ```ts
   createFileTrigger({
     lang: () => <la lingua delle impostazioni>,                  // predefinito 'it'
     note: (automation, note) => <una riga nella cronologia>,
     ownWrite: (path, sha256) => <scritto da Arnia nelle ultime 24 ore?>,
   })
   ```
2. **`ownWrite`** riceve il percorso assoluto e l'impronta SHA-256 del contenuto. Deve rispondere `true` se c'è un effetto `done` con `verify_json` di tipo `file`, stesso `path` e stesso `sha256`, e `done_at` nelle ultime 24 ore. Una possibile interrogazione:
   ```sql
   SELECT 1 FROM effects
   WHERE status = 'done' AND done_at >= ?
     AND json_extract(verify_json, '$.kind') = 'file'
     AND json_extract(verify_json, '$.path') = ?
     AND json_extract(verify_json, '$.sha256') = ?
   LIMIT 1
   ```
   `verifyOf` in `journal.ts` calcola l'impronta del testo scritto in UTF-8, che è la stessa dei byte del file. Attenzione al percorso: `verifyOf` usa `resolve(cartella, percorso)`, l'innesco `join(cartella osservata, relativo)`. Se una delle due cartelle passa da un collegamento (sul Mac `/var` è `/private/var`), i due percorsi non coincidono: conviene confrontare con `realpath`, o salvare la cartella scelta già risolta. Ogni strumento che sposterà file (template T, "Smistamento") deve annotare anche lui `verify` con percorso e impronta della destinazione.
3. **`note`** riceve `{ kind: 'skipped', count, text }` oppure `{ kind: 'unstable', path, text }`. Per `skipped` scrivere una riga in `runs` con `status = 'skipped'` e il testo pronto ("Saltati 2 file arrivati mentre Arnia era spenta."), come per l'orario. Per `unstable` basta una riga nella cronologia o nel registro.
4. **`ctx.seen` e `dedupKey`:** l'innesco chiama `ctx.seen(chiave)` subito prima di `ctx.fire(carico, chiave)`, con la stessa chiave. Il vincolo `UNIQUE (automation_id, dedup_key)` resta l'ultima difesa. La pulizia di `trigger_seen` (R, 30 giorni) va bene: un file uguale tornato dopo un mese ripartirebbe.
5. **`ctx.fail`:** i codici sono `file-invalid` (configurazione), `file-missing` (cartella sparita), `file-permission` (`EPERM` o `EACCES`, con la spiegazione per Mac o Windows), `file-watch` (altro errore di `fs.watch`), `file-fire` (il distributore ha lanciato un'eccezione: l'innesco va avanti). Dopo i primi quattro l'innesco si è già fermato da solo.
6. **Risveglio:** al `resume` di `powerMonitor` (messaggio `system`), chiamare **`rescan()`** su ogni innesco su cartella attivo, come `wake()` per l'orario. `fs.watch` di solito riferisce anche ciò che è successo durante la sospensione, ma non è garantito.
7. **Dati non fidati:** il carico ha `untrusted: true`, e `testo` è già nell'involucro. Il motore deve aggiungere `untrustedNotice(lang)` alle istruzioni del modello (S, punto 7). `nome` e `percorso` vengono anch'essi da fuori: sono brevi, ma vanno trattati come dati.

### "Collegamenti" (principale, `src/main/**`)

1. **La cartella autorizzata per il progetto.** `automation:activate` deve accettare un innesco su cartella solo se `config.folder` è già tra le cartelle autorizzate per quel progetto in `autorizzazioni.json` (come oggi `folder:choose`, `handlers/tools.ts`). La configurazione fa parte dell'impronta registrata da S, quindi una cartella cambiata a mano nell'archivio non parte.
2. **Leggere la cartella appena scelta.** Dopo `folder:choose`, un `readdir` della cartella fa comparire subito la domanda di permesso del Mac (vedi sotto), mentre la persona c'è. Basta nel gestore, senza cambiare la risposta.
3. **Rischio di ciclo** tra i Problemi dell'automazione: `cycleRisk(config, cartelleDiLavoro)` da `file.ts` dice se una cartella di lavoro dell'Agente sta dentro quella osservata. Il principale non può importare il motore: o il motore lo calcola e lo manda con l'elenco delle automazioni, o la funzione va spostata in `src/shared/` all'unione.

### U (modulo dell'automazione)

- `FileFields` riceve `value` (la configurazione salvata, oppure null per una nuova) e chiama `onChange` con la configurazione quando i campi sono validi, **con null quando non lo sono**. Una nuova parte con null finché non c'è la cartella.
- `FileFields` ha una proprietà in più, **`chooseFolder: () => Promise<string | null>`**: va passata come `() => services.chooseFolder(projectId)`, che apre la finestra di sistema e autorizza la cartella per il progetto. Senza, il pulsante non fa niente. La cartella non si scrive a mano.
- I campi stanno dentro il `<form>` del modulo. Al `submit` mostrano tutti gli errori e mettono il fuoco sul primo (`[aria-invalid="true"]`). Il primo errore possibile è il campo "Cartella" (sola lettura), seguito dal pulsante.
- La regola "Se il computer era spento" vale anche qui (`automations.missed`). Si può riusare `MissedField` di O, oppure un testo più adatto ai file: "Se arrivano file con Arnia spenta".
- Il campo principale per la modalità semplice: `testo` se il progetto lavora sul contenuto, altrimenti `percorso`.

## Mac: le domande di permesso per Scrivania, Documenti e Download

macOS chiede il permesso la prima volta che un'app legge la Scrivania, Documenti, Download, iCloud Drive o un disco esterno (TCC, "File e cartelle"). Con le automazioni su cartella questo pesa:

1. **All'avvio all'accesso** (Y) Arnia parte in background e l'innesco legge subito la cartella. Se la domanda non è mai stata fatta, compare quando la persona forse non c'è. Un rifiuto dà `EPERM` e l'automazione va in errore con `file-permission` e la spiegazione: "Puoi darlo in Impostazioni di Sistema › Privacy e sicurezza › File e cartelle". Mentre la domanda è aperta, la lettura può restare in attesa.
2. **La firma ad-hoc** (`electron-builder.yml`, `identity: '-'`): il permesso è legato alla firma, e dopo un aggiornamento macOS può chiederlo di nuovo.
3. **Il processo del motore** è un `utilityProcess` di Arnia: la domanda porta il nome di Arnia, non di un processo sconosciuto. Da verificare sul pacchetto vero.

Contromisure:
- leggere la cartella appena scelta (principale, punto 2 sopra), così la domanda compare mentre si crea l'automazione;
- il template "Smistamento di una cartella" (T) propone `~/Arnia/In arrivo`, fuori dalle cartelle protette;
- l'errore `file-permission` spiega dove dare il permesso. Il pannello (U) può mostrare la stessa frase tra i Problemi.

Su Windows l'"Accesso controllato alle cartelle" di Microsoft Defender può bloccare **le scritture** in Documenti, non le letture: l'innesco funziona, ma un Agente che scrive lì riceve un errore. Il testo di `file-permission` su Windows lo nomina.

## Scelte diverse dal documento, e perché

1. **Stabilità di 2 secondi, non 3**, come chiesto nel compito. Con la mezza seconda iniziale, un file parte circa 2,5 secondi dopo l'ultima scrittura.
2. **Dopo 10 minuti non si lascia perdere il file.** Si annota una volta e si continua ad aspettare: un file che non si ferma mai non parte, ma uno che si ferma dopo 15 minuti sì. Lasciarlo perdere avrebbe voluto dire perderlo, o ricominciare a ogni evento.
3. **La fila dei 30 file al minuto è nell'innesco**, non nel distributore, perché il distributore non sa quale file aspetta e l'innesco deve aggiornare l'elenco di base solo dopo la partenza. Concorrenza e valvola delle 100 esecuzioni al giorno restano nel distributore.
4. **`trigger_seen` si registra appena prima di `fire`**, non dopo, perché `ctx.seen` controlla e registra insieme. Vedi i limiti.
5. **Filtri per gruppo oltre che per estensione** (documenti, immagini, file di testo): niente sintassi per i casi comuni.
6. **Il testo dei file di testo arriva intero fino a 1 MB.** Per il modello conviene tagliarlo (il principale taglia a 30.000 caratteri per `read_file`): lo può fare il motore quando costruisce la domanda.
7. **"Anche nelle sottocartelle" è spento all'inizio.** Meno file guardati, meno rischio di cicli con una cartella di lavoro dentro.

## Limiti onesti

- **Il collegamento al distributore, al principale e al pannello non è fatto.** Le prove usano un contesto finto con `seen` e `state` in memoria.
- **Tra `seen` e `fire` c'è un istante.** Se il motore si ferma proprio lì, il file è segnato come visto ma non è partito, e al riavvio non riparte. Le due chiamate sono sincrone e una dopo l'altra, quindi la finestra è piccolissima. Per chiuderla servirebbe un `seen` che controlla senza registrare (`types.ts`, della fondazione).
- **I file in fila per la raffica** si perdono con un arresto, ma al riavvio il controllo li ritrova, perché l'elenco di base non era aggiornato.
- **Lo stato si salva a ogni file**, con l'elenco intero: con decine di migliaia di file nella cartella ogni salvataggio scrive qualche megabyte nell'archivio.
- **Una cartella con più di 20.000 file** non si legge tutta all'avvio: i file oltre il limite non si recuperano (gli eventi di `fs.watch` funzionano lo stesso).
- **I file nascosti di Windows** (attributo "nascosto" senza il punto iniziale) non si riconoscono: si guardano come gli altri.
- **Le prove dipendono da `fs.watch` vero.** Sul Mac FSEvents a volte riferisce eventi di poco prima dell'avvio: l'innesco li scarta, perché il file è uguale all'elenco di base. La serie impiega circa 10 secondi. Niente e2e: finché U non c'è, i campi non compaiono in nessuna finestra, e axe gira solo in jsdom.
- **Linux** non è un obiettivo: `fs.watch` ricorsivo c'è da Node 20, ma non è provato.

## Verifiche fatte (Mac, Node 24.21.0)

- `npm run typecheck`: nessun errore.
- `npm test`: 65 file, 819 prove, tutte verdi (781 di prima più 38 nuove). `tests/trigger-file.test.ts` è passata anche tre volte di seguito da sola.
- `npm run build`: riuscito.
- `npm run lint`: 158 errori e 1 avviso, come prima del pacchetto. I file di C non ne hanno. Nel worktree `tools/lint/node_modules` mancava: ho usato quello del checkout principale con un collegamento temporaneo, poi tolto.
- `npm run e2e`: 23 verdi e 2 saltate (il pacchetto vero senza `ARNIA_PACCHETTO`). Nessun e2e tocca i file di C.

## Da provare sulla macchina Windows

1. `npx vitest run tests/trigger-file.test.ts` più volte di seguito: ReadDirectoryChangesW riferisce gli eventi in modo diverso da FSEvents (nomi con `\`, a volte nessun nome, un evento per la cartella che contiene il file). Le prove devono restare verdi e senza doppioni.
2. Un file grande copiato da Esplora risorse (qualche centinaio di MB) in una cartella osservata: parte una volta sola, dopo la fine della copia, anche se Windows tiene il file bloccato durante la copia.
3. Un documento Word salvato nella cartella: i file `~$…` e `.tmp` di Word non fanno partire niente, il `.docx` sì, una volta.
4. Un download di Edge o Chrome nella cartella: `.crdownload` e `.partial` ignorati, parte il file finito.
5. Dopo l'unione con "collegamenti": Arnia chiusa, tre file copiati nella cartella, Arnia riaperta: tre esecuzioni con `recuperata: sì`. Con "Salta", nessuna esecuzione e una riga "Saltati 3 file…".
6. Una cartella in Documenti con l'Accesso controllato alle cartelle acceso: l'innesco legge, e un Agente che scrive lì riceve un errore leggibile.
7. Con NVDA, nel modulo di U: "Cartella" si legge come campo di sola lettura con il percorso e l'aiuto, "Scegli la cartella" apre la finestra di sistema e al ritorno il fuoco resta sul pulsante, l'errore delle estensioni si sente uscendo dal campo, "Al primo avvio" si legge come gruppo con due scelte.
