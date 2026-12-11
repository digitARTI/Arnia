# Tappa 3: il terzo giro di collegamenti (C, W, E, U, Y)

Che cosa collega i pacchetti Cartella (C), Webhook (W), Email (E), Pannello (U) e Sistema (Y), già in `main`, al motore e al principale, e che cosa ha corretto nelle prove instabili. Ramo `claude/clever-chatelet-d65fd0`, da `main` 7f55762. Le decisioni della sezione 11 di `docs/tappa-3.md` valgono su tutto il resto.

## In breve

- **Tutti e quattro gli inneschi partono davvero.** Il distributore crea le automazioni su cartella, webhook ed email accanto a quelle a orario. Lo dimostra `e2e/pannello-vero.spec.ts` nell'app vera: un file nella cartella e una richiesta al webhook fanno partire due esecuzioni, che il pannello mostra.
- **Il pannello è una seconda finestra vera** ("Arnia: Automazioni", con `panel:open` e `panel:target`), e riceve `automations:changed` e `pending:count`.
- **Sicurezza:** `gate.begin` ora confronta anche l'innesco salvato nel motore, non solo la copia del progetto. Un innesco cambiato a mano nell'archivio non parte (`refused`, `not-allowed`).
- **I segreti restano nel principale.** La chiave del webhook è cifrata con safeStorage e al motore va solo la sua impronta. La password IMAP va al motore solo per un account che un'automazione consentita usa, oppure per la durata di una prova.
- **Due cause di prove instabili trovate e corrette:** una nel prodotto (un file perso su macOS) e una nella prova di accessibilità. Le cadute di `esegui.spec.ts` e `automazioni.spec.ts` non si sono riprodotte (vedi sotto).

## Commit (senza push)

| Commit | Che cosa |
|---|---|
| 384e968 | `gate.begin` confronta anche l'innesco salvato nel motore |
| 0e34213 | Motore: webhook, cartella ed email nel distributore |
| ffae2d5 | Cartella: su macOS un evento col nome della cartella osservata non perde più il file |
| e06e424 | Principale: custode delle chiavi del webhook, segreti degli inneschi, cartella autorizzata |
| b5398f0 | Principale: seconda finestra del pannello, canali degli inneschi, notizie a tutte le finestre |
| 55ea5d9 | Interfaccia: cartella, chiave del webhook, cause degli inneschi, effetto sconosciuto a mano |
| 12f866a | E2e: il pannello sulle automazioni vere del motore; accesa la prova di "continua a lavorare" |
| 186a9b0 | E2e: axe aspetta la fine delle animazioni prima del contrasto |

## Voce per voce

### Sicurezza

| Voce | Dove |
|---|---|
| `gate.begin` controlla l'innesco | Il motore manda `trigger: { kind, config }` (obbligatorio nello schema). Il principale ricostruisce `{ ...config, kind }` e calcola l'impronta con l'innesco del motore: se è diversa da quella consentita, `not-allowed`. Una `config` che non è un oggetto, o che ha già una chiave `kind`, viene rifiutata. Prova: `tests/collegamenti-principale.test.ts`, "un innesco cambiato a mano…": cambia `trigger_json` con SQLite, e prima della correzione l'esecuzione partiva (`running`). |

### Cartella (C)

