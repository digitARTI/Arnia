# Documenti del progetto — piano di lavoro

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ogni progetto ha una sezione Documenti (cartelle collegate e file caricati) che Arnia legge una volta (PDF,
Word, testo, scansioni con OCR) e in cui Conoscenza cerca per parole e per significato, tutto sul computer.

**Architecture:** Un nuovo processo a parte, `src/documents/` (avviato con `utilityProcess.fork` come il motore, uno per
computer), possiede gli archivi SQLite dei progetti (`<userData>/documenti/<projectId>/archivio.sqlite`, con FTS5 e
`sqlite-vec`), l'estrazione del testo (pdfjs-dist, mammoth), l'OCR (aiutanti nativi: Swift con Vision e PDFKit sul Mac,
PowerShell con `Windows.Media.Ocr` e `Windows.Data.Pdf` su Windows) e l'embedder (transformers.js con
`multilingual-e5-small` quantizzato, incluso nel pacchetto). Il processo principale lo comanda con
`src/main/documents-host.ts`, gira le domande di Conoscenza, gli strumenti file e l'automazione su cartella, e serve
l'interfaccia con nuovi canali IPC. Le funzioni pure (brani, domanda in italiano, fusione, stato) stanno in
`src/shared/documents.ts`.

**Tech Stack:** Electron 45, Node 24, TypeScript, zod, `node:sqlite` + `sqlite-vec`, `@huggingface/transformers`
(onnxruntime-node), `pdfjs-dist`, `mammoth`, Swift (macOS), PowerShell 5.1 (Windows), React 19, Vitest + Testing
Library + axe, Playwright `_electron`.

**Spec:** `docs/superpowers/specs/2026-12-13-documenti-design.md`

## Global Constraints

- Node v24: `export PATH=~/.nvm/versions/node/v24.21.0/bin:$PATH`.
- Lavoro in un worktree (regola delle sessioni parallele di Arnia); in un worktree nuovo `node_modules` si copia
  (`cp -Rc ../../../node_modules .`), non si collega.
- Nessuna CI remota: ogni prova gira in locale. Le prove complete (vitest completo, e2e, pacchetto Windows) girano su
  elitedesk come nei piani precedenti (bundle git + scp in `C:\Tests\arnia\_prove`, mai push). Sul Mac: typecheck,
  eslint e vitest di singoli file, più le prove che chiedono il Mac (OCR con Vision, pacchetto Mac).
- Dipendenze nuove ammesse, e solo queste: `@huggingface/transformers`, `pdfjs-dist`, `mammoth`, `sqlite-vec`. La
  persona le conferma prima del Task 1. Ogni altra dipendenza va chiesta.
- Il modello: `multilingual-e5-small`, versione int8 (ONNX quantizzato), sotto i 150 MB, dentro il pacchetto, mai
  scaricato dall'app. `allowRemoteModels = false`. Scaricarlo per il pacchetto è un passo di costruzione: chiedere alla
  persona prima di scaricare.
- Prefissi e5: `passage: ` per i brani, `query: ` per le domande. Sempre.
- Nulla esce dal computer: nessuna richiesta di rete nel processo dei documenti. `dataMayLeaveDevice` di Conoscenza
  resta `false`.
- Nel processo dell'interfaccia e nel principale non si estrae, non si fa OCR e non si calcolano vettori.
- In `src/documents/` solo `store.ts` importa `node:sqlite` (come per il motore).
- Il testo estratto è un dato non fidato: verso un modello passa per `wrapUntrusted`.
- Ogni testo dell'interfaccia in italiano e in inglese in `src/renderer/src/i18n.ts`.
- Mac (arm64, x64) e Windows (x64, arm64). `sqlite-vec` non ha una build Windows arm64: lì si usa il ripiego senza
  estensione, ed è un comportamento previsto, non un errore.
- Le prove sulla finestra vera non toccano mai `~/Documents/Arnia`.

## Review Focus

1. **Una cartella collegata enorme o profondissima** (decine di migliaia di file, link simbolici, cartelle di
   sistema): la lettura non blocca nulla, rispetta i limiti, non segue i collegamenti, e lo stato dice quanti sono
   stati saltati. → prova in Task 8 (`si ferma ai limiti e non segue i collegamenti`).
