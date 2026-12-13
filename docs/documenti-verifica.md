# Documenti: la verifica dentro Electron

Prima di costruire i Documenti (docs/superpowers/specs/2026-12-13-documenti-design.md) andava provato che le tre parti
nuove funzionano dentro un `utilityProcess` di Electron 45, in sviluppo e nell'app impacchettata, su Mac e Windows:

- `sqlite-vec` 0.1.9 caricato in `node:sqlite` (`DatabaseSync` con `allowExtension: true`, `getLoadablePath()`);
- onnxruntime (`onnxruntime-node` 1.30.0) tramite transformers.js (`@huggingface/transformers` 4.3.2);
- il modello `Xenova/multilingual-e5-small` quantizzato int8 (`onnx/model_quantized.onnx`, 118 MB), incluso nel pacchetto.

**Esito: regge.** Su Mac arm64 (sviluppo e pacchetto) e su Windows 10 x64 (pacchetto installato) la risposta è la stessa.

## La prova

Il processo dei Documenti (`src/documents/index.ts`, ingresso `out/main/documents.js`; la prova sta in
`src/documents/verifica.ts`, accanto al protocollo dei progetti) riceve `{ type: 'verifica' }`, senza `id`,
apre un archivio in memoria, carica sqlite-vec, crea una tabella `vec0` da 384 dimensioni con distanza del coseno,
calcola con e5 i vettori di `passage: Il contratto di locazione scade a marzo.` e `query: quando finisce l'affitto?`,
inserisce il primo, cerca con il secondo e risponde `{ vec, dims, distance, ms }`.

- In sviluppo: `npm run build`, poi `ARNIA_VERIFICA_DOCUMENTI=1 npm run start`. Il comando passa da `src/main/dev.ts`,
  quindi nell'app installata è spento; stampa la risposta e chiude l'app.
- Nell'app impacchettata: `ARNIA_PACCHETTO=<eseguibile> npx playwright test e2e/pacchetto.spec.ts`. La prova avvia il
  pacchetto e, dal processo principale, il processo dei Documenti dentro l'asar.
- Atteso: `vec: true`, `dims: 384`, distanza sotto 0,25.

| Dove | vec | dims | distanza | ms (prima / seguenti) |
| --- | --- | --- | --- | --- |
| Mac arm64, sviluppo | true | 384 | 0,1373 | 679 / 605 |
| Mac arm64, pacchetto (fuori dalla cartella del progetto) | true | 384 | 0,1373 | 634 / 481–554 |
| Windows 10 x64, installato con l'installatore NSIS | true | 384 | 0,1381 | 1328–1826 (quattro prove) |

`ms` va dall'apertura dell'archivio alla risposta, caricamento del modello compreso: sul Mac sqlite-vec si carica in
2–3 ms, il modello in circa 600 ms, i due vettori in 8–10 ms, la ricerca in 6–7 ms. La piccola differenza di distanza
su Windows viene dai calcoli della CPU (x64 contro arm64), non cambia nulla.

## Come sta nel pacchetto

- `electron.vite.config.ts`: `onnxruntime-node`, `onnxruntime-common` (che transformers.js deve condividere con
  onnxruntime-node, altrimenti i tensori non si riconoscono) e `sqlite-vec` restano fuori dal bundle. `sharp`, che
  transformers.js importa per le immagini, è sostituito da un modulo vuoto (`src/documents/sharp-assente.ts`): niente
  libvips nel pacchetto.
- `electron-builder.yml`, `extraResources`: in `Resources/node_modules` solo i file che servono (i `.js`, la libreria
  della piattaforma del pacchetto, `vec0.dylib`/`vec0.dll`); in `Resources/modelli/multilingual-e5-small` il modello.
  `require` li trova risalendo da `app.asar/out/main`; il processo dei Documenti legge il modello da
  `process.resourcesPath` quando gira dentro l'asar, da `build/modelli` in sviluppo. Il modello si legge solo dal disco
  (`allowRemoteModels: false`): l'app non scarica niente.