| Voce | Dove |
|---|---|
| Innesco con `ownWrite`, `note`, `lang` | `src/engine/automations.ts`. `ownWrite` usa i file scritti da Arnia nelle ultime 24 ore (`store.writtenFiles`, confronto con `realpath`). Le note "Saltati N file" diventano righe `skipped` della cronologia. Il file che non smette di cambiare va nel registro. |
| `rescan()` al risveglio | `Automations.wake()`. |
| Solo una cartella già autorizzata | `automation:activate` risponde `{ ok: false, code: 'folder-not-allowed' }` **prima** della finestra di sistema se la cartella non è autorizzata per quel progetto. Una cartella autorizzata per un altro progetto non vale. |
| Lettura subito dopo la scelta (TCC) | `folder:choose` chiama `probeFolder` (`readdirSync`) dopo `addFolder`: macOS chiede il permesso con la persona davanti. Un errore non blocca la scelta. |
| `chooseFolder` a `FileFields` | `AutomationForm`, con il progetto nuovo o quello dell'automazione. |
| **Correzione** | Su macOS fs.watch (FSEvents) a volte riferisce il **nome della cartella osservata** al posto del file cambiato. L'innesco lo trattava come un file sparito e il file vero non partiva più. Ora, se quel nome non esiste, si rilegge tutta la cartella. Era la causa della prova intermittente "il testo solo per i file di testo fino a 1 MB" (circa 2 cadute su 16, poi 0 su 20). Prova nuova con un `watch` finto (`FileOptions.watch`, solo per le prove). |

### Webhook (W)

| Voce | Dove |
|---|---|
| Custode della chiave | `src/main/webhook-keys.ts`: chiave casuale di 32 byte (base64url) per automazione, cifrata con safeStorage in `webhook-chiavi.json` (scrittura atomica, permessi 0600). Senza portachiavi, `automation:activate` risponde `no-keychain`. |
| Al motore solo l'impronta | `secret.get` di tipo `webhook-digest` → `handlers/triggers.ts`: SHA-256 della chiave, **solo** per un'automazione webhook consentita. Per tutto il resto `null`. |
| `configureWebhook` e `factory = webhookFactory` | `Engine.open()` (porta dalle impostazioni, lingua, pausa, registro, `secretDigest`). Se la porta cambia, l'hub riparte. Le prove di R sono aggiornate (`webhookPort: 0` nell'hello delle prove). |
| Leggere e rinnovare la chiave | Canali `webhook:secret` e `webhook:renew`. Rinnovare manda `webhook.rekey { automationId, digest }` e la vecchia chiave smette subito di valere. Nel preload: `webhookSecret`, `renewWebhookSecret`. Il modulo passa `loadSecret` e `newSecret` solo per un'automazione webhook già salvata. |
| Porta | `webhookPort` nelle impostazioni (predefinita 47321, da 1024 a 65535), passata a `WebhookFields`. Nuovo campo "Porta dei webhook" nelle Impostazioni → Automazioni: si salva all'uscita dal campo o con Invio, solo se valida, con l'errore collegato al campo. Il modulo diceva già che la porta si cambia lì. |
| Togliere l'automazione | `automation:forget` toglie anche la chiave. |

### Email (E)

| Voce | Dove |
|---|---|
| `createEmailTrigger({ login, lang, note })` | `src/engine/automations.ts`. Il reset della cartella (UIDVALIDITY) diventa una riga `skipped` con dettaglio `email-reset`. |
| `mail.test` con le cartelle | Schema in `protocol.ts`: `{ ok: true, folders: { path, name, specialUse? }[] }` (al massimo 500) oppure `{ ok: false, code }`. |
| `secret.get` di tipo `imap` | `credentials.secretFor(account, usedByAllowed)`: la password esce solo per un account usato da un'automazione consentita, oppure durante `mail:test` (che apre e chiude la prova, con un tempo massimo di 60 s). |
| Canali | `mail:accounts`, `mail:save` (forma stretta), `mail:test`, `mail:remove`. Nel preload: `listMailAccounts`, `saveMailAccount`, `testMailAccount`, `removeMailAccount`. La password non torna mai all'interfaccia. |
| Sospensione e risveglio | `system suspend` → `Automations.sleep()`, `resume` → `wake()`. |
| Finestra di sistema | L'attivazione mostra l'**indirizzo** dell'account, non il suo codice interno. |

### Pannello (U), punti di "Per i collegamenti"

