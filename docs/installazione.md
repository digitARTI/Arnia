# Installare Arnia

Arnia si scarica dalla pagina Release del repository: un installatore per Windows (`.exe`) e, per il Mac, un'immagine disco (`.dmg`) o un archivio (`.zip`), in due versioni: `arm64` per i Mac con processore Apple (M1 e successivi), `x64` per i Mac con processore Intel.

I pacchetti **non sono firmati da uno sviluppatore registrato** presso Microsoft o Apple (decisione 4.8 in PIANO.md). Per questo Windows e macOS, al primo avvio, mostrano un avviso e chiedono una conferma in più. Qui sotto ci sono i passi, tutti da tastiera e con lo screen reader.

Arnia **non si aggiorna da sola** e non controlla in rete se ci sono versioni nuove. Per aggiornarla si scarica e si installa la versione nuova sopra quella vecchia: progetti, impostazioni e chiavi restano dove sono.

## Controllare il file scaricato

Insieme ai pacchetti c'è il file `SHA256SUMS.txt`, con l'impronta di ognuno. Serve a essere sicuri che il file non sia stato alterato.

- Windows, in PowerShell: `Get-FileHash .\Arnia-0.1.0-win.exe` (con il nome del file scaricato). Il valore in `Hash` deve essere uguale a quello sulla riga del file in `SHA256SUMS.txt`.
- Mac, nel Terminale: `shasum -a 256 ~/Downloads/Arnia-0.1.0-mac-arm64.dmg`.

## Windows

### Scaricare

Edge può dire che il file "non viene scaricato comunemente". Con Ctrl+J si apre l'elenco dei download; con le frecce si raggiunge il file, poi il pulsante "Altre azioni" (o Maiusc+F10 sul file) e la voce "Mantieni". Nella finestra che segue, Tab fino a "Mostra altro" e poi "Mantieni comunque".

### Avviare l'installatore e superare SmartScreen

1. Avvia il file `.exe` con Invio da Esplora file o dall'elenco dei download.
2. Compare la finestra "Windows ha protetto il PC". All'inizio contiene solo il pulsante "Non eseguire" e il collegamento "Ulteriori informazioni".
3. Premi Tab fino a "Ulteriori informazioni" e premi Invio. La finestra mostra l'editore ("Editore sconosciuto") e un nuovo pulsante.
4. Premi Tab fino a "Esegui comunque" e premi Invio.

Se invece compare il Controllo dell'account utente, vuol dire che si sta installando per tutti gli utenti: Arnia si installa solo per l'utente corrente e non ne ha bisogno, quindi si può rispondere No e scegliere "Solo per me" nella pagina successiva.

### Installare

L'installatore è assistito, in italiano o in inglese secondo la lingua di Windows. Ogni pagina è una finestra standard: si legge con lo screen reader, Tab passa da un controllo all'altro, Invio preme il pulsante predefinito ("Avanti").

1. **Licenza**: la GPL. Il testo si legge con le frecce; poi "Accetto".
2. **Per chi installare**: "Solo per me" è già scelto. Arnia non chiede permessi da amministratore.
3. **Cartella**: quella proposta va bene; si può cambiare con "Sfoglia".
4. **Installazione** e poi **Fine**, con la casella per avviare Arnia subito.

L'installatore crea un collegamento nel menu Start e sul desktop. Arnia si trova anche scrivendo "Arnia" nella ricerca del menu Start.

### Disinstallare

Prima, con Arnia aperta, usa "Togli automazioni e avvio all'accesso…": è nel menu Aiuto e in fondo alle Impostazioni (Ctrl+Virgola), nella sezione Automazioni. Spegne tutte le automazioni e toglie l'avvio all'accesso, con una conferma in una finestra di sistema; poi chiede se cancellare anche la cronologia delle esecuzioni (con la cronologia si cancellano anche i ricordi della Memoria, che stanno nello stesso archivio). Il programma di disinstallazione toglie comunque l'avvio all'accesso e chiude Arnia anche se lavora solo nell'area di notifica, ma così le automazioni si fermano in modo ordinato.