- Su Mac si copia solo `libonnxruntime.1.dylib` (l'altra è una copia identica). Su Windows solo `onnxruntime.dll` e il
  collegamento: `DirectML.dll`, `dxcompiler.dll` e `dxil.dll` servono all'accelerazione DirectML, che non usiamo. Provato
  su elitedesk togliendole dall'app installata: la verifica passa uguale.
- Il modello si scarica con `node scripts/modello-e5.mjs` (revisione fissata, sha256 controllati): `build/modelli/LEGGIMI.md`.

## Dimensioni

| Pacchetto | Prima | Dopo | Differenza |
| --- | --- | --- | --- |
| Mac arm64, `.dmg` | 120,6 MB | 218,4 MB | +97,8 MB |
| Mac arm64, `.zip` | 117,1 MB | 214,8 MB | +97,7 MB |
| Mac arm64, `Arnia.app` sul disco | 261 MB | 434 MB | +173 MB |
| Windows x64, installatore | 111,4 MB | 199,6 MB | +88,2 MB |
| Windows x64, installata | 378,4 MB | 544,4 MB | +166,0 MB |

Sul disco si aggiungono il modello (135 MB con il tokenizer), onnxruntime (44 MB su Mac, 29 MB su Windows), sqlite-vec
(0,2–0,3 MB) e il codice del processo dei Documenti (1,1 MB, quasi tutto transformers.js con onnxruntime-web dentro).
"Prima" su Mac è il commit e70aaa7 impacchettato allo stesso modo; su Windows è il pacchetto del 12 dicembre (d1d7cab)
già presente su elitedesk.

## Limiti trovati

- **Mac Intel (x64)**: `onnxruntime-node` 1.30 non porta la libreria per darwin-x64, e sul Mac arm64 npm installa solo
  `sqlite-vec-darwin-arm64`. Risolto dopo (sezione «L'embedder e il Mac Intel» e «Nei pacchetti, alla fine»): motore
  WASM, e vettori in memoria se il pacchetto è costruito su un Mac Apple.
- **Windows arm64**: non esiste `sqlite-vec-windows-arm64`. electron-builder lo segnala («file source doesn't exist») e
  costruisce lo stesso; lì manca sqlite-vec e i vettori si confrontano in memoria (il ripiego, provato solo dalle prove
  automatiche: nessun Windows ARM a disposizione). onnxruntime invece c'è.
- In sviluppo su Windows `npm run start` non parte in `C:\Tests\arnia\_prove\documenti`: `npm ci` lì non esegue lo
  script di installazione di `electron` («Electron uninstall»). Non riguarda i Documenti; il pacchetto è stato provato.

## OCR con il sistema operativo

Le pagine scansionate e le immagini si leggono con l'OCR del sistema, tramite due piccoli aiutanti che restano aperti
e parlano a righe JSON (`src/documents/ocr.ts`). Nessuno dei due usa la rete.

- **Mac**: `build/ocr/mac/arnia-ocr.swift`, Vision (`VNRecognizeTextRequest`, `.accurate`, it-IT ed en-US, correzione
  linguistica) e PDFKit per disegnare le pagine a 300 dpi. `build/ocr/mac/compila.sh` lo compila universale (arm64 +
  x86_64, minimo macOS 12 come Electron 45); il binario non sta in git e lo rifà `npm run prepacchetto:mac` (anche
  `prepacchetto` sul Mac). Nel pacchetto sta in `Resources/ocr/mac/arnia-ocr`.
- **Windows**: `build/ocr/win/arnia-ocr.ps1`, PowerShell 5.1 di sistema con `Windows.Media.Ocr` e `Windows.Data.Pdf`
  (pagine a 300 dpi, mai oltre `OcrEngine.MaxImageDimension`). Lingua: italiano, altrimenti le lingue del profilo,
  altrimenti `no-language`. Nel pacchetto sta in `Resources/ocr/win/arnia-ocr.ps1`.
- In sviluppo `createOcr` riceve la cartella `build/` del progetto: la disposizione è la stessa del pacchetto
  (`ocr/mac/arnia-ocr`, `ocr/win/arnia-ocr.ps1`), come per `modelli/`.

| Dove | scansione.pdf, pagina 1 | foto.png | Tempo |
| --- | --- | --- | --- |
| Mac arm64 (macOS 26), aiutante da solo | `Il contratto di locazione scade a marzo 2027.` | uguale | 0,85 s con l'avvio |
| Windows 10 x64 (elitedesk), aiutante da solo | `Il contratto di locazione scade a marzo 2027.` | uguale | — |
| Windows 10 x64, dal cliente Node 24 (`createOcr`) | uguale | uguale | 1,2 s per le due, avvio di PowerShell compreso |

Su elitedesk (Windows 10 in italiano, PowerShell 5.1.19041) le lingue OCR installate
(`[Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages`) sono solo **it-IT**; `MaxImageDimension` è 10000.
Senza en-US un testo inglese passa dal motore italiano (non provato quanto bene lo legga). Provati anche gli errori: un docx dato come immagine, una pagina che non c'è, un file mancante e un PDF
protetto rispondono `unreadable`; un percorso con lettere accentate torna intatto (UTF-8 in entrambe le direzioni).
L'annullamento dal cliente scarta la risposta tardiva e la richiesta seguente risponde normalmente.

Su Windows il cliente avvia `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe` con il percorso intero
(non dal PATH), con `-NonInteractive`. Sul Mac una pagina molto grande si legge a meno di 300 dpi (lato lungo fino a
10000 pixel, 100 milioni di pixel in tutto) invece di rinunciare.

Non ancora provato: l'aiutante dentro l'app impacchettata (firma ad-hoc del binario dentro Resources sul Mac) e un
Windows senza la lingua italiana per l'OCR.

## L'embedder e il Mac Intel

`src/documents/embedder.ts` (`createEmbedder`) è il solo punto che usa il modello. `onnxruntime-node` 1.30 non ha la
libreria per darwin-x64, e la versione Node di transformers.js lo carica in cima al file: su un Mac Intel l'import
stesso fallisce. Per quel solo caso (`chooseBackend('darwin', 'x64')` = `wasm`) l'embedder mette al suo posto
`onnxruntime-web` (già dipendenza di transformers.js, nessun pacchetto nuovo) tramite il gancio
`globalThis[Symbol.for('onnxruntime')]` che transformers.js legge all'avvio, con un modulo vuoto al posto di
`onnxruntime-node`, i file `.wasm` letti da `node_modules/onnxruntime-web/dist` (mai da una CDN) e `device: 'auto'` con
`executionProviders: ['wasm']`. Se il modello manca o il motore non si carica, `createEmbedder` rifiuta con un errore
`code: 'embedder-unavailable'`, così i Documenti ripiegano sulla ricerca per parole.

Prova su questo Mac arm64 con il motore WASM forzato (`tests/documents-embedder-wasm.test.ts`, piattaforma e
architettura finte): «affitto» è più vicino a «locazione» che a «ricetta», 384 dimensioni, `fetch` mai chiamato.

| Motore (Mac arm64) | Caricamento | 64 brani da circa 100 token |
| --- | --- | --- |
| onnxruntime-node (nativo) | 666 ms | 465 ms |
| WASM (onnxruntime-web) | 893 ms | 1110 ms |

Il WASM è circa 2,4 volte più lento del nativo, ma usabile.

**Rosetta, non fatta** (superata: il pacchetto x64 è stato provato su un Mac Intel vero, «Nei pacchetti, alla fine»). Il Node 24.21.0 di nvm è solo arm64 (`file`: Mach-O arm64), quindi `arch -x86_64` non lo
avvia. L'unico Node x86_64 sul Mac è il v14.20.0, troppo vecchio per transformers.js (niente `fetch`, niente ESM
moderno). Non si è installato altro. Il pacchetto darwin-x64 porta `onnxruntime-web` (cartella `dist`, i `.wasm`) e
il suo `onnxruntime-common` accanto all'asar, come `onnxruntime-node` in `electron-builder.yml`.

## Nei pacchetti, alla fine (Task 13a, 13 dicembre)

La verifica qui sopra si fa ancora così: `ARNIA_VERIFICA_DOCUMENTI=1 npm run start` in sviluppo (il codice ora sta in
`src/documents/verifica.ts`), `ARNIA_PACCHETTO=<eseguibile> npx playwright test e2e/pacchetto.spec.ts` sull'app
impacchettata (lì la terza prova ripete anche il percorso completo di `e2e/documenti.spec.ts`). In più il processo dei Documenti di un pacchetto si può provare senza finestre, con l'eseguibile
dell'app in modo Node (`ELECTRON_RUN_AS_NODE=1`): si avvia `Resources/app.asar/out/main/documents.js` con `fork`, si
fa la verifica, poi si collega l'archivio di prova (`tests/fixtures/documenti/archivio`, 21 documenti) e si fanno le
due domande della prova e2e (`e2e/documenti.spec.ts`). Serve dove una sessione grafica non c'è (ssh).

| Dove | Verifica (vec, distanza) | Archivio di prova | «quando finisce l'affitto?» | Chiavi (scansione) |
| --- | --- | --- | --- | --- |
| Windows 10 x64, installato (NSIS), app con finestra | true, 0,1384 | — | — | — |
| Windows 10 x64, installato, senza finestre | true, 0,1384 | 21 pronti, 0 non letti, 6,2 s, sqlite-vec | contratto-locazione.docx per primo | verbale-consegna-chiavi.pdf per primo |
| Mac Intel x64 (macOS 15.8), pacchetto costruito su Mac Apple, senza finestre | false (in memoria), 0,1373 | 21 pronti, 0 non letti, 8,2 s, memoria | uguale | uguale |
| Mac Intel x64, stesso pacchetto con `sqlite-vec-darwin-x64` aggiunto a mano | true, 0,1373 | 21 pronti, 5,2 s, sqlite-vec | uguale | uguale |
| Mac Intel x64, pacchetto costruito sul Mac Intel, senza finestre | true, 0,1373 | 21 pronti, 0 non letti, 5,2 s, sqlite-vec | uguale | uguale |
| Mac Intel x64, stesso pacchetto, app con finestra (`e2e/pacchetto.spec.ts`, percorso completo) | true, 0,1373 | 21 pronti, 0 non letti | brano del contratto nel Registro | «Mario Rossi» nel Registro |
| Windows 10 x64, installato, app con finestra (`e2e/pacchetto.spec.ts`, percorso completo) | true, 0,1384 | 21 pronti, 0 non letti | brano del contratto nel Registro | «Mario Rossi» nel Registro |

Sul Mac Intel l'embedder è quello WASM (`chooseBackend('darwin', 'x64')`): stessa distanza del nativo arm64. La
verifica completa (modello compreso) ci mette circa 1,3 s. L'aiutante OCR universale dentro `Resources/ocr/mac` risponde
anche nell'app firmata ad-hoc (`codesign -v --deep --strict` passa).

Trovato e corretto qui: nel bundle ogni PDF risultava `damaged`, perché pdf.js in Node importa `./pdf.worker.mjs`
accanto a sé, e in `out/main/chunks` non c'è. `src/documents/extract.ts` ora importa il gestore del worker e lo mette in
`globalThis.pdfjsWorker`. pdf.js avvisa ancora che `@napi-rs/canvas` manca (serve solo a disegnare le pagine, non al
testo): l'avviso è innocuo.

Il pacchetto Mac x64 porta `onnxruntime-web` (solo `ort.node.min.js`, `ort-wasm-simd-threaded.mjs` e `.wasm`, 14 MB) con
il suo `onnxruntime-common` (1.31-dev, diverso da quello di onnxruntime-node). `scripts/dopo-pacchetto.mjs` (afterPack)
lo toglie dal pacchetto arm64 e poi controlla, con `scripts/controllo-pacchetto.mjs`, che per la piattaforma ci siano
il modello, la libreria di onnxruntime-node (o onnxruntime-web sul Mac Intel), sqlite-vec nativo (Mac arm64,
Windows x64) e l'aiutante OCR: se manca qualcosa il pacchetto si ferma. `sqlite-vec-darwin-x64` entra nel pacchetto solo se npm l'ha installato, cioè costruendo
su un Mac Intel.

Non provato: il pacchetto Mac arm64 dopo questi cambi (l'unico Mac arm64 è quello di sviluppo, dove le prove con l'app
non si fanno più) e Windows arm64 (nessun computer).