| Punto | Fatto |
|---|---|
| 1. `panel:open` / `panel:target` | `src/main/panel.ts` (con prove) e `index.ts`: una sola seconda finestra, con lo stesso preload e senza gli scenari di sviluppo. Le notifiche e le voci dell'icona portano lì: `panel` → Automazioni, `pending` → Approvazioni, `history` → Cronologia con automazione ed esecuzione. Il canale si registra in `services.ts`, perché nessun canale va registrato in `index.ts` (prova di architettura). |
| 2. `automations:changed` | A tutte le finestre, quando il motore lo manda e dopo i cambi fatti nel principale. |
| 3. `pending:count` | A tutte le finestre, con lo stesso numero dell'icona. |
| 4. `automation:options` | Senza finestra di sistema, solo per un'automazione già consentita. Nel motore `automation.setOptions`: solo le colonne ammesse, e l'innesco riparte se cambia "recupera o salta". |
| 5. `project: null` | Tiene la copia già consentita (`automation.snapshot`): l'impronta deve coincidere con quella consentita, altrimenti `invalid`. |
| 6. `history:rerun` | Rifà l'esecuzione con gli stessi dati salvati, e con l'involucro dei dati non fidati se l'innesco li aveva. |
| 7. `history:run` con `snapshot` | Fatto. |
| 8. `filter.manual` | Lo filtra il motore (`automation_id IS NULL`); tolto il filtro nel ponte. |
| 9. Menu Aiuto con `cleanup` | `services.setMenuHooks({ cleanup })` da `index.ts`, con le stesse due conferme delle Impostazioni. |
| 10. `maxAutomationRuns`, `historyDays` | Arrivavano già al motore con `settings:set` → `config.update`. |
| 11. `unknown-effect` | Aggiunto a `runAsk` (`{ moduleId, tool, server, args }`). Tolto il ponte "come Approvazione" in `Engine.askUnknown` e `Engine.answer`. La finestra del progetto mostra `UnknownEffectDialog` (spostata in `automations/UnknownEffectDialog.tsx`, comune al pannello) con Rifalla, Considerala fatta e Ferma. Una risposta di altra forma non vale. |
| 12. `automations:list` con `{ ok: false }` | Il ponte restituisce `unavailable: true` e il pannello dice "Le automazioni non rispondono" invece di "Nessuna automazione". |
| `automation:effects` aggiorna il valore mostrato | Ora chiama `automation.setAskEffects` nel motore e manda `automations:changed`. |
| Campi degli inneschi per gli Ingressi | `TRIGGER_TYPES`: cartella (percorso, nome, cartella, evento, recuperata, testo), webhook (corpo, tipo), email (mittente, oggetto, testo, allegati, id, data). |
| Cause in parole | `file-*`, `webhook-*`, `email-*`, `email-reset`, `folder-not-allowed`, `no-keychain`, in italiano e in inglese. |
| E2e sulle automazioni vere | `e2e/pannello-vero.spec.ts`. Rimane anche `e2e/pannello-automazioni.spec.ts` con i dati fissi, per le schermate e axe. |

### Sistema (Y)

- Accesa la prova `test.fixme` "continua a lavorare spento" di `e2e/sistema.spec.ts`: verde.

## E2e instabili: che cosa ho trovato

