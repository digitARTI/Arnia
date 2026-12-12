# Tappa 3: le prove end-to-end su Windows

Che cosa è stato provato su Windows, con che risultati, che cosa si è corretto e che cosa resta da provare a mano. Branch `claude/windows-e2e`, partito da `claude/windows-prove` (che corregge già il fuso orario su Windows e due percorsi delle prove del diario).

## La macchina

Windows 10 Pro 22H2, lingua italiana, Node 24.21.0, git in `C:\Tools`. Il clone è in `C:\Tests\arnia`; i registri delle prove sono in `C:\Tests\arnia\_prove\` (esclusi da git). Si lavora da SSH con l'utente `claude` (amministratore) e una chiave, quindi senza la sessione grafica: le finestre di Arnia esistono, ma nessuno le vede e non hanno mai il fuoco. La sessione grafica della macchina è di un'altra persona e non è stata usata.

## Che cosa si è fatto girare

- `npm run build`, `npx vitest run` (103 file, 1277 prove passate, 1 saltata) e `npm run lint` (158 errori e 1 avviso, la stessa base del Mac): già sul branch `claude/windows-prove`.
- Il pacchetto `electron-builder` per Windows (`dist\win-unpacked\Arnia.exe` e gli installatori x64, arm64 e universale, non firmati).
- Le e2e di Playwright, tutte, da SSH: prima e dopo le correzioni.
- `e2e/pacchetto.spec.ts` con `ARNIA_PACCHETTO=C:\Tests\arnia\dist\win-unpacked\Arnia.exe`: passata.
- `e2e/pannello-vero.spec.ts` anche come utente SYSTEM, da un'attività pianificata temporanea (sessione 0, non quella grafica, tolta subito dopo), perché lì la cifratura di sistema funziona (vedi sotto). Il giro intero come SYSTEM non serve: alla prima prova con axe il processo della GPU esce (`exit_code=34`) e il principale di Electron termina con codice 1. È la sessione 0 senza scheda grafica, non Arnia; lo si è fermato.

## Risultati

| Giro | Passate | Saltate | Fallite | Durata |
|---|---|---|---|---|
| Primo giro, da SSH (`_prove\e2e-1.log`) | 25 | 1 | 10 | circa 16 minuti, quasi tutti attese scadute |
| Dopo le correzioni, da SSH (`_prove\e2e-2.log`) | 34 | 2 | 0 | 1,9 minuti |
| Pacchetto, da SSH (`_prove\pacchetto-e2e.log`) | 1 | 0 | 0 | |
| `pannello-vero.spec.ts` come SYSTEM (`_prove\sys1.log`) | 2 | 0 | 0 | 8 secondi |
| Mac, stesso branch | 35 | 1 | 0 | 1,5 minuti |

Da SSH le due prove saltate sono `pacchetto.spec.ts` (serve `ARNIA_PACCHETTO`, provata a parte) e la prima prova di `pannello-vero.spec.ts`, che senza cifratura di sistema controlla il rifiuto del webhook e poi si ferma. Come SYSTEM `pannello-vero.spec.ts` passa intera: webhook con la chiave, file nuovo nella cartella osservata, cronologia nel pannello.

## I dieci fallimenti del primo giro

Nessuno era un difetto dell'app. Tre cause, tutte nelle prove o nell'ambiente.

### 1. Il percorso del progetto di prova (4 prove: approvazione umana)

`esegui.spec.ts:124, 131, 140, 147`. L'errore era `ENOENT ... C:\Tests\arnia\examples\C:\Tests\arnia\e2e\progetti\bozza.arnia.json.arnia.json`. L'aiuto `progettoDiProva` decideva se il nome era un esempio o un percorso cercando una `/`: su Windows `join()` usa `\`, quindi il percorso intero finiva attaccato a `examples\` con l'estensione due volte. È solo dell'aiuto delle prove: l'app ricava il nome dei file con `split(/[\\/]/)`, e i percorsi delle finestre di sistema vere non passano di lì. Correzione: `isAbsolute()` e `basename()` (commit "progettoDiProva riconosce i percorsi assoluti").

### 2. Terminare Arnia terminava solo cmd.exe (5 prove)

`esegui.spec.ts:65` e `:76`, `sistema.spec.ts:188`, `template-automazione.spec.ts:41`: il corpo della prova passava, poi la chiusura restava ferma fino al tempo massimo. `recupero.spec.ts:8`: il secondo avvio finiva subito con `WebSocket error: read ECONNRESET`.

La causa: su Windows Playwright avvia Electron attraverso `cmd.exe /d /s /c "electron.exe ..."`, e `app.process()` è quel `cmd.exe`. Quando Arnia non si chiude da sola (per esempio perché la finestra chiede delle modifiche non salvate con una finestra di sistema, che da SSH nessuno vede), `chiudiArnia` dopo 5 secondi faceva `kill('SIGKILL')`: moriva `cmd.exe` e Arnia restava viva, con il motore e la finestra. Playwright aspetta che si chiudano i canali del processo, che Arnia teneva ancora aperti, e non usa più il suo `taskkill /T /F` perché il processo risulta già "ucciso". In `recupero.spec.ts` il primo Arnia ancora acceso teneva il blocco dell'istanza singola, e il secondo avvio terminava subito come deve fare una seconda istanza.

Prova raccolta su Windows: l'elenco dei processi mostra `cmd.exe` come padre del principale vero; dopo il `kill` il principale, il motore (`--title=arnia-motore`), la finestra e la GPU restano tutti vivi per più di 30 secondi. Terminando invece con `taskkill /F` il solo processo principale vero, i figli si chiudono con lui in meno di un secondo e Arnia riparte con le modifiche recuperate: l'app su Windows si comporta bene dopo un arresto improvviso.

Correzione: `terminaArnia` in `e2e/support/arnia.ts`, che su Windows usa `taskkill /pid ... /T /F` (come Playwright), usata da `chiudiArnia` e da `recupero.spec.ts` (commit "terminare Arnia termina l'albero dei processi").

### 3. La cifratura di sistema da SSH (1 prova: pannello vero)

`pannello-vero.spec.ts:48`: l'attivazione del webhook rispondeva `{ ok: false }`, cioè `code: 'no-keychain'`. Nel registro di Electron c'è `os_crypt_win.cc:77 Failed to encrypt: Accesso negato (0x5)`.

Con un accesso SSH a chiave Windows non ha la password dell'utente, quindi DPAPI non può aprire la chiave principale dell'utente e `safeStorage` non sa cifrare. Arnia allora non crea la chiave del webhook, perché non la scrive mai in chiaro su disco: è il comportamento voluto, e non va indebolito.

Prove con uno script Electron minimo (`safeStorage.encryptString` e ritorno), in `_prove\ss\`:

- da SSH, utente `claude`: `isEncryptionAvailable() = false`, "Encryption is not available";
- attività pianificata come `claude` con accesso S4U (senza password): lo stesso errore;
- attività pianificata come SYSTEM: cifra e decifra.

Un'attività come `claude` con accesso interattivo o con password non si può creare senza la password, e `runas` vuole la password allo stesso modo; la sessione grafica è di un'altra persona e non si usa. Quindi da SSH è un limite dell'ambiente, non dell'app.

Correzione nella prova: se `safeStorage` non sa cifrare, la prova controlla che l'attivazione sia rifiutata con `no-keychain` e salta il resto, con il motivo scritto. Dove la cifratura c'è (Mac, Windows con un accesso vero, SYSTEM) la prova è quella di prima e passa intera (commit "pannello vero, senza cifratura di sistema si controlla il rifiuto del webhook").

Una cosa vista nel giro come SYSTEM, da guardare: quando il principale è terminato da solo con codice 1 (dopo l'uscita della GPU), il motore (`--title=arnia-motore`) e il servizio di rete sono rimasti vivi, orfani, finché Playwright non ha chiuso. Terminando il principale con `taskkill /F` da SSH invece si chiudono con lui. Il motore non controlla da sé se il principale c'è ancora: si affida a Electron. Non lo si è riprodotto fuori dalla sessione 0, quindi qui non si è cambiato nulla nell’app.

Lo stesso errore `Failed to encrypt` compare all'avvio di ogni Arnia da SSH (è Chromium che cifra la sua chiave dei cookie) e non ha altri effetti; non c'entrava con il fallimento di `recupero.spec.ts`.

## Le altre cose da guardare su Windows

- **Tempi**: con le correzioni il giro intero dura 1,9 minuti contro 1,5 sul Mac. Nessuna prova ha avuto bisogno di attese più lunghe.
- **fs.watch**: le due prove con una cartella osservata (`template-automazione.spec.ts` e `pannello-vero.spec.ts` come SYSTEM) vedono il file nuovo e, nel template, lo spostano dopo il sì. L'innesco su file rilegge la cartella invece di fidarsi del nome nell'evento, quindi gli eventi senza nome di Windows non sono un problema per queste prove.
- **Percorsi con `\`**: l'unico problema trovato era nell'aiuto delle prove (punto 1).
- **CRLF**: le prove scrivono file con `\n`; nessuna prova legge file scritti con `\r\n` su Windows.

## Che cosa resta da provare su Windows

Le e2e sostituiscono le finestre di sistema (`ARNIA_CONFERME`, `finestreDiSistema`) e girano senza sessione grafica, quindi non coprono:

- le finestre di sistema vere (conferme, apri, salva, scegli cartella, modifiche non salvate), con la tastiera e con un lettore di schermo (NVDA, Assistente vocale);
- l'icona nell'area di notifica, il suo menu da tastiera e le notifiche viste a schermo;
- l'avvio all'accesso vero (la voce `Run` con `--background`) dopo un riavvio del computer;
- l'installatore e il disinstallatore NSIS (`build/installer.nsh`), e il pacchetto arm64;
- la cifratura con un accesso vero dell'utente (chiavi dei webhook, password della posta, chiavi dei servizi AI): provata solo come SYSTEM;
- il fuoco e i suoi annunci quando la finestra è davvero in primo piano (da SSH non lo è mai, quindi per le richieste degli strumenti parte sempre anche la notifica);
- un cambio di fuso orario, la sospensione e il risveglio, lo spegnimento del computer con Arnia accesa;
- file di progetto e di testo con fine riga CRLF.

Sono le voci del copione manuale (`docs/prove-manuali.md`, `docs/tappa-3-Y.md`), da fare in una sessione grafica concordata.