2. **Un file che cambia mentre lo si legge, o sparisce** (un PDF scritto a metà da uno scanner): non entra a metà
   nell'archivio e non rompe la lettura degli altri. → prova in Task 8 (`un file che cambia durante la lettura si
   rilegge dopo`).
3. **Arnia chiusa o il processo dei documenti che si ferma a metà di un OCR lungo**: alla ripartenza l'archivio è
   coerente (nessun documento «pronto» senza vettori) e la lettura riprende da dove era. → prova in Task 7
   (`un documento a metà non risulta pronto`) e Task 9 (`dopo un arresto riparte e riprende la coda`).
4. **Domande con parole che FTS5 interpreta come comandi** (virgolette, `AND`, `NEAR`, `*`, trattini, apostrofi
   come «dell'INPS»): nessun errore, si cercano come parole. → prova in Task 3 (`la domanda non può comandare FTS5`).
5. **Un PDF protetto da password, rovinato, o di 2000 pagine scansionate**: finisce tra i non letti con il motivo,
   oppure si legge fino al limite di pagine con OCR e lo stato lo dice. → prove in Task 4 e Task 8.

---

### Task 1: Verifica dentro Electron (si ferma qui se non regge)

Prima di tutto il resto: `sqlite-vec`, onnxruntime e il modello devono funzionare dentro un `utilityProcess` di
Electron 45, impacchettato, sul Mac e su Windows.

**Files:**
- Modify: `package.json` (le quattro dipendenze), `electron.vite.config.ts` (ingresso `documents`), `electron-builder.yml`
- Create: `src/documents/index.ts` (per ora solo la verifica), `scripts/modello-e5.mjs`, `build/modelli/LEGGIMI.md`
- Create: `docs/documenti-verifica.md` (resoconto)

**Interfaces:**
- Produces: l'ingresso `out/main/documents.js`; i file nativi fuori dall'asar; `build/modelli/multilingual-e5-small/`
  con `config.json`, `tokenizer.json`, `onnx/model_quantized.onnx`; `scripts/modello-e5.mjs` che scarica una revisione
  fissata e controlla gli sha256 scritti nel file.

- [ ] **Step 1:** Chiedere alla persona conferma delle quattro dipendenze e del download del modello (nome, fonte
  Hugging Face `Xenova/multilingual-e5-small`, dimensione). Senza un sì esplicito, fermarsi.
- [ ] **Step 2:** `npm install @huggingface/transformers pdfjs-dist mammoth sqlite-vec`; aggiornare la nota in
  `electron.vite.config.ts`: onnxruntime-node e sqlite-vec restano **esterni** al bundle (hanno file `.node` /
  `.dylib` / `.dll`), quindi `external` li elenca e `electron-builder.yml` li porta con `extraResources` (o
  `files` + `asarUnpack`), insieme a `build/modelli/**`.
- [ ] **Step 3:** In `src/documents/index.ts`, alla ricezione di `{ type: 'verifica' }`: aprire un `DatabaseSync` in
  memoria con `allowExtension: true`, caricare `sqlite-vec` (`getLoadablePath()`), creare una `vec0` da 384
  dimensioni, calcolare con transformers.js i vettori di `passage: Il contratto di locazione scade a marzo.` e
  `query: quando finisce l'affitto?`, inserirli e cercare; rispondere con `{ vec: boolean, dims: number,
  distance: number, ms: number }`.
- [ ] **Step 4:** Collegare un comando di sviluppo (solo con `dev.ts`, mai nell'app installata) che avvia il processo
  e stampa la risposta. Verificare con `npm run build && npm run start` sul Mac.
  Atteso: `vec: true`, `dims: 384`, distanza < 0.25.
- [ ] **Step 5:** `npm run pacchetto:mac`; avviare l'app impacchettata (arm64) e ripetere. Atteso: uguale.
- [ ] **Step 6:** `npm run pacchetto:win`, installare su elitedesk, ripetere. Atteso: uguale su x64.
- [ ] **Step 7:** Scrivere `docs/documenti-verifica.md`: esiti, tempi, dimensione del pacchetto prima e dopo.
  **Se uno dei passi 4–6 fallisce, fermarsi e tornare dalla persona** (lo dice il progetto, «Rischi noti»).
- [ ] **Step 8:** Commit `Documenti: verifica di sqlite-vec, onnxruntime ed e5 dentro Electron`.

### Task 2: Il formato del progetto, versione 2

**Files:**
- Modify: `src/shared/project.ts`, `docs/formato-progetto.md`, `examples/*.arnia.json` (solo `version`)
- Test: `tests/project.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const FORMAT_VERSION = 2
  export const documentsSchema = z.object({
    folders: z.array(z.object({ path: z.string().min(1), recursive: z.boolean() }).strict()),
  }).strict()
  // projectSchema: documents: documentsSchema.optional()
  export type ProjectDocuments = z.infer<typeof documentsSchema>
  ```
  I file caricati non stanno nel progetto: si trovano per `project.id`.

- [ ] **Step 1: Prove che falliscono** in `tests/project.test.ts`:
  - `un progetto della versione 1 si apre come versione 2 senza cambiare altro` — `loadProject({...v1})` →
    `ok`, `version === 2`, `documents === undefined`, tutto il resto identico.
  - `accetta le cartelle dei documenti` — `documents: { folders: [{ path: '/a', recursive: true }] }` → `ok`.
  - `rifiuta un campo sconosciuto nei documenti` — `documents: { folders: [], uploads: [] }` → `invalid`.
  - `un file della versione 3 chiede di aggiornare` → `newer-version`.
  - `serializeProject` di un progetto senza documenti non scrive la chiave `documents`.
- [ ] **Step 2:** Eseguire: `npx vitest run tests/project.test.ts` → FAIL.
- [ ] **Step 3:** Aggiungere `migrations[1] = (raw) => ({ ...raw, version: 2 })`, lo schema e la riga nella tabella di
  `docs/formato-progetto.md` (`documents`: facoltativo; le cartelle collegate ai Documenti).
- [ ] **Step 4:** Eseguire `tests/project.test.ts`, `tests/project-files.test.ts`, `tests/projects-store.test.ts` → PASS.
- [ ] **Step 5:** Commit `Documenti: il progetto ricorda le cartelle dei suoi documenti (formato 2)`.

### Task 3: Le regole pure — brani, domanda in italiano, fusione

**Files:**
- Create: `src/shared/documents.ts`, `src/shared/stopwords-it.ts`
- Test: `tests/documents-rules.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface PageText { page: number | null; text: string; ocr: boolean }
  export interface ParentChunk { key: number; page: number | null; heading: string; text: string; ocr: boolean }
  export interface ChildChunk { parent: number; text: string }      // text include già l'intestazione
  export function chunkDocument(name: string, pages: PageText[], opts?: { childChars?: number; overlap?: number; parentChars?: number }):
    { parents: ParentChunk[]; children: ChildChunk[] }
  export function ftsQueries(question: string): { phrase: string | null; any: string | null }
  export function fuse(keyword: number[], semantic: number[], opts: { k?: number; keywordWeight: number }): number[]
  export function keywordWeight(question: string, phraseHit: boolean): number
  export const E5 = { passage: (t: string) => `passage: ${t}`, query: (t: string) => `query: ${t}` }
  ```
  Valori: `childChars` 1200, `overlap` 150, `parentChars` 4000 (una sezione o una pagina, tagliata lì se più lunga),
  `k` 60. Pesi come GPT4All: 0.9 se la frase esatta trova qualcosa; altrimenti da 0.75 (domanda di 1–2 parole) a 0.25
  (8 parole o più), lineare. Intestazione di un brano figlio: `«<nome>» — <titolo sezione>\n`.

- [ ] **Step 1: Prove che falliscono**:
  - `i brani figli non superano 1200 caratteri più l'intestazione e si sovrappongono di circa 150`.
  - `un paragrafo non si spezza se ci sta`; `una pagina resta un genitore con il suo numero`.
  - `il testo da OCR resta segnato nel genitore`.
  - `ftsQueries toglie le parole vuote italiane` — `"qual è la scadenza del contratto?"` → `any` contiene
    `"scadenza"` e `"contratto"`, non `"la"`, `"del"`, `"qual"`.
  - `la domanda non può comandare FTS5` — per `'"a" AND b* NEAR(c) -d dell\'INPS'` ogni termine è racchiuso tra
    virgolette doppie (con `""` per quelle interne) e il risultato, eseguito su una tabella FTS5 vera in memoria, non
    lancia errori.
  - `una domanda di sole parole vuote non cerca per parole` → `{ phrase: null, any: null }`.
  - `fuse mette prima un brano trovato da tutte e due` e `rispetta il peso delle parole`.
  - `keywordWeight` → 0.9 con frase trovata; 0.75 con 2 parole; 0.25 con 9 parole.
- [ ] **Step 2:** `npx vitest run tests/documents-rules.test.ts` → FAIL.
- [ ] **Step 3:** Implementare. `chunkDocument` parte da `passagesOf` (`src/shared/knowledge.ts`) per i figli; i titoli
  di sezione si riconoscono da righe brevi senza punto finale seguite da una riga vuota, o dai titoli Markdown. Le
  parole vuote italiane: un elenco fisso di circa 200 parole in `stopwords-it.ts`.
- [ ] **Step 4:** Eseguire la prova → PASS.
- [ ] **Step 5:** Commit `Documenti: brani su due livelli, domanda in italiano e fusione dei risultati`.

### Task 4: Estrarre il testo — testo, PDF, Word

**Files:**
- Create: `src/shared/text-decode.ts` (spostati qui `decodeText` e `pageText` da `src/main/tools.ts`, che li
  riesporta), `src/documents/extract.ts`
- Create: `tests/fixtures/documenti/crea.sh` e i file che produce (committati): `contratto.docx`, `contratto.pdf`
  (con testo), `scansione.pdf` (solo immagine), `protetto.pdf`, `rovinato.pdf`, `foto.png`
- Test: `tests/documents-extract.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type Skip = 'too-large' | 'unsupported' | 'protected' | 'damaged' | 'empty'
  export type Extracted = { ok: true; pages: PageText[]; ocrPages: number[] } | { ok: false; reason: Skip }
  export function kindOf(name: string): 'text' | 'html' | 'pdf' | 'docx' | 'image' | null
  export async function extract(path: string, opts: { maxBytes: Record<'text' | 'pdf' | 'docx' | 'image', number> }): Promise<Extracted>
  ```
  `ocrPages`: le pagine del PDF con meno di 20 caratteri di testo (o tutte, per un'immagine). Il testo di quelle pagine
  lo mette il Task 5. Limiti predefiniti: testo 1 MB, PDF 200 MB, Word 50 MB, immagine 30 MB.

- [ ] **Step 1:** Scrivere `crea.sh` (Mac: `textutil -convert docx`, `cupsfilter` per il PDF con testo, `sips` per
  il PDF da immagine, `qpdf`/`cupsfilter` con password se disponibile, altrimenti un PDF protetto preparato a mano;
  `rovinato.pdf` = i primi 300 byte di `contratto.pdf`). Eseguirlo e committare i file.
- [ ] **Step 2: Prove che falliscono**:
  - `estrae il testo di un docx`, con i paragrafi separati da una riga vuota.
  - `estrae il testo di un PDF pagina per pagina`, con i numeri di pagina.
  - `un PDF scansionato chiede l'OCR di tutte le pagine` → `ocrPages` = `[1]`, testo vuoto.
  - `un PDF protetto è protected`, `un PDF rovinato è damaged`, `un .doc è unsupported`, `oltre il limite è too-large`.
  - `il testo semplice e l'HTML si leggono come oggi` (stesse uscite di `decodeText` / `pageText`).
- [ ] **Step 3:** `npx vitest run tests/documents-extract.test.ts` → FAIL.
- [ ] **Step 4:** Implementare con `pdfjs-dist` (build legacy per Node, senza worker, `isEvalSupported: false`,
  niente caratteri scaricati) e `mammoth.extractRawText`.
- [ ] **Step 5:** Eseguire la prova e `tests/knowledge.test.ts` (per lo spostamento di `decodeText`) → PASS.
- [ ] **Step 6:** Commit `Documenti: testo da PDF e Word, e quali pagine chiedono l'OCR`.

### Task 5: OCR con il sistema operativo

**Files:**
- Create: `build/ocr/mac/arnia-ocr.swift`, `build/ocr/mac/compila.sh` (universale arm64+x64 con `swiftc` e `lipo`),
  `build/ocr/win/arnia-ocr.ps1`, `src/documents/ocr.ts`
- Modify: `electron-builder.yml` (porta `build/ocr/mac/arnia-ocr` e `build/ocr/win/arnia-ocr.ps1` in `ocr/`)
- Test: `tests/documents-ocr.test.ts` (cliente con un finto processo), `tests/documents-ocr-mac.test.ts` (solo darwin)

**Interfaces:**
- Protocollo degli aiutanti, righe JSON su stdin/stdout, un processo che resta aperto:
  - richiesta `{ "id": 1, "file": "/percorso", "pages": [3, 4], "langs": ["it-IT", "en-US"] }` (`pages` assente per
    un'immagine);
  - risposta `{ "id": 1, "pages": [{ "page": 3, "text": "…" }] }` oppure `{ "id": 1, "error": "no-language" |
    "unreadable" | "failed", "detail": "…" }`.
- Produces:
  ```ts
  export interface Ocr { read(file: string, pages: number[] | null, signal?: AbortSignal): Promise<{ page: number | null; text: string }[]>; close(): void }
  export class OcrError extends Error { code: 'no-language' | 'unreadable' | 'failed' | 'unavailable' }
  export function createOcr(opts: { platform: NodeJS.Platform; resources: string; spawn?: typeof import('node:child_process').spawn }): Ocr
  ```
  Mac: Vision `VNRecognizeTextRequest`, `.accurate`, lingue `it-IT`, `en-US`; le pagine PDF disegnate con PDFKit a
  300 dpi. Windows: `powershell.exe -NoProfile -ExecutionPolicy Bypass -File arnia-ocr.ps1`, `Windows.Data.Pdf` per le
  pagine, `OcrEngine.TryCreateFromLanguage('it')` e, se manca, `TryCreateFromUserProfileLanguages()`; se non c'è
  nessuna lingua, `no-language`. Un'immagine o una pagina alla volta; se l'aiutante muore si riavvia una volta, poi
  `unavailable`.

- [ ] **Step 1: Prove che falliscono** (finto processo): `manda una richiesta e legge la risposta`, `due richieste
  in fila non si mescolano`, `un errore dell'aiutante diventa OcrError con il suo codice`, `se l'aiutante muore si
  riavvia una volta`, `l'annullamento ferma l'attesa`.
- [ ] **Step 2:** Eseguire → FAIL. Implementare `ocr.ts`. Eseguire → PASS.
- [ ] **Step 3:** Scrivere e compilare l'aiutante Mac. Prova darwin: `legge scansione.pdf` → il testo contiene
  `contratto` e `marzo`; `legge foto.png`. Eseguire sul Mac → PASS.
- [ ] **Step 4:** Scrivere l'aiutante Windows. Su elitedesk: `echo '{"id":1,"file":"C:\\Tests\\arnia\\_prove\\tests\\fixtures\\documenti\\scansione.pdf","pages":[1],"langs":["it-IT"]}' | powershell -File arnia-ocr.ps1`
  → risposta con `contratto`. Annotare l'esito e le lingue installate in `docs/documenti-verifica.md`.
- [ ] **Step 5:** Commit `Documenti: OCR con Vision sul Mac e con Windows.Media.Ocr su Windows`.

### Task 6: L'embedder incluso

**Files:**
- Create: `src/documents/embedder.ts`
- Test: `tests/documents-embedder.test.ts` (con un finto `pipeline`), `tests/documents-embedder-real.test.ts`
  (con il modello vero, saltata se `build/modelli/multilingual-e5-small` manca)

**Interfaces:**
- Produces:
  ```ts
  export interface Embedder { model: { id: string; dims: number }; passages(texts: string[], signal?: AbortSignal): Promise<Float32Array[]>; query(text: string): Promise<Float32Array> }
  export function createEmbedder(opts: { modelDir: string; threads?: number }): Promise<Embedder>
  ```
  `model.id` = `multilingual-e5-small@<revisione>-q8`; vettori normalizzati (pooling `mean`, `normalize: true`);
  lotti di 16 brani; `threads` predefinito: metà dei core, almeno 1.

- [ ] **Step 1: Prove che falliscono** (finto): `aggiunge passage: ai brani`, `aggiunge query: alla domanda`,
  `divide in lotti da 16`, `l'annullamento ferma tra un lotto e l'altro`.
- [ ] **Step 2:** Prova vera: `con il modello vero «affitto» è più vicino a «locazione» che a «ricetta»`; `dims` 384.
- [ ] **Step 3:** Eseguire → FAIL. Implementare (`env.allowRemoteModels = false`, `env.localModelPath = modelDir`).
  Eseguire → PASS.
- [ ] **Step 4:** Commit `Documenti: l'embedder multilingue dentro Arnia`.

### Task 7: L'archivio di un progetto

**Files:**
- Create: `src/documents/store.ts` (unico file di `src/documents/` con `node:sqlite`)
- Modify: `tests/architecture.test.ts` (la regola su `node:sqlite` vale anche per `src/documents`)
- Test: `tests/documents-store.test.ts`

**Interfaces:**
- Schema (`PRAGMA user_version = 1`):
  - `meta(key, value)`: `model`, `dims`, `vec` (`'sqlite-vec' | 'memoria'`);
  - `sources(id INTEGER PK, kind 'folder'|'uploads', path, recursive)`;
  - `documents(id PK, source, rel, size, mtime, sha256, state 'ready'|'pending'|'skipped', reason, ocr_pages TEXT, read_at)`;
  - `parents(id PK, document, page, heading, text, ocr)`;
  - `chunks(id PK, parent, text)`;
  - `chunks_fts` FTS5 `content='chunks'`, `tokenize="unicode61 remove_diacritics 2"`;
  - `chunks_vec` `vec0(embedding float[<dims>] distance_metric=cosine)` se l'estensione c'è; altrimenti
    `chunk_vectors(chunk PK, embedding BLOB)`.
- Produces:
  ```ts
  export interface DocRow { id: number; source: number; rel: string; size: number; mtime: number; sha256: string; state: 'ready' | 'pending' | 'skipped'; reason: Skip | 'ocr-language' | 'ocr-limit' | null; ocrPages: number[] }
  export class DocumentStore {
    static open(file: string, opts: { model: { id: string; dims: number }; loadVec: (db: DatabaseSync) => boolean }): DocumentStore
    readonly vec: boolean
    readonly needsVectors: boolean          // modello o dimensioni diversi da quelli salvati
    sources(): { id: number; kind: 'folder' | 'uploads'; path: string; recursive: boolean }[]
    setSources(list: { kind: 'folder' | 'uploads'; path: string; recursive: boolean }[]): void   // toglie i documenti delle fonti tolte
    documents(source?: number): DocRow[]
    markPending(source: number, rel: string, sig: { size: number; mtime: number; sha256: string }): number
    saveDocument(id: number, parents: ParentChunk[], children: ChildChunk[], vectors: Float32Array[], ocrPages: number[]): void  // una transazione; solo qui state='ready'
    skip(id: number, reason: DocRow['reason']): void
    remove(id: number): void
    keyword(query: string, limit: number): { chunk: number; rank: number }[]
    nearest(vector: Float32Array, limit: number): { chunk: number; distance: number }[]
    vectorsOf(chunks: number[]): Map<number, Float32Array>
    chunksForRevectoring(limit: number): { id: number; text: string }[]
    saveVectors(rows: { id: number; vector: Float32Array }[]): void
    parentsOf(chunks: number[]): { chunk: number; parent: ParentChunk & { document: string } }[]
    close(): void
  }
  ```

- [ ] **Step 1: Prove che falliscono** (in una cartella temporanea, con `sqlite-vec` vero e anche con `loadVec: () => false`):
  - `salva un documento e lo ritrova per parole e per vicinanza` (entrambe le modalità).
  - `«perche» trova «perché»` (tokenizzatore senza accenti).
  - `un documento a metà non risulta pronto`: `markPending` poi chiusura senza `saveDocument` → riaperto, `state`
    `pending`, nessun brano.
  - `cambiare modello chiede di rifare i vettori e non mescola`: riaprire con `dims` diverso → `needsVectors`,
    `nearest` vuoto finché `saveVectors` non ha rifatto tutto; la `vec0` è ricreata con le nuove dimensioni.
  - `togliere una fonte toglie i suoi documenti, brani e vettori`.
- [ ] **Step 2:** `npx vitest run tests/documents-store.test.ts` → FAIL. Implementare. → PASS.
- [ ] **Step 3:** Eseguire `tests/architecture.test.ts` → PASS.
- [ ] **Step 4:** Commit `Documenti: l'archivio di un progetto, con parole, vettori e ripiego`.

### Task 8: La lettura delle fonti (indicizzatore)

**Files:**
- Create: `src/documents/indexer.ts`, `src/documents/watch.ts`
- Test: `tests/documents-indexer.test.ts` (estrattore, OCR, embedder e orologio finti; archivio vero)

**Interfaces:**
- Consumes: `extract`, `Ocr`, `Embedder`, `DocumentStore`, `chunkDocument`.
- Produces:
  ```ts
  export interface IndexStatus { ready: number; reading: number; skipped: number; total: number; paused: boolean; needsVectors: boolean; current: string | null; truncated: boolean }
  export interface Indexer {
    status(): IndexStatus
    skipped(): { name: string; reason: string }[]
    sync(): Promise<void>                    // confronta le fonti con l'archivio e mette in coda ciò che è cambiato
    rebuild(): Promise<void>                  // «Rileggi tutto»
    pause(): void; resume(): void
    yieldTo<T>(job: () => Promise<T>): Promise<T>   // una domanda passa davanti: la lettura si ferma tra due pagine
    close(): Promise<void>
  }
  export function createIndexer(deps: { store: DocumentStore; extract: typeof extract; ocr: Ocr; embedder: Embedder; roots: (source) => string; clock: { now(): number; setTimeout: typeof setTimeout }; onStatus(s: IndexStatus): void; limits?: Partial<IndexLimits> }): Indexer
  export interface IndexLimits { docs: number; depth: number; ocrPagesPerDoc: number }   // 20000, 12, 300
  ```
  Si guarda prima dimensione e data; se sono cambiate si calcola lo sha256 e si rilegge solo se è diverso. Un file
  deve restare uguale (dimensione e data) per 2 s prima di essere letto, come nell'automazione su cartella. Si
  saltano nascosti, `node_modules`, collegamenti simbolici. `watch.ts`: `fs.watch` ricorsivo con attesa di 500 ms,
  poi `sync()`; un `sync()` a ogni apertura del progetto e al risveglio. `onStatus` al massimo una volta al secondo.

- [ ] **Step 1: Prove che falliscono**:
  - `legge una cartella e segna pronti i documenti`; `rileggere senza cambiamenti non rilegge nulla`.
  - `un file cambiato solo di data non si rilegge` (stessa impronta).
  - `un file che cambia durante la lettura si rilegge dopo` (la firma letta all'inizio non torna alla fine → resta
    in coda).
  - `un PDF con pagine scansionate chiama l'OCR solo su quelle pagine`; `oltre 300 pagine con OCR si ferma e segna
    ocr-limit`; `senza lingua OCR segna ocr-language e prosegue`.
  - `si ferma ai limiti e non segue i collegamenti` (`truncated: true`, nessun file dietro un link).
  - `pausa e ripresa`: dopo `pause()` nessuna nuova pagina; `resume()` riparte da dove era.
  - `una domanda passa davanti alla lettura` (`yieldTo` risolve prima che finisca la pagina successiva).
  - `con needsVectors rifà solo i vettori`.
- [ ] **Step 2:** `npx vitest run tests/documents-indexer.test.ts` → FAIL. Implementare. → PASS.
- [ ] **Step 3:** Commit `Documenti: lettura delle fonti, una volta sola, con pausa e precedenza alle domande`.

### Task 9: La ricerca ibrida e il processo dei documenti

**Files:**
- Create: `src/documents/search.ts`, `src/shared/documents-protocol.ts`, `src/main/documents-host.ts`
- Modify: `src/documents/index.ts` (il processo vero, al posto della verifica), `src/main/index.ts` (avvio e chiusura)
- Test: `tests/documents-search.test.ts`, `tests/documents-host.test.ts` (finto figlio, come `engine-host.test.ts`)

**Interfaces:**
- Produces:
  ```ts
  // search.ts
  export function searchProject(deps: { store: DocumentStore; embedder: Embedder; status(): IndexStatus }, req: { query: string; mode: 'search' | 'all'; maxChars: number }): Promise<KnowledgeResult>
  // KnowledgeResult (src/shared/knowledge.ts) guadagna due campi facoltativi: reading?: number (documenti ancora in
  // lettura) e vectors?: 'sqlite-vec' | 'memoria' (il ripiego). Il Registro li racconta (Task 11).
  // documents-protocol.ts — messaggi zod, ognuno con `id` e risposta `reply`
  //   principale → documenti: hello { userData, resources, lang } · project.open { projectId, sources } · project.close { projectId }
  //     search { projectId, query, mode, maxChars } · status { projectId } · skipped { projectId }
  //     pause/resume/rebuild { projectId } · extract { path, maxOcrPages } · shutdown
  //   documenti → principale: status.changed { projectId, status: IndexStatus } · log { level, text }
  // documents-host.ts
  export class DocumentsHost {
    constructor(deps: { spawn(): EngineChild; hello(): DocumentsHello; onStatus(projectId: string, s: IndexStatus): void })
    open(projectId: string, sources: DocumentSource[]): Promise<void>
    search(projectId: string, req: { query: string; mode: 'search' | 'all'; maxChars: number }, signal?: AbortSignal): Promise<KnowledgeResult>
    status(projectId: string): Promise<IndexStatus>
    skipped(projectId: string): Promise<{ name: string; reason: string }[]>
    extract(path: string, maxOcrPages: number, signal?: AbortSignal): Promise<string | null>
    pause(projectId: string): Promise<void>; resume(projectId: string): Promise<void>; rebuild(projectId: string): Promise<void>
    stop(): Promise<void>
  }
  export type DocumentSource = { kind: 'folder'; path: string; recursive: boolean } | { kind: 'uploads' }
  ```
  La ricerca: `ftsQueries` → `keyword` (prima la frase, poi `any`), `nearest` con `E5.query`, 50 candidati per
  parte; i brani trovati solo per parole ricevono la distanza da `vectorsOf`; `fuse` con `keywordWeight`; poi i
  genitori (`parentsOf`) senza doppioni finché stanno in `maxChars`. Con `mode: 'all'` come oggi (`select`). Il testo
  di ogni genitore comincia con `[<documento>, pagina <n>]`. Gli archivi aperti si chiudono dopo 10 minuti senza uso.
  Il host riavvia il processo con attesa crescente (come `EngineHost`) e riapre i progetti aperti.

- [ ] **Step 1: Prove che falliscono** (`search`): `trova per significato un brano con parole diverse` (embedder
  finto con vettori scelti); `trova per parole un codice esatto che il significato non trova`; `restituisce il
  genitore, non il brano piccolo`; `non supera maxChars`; `con l'archivio in lettura dice quanti ne mancano`;
  `una domanda di sole parole vuote usa solo il significato`.
- [ ] **Step 2:** Prove (`host`): `apre un progetto e cerca`, `dopo un arresto riparte e riprende la coda` (i progetti
  aperti si riaprono), `un messaggio non valido del figlio si ignora e si annota`, `stop chiude in tempo`.
- [ ] **Step 3:** Eseguire → FAIL. Implementare. → PASS.
- [ ] **Step 4:** Commit `Documenti: ricerca per parole e per significato nel processo dei documenti`.

### Task 10: Il principale — sezione Documenti, consenso, cestino

**Files:**
- Create: `src/main/handlers/documents.ts`, `src/main/documents-files.ts` (percorsi, caricati, archivi orfani)
- Modify: `src/main/project-store.ts` (duplicare copia i caricati), `src/shared/graph.ts` (nuovi problemi),
  `src/main/services.ts`, `src/preload/index.ts`
- Test: `tests/documents-handlers.test.ts`, `tests/projects-store.test.ts`, `tests/graph.test.ts` (o il file che oggi
  prova `validate`), `tests/preload-documents.test.ts`

**Interfaces:**
- Canali IPC (in `preload` come `arnia.documents.*`): `documents:status(projectFile)`, `documents:skipped(projectFile)`,
  `documents:addFolder(projectFile)` (finestra di sistema, autorizza con `grants.addFolder`, scrive la cartella nel
  progetto), `documents:removeFolder(projectFile, path)`, `documents:upload(projectFile)` (finestra di sistema per
  file, più file insieme; copia in `caricati/`), `documents:removeUpload(projectFile, name)`, `documents:pause|resume|rebuild(projectFile)`;
  evento `documents:status` verso l'interfaccia.
- `documents-files.ts`:
  ```ts
  export function projectDir(userData: string, projectId: string): string        // <userData>/documenti/<projectId>
  export async function copyUploads(userData: string, fromId: string, toId: string): Promise<void>
  export async function sweepOrphans(userData: string, liveIds: Set<string>, now: number): Promise<string[]>
  ```
  **Scelta del piano**: il cestino è quello del sistema e Arnia non sa quando si svuota. Quindi un archivio il cui
  progetto non c'è più nella cartella dei progetti si tiene 30 giorni da quando Arnia se ne accorge (data scritta in
  `<projectDir>/orfano`), poi si cancella; se il progetto torna (ripristinato dal cestino) la data si toglie.
- Nuovi problemi in `validate`: `documents-outside-limits` (una cartella collegata fuori da `permissions.folders`
  non vuoto, con il percorso), `documents-not-authorized` (cartella non autorizzata su questo computer; si risolve
  con il pulsante «Autorizza»).
- Consenso: le cartelle stanno nel file del progetto, quindi l'impronta delle automazioni (`automationFingerprint`
  sulla copia ripulita) le comprende già; verificare che la copia ripulita **non** tolga `documents`. I caricati non
  sono nel file, quindi non la cambiano.

- [ ] **Step 1: Prove che falliscono**:
  - `collegare una cartella la autorizza solo per quel progetto e la scrive nel file`.
  - `collegare una cartella cambia l'impronta di un'automazione permessa; caricare un file no`.
  - `una cartella fuori dai limiti del progetto è un problema`.
  - `duplicare un progetto copia i suoi caricati; importarlo no`.
  - `un archivio orfano si cancella dopo 30 giorni, e non se il progetto torna`.
  - `upload rifiuta nomi con separatori o ..`, e due file con lo stesso nome diventano `nome (2).pdf`.
- [ ] **Step 2:** Eseguire → FAIL. Implementare. → PASS.
- [ ] **Step 3:** Commit `Documenti: sezione nel principale, consenso delle automazioni e progetti eliminati`.

### Task 11: Conoscenza, strumenti file e automazione su cartella

**Files:**
- Modify: `src/shared/modules.ts` (modulo `knowledge`), `src/shared/engine.ts` (richiesta con `source`),
  `src/shared/knowledge.ts` (`KnowledgeRequest.source`), `src/shared/policy.ts` (`allowedUse`), `src/main/gate.ts`,
  `src/main/handlers/tools.ts`, `src/main/tools.ts` (`readOne`, `searchFiles`), `src/engine/runner.ts`,
  `src/engine/triggers/file.ts`, `src/engine/triggers/types.ts`, `src/shared/protocol.ts` (`document.text`),
  `src/shared/templates.ts` (i modelli con Conoscenza), `src/renderer/src/run/words.ts` (il Registro dice «archivio
  in lettura: 120 di 300» e il ripiego senza `sqlite-vec`), `docs/contratto-moduli.md`
- Test: `tests/knowledge.test.ts`, `tests/policy.test.ts`, `tests/gate.test.ts`, `tests/engine.test.ts`,
  `tests/moduli-effetti.test.ts`, `tests/protocol.test.ts`, test dell'automazione su cartella esistenti

**Interfaces:**
- Modulo Conoscenza: nuovo campo `source` (`select`, opzioni `project` «I documenti del progetto» / `folder` «Una
  cartella»). Un modulo **senza** `source` vale `folder` (i progetti di oggi non cambiano); un modulo nuovo nasce con
  `source: 'project'` (in `ModuleChooser`, tramite i valori predefiniti del modulo). `folder`: `requiredUnless:
  { field: 'source', values: ['project'] }` e `shownWhen: c => c.source !== 'project'`. Descrizione aggiornata:
  legge anche PDF, Word e scansioni.
- `KnowledgeRequest` guadagna `source: 'project' | 'folder'`. In `allowedUse`, con `source: 'project'` la
  cartella è `''` e il controllo dei limiti si fa sul progetto (Task 10), non qui.
- In `deps.knowledge` (principale): `source === 'project'` → `documentsHost.search(<id del progetto in
  esecuzione, quello esterno>, …)`; altrimenti come oggi.
- `read_file` su PDF, Word o immagine: se il file sta in una fonte dei Documenti del progetto, testo dall'archivio;
  altrimenti `documentsHost.extract(path, 5)` (OCR al massimo delle prime 5 pagine, e la risposta lo dice).
  `search_files` cerca anche dentro PDF e Word **solo** se stanno nei Documenti (con `keyword` sull'archivio,
  filtrato per percorso).
- Automazione su cartella: nuova richiesta motore → principale `document.text { path }` → `string | null`;
  `TriggerContext.documentText?(path): Promise<string | null>`; per PDF e Word il campo `testo` usa quella, sempre
  dentro `wrapUntrusted('file', …)`.

- [ ] **Step 1: Prove che falliscono**:
  - `un progetto di oggi con Conoscenza su una cartella funziona come prima` (nessun `source`).
  - `Conoscenza con source project cerca nei documenti del progetto esterno anche da un Sotto-agente`.
  - `con source project il campo cartella non si vede e non è obbligatorio`.
  - `read_file legge un PDF` e `dice quante pagine non ha letto con l'OCR`.
  - `search_files non apre PDF fuori dai Documenti`.
  - `l'automazione su cartella passa il testo di un PDF arrivato, dentro l'involucro non fidato`.
  - `la descrizione di Conoscenza dice che i dati non escono` (`dataMayLeaveDevice === false`).
- [ ] **Step 2:** Eseguire → FAIL. Implementare. → PASS, più `npm run typecheck`.
- [ ] **Step 3:** Commit `Documenti: Conoscenza, strumenti file e automazione su cartella leggono PDF e Word`.

### Task 12: La sezione Documenti nell'interfaccia

**Files:**
- Create: `src/renderer/src/zones/Documents.tsx`
- Modify: `src/renderer/src/zones/ZoneSection.tsx` (`ZONES` con `'documents'` dopo `'structure'`), `src/renderer/src/App.tsx`,
  `src/renderer/src/i18n.ts`, `src/renderer/src/style.css`
- Test: `tests/documents-ui.test.tsx`

**Interfaces:**
- Consumes: `arnia.documents.*` (Task 10).
- Contenuto: titolo «Documenti»; riepilogo in una riga («312 documenti pronti, 4 in lettura, 3 non letti»);
  elenco delle fonti (cartelle con percorso, «File caricati» con il numero) ognuna con «Togli»; pulsanti «Collega
  cartella», «Carica file», «Metti in pausa» / «Riprendi», «Rileggi tutto» (chiede conferma); «Non letti» apre
  un elenco con nome e motivo, in parole («protetto da password», «scansione senza lingua italiana per l'OCR»…).
  Le cartelle da autorizzare hanno «Autorizza». Sotto «File caricati» c'è sempre la frase «I file caricati restano
  su questo computer»: il file del progetto non li elenca, quindi su un altro computer Arnia non può sapere che
  mancano (scelta del piano: è il modo più semplice di dire ciò che il progetto chiede).
- Annunci (regione `aria-live="polite"`, una sola): all'inizio della lettura («Lettura dei documenti iniziata: 40
  da leggere»), alla fine («Documenti pronti: 312, non letti: 3»), e ogni 60 secondi se dura di più («Documenti:
  120 di 300»). Mai un annuncio per file.

- [ ] **Step 1: Prove che falliscono**: `mostra il riepilogo`; `annuncia l'inizio e la fine, non ogni file`
  (con orologio finto: 50 aggiornamenti in 10 s → 2 annunci); `annuncia a che punto è ogni 60 secondi`; `Non letti
  elenca nome e motivo in parole`; `Rileggi tutto chiede conferma`; `nessun problema di accessibilità` (axe);
  `F6 raggiunge la sezione Documenti`.
- [ ] **Step 2:** Eseguire → FAIL. Implementare nello stile Tassello in uso. → PASS.
- [ ] **Step 3:** Commit `Documenti: la sezione nell'editor, letta bene dagli screen reader`.

### Task 13: Pacchetti, prova completa e prove con i lettori

**Files:**
- Modify: `electron-builder.yml`, `docs/installazione.md` (dimensione, lingue OCR su Windows), `docs/prove-lettori.md`
- Create: `e2e/documenti.spec.ts`, `tests/fixtures/documenti/archivio/` (una ventina di file italiani di prova:
  testo, PDF, Word, una scansione)

- [ ] **Step 1: Prova e2e che fallisce** `e2e/documenti.spec.ts`: crea un progetto in una cartella temporanea,
  collega `archivio/`, attende «Documenti pronti», esegue un progetto Domanda → Conoscenza (documenti del progetto) →
  Risposta con un modello finto che ripete l'ingresso; la domanda «quando finisce l'affitto?» deve portare il brano
  del documento che parla di «scadenza della locazione»; la scansione deve risultare letta con OCR.
- [ ] **Step 2:** Eseguire su elitedesk e sul Mac (`npm run e2e -- documenti`) → FAIL, poi rendere verde i dettagli
  mancanti di collegamento → PASS.
- [ ] **Step 3:** `npm run pacchetto:mac` e `npm run pacchetto:win`; installare; ripetere a mano il percorso
  dell'e2e sull'app installata (Mac arm64, Windows x64; su Windows arm64, se disponibile, verificare il ripiego senza
  `sqlite-vec`). Annotare le dimensioni dei pacchetti in `docs/installazione.md`.
- [ ] **Step 4:** Prove con NVDA e Grillo su elitedesk secondo `docs/prove-lettori.md` (sezione Documenti: riepilogo,
  annunci, Non letti, pulsanti), e con VoiceOver sul Mac. Annotare l'esito in `docs/prove-lettori.md`.
- [ ] **Step 5:** Vitest completo, typecheck, lint su elitedesk → tutti verdi.
- [ ] **Step 6:** Commit `Documenti: pacchetti, prova completa e prove con i lettori`.