1. **`accessibilita.spec.ts`, tema chiaro, "contrasto controllato". Causa trovata.** Ho fatto girare axe a più momenti dell'apertura di una finestra. Mentre la finestra compare (animazione `rise`, l'opacità parte da 0) la scena sfumata dietro traspare, e axe segna tutto il testo della finestra come "incerto" (`imgNode`). Nella Guida rapida l'unico elemento "superato" era il pulsante in fondo, a sua volta coperto in parte durante l'animazione: in quel momento non resta nessun elemento superato e la prova cade. A animazioni finite, invece, tutto il testo delle finestre viene controllato (10 elementi nei template, 20 nelle Impostazioni, 9 nella Guida, contro 2, 8 e 0 prima). Correzione: prima di axe si aspetta che le animazioni in corso finiscano (`finiteLeAnimazioni`, cioè `document.getAnimations()` concluse). È una condizione precisa, non un'attesa più lunga. Vale anche per il pannello. Effetto in più: **ora il contrasto del testo nelle finestre si controlla davvero**, mentre prima finiva quasi sempre tra gli incerti.
2. **`trigger-file.test.ts` (unitaria), il file da 1 MB. Causa trovata e corretta nel prodotto** (vedi Cartella).
3. **`esegui.spec.ts` e `automazioni.spec.ts`: non riprodotte.** 54 giri da sole (`--repeat-each 6`), poi 36 giri con tutti i core occupati da altri processi, poi i giri completi qui sotto: nessuna caduta. Non ho cambiato le attese. Un'ipotesi da tenere d'occhio, senza prove che sia la causa: `automazioni.spec.ts` attiva un orario a `Date.now() + 8 s`. Se tra quel calcolo e l'attivazione passano più di 8 secondi, `nextDue` non è più quello atteso.

## Scelte da confermare

- **Corpo massimo del webhook: 256 kB** (sotto il tetto di 1 MB del pacchetto). Oltre: 413.
- **Chiave del webhook rileggibile**: custodita cifrata nel principale, la persona può rivederla e copiarla dal modulo. Al motore va solo l'impronta. In alternativa si potrebbe mostrarla una volta sola.
- **Attesa di stabilità della cartella: 2 s** (lettura ogni secondo; dopo 10 minuti di cambi una riga nel registro).

## Limiti onesti

