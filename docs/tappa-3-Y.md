# Tappa 3, pacchetto Y: Arnia nel sistema

Che cosa è stato fatto del pacchetto Y di `docs/tappa-3.md` (sezione 10): le voci 3.1 (icona, istanza singola, chiusura), 3.2 (avvio all'accesso), 3.14 (consegna delle notifiche) e la disinstallazione. La specifica è la sezione 6; le decisioni della sezione 11 valgono su tutto il resto.

## In breve

- **Icona** nella barra dei menu del Mac e nell'area di notifica di Windows, con un `Menu` nativo: Apri Arnia, Pannello automazioni, Approvazioni in attesa (n), Metti in pausa / Riprendi le automazioni, Ferma tutto, Esci. Nessuna scorciatoia globale. Il suggerimento dell'icona dice lo stato in parole ("Arnia: 2 automazioni attive, 1 approvazione in attesa").
- **Finestra chiusa**: con automazioni attive e "continua a lavorare a finestra chiusa" acceso (predefinito, decisione 11.6) Arnia resta viva. La prima volta una notifica dice dove trovarla. Senza automazioni attive si chiude come prima.
- **Istanza singola**: una seconda apertura termina e porta in primo piano la finestra che c'è.
- **Esci** (menu dell'app, menu dell'icona, Cmd+Q) con esecuzioni in corso chiede "Ci sono {n} esecuzioni in corso. Fermarle ed uscire?" (Invio ed Esc scelgono Annulla). Poi chiude le finestre, che chiedono delle modifiche non salvate, e solo dopo ferma il motore.
- **Avvio all'accesso**, spento di default (decisione 11.6). Su Windows una voce `Arnia` in `Run` con `--background`; sul Mac un LaunchAgent incluso nel pacchetto, perché da macOS 13 l'app principale registrata con SMAppService non riceve argomenti. Con `--background` Arnia parte senza finestra, con l'icona; se non ci sono automazioni attive termina da sola dopo che il motore ha controllato l'archivio.
- **Notifiche delle automazioni** dal motore: il testo non contiene mai contenuti dell'esecuzione, solo il nome dell'automazione e che cosa è successo ("Riepilogo mattino: non riuscita" / "Apri la cronologia per il motivo."). Più notifiche dello stesso tipo entro un minuto diventano una ("3 approvazioni in attesa"). Il motore che smette di ripartire (più di 5 arresti in 10 minuti) ora si annuncia con una notifica e nel suggerimento dell'icona.
- **Disinstallazione** su Windows con `build/installer.nsh`; sul Mac (e anche su Windows) il comando "Togli automazioni e avvio all'accesso" è pronto nel principale, da portare nei menu e nelle Impostazioni (pacchetto U).

## Dove sta

| File | Che cosa fa |
|---|---|
| `src/main/tray.ts` | Voci del menu, suggerimento, immagine secondo sistema e tema, l'icona viva. Non importa Electron. |
| `src/main/login.ts` | Avvio all'accesso su Windows e Mac; `startedInBackground`. Non importa Electron. |
| `src/main/lifecycle.ts` | Finestra chiusa, uscita con ordine, seconda istanza, partenza all'accesso, spegnimento; "Togli automazioni e avvio all'accesso"; i canali `system:*`. Non importa Electron. |
| `src/main/notify.ts` | `notifyIfAway` come prima, più `createNotifier` (notifiche delle automazioni, motore fermo, prima chiusura, Ferma tutto) e `systemNotice` (la `Notification` vera). |
| `src/main/index.ts` | Collega tutto: `setAppUserModelId` su Windows, `requestSingleInstanceLock`, icona, notifiche, `window-all-closed`, `before-quit`, `second-instance`, `powerMonitor`, `--background`. |
| `src/main/handlers/runs.ts` | Solo la parte `notify`: `notify`, `pending.changed` e `automations.changed` del motore vanno a un aggancio (`setEngineNotices`); `engineGaveUp()`. |
| `src/main/services.ts` | Due ritocchi piccoli, vedi sotto. |
| `build/disegna-icone.mjs` | Disegna le immagini dell'icona senza dipendenze (`node:zlib`). Si rilancia con `node build/disegna-icone.mjs`. |
| `build/tray/` | `trayTemplate.png` e `@2x` (Mac, immagine modello nera con trasparenza), `tray-bianca.ico` e `tray-nera.ico` (Windows, 16–64 px), `tray-bianca.png` (Linux). |
| `build/mac/app.arnia.desktop.login.plist` | Il LaunchAgent dell'avvio all'accesso sul Mac, con `--background`. |
| `build/installer.nsh` | Disinstallazione su Windows. |
| `electron-builder.yml` | `extraResources` (icone), `mac.extraFiles` (LaunchAgent in `Contents/Library/LaunchAgents`), `nsis.include`. |
| `e2e/sistema.spec.ts` | Le prove end-to-end del pacchetto. |
| `tests/tray.test.ts`, `login.test.ts`, `lifecycle.test.ts`, `notify.test.ts`, `runs-notify.test.ts` | Le prove unitarie, con `app`, `Tray`, tema e finestre di sistema finti. |

### Le icone

Una cella d'alveare (esagono vuoto con una cella piena al centro), un solo colore pieno.

- **Mac:** immagine modello (`Template` nel nome, nera con trasparenza, 18 e 36 px): macOS la colora da sé per la barra chiara e scura e per "Aumenta contrasto". Verificato nel pacchetto: `isTemplateImage()` vero, fattori 1 e 2.
- **Windows:** l'icona dell'area di notifica non si adatta da sola. `trayIconFile` sceglie la bianca sulla barra scura (`shouldUseDarkColorsForSystemIntegratedUI`) e nel contrasto elevato con fondo scuro (`shouldUseInvertedColorScheme`), la nera negli altri casi, e la cambia quando cambia il tema (`nativeTheme` `updated`).

### Avvio all'accesso sul Mac: il problema degli argomenti

Da macOS 13 `app.setLoginItemSettings` usa SMAppService. Con il tipo predefinito (`mainAppService`) l'app parte senza argomenti, e `wasOpenedAtLogin` non è affidabile: Arnia non saprebbe di dover partire senza finestra. Si usa quindi la strada di riserva della sezione 6.3: un LaunchAgent nel pacchetto (`type: 'agentService'`, `serviceName: 'app.arnia.desktop.login.plist'`) con `ProgramArguments` che contiene `--background`.

Provato sul pacchetto vero (arm64, firma ad hoc, macOS 26): la registrazione riesce (`enabled`) e si toglie (`not-registered`). Un LaunchAgent **mai registrato** risponde `not-found`: `login.get()` lo tratta come "spento". `startedInBackground` accetta anche `wasOpenedAtLogin` sul Mac, per una vecchia voce di login.

**Non provato:** il riavvio vero con un accesso. Va nel copione manuale (sotto).

### Uscita

`before-quit` si ferma la prima volta e fa, in ordine: la domanda sulle esecuzioni in corso, la chiusura delle finestre (ognuna chiede delle modifiche non salvate: se la persona annulla l'uscita si annulla e **il motore resta acceso**), poi `engine.stop('quit')`, poi esce davvero. Prima di questo pacchetto il motore si fermava prima della domanda sulle modifiche non salvate: annullando, Arnia restava aperta senza motore.

Lo spegnimento del computer (`powerMonitor` `shutdown` sul Mac, `session-end` di una finestra su Windows) ferma il motore subito, senza domande. `suspend` e `resume` arrivano al motore come `system`.

## Che cosa ho toccato fuori dai miei file

`src/main/services.ts`, due ritocchi piccoli (nessun altro pacchetto della riga lo possiede dopo F):

1. `registerServices()` restituisce anche `settings()`, `lang()`, `running()` (esecuzioni a mano in corso, dal broker) e `onSettings(listener)`; servono all'icona (lingua) e all'uscita.
2. `onGiveUp` chiama `engineGaveUp()` da `handlers/runs.ts`, oltre a scrivere nel registro.

## Per gli altri pacchetti

### R (affidabilità)

- **Approvazioni in attesa per il menu:** mandate `pending.changed { count }` quando cambia il numero di righe `open` di `pending`, e una volta dopo `hello`. L'aggancio è pronto: aggiorna "Approvazioni in attesa (n)" e il suggerimento dell'icona.
- **Automazioni attive:** `automations.list` deve rispondere `{ items: [{ id, enabled, … }], paused }`. Il principale conta attive le voci con `enabled !== false` e legge `paused` se è un booleano (`readAutomations` in `lifecycle.ts`). Mandate `automations.changed` quando cambiano, anche per la pausa: il principale richiede l'elenco.
- **Pausa e Ferma tutto:** il menu dell'icona manda `automations.pause { paused }` e, per Ferma tutto, prima `automations.pause { paused: true }` poi `runs.stopAll` (si aspetta `{ stopped }`). Oggi il motore ignora `automations.pause`.
- **Notifiche:** `notify { kind, automationId, runId, title, body }`. Mettete in `title` **il nome dell'automazione**: è l'unica cosa che si mostra. `body` non si mostra mai (una notifica si legge a schermo bloccato). Applicate voi le caselle per automazione ("Quando riesce" spenta, "Quando non riesce" e "Quando chiede un'approvazione" accese, decisione 11.6): il principale mostra ogni `notify` che riceve. `kind: 'engine'` si mostra sempre.
- **Esecuzioni in corso all'uscita:** oggi la domanda conta solo le esecuzioni a mano (broker). Per contare anche quelle delle automazioni serve un modo di saperlo dal motore (per esempio `running` nella risposta a `automations.list`); `running` in `index.ts` è il punto da cambiare.
- **Togli automazioni:** usa `automation.setEnabled { id, enabled: false }` e si aspetta `{ ok: true }`. Spegnere tutte le automazioni deve chiudere anche il webhook.
- `system { event: 'suspend' | 'resume' }` arriva già al motore.
- **App Nap (2.9):** `powerSaveBlocker` durante le esecuzioni non è fatto: il motore sa quando c'è un'esecuzione o un orario vicino, il principale no. Se serve, mandate un messaggio (per esempio `busy { until }`) e lo aggancio.

### U (schermate e impostazioni)

- **Impostazione "Alla chiusura della finestra continua a lavorare":** il principale legge `keepRunningWhenClosed` (vero se manca). `mergeSettings` in `src/shared/settings.ts` oggi scarta le chiavi che non conosce: va aggiunta lì (booleano, predefinito `true`). La prova e2e relativa è `test.fixme` in `e2e/sistema.spec.ts` finché non c'è.
- **Avvio all'accesso nelle Impostazioni:** i canali ci sono già nel principale, manca il preload: `system:login` → `{ on, status }` (`status`: `enabled`, `off`, `requires-approval` sul Mac, `disabled-by-system` su Windows, `unavailable`, `unsupported`); `system:login-set` con un booleano → `{ ok }` o `{ ok: false, code }`. Con `requires-approval` dite di consentire Arnia in Impostazioni di Sistema > Generali > Elementi login. Proponete (non attivate) l'avvio all'accesso quando si attiva la prima automazione (6.3).
- **"Togli automazioni e avvio all'accesso"** (menu Aiuto e Impostazioni, Mac e Windows): `system:cleanup` → `{ ok: false, code: 'cancelled' }` oppure `{ ok: true, login, disabled, failed, archive }`. Le due conferme sono finestre di sistema nel principale. Se la persona cancella l'archivio, Arnia si chiude. Per il menu Aiuto (`menu.ts`) la voce deve chiamare il principale, non mandare `menu:command` all'interfaccia.
- **Pannello delle automazioni (decisione 11.1):** "Pannello automazioni", "Approvazioni in attesa (n)" e il clic su una notifica chiamano `openTarget(target)` in `index.ts`, con `{ view: 'panel' | 'pending' | 'window' }` o `{ view: 'history', automationId, runId }`. Oggi aprono la finestra di Arnia; va sostituito con l'apertura della seconda finestra sulla vista giusta, col fuoco sulla prima voce della coda.
- **Ferma tutto dall'interfaccia:** dal menu dell'icona l'annuncio è una notifica ("Fermate {n} esecuzioni" / "Automazioni in pausa: le riattivi dal pannello o dal menu dell'icona."), perché la finestra può non esserci. Dall'interfaccia annunciatelo nella regione `urgent`, con lo stesso testo.
- **Guida:** sul Mac l'icona si raggiunge con VO+M due volte; su Windows con Windows+B, e può stare tra le icone nascoste (la freccia "Mostra icone nascoste"). Su Windows Invio sull'icona apre Arnia, Maiusc+F10 o il tasto Applicazioni aprono il menu.

### Installazione (guida)

`docs/installazione.md` dovrebbe dire di usare "Togli automazioni e avvio all'accesso" prima di spostare Arnia nel Cestino sul Mac.

## Limiti onesti

- **Windows non è provato**: vedi sotto. Il pacchetto NSIS x64 si costruisce dal Mac con `installer.nsh` compilato senza errori, ma l'installatore non è stato eseguito.
- **L'icona vera sul Mac non è stata letta con VoiceOver da me:** questa sessione non ha il permesso di accessibilità né di registrazione schermo per leggere la barra dei menu. Ho provato nel pacchetto vero che l'immagine è un'immagine modello e che il LaunchAgent si registra; il menu e il suggerimento sono provati in e2e attraverso l'aggancio di sviluppo. Va provato a mano (copione sotto).
- Su Windows senza finestre aperte non arriva `session-end`: allo spegnimento il motore viene terminato dal sistema. L'archivio regge (WAL, `synchronous=FULL`) e le esecuzioni risultano interrotte al prossimo avvio.
- La partenza all'accesso sul Mac ignora gli `activate` dei primi 3 secondi (macOS manda `activate` anche all'avvio): un clic sull'icona del Dock in quei 3 secondi non apre la finestra.
- La domanda d'uscita conta solo le esecuzioni a mano (vedi R).
- Con `ARNIA_NOTIFICHE=registro` (solo sviluppo) le notifiche non compaiono e finiscono solo nel registro, come `[prova] notifica: titolo — testo`.
- In sviluppo `ARNIA_AUTOMAZIONI_ATTIVE` finge il numero di automazioni attive, finché R non le dà vere. `globalThis.arniaSistema` (solo fuori dal pacchetto) espone l'icona e lo stato alle prove e2e.

## Verifiche fatte (Mac, Node 24.21.0)

- `npm run typecheck`: nessun errore.
- `npm test`: 57 file, 643 prove, tutte verdi (587 prima del pacchetto).
- `npm run build`: riuscito.
- `npm run lint`: 158 errori e 1 avviso, come prima del pacchetto; nessuno nei file di questo pacchetto.
- `npm run e2e`: 23 verdi, 2 saltate (quella del pacchetto senza `ARNIA_PACCHETTO`, e `keepRunningWhenClosed` che aspetta U). `e2e/sistema.spec.ts` ripetuto tre volte di fila, sempre verde.
- `npm run pacchetto:mac`: il LaunchAgent è in `Contents/Library/LaunchAgents`, le icone in `Contents/Resources/tray`, la firma ad hoc è valida (`codesign --verify --deep`), `e2e/pacchetto.spec.ts` verde.
- `npx electron-builder --win nsis --x64` dal Mac: riuscito (`dist/Arnia-0.0.1-win-x64.exe`), con `installer.nsh` compilato da makensis e le icone in `resources/tray`.
- Pacchetto vero, avviato: con `--background` e nessuna automazione esce da solo (codice 0, circa 0,4 s) dopo aver creato `archivio.db`; immagine modello caricata con `@2x`; LaunchAgent registrato e tolto con `setLoginItemSettings`.

## Da provare a mano

### Sul Mac (pacchetto vero, da `/Applications`)

1. Con VoiceOver, VO+M due volte: si arriva all'icona di Arnia. Che cosa dice VoiceOver dell'icona (il suggerimento con lo stato, o solo "Arnia")? Se dice poco, si può aggiungere una prima voce disattivata con lo stato nel menu.
2. Aprire il menu dell'icona con VO+Spazio: le sei voci e il separatore, "Approvazioni in attesa (0)" letta come non disponibile.
3. Barra dei menu chiara, scura, e Accessibilità > Schermo > Aumenta contrasto: l'icona si vede in tutti i casi.
4. Chiudere la finestra con Cmd+W: senza automazioni Arnia esce; con automazioni attive (dopo R) resta, e compare una volta la notifica "Arnia continua a lavorare".
5. Aprire Arnia una seconda volta dal Finder con Arnia minimizzata: torna in primo piano la finestra che c'è, e non parte un secondo Arnia.
6. Avvio all'accesso (dopo U, o da Console con `app.setLoginItemSettings`): accenderlo, vedere che Impostazioni di Sistema > Generali > Elementi login elenca Arnia tra gli elementi in background, uscire e rientrare. Arnia deve partire **senza finestra**, con l'icona; senza automazioni attive deve terminare da sola.
7. Cmd+Q durante un'esecuzione ferma a un Ingresso: compare la domanda, Esc la annulla e l'esecuzione continua.

### Su Windows

1. `npm run pacchetto:win`, installazione NSIS assistita con NVDA e con l'Assistente vocale: ogni pagina si legge come prima.
2. **Area di notifica con NVDA:** Windows+B porta all'area di notifica; con le frecce si arriva a Arnia (forse dietro "Mostra icone nascoste"). NVDA legge il suggerimento "Arnia: nessuna automazione attiva". Invio apre Arnia. Il tasto Applicazioni (o Maiusc+F10) apre il menu; le voci si leggono con le frecce; Esc lo chiude.
3. **Stessa prova con l'Assistente vocale** (e, se possibile, con JAWS e Grillo).
4. Barra delle applicazioni chiara e scura (Impostazioni > Personalizzazione > Colori > modalità di Windows), e i temi a contrasto elevato con fondo nero e con fondo bianco: l'icona cambia da bianca a nera e si vede sempre, anche cambiando tema con Arnia aperta.
5. Una notifica compare (prima chiusura con automazioni attive, o Ferma tutto dal menu dell'icona): serve `setAppUserModelId`. NVDA la legge; il clic apre Arnia.
6. **Avvio all'accesso:** accenderlo; in `regedit`, `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` ha il valore `Arnia` con `"…\Arnia.exe" --background`; Gestione attività > App di avvio elenca Arnia. Disconnettersi e riconnettersi: Arnia parte senza finestra, con l'icona (e senza automazioni termina da sola). Spegnerlo da Gestione attività: Arnia lo deve dire come `disabled-by-system`.
7. **Istanza singola:** con Arnia aperta e minimizzata, riaprirla dal menu Start: torna in primo piano.
8. **Disinstallazione** da Impostazioni > App, con Arnia viva solo nell'area di notifica:
   - il programma di disinstallazione chiede di chiudere Arnia e la ferma (anche il processo "Arnia motore");
   - compare la domanda "Cancellare anche l'archivio delle esecuzioni, i progetti recenti e le impostazioni di Arnia?", letta da NVDA, con **No** già scelto: Invio lascia i dati in `%APPDATA%\Arnia`;
   - una seconda installazione e disinstallazione con Sì: `%APPDATA%\Arnia` sparisce;
   - dopo la disinstallazione il valore `Arnia` non c'è più né in `Run` né in `Explorer\StartupApproved\Run`;
   - un aggiornamento (installare la stessa versione sopra) **non** fa la domanda e non toglie l'avvio all'accesso.
9. Spegnere il computer con Arnia aperta: al riavvio l'archivio è sano e un'esecuzione in corso risulta interrotta.