Poi: Impostazioni (Windows+I), App, App installate; si scrive "Arnia" nella casella di ricerca, poi "Altre opzioni" accanto al risultato e "Disinstalla". I progetti salvati non vengono toccati; impostazioni e chiavi restano nella cartella `%APPDATA%\Arnia` e si possono cancellare a mano. Lì restano anche la cronologia delle esecuzioni e i ricordi della Memoria (`archivio.db`), i vettori dei ricordi (`memoria-vettori`) e gli archivi dei Documenti (`documenti`).

## macOS

Serve macOS 12 o successivo. I passi per l'avviso di sicurezza sono quelli di macOS 15 (Sequoia) e successivi, dove non basta più il comando Apri del menu contestuale.

### Copiare Arnia in Applicazioni, con VoiceOver

Con il `.dmg`:

1. Apri il file scaricato (Invio nel Finder, o Cmd+Giù). Si apre una finestra con due elementi: "Arnia" e un alias di "Applications".
2. Con VO+frecce porta il cursore di VoiceOver su "Arnia" e seleziona l'elemento (VO+Spazio). Premi Cmd+C per copiarlo.
3. Premi Cmd+Maiusc+A: il Finder apre la cartella Applicazioni. Premi Cmd+V. La copia richiede qualche secondo.
4. Torna alla finestra del disco ed espellilo con Cmd+E, oppure seleziona il disco "Arnia" nella barra laterale e premi Cmd+E.

Il trascinamento sull'alias "Applications" funziona anche con VoiceOver (VO+Comando+Maiusc+freccia per segnare e rilasciare), ma copiare e incollare è più semplice.

Con lo `.zip`: aprendolo con Invio, il Finder crea "Arnia" nella stessa cartella dei download. Selezionalo, Cmd+C, Cmd+Maiusc+A, Cmd+V.

### Primo avvio: "Apri comunque"

1. Apri Arnia dalla cartella Applicazioni (Cmd+Giù), oppure con Spotlight (Cmd+Spazio, "Arnia", Invio).
2. macOS dice che non è possibile verificare l'assenza di malware e non apre l'app. Premi Invio su "Fine" (non "Sposta nel Cestino").
3. Apri Impostazioni di Sistema: Cmd+Spazio, "Impostazioni di Sistema", Invio.
4. Nella casella di ricerca in alto (ci si arriva con Cmd+F) scrivi "Privacy" e scegli "Privacy e sicurezza". In alternativa la voce è nell'elenco della barra laterale.
5. Nella parte destra scendi fino alla sezione "Sicurezza": c'è il testo "L'apertura di Arnia è stata bloccata perché non proviene da uno sviluppatore identificato" e il pulsante "Apri comunque". Con VoiceOver è più rapido usare il rotore (VO+U), scegliere "Pulsanti" e andare su "Apri comunque". Premi VO+Spazio.
6. macOS chiede la password del Mac o Touch ID.
7. Si riapre l'avviso, questa volta con il pulsante "Apri comunque": premilo. Arnia si avvia.

Il pulsante "Apri comunque" resta disponibile per circa un'ora dopo il tentativo di apertura; se non lo trovi, riprova ad aprire Arnia e torna in Impostazioni. Dalla volta successiva Arnia si apre normalmente.

Chi usa il Terminale può togliere la segnalazione di file scaricato in un solo passo, dopo aver controllato l'impronta del file: `xattr -dr com.apple.quarantine /Applications/Arnia.app`.

### Disinstallare

Prima di spostare Arnia nel Cestino, con Arnia aperta, usa "Togli automazioni e avvio all'accesso…": è nel menu Aiuto e in fondo alle Impostazioni (Cmd+Virgola), nella sezione Automazioni. Spegne tutte le automazioni e toglie Arnia dagli elementi di login, con una conferma in una finestra di sistema; poi chiede se cancellare anche la cronologia delle esecuzioni (con la cronologia si cancellano anche i ricordi della Memoria, che stanno nello stesso archivio). Sul Mac è importante: un'app nel Cestino non si toglie da sola dagli elementi di login, e con automazioni attive Arnia può restare in esecuzione a finestra chiusa. Se Arnia è già nel Cestino, l'avvio all'accesso si toglie da Impostazioni di Sistema, Generali, Elementi login.