- La password IMAP va al motore per un account usato da un'automazione **consentita**, anche se spenta. Non c'è un controllo "accesa".
- `cycleRisk` (una cartella osservata in cui l'automazione stessa scrive) non è usato all'attivazione. `ownWrite` evita la ripartenza per i file scritti da Arnia, ma la finestra di sistema non avvisa del rischio.
- L'hub dei webhook è un modulo globale del motore (`configureWebhook` con dei valori predefiniti), non una dipendenza passata per costruttore come gli altri inneschi.
- La seconda finestra prende il titolo nella lingua dell'avvio; la pagina poi lo imposta da sé.
- **Windows non è provato.** Le prove automatiche di fs.watch girano solo su Mac.

## Verifiche fatte (Mac, Node 24.21.0)

- `npm run typecheck`: nessun errore.
- `npm test`: 86 file, 1075 prove, tutte verdi (erano 82 file e 1038 prove).
- `npm run build`: riuscito.
- `npm run lint`: 158 errori e 1 avviso, come prima. Nessuno è nelle righe cambiate: quello in `App.tsx` (riga 221) c'era già. Nel worktree mancava `tools/lint/node_modules`: ho usato un collegamento temporaneo a quello del checkout principale e poi l'ho tolto.
- `npm run e2e`, tre giri completi di fila dopo l'ultima build: 33 verdi e 1 saltata ogni volta (il pacchetto, che senza `ARNIA_PACCHETTO` si salta), 1,5 minuti a giro. Prima erano 31: nuove `e2e/pannello-vero.spec.ts` e la prova accesa di `sistema.spec.ts`.
- `npm run pacchetto:mac`: riuscito (arm64 e x64, zip e dmg). Avvio del pacchetto vero con `ARNIA_PACCHETTO=dist/mac-arm64/Arnia.app/Contents/MacOS/Arnia npx playwright test e2e/pacchetto.spec.ts`: verde.

## Da provare a mano

### Su Windows

1. **Cartella.** Un'automazione "Su cartella" su una cartella scelta con il pulsante. Copiare un file grande (centinaia di MB): deve partire una volta sola, a copia finita. Un file aperto in Word mentre si salva: nessuna partenza a metà. Rinominare la cartella osservata: l'automazione va in errore con "la cartella non c'è più". Un evento senza nome di file (Windows a volte lo manda): la cartella si rilegge una volta sola.
2. **Webhook.** Il firewall di Windows non deve chiedere nulla: l'hub ascolta solo su 127.0.0.1. `curl -X POST -H "x-arnia-chiave: …" http://127.0.0.1:47321/a/<percorso>` con la chiave copiata dal modulo deve dare 202. Rinnovare la chiave: la vecchia deve dare 404. Spegnere l'unica automazione webhook: la porta si chiude.
3. **Portachiavi.** Con DPAPI la chiave e la password si rileggono dopo un riavvio. Con un altro account Windows non si leggono.
4. **Finestre.** Menu Automazioni → il pannello si apre come seconda finestra; Alt+Tab la mostra come "Arnia: Automazioni". Un clic su una notifica di approvazione porta alla coda, con il fuoco sul primo "Rispondi".
5. **Sospensione.** Con un'automazione email attiva, sospendere e riprendere: nessun errore "rete" nella cronologia, e il controllo riparte.

### Con IMAP vero

1. **Gmail** (password per le app, verifica in due passaggi attiva): "Prova il collegamento" deve elencare INBOX, `[Gmail]/Tutti i messaggi` eccetera, con i nomi leggibili. Una password sbagliata dà "rifiutato indirizzo o password" e l'automazione **non riprova da sola**. Un messaggio nuovo da un mittente del filtro fa partire un'esecuzione: mittente, oggetto e testo arrivano all'Ingresso nell'involucro dei dati non fidati, gli allegati solo con il nome.
2. **iCloud** (password specifica per le app): come sopra. Controllare la cartella "Posta inviata" (nome speciale) e la modalità "appena arriva" (IDLE).
3. **Outlook/Hotmail**: il modulo deve dire subito che serve l'accesso con Microsoft, senza provare la password.
4. **UIDVALIDITY**: ricreare la cartella sul server (o spostare tutto e rimettere). Nella cronologia deve comparire la riga "la cartella di posta è stata ricreata", senza far partire le email vecchie.
5. Togliere l'account: l'automazione va in errore "manca l'account di posta" al controllo successivo.

### Con gli screen reader (NVDA, JAWS, Assistente vocale, VoiceOver, Grillo)

1. **Modulo, Su cartella.** "Scegli la cartella" apre la finestra di sistema. Dopo la scelta si sente il percorso. Senza scelta, salvando: "scegli la cartella con il pulsante, così la autorizzi per il progetto", con il fuoco su Salva.
2. **Modulo, Webhook.** In un'automazione salvata: "Mostra la chiave" e "Copia la chiave". "Crea una nuova chiave" chiede conferma e dice "Nuova chiave creata. Quella di prima non funziona più." L'indirizzo si legge per intero, con la porta. Nelle Impostazioni, "Porta dei webhook" con un valore sbagliato (80) dice l'errore uscendo dal campo; con un valore giusto "Impostazione salvata.".
3. **Modulo, Email.** Nuovo account, "Prova il collegamento": l'esito si sente una volta (riuscito con il numero di cartelle, o il motivo). La cartella si sceglie da un elenco con i nomi leggibili.
4. **Pannello vero.** Dal menu Automazioni, il pannello: le righe delle automazioni vere, lo stato a parole ("in errore: la porta dei webhook è occupata da un altro programma"). Spegnere un'automazione: l'interruttore dice "non premuto" e la riga si aggiorna senza annunci in più.
5. **Effetto sconosciuto, a mano.** Far chiudere Arnia a forza durante la scrittura di un file da parte di un Agente, poi riaprire e "Riprendi". Si apre "Non so se è stata fatta", con il fuoco su "Ferma l'esecuzione". Si leggono il modulo, lo strumento e "Che cosa stava facendo". Rifalla, Considerala fatta e Ferma fanno quello che dicono.
6. **Motore fermo.** Con il motore che non risponde, il pannello dice "Le automazioni non rispondono", non "Nessuna automazione".
