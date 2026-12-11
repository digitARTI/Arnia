# Tappa 3, pacchetto W: il webhook locale

Questo resoconto riguarda il pacchetto W di `docs/tappa-3.md` (voce 3.6, sezione 5.3, sezione 8.2 e riga W della sezione 10). Dice dove sta il codice, che cosa devono collegare la sessione "collegamenti" e U, quali sono i limiti e che cosa ricontrollare nella verifica 4.12. Le decisioni della sezione 11 prevalgono sul resto, compresa la porta predefinita 47321.

## In breve

- **Un solo server `node:http` nel motore, legato solo a `127.0.0.1`.** È acceso solo finché c'è almeno un innesco webhook avviato, e si spegne con l'ultimo.
- **Un indirizzo per ogni automazione:** `http://127.0.0.1:<porta>/a/<percorso>`, con un percorso casuale di 32 byte in base64url.
- **Una chiave segreta per ogni automazione:** 32 byte casuali, che arrivano nell'intestazione `X-Arnia-Chiave`. Il motore tiene solo l'impronta SHA-256 della chiave e la confronta con `timingSafeEqual` sull'impronta di ciò che arriva. Le due parti hanno sempre 32 byte. Il confronto si fa anche quando il percorso non esiste, contro un'impronta finta.
- **Nell'innesco salvato non c'è nessun segreto:** c'è solo `{ path }`. La chiave in chiaro la custodisce il processo principale con safeStorage. Così vuole `docs/tappa-3-S.md`, perché l'innesco finisce in `autorizzazioni.json`.
- **I controlli di 5.3, in quest'ordine:**
  1. Metodo: se non è POST, 405 con `Allow: POST`. Vale anche per `OPTIONS`, e non c'è mai un'intestazione CORS.
  2. `Host`: deve esserci una volta sola e valere `127.0.0.1:<porta>` o `localhost:<porta>`, altrimenti 403. Senza `Host` risponde già Node, con 400.
  3. `Origin`: se c'è, 403.
  4. Al massimo 120 richieste al minuto in tutto, altrimenti 429 con `Retry-After`.
  5. Percorso o chiave sbagliati: 404, uguale nei due casi, con le stesse intestazioni e senza corpo.
  6. Automazioni in pausa: 503.
  7. Al massimo 30 richieste al minuto per automazione, altrimenti 429.
  8. `Content-Type` `text/plain` o `application/json`, con charset solo UTF-8, altrimenti 415.
  9. Corpo al massimo di 256 kB, sia con `Content-Length` sia a pezzi, altrimenti 413.
  10. UTF-8 valido e, per JSON, un JSON che si legge, altrimenti 400.
  11. `Idempotency-Key` al massimo di 200 caratteri stampabili, altrimenti 400.
  12. Se tutto va bene: 202 senza corpo.
- **Limiti di tempo e di collegamenti:** `headersTimeout` 5 s, `requestTimeout` 10 s, `keepAliveTimeout` 1 s, al massimo 8 collegamenti, intestazioni al massimo 16 kB e 50 righe. Ogni risposta ha `Connection: close` e `Cache-Control: no-store`.
- **Il corpo è un dato:** arriva al progetto nel campo `corpo`, dentro `wrapUntrusted('webhook', { tipo }, testo)`, con `untrusted: true`. Il campo `tipo` vale `text` o `json`. Il corpo non può chiudere il suo involucro.
- **`Idempotency-Key`:** la stessa chiave entro 24 ore riceve di nuovo 202 ma non fa una seconda esecuzione. Nello stato dell'innesco si tiene solo l'impronta della chiave, con l'istante della prima richiesta, quindi la cosa regge anche a un riavvio. La chiave di unicità per il distributore è `webhook:<impronta>:<istante>`.
- **I campi sono accessibili:**
  - indirizzo, chiave ed esempio `curl` sono campi di sola lettura, che si leggono con lo screen reader e si copiano con un pulsante, e ogni copia si annuncia;
  - la chiave resta nascosta, e non si chiede al principale, finché la persona non sceglie "Mostra la chiave" (`aria-pressed`) o "Copia la chiave";
  - "Crea una nuova chiave" apre una conferma dentro i campi (`aria-expanded`), con il fuoco su "Annulla". Dopo la conferma la chiave nuova si mostra, si annuncia e prende il fuoco;
  - l'esempio `curl` contiene `LA_TUA_CHIAVE` e non la chiave vera.
- Testi in italiano e in inglese. axe non trova violazioni in nessuna delle due esperienze.