Poi chiudi Arnia (Cmd+Q). Nel Finder, cartella Applicazioni, seleziona Arnia e premi Cmd+Cancella per spostarla nel Cestino. Impostazioni e chiavi restano in `~/Library/Application Support/Arnia` e si possono cancellare a mano. Lì restano anche la cronologia delle esecuzioni e i ricordi della Memoria (`archivio.db`), i vettori dei ricordi (`memoria-vettori`) e gli archivi dei Documenti (`documenti`).

## Spazio sul disco e Documenti

Arnia porta con sé ciò che serve alla sezione Documenti: il modello che cerca per significato (circa 135 MB), il motore
che lo fa girare e l'aiutante che legge le scansioni. Per questo i pacchetti sono più grandi di prima. Nulla si
scarica dopo l'installazione.

| Pacchetto | Prima dei Documenti | Con i Documenti |
| --- | --- | --- |
| Mac `arm64`, `.dmg` | 120,6 MB | 219,4 MB |
| Mac `arm64`, `.zip` | 117,1 MB | 215,8 MB |
| Mac `x64`, `.dmg` | — | 217,8 MB |
| Mac `x64`, `.zip` | — | 214,4 MB |
| Windows `x64`, installatore | 111,4 MB | 200,3 MB |
| Windows `arm64`, installatore | — | 195,4 MB |

Le dimensioni del Mac `x64` sono quelle del pacchetto costruito su un Mac Apple, senza sqlite-vec per Intel; costruito
su un Mac Intel, con sqlite-vec, lo `.zip` è di circa 214,5 MB.

Installata, Arnia occupa circa 455 MB sul Mac (`Arnia.app`, arm64; 433 MB la x64) e circa 550 MB su Windows x64.
Misure del 13 dicembre 2026 (versione 0.0.1): «prima» è il pacchetto senza i Documenti (docs/documenti-verifica.md).

### Le scansioni su Windows: le lingue dell'OCR

Su Windows le pagine scansionate e le immagini si leggono con l'OCR di Windows, che legge solo le lingue di cui è
installato il pacchetto di lingua (con il riconoscimento del testo). Arnia usa l'italiano se c'è, altrimenti le lingue
del profilo. Per controllare quali ci sono, in PowerShell:
`[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]::AvailableRecognizerLanguages`. Per
aggiungerne una: Impostazioni (Windows+I), Ora e lingua, Lingua, «Aggiungi una lingua». Su un Windows in italiano di
solito c'è solo l'italiano: un documento scansionato in inglese viene letto con le regole dell'italiano, e qualche parola
può uscire sbagliata. Se l'OCR non può leggere una pagina, il documento compare tra i «Non letti» con il motivo.

Sul Mac l'OCR (Vision) riconosce italiano e inglese senza installare niente.

### Mac con processore Intel e Windows su ARM

- **Mac Intel (`x64`)**: la ricerca per significato usa un motore in WebAssembly, più lento del motore nativo
  (circa 2,4 volte, misurato su un Mac Apple) ma con gli stessi risultati. Provato su un Mac Intel vero (macOS 15). Se il pacchetto è costruito su
  un Mac Apple, manca sqlite-vec per Intel e i vettori si confrontano in memoria: funziona uguale, solo più lento con
  archivi molto grandi. Costruito su un Mac Intel, sqlite-vec c'è.
- **Windows su ARM (`arm64`)**: **non provato**, perché non abbiamo un computer così. Non esiste sqlite-vec per
  Windows ARM: lì la ricerca per significato confronta i vettori in memoria (il ripiego), e la ricerca per parole
  funziona come altrove. Il ripiego è coperto dalle prove automatiche (tests/documents-store.test.ts e
  tests/documents-service.test.ts), non da una prova sul computer.

## Linux

Per ora i pacchetti per Linux non sono pubblicati. Arnia si avvia dal codice sorgente con `npm ci` e `npm run dev`; la configurazione per un AppImage c'è (`npx electron-builder --linux`), ma non è stata provata con Orca.