### Due punti in cui il compito e la specifica non dicevano la stessa cosa

1. **La dimensione del corpo.** Il compito dice "al massimo 1 MB", la sezione 5.3 dice 256 kB. Ho scelto 256 kB (`MAX_BODY`), che rispetta tutti e due i limiti. Per cambiarlo basta una costante.
2. **Rileggere la chiave.** La sezione 5.3 dice che la chiave si mostra una volta sola e che si tiene solo lo SHA-256. Il compito chiede invece di custodirla con safeStorage nel principale e di poterla rivedere e copiare. Ho seguito il compito: **il motore** tiene solo l'impronta, mentre **il principale** custodisce la chiave cifrata e la dà all'interfaccia solo quando la persona la chiede. Per tornare alla versione "una volta sola" basta non passare `loadSecret` e mostrare il risultato di `newSecret`.

## Dove sta

| File | Che cosa fa |
|---|---|
| `src/engine/triggers/webhook.ts` | Le costanti: `DEFAULT_PORT` (47321), `MAX_BODY` e `SECRET_HEADER`. Poi `parseWebhookConfig`, `newWebhookPath`, `newWebhookSecret`, `secretDigest` (SHA-256) e `secretMatches` (il confronto a tempo costante). Poi il server condiviso: `createWebhookHub(options)`, con `register`, `unregister`, `rekey`, `setPort`, `address`, `serverInfo` e `close`. Poi l'innesco, `createWebhookTrigger({ hub, secretDigest })`, e la fabbrica condivisa (`webhookHub()`, `configureWebhook(...)`, `webhookFactory`). `factory` resta `null`: vedi sotto. |
| `src/renderer/src/automations/WebhookFields.tsx` | `WebhookFields`, con le proprietà comuni più `WebhookFieldsExtra`: `port`, `loadSecret`, `newSecret`, `copy` e, solo per le prove, `newPath`. |
| `src/renderer/src/automations/testi/webhook.ts` | I testi dei campi, con chiavi `auto.webhook.…`. I testi degli errori del server (porta occupata, chiave mancante, indirizzo non valido, indirizzo doppio) stanno nel motore, in italiano e in inglese. |
| `tests/trigger-webhook.test.ts` | 31 prove del motore, con un server HTTP vero. |
| `tests/trigger-webhook-fields.test.tsx` | 15 prove dei campi, con axe nelle due esperienze. |

### Le prove dei controlli di 5.3

| Controllo | Prova |
|---|---|
| Richiesta da un Host diverso | "Host diverso (DNS rebinding)": `evil.example`, la porta sbagliata, nessuna porta, `localhost.evil.example`, un indirizzo di rete, `[::1]`. Tutti ricevono 403 anche con percorso e chiave giusti. Senza Host risponde 400 (Node). Passano `127.0.0.1`, `localhost` e `LOCALHOST`. |
| Pagina web (Origin) | 403 con `https://…`, con `null` e con un'origine locale. |
| Segreto sbagliato | Chiave sbagliata, mancante o in maiuscolo, percorso sconosciuto, con una query, con `/` in fondo, radice: sempre 404, con lo stesso corpo e le stesse intestazioni. |
| Segreto giusto, tempi costanti | `secretMatches` chiama `timingSafeEqual` una volta, con due parti di 32 byte, per qualsiasi chiave: vuota, corta, lunga 5000 caratteri o assente. Lo fa anche senza automazione. Un percorso sconosciuto fa gli stessi confronti di una chiave sbagliata. Una prova di tempi a giri alternati controlla che una chiave giusta fino al penultimo carattere costi quanto una chiave lontana. |
| Corpo troppo grande | 413 con `Content-Length` e a pezzi (`chunked`). Esattamente 256 kB passa. |
| Metodo sbagliato | GET, PUT, DELETE, OPTIONS (con le intestazioni di un controllo CORS), HEAD e PATCH ricevono 405 con `Allow: POST` e senza intestazioni CORS. |
| Raffica di richieste | 30 al minuto per automazione, poi 429 con `Retry-After` tra 1 e 60. Dopo un minuto si riparte. 120 al minuto in tutto, anche senza chiave, e poi 429 anche per l'automazione giusta. |
| Altro | 415, UTF-8 non valido, JSON rotto, 503 in pausa (solo con la chiave giusta), server su `127.0.0.1` con i limiti di tempo e di collegamenti, `Idempotency-Key` (24 ore, riavvio, chiave lunga), corpo nell'involucro, configurazione non valida, chiave mancante, porta occupata, percorso doppio, due automazioni sullo stesso server, `stop` che spegne il server, `rekey`, fabbrica condivisa. |

## Che cosa deve collegare la sessione "collegamenti" (`src/engine/**`, `src/main/**`)

### 1. Il registro degli inneschi

Oggi `factory` vale `null`, e il tipo webhook non parte. Se la fabbrica fosse attiva senza la fonte delle chiavi, ogni automazione webhook andrebbe in errore "manca la chiave". Questo farebbe cadere 21 prove di R (`tests/automations-r.test.ts`), che usano proprio automazioni webhook come esempio. Quando la fonte delle chiavi è pronta:

```ts
// all'avvio del motore, prima di startAll()
configureWebhook({
  port: settings.webhookPort ?? DEFAULT_PORT,     // e di nuovo con la porta nuova quando cambia nelle Impostazioni
  lang: () => <la lingua delle impostazioni>,
  paused: () => automations.paused(),             // 503 a chi ha la chiave giusta
  log: (level, message) => deps.log(level, message),
  secretDigest: (automationId) => <impronta dal principale, vedi sotto>,
})
// in triggers/webhook.ts: factory = webhookFactory  (oppure webhook: webhookFactory in triggers/index.ts)
```

Poi vanno aggiornate le prove di R che usano il tipo webhook: o passano `configureWebhook({ secretDigest })` con una chiave di prova, o usano un innesco finto.

### 2. Il custode della chiave nel principale (safeStorage)

- **Alla creazione** (`automation:activate` di un innesco webhook nuovo): il principale crea la chiave, con `randomBytes(32).toString('base64url')` oppure `newWebhookSecret()`, la cifra con `safeStorage.encryptString` e la salva fuori dall'archivio e fuori da `autorizzazioni.json`, per esempio in `webhook-chiavi.json` nei dati dell'app, sotto il codice dell'automazione.
- **Al motore** va solo l'impronta: `sha256(chiave)`, 32 byte. Si può dare con la richiesta `secret.get` che già esiste, con un tipo nuovo (`webhook-digest`) e solo per un'automazione registrata, oppure con un messaggio nuovo del protocollo. La chiave in chiaro non attraversa mai il motore.
- **All'interfaccia** (per U), due canali:
  - `webhook:secret { automationId }`, che decifra e restituisce la chiave oppure `null`;
  - `webhook:renew { automationId }`, che crea una chiave nuova, la salva cifrata, manda al motore l'impronta nuova e restituisce la chiave.
  
  Il motore applica l'impronta nuova con `webhookHub().rekey(path, digest)`: la vecchia chiave smette di valere subito, senza fermare l'innesco. In alternativa si ferma e si riavvia l'innesco. Va controllato che `automationId` sia un'automazione webhook esistente.
- **Alla rimozione** (`automation:forget`) va cancellata anche la chiave.
- Né la chiave né l'impronta vanno in registri, eventi, notifiche o copie.

### 3. Altro

- **Porta occupata:** l'innesco chiama `ctx.fail('webhook-port-busy', testo)` con la porta nel testo, e la notifica di errore c'è già nel distributore. Il campo della porta nelle Impostazioni (U o Y) può leggere lo stato delle automazioni in errore con quel codice.
- **Cambio di porta:** `configureWebhook({ port })` riaccende il server sulla porta nuova. Se è occupata, tutte le automazioni webhook vanno in errore.
- **In pausa:** con "Metti in pausa" il distributore ferma gli inneschi, quindi i percorsi spariscono e chi chiama riceve 404, non 503. Il 503 vale solo se il server resta acceso durante la pausa. Va deciso se basta così: 404 non rivela niente ed è comunque sicuro.
- **Arresto del motore:** `webhookHub().close()` nello `shutdown`, così la porta si libera subito.
- **Dati verso il progetto:** `corpo` contiene già l'involucro `<webhook tipo="…">`. Il motore deve aggiungere `untrustedNotice(lang)` alle istruzioni del modello quando `payload.untrusted` è vero (punto 7 di R in `docs/tappa-3-S.md`), e non deve avvolgere `corpo` una seconda volta.
- **Scelta dei campi:** il campo principale da dare al primo Ingresso è `corpo`.
- **Dove stanno gli aiuti:** `newWebhookPath`, `newWebhookSecret` e `secretDigest` stanno nel file del motore perché W non possiede `src/shared`. Se il principale non deve importare dal motore, si possono spostare in `src/shared/` (usano solo `node:crypto`).

## Che cosa deve collegare U (`WebhookFields` nel modulo dell'automazione)

- `WebhookFields` riceve `value` (`{ path }`, oppure null per un'automazione nuova). Per un'automazione nuova crea il percorso con Web Crypto e chiama `onChange({ path })` una volta sola. Il valore va in `trigger.config`.
- Passare `port` dalle Impostazioni, che vale 47321 se manca.
- Per un'automazione già salvata, passare `loadSecret = () => window.arnia.webhookSecret(id)` e `newSecret = () => window.arnia.renewWebhookSecret(id)`, cioè i due canali qui sopra esposti dal preload. Senza `loadSecret` i campi dicono che la chiave si crea al salvataggio. Senza `newSecret` il pulsante "Crea una nuova chiave" non c'è.
- `copy` è facoltativo e vale `navigator.clipboard.writeText` se manca. Se Electron rifiuta gli appunti nell'interfaccia, va passato un canale del principale (`clipboard.writeText`).
- Dopo il primo salvataggio conviene mostrare subito la chiave: dopo `automation:activate`, chiamare `loadSecret` e aprire i campi con la chiave visibile, oppure mettere il fuoco su "Copia la chiave".
- I campi stanno dentro il gruppo "Indirizzo e chiave del webhook". Hanno il loro `role="status"`, come i campi di O.

## Limiti onesti

- **Il collegamento non è fatto.** `factory` vale `null`, il principale non custodisce ancora le chiavi e i campi non compaiono in nessuna finestra finché U non li mette nel modulo. Le prove usano un contesto finto e un server vero.
- **Niente e2e del webhook.** Si potrà fare dopo il collegamento e U (`e2e/automazioni.spec.ts`, sezione 9.3): `curl` contro il pacchetto vero, e i campi letti con axe in Chromium. axe ora gira con jsdom (`axe-core`).
- **La prova dei tempi** controlla che non ci sia una differenza grossolana (un fattore 3), non che i tempi siano costanti in senso stretto. La garanzia vera viene da `timingSafeEqual` su due impronte di 32 byte, e la prova con la spia lo controlla.
- **I limiti di frequenza stanno in memoria** e ripartono con il motore.
- **Il limite di 120 richieste al minuto vale per tutti:** un programma locale ostile che ne manda tante blocca per un minuto anche le richieste giuste. Un programma ostile già sul computer è fuori dal modello di difesa (8.2).
- **`Idempotency-Key`:** lo stato si salva prima di `fire`. Se il motore si ferma proprio tra le due cose, la richiesta è persa. Chi chiama non ha ricevuto 202 e, se ripete con la stessa chiave, riceve 202 senza esecuzione. È più probabile perdere una richiesta che eseguirla due volte. Si tengono al massimo 10 000 chiavi.
- **IPv6:** il server non ascolta su `::1`. `localhost` funziona se il programma che chiama lo risolve in `127.0.0.1`. L'esempio usa `127.0.0.1` per questo.
- **`curl` su Windows:** in PowerShell 5 `curl` è un altro comando, e l'aiuto dice di scrivere `curl.exe`.
- **La dimensione del corpo** è di 256 kB, non di 1 MB: vedi sopra.

## Per la verifica di sicurezza 4.12 (punto 5, e i punti 6 e 8)

1. **Legame:** solo `127.0.0.1`, con `exclusive: true`. Su Mac (`lsof -iTCP:47321 -sTCP:LISTEN`) e su Windows (`netstat -ano | findstr 47321`) deve comparire `127.0.0.1:47321`, mai `0.0.0.0` né `[::]`.
2. **`Host`:** una sola intestazione, uguale a `127.0.0.1:<porta>` o `localhost:<porta>`. Va provato il DNS rebinding con un nome che punta a 127.0.0.1, che deve ricevere 403.
3. **`Origin`:** qualsiasi valore riceve 403. `OPTIONS` riceve 405 e non c'è mai `Access-Control-*`: una pagina web non passa il controllo CORS che `X-Arnia-Chiave` impone.
4. **404 uniformi:** percorso sconosciuto e chiave sbagliata danno lo stesso stato, le stesse intestazioni, nessun corpo e gli stessi confronti. Le risposte prima dell'autenticazione (405, 403, 429) non dipendono dal percorso. Va controllato che nessun registro scriva il percorso insieme all'esito.
5. **Confronto a tempo costante:** `secretMatches` fa sempre SHA-256 e poi `timingSafeEqual` su 32 byte, anche contro l'impronta finta.
6. **Limiti:** 30 al minuto per automazione, 120 in tutto, 256 kB di corpo letto a pezzi e interrotto, 5 s per le intestazioni, 10 s per la richiesta, 8 collegamenti, 16 kB e 50 righe di intestazioni.
7. **Segreti:** nell'innesco c'è solo il percorso (`parseWebhookConfig` rifiuta altre chiavi). La chiave non deve finire in archivio, `autorizzazioni.json`, registri, eventi, notifiche o copie dell'archivio. Va ricontrollato il custode che scrive la sessione "collegamenti", e anche che `Idempotency-Key` resti solo come impronta.
8. **Dato non fidato:** `corpo` sta nell'involucro `<webhook>`, `untrusted: true`, l'esecuzione parte con `readLocal`, e c'è `untrustedNotice` nelle istruzioni (lo fa il motore).
9. **Interfaccia:** la chiave si chiede al principale solo su richiesta della persona. L'esempio `curl` non la contiene. Il canale `webhook:secret` deve rifiutare codici di automazioni che non esistono o che non sono webhook.

## Verifiche fatte (Mac, Node 24.21.0)

- `npm run typecheck`: nessun errore.
- `npm test`: 65 file, 827 prove, tutte verdi in due giri di fila (781 di prima e 46 nuove). In un giro precedente la prova dei tempi era caduta sotto il carico dell'intera serie: ora usa giri alternati e la mediana dei rapporti. Nello stesso giro erano cadute anche 3 prove dell'interfaccia di altri pacchetti (`run-contract`, `services`), che da sole e nei due giri seguenti passano.
- `npm run build`: riuscito.
- `npm run lint`: 158 errori e 1 avviso, come prima del pacchetto. I file di W non ne hanno. Nel worktree `tools/lint/node_modules` mancava: ho usato quello del checkout principale con un collegamento temporaneo, poi tolto.
- `npm run e2e`: 22 verdi e 2 saltate, ma al primo giro `e2e/accessibilita.spec.ts` (tema chiaro) è caduta una volta. Ripetuta da sola è verde. È la stessa prova intermittente che O e S hanno già segnalato, e non tocca i file di W.

## Da provare sulla macchina Windows

1. `npm test`, in particolare `tests/trigger-webhook.test.ts`, che apre porte vere su `127.0.0.1`. La prima volta che Node ascolta su una porta, Windows Defender Firewall può mostrare la finestra "Consenti accesso". Con il legame su `127.0.0.1` non dovrebbe comparire. Se compare, va annotato e scelto **Annulla**: il webhook deve funzionare lo stesso, perché le richieste locali non passano dal firewall.
2. Dopo il collegamento, con il pacchetto installato (`npm run pacchetto:win`), un'automazione webhook attiva:
   - `netstat -ano | findstr 47321` mostra solo `127.0.0.1:47321 … LISTENING`;
   - da un altro computer della stessa rete, `curl.exe -X POST http://<ip del PC>:47321/a/…` non si collega;
   - nessuna regola nuova per Arnia in "Windows Defender Firewall con sicurezza avanzata", Regole in entrata. Se l'installatore o la finestra del firewall ne hanno creata una, va annotato.
3. L'esempio copiato dai campi, con `curl.exe` al posto di `curl` e la chiave al posto di `LA_TUA_CHIAVE`, funziona in `cmd` e in PowerShell e riceve 202. Lo stesso comando con una chiave sbagliata riceve 404.
4. Porta occupata: con un altro programma su 47321 (per esempio `python -m http.server 47321 --bind 127.0.0.1`), l'automazione va in errore con una notifica che dice la porta. Cambiata la porta nelle Impostazioni, riparte.
5. Con NVDA, nel modulo di U:
   - "Indirizzo" si legge come campo di sola lettura con il suo aiuto, e "Copia l'indirizzo" annuncia "Indirizzo copiato.";
   - "Chiave segreta" si legge come campo protetto, e "Mostra la chiave" come pulsante premuto o non premuto. Mostrata, la chiave si legge carattere per carattere;
   - "Crea una nuova chiave" si legge come pulsante compresso o espanso, la conferma si legge entrando nel gruppo, e dopo "Sì, crea la nuova chiave" il fuoco va sulla chiave nuova con l'annuncio.
6. Il fuso e la lingua non contano per W. La lingua conta solo per i testi degli errori: vanno provati in italiano e in inglese.
