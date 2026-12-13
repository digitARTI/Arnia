# Documenti del progetto: PDF, Word e OCR, con ricerca per parole e per significato

Data: 2026-12-13. Primo di due progetti: il secondo è il modulo Memoria (vedi in fondo), che poggerà su questo.

## Perché

Dalle prime prove Arnia è solida, e il passo successivo è allargare ciò che gli agenti sanno fare. Oggi tutto passa
come testo, e i documenti veri delle persone (PDF, Word, scansioni) restano fuori:

- **Conoscenza** legge solo file di testo, Markdown, CSV e HTML sotto 1 MB, e conta il resto come «non di testo»
  ([src/main/knowledge.ts](../../../src/main/knowledge.ts)). Rilegge tutta la cartella a ogni esecuzione e cerca per
  parole, senza modelli ([src/shared/knowledge.ts](../../../src/shared/knowledge.ts)).
- **Gli strumenti file dell'Agente** (leggere, cercare) rispondono «non è un file di testo» ([src/main/tools.ts](../../../src/main/tools.ts)).
- **L'automazione su cartella** riconosce PDF e Word come «documenti» e parte quando ne arriva uno, ma ne passa il
  contenuto solo se è testo sotto 1 MB ([src/engine/triggers/file.ts](../../../src/engine/triggers/file.ts)).

I progetti che la persona ha in mente lavorano su **archivi grandi con domande vaghe**: la ricerca per parole da sola
sbaglia troppo spesso, serve anche quella per significato. Manca poi un posto nel progetto in cui dire «questi sono
i miei documenti», collegando una cartella o caricando dei file.

**Successo:** in un progetto la persona collega una cartella di qualche centinaio di PDF e Word, anche scansionati.
Arnia li legge una volta, dice a voce e a schermo a che punto è, e da lì in poi Conoscenza trova i brani giusti anche
quando la domanda usa parole diverse da quelle dei documenti. Tutto senza installare nient'altro, senza rete, e
senza che un documento esca dal computer.

## Obiettivi

1. Una sezione **Documenti** nel progetto: si collegano una o più cartelle, oppure si caricano file (che vengono copiati
   nei dati di Arnia per quel progetto).
2. **Estrazione del testo** da PDF con testo, Word (`.docx`) e dai formati di testo già letti oggi.
3. **OCR** delle pagine di PDF che non hanno testo (scansioni), e delle immagini caricate come documenti
   (JPEG, PNG, TIFF, HEIC).
4. **Lettura una volta sola**: il testo estratto, i brani e i vettori si tengono in un archivio dedicato; si rifà solo
   ciò che cambia. Le cartelle collegate si seguono mentre Arnia è aperta, e si ricontrollano all'avvio.
5. **Ricerca ibrida**: per parole (FTS5 di SQLite, punteggio BM25) e per significato (vettori), con i risultati fusi.
6. **Embedder incluso in Arnia**, sul computer, multilingue con buona resa in italiano.
7. **Chi legge usa l'archivio**: Conoscenza può cercare nei Documenti del progetto; gli strumenti file dell'Agente e
   l'automazione su cartella sanno estrarre il testo di PDF e Word.
8. **Stato accessibile**: quanti documenti sono pronti, in lettura, illeggibili e perché, letto bene da NVDA e Grillo.

## Non obiettivi

- Il **modulo Memoria**: è il progetto successivo (vedi in fondo).
- Il contenuto degli **allegati email**: oggi l'automazione su email ne passa solo i nomi, e resta così in questo
  giro. L'estrattore sarà pronto a servirla dopo.
- Formati vecchi o rari: `.doc` (Word 97), `.odt`, `.rtf`, `.pages`, Excel, PowerPoint, EPUB. Si contano come
  «formato non letto», con il nome, come oggi «non di testo».
- Capire tabelle, colonne, immagini e grafici dentro i documenti: si estrae il testo nell'ordine di lettura, come
  viene.
- Scrivere o modificare PDF e Word.
- Un embedder scelto tra i servizi configurati (Ollama, OpenAI…): si è scelto quello incluso. Si potrà aggiungere dopo.

## Anti-obiettivi

Cose che renderebbero il lavoro un fallimento anche se funzionasse:

- Un documento, o un pezzo di testo estratto, che esce dal computer.
- Arnia che si blocca o l'interfaccia che rallenta mentre legge un archivio grande: lettura, OCR ed embedding non
  devono mai girare nel processo dell'interfaccia né in quello principale.
- Un documento saltato in silenzio: ogni file che non si legge ha un motivo, detto con il nome.
- Uno stato che lo screen reader non sente, o che sente troppo (un annuncio per ogni file).
- Dover installare qualcosa a parte (Ollama, Tesseract, pacchetti di Python) perché funzioni.
- Rompere i progetti che usano Conoscenza con una cartella: continuano a funzionare come prima.

## Approcci considerati

### Da dove arriva l'embedder

- **A. Il servizio già configurato** (Ollama, LM Studio, OpenAI) tramite `/embeddings`. Nessuna dipendenza nuova; con
  Ollama tutto resta sul computer. Però la persona deve installare un modello di embedding, e con un servizio in rete i
  documenti escono.
- **B. Incluso in Arnia (scelto dalla persona).** Un piccolo modello multilingue che gira dentro Arnia. Funziona appena
  installato, senza rete, e i documenti non escono mai. Costa due librerie con parti native per Mac e Windows e da
  qualche decina a circa 150 MB in più nel pacchetto.
- **C. A con B come riserva.** Il più completo, il doppio del lavoro e delle prove. Scartato per ora: A si può
  aggiungere sopra B più avanti senza rifare l'archivio, perché ogni vettore registra il modello che l'ha prodotto.

### Dove tenere l'indice

- **SQLite dedicato per progetto, con `sqlite-vec` da subito (scelto dalla persona).** Un file separato
  dall'archivio del motore, con FTS5 per le parole e una tabella virtuale `vec0` di `sqlite-vec` per i vettori.
  `node:sqlite` è già in uso e sa caricare estensioni (`allowExtension`, `loadExtension`). Gli archivi sono grandi:
  avere l'indice vettoriale da subito evita di caricare tutti i vettori in memoria a ogni domanda e di cambiare il
  formato dopo. Costa un'estensione nativa per piattaforma, da includere e firmare nel pacchetto.
- **SQLite con i vettori come BLOB, confronto in memoria.** Nessuna dipendenza, ma ogni domanda legge tutti i vettori;
  regge qualche decina di migliaia di brani. Scartato dalla persona: gli archivi attesi sono grandi.
- **Un database vettoriale a parte** (LanceDB, Chroma). Più adatto a milioni di brani, ma è una dipendenza in più e un
  secondo modo di salvare dati. Scartato.
- **Indice dentro l'archivio del motore.** Mescola dati che si possono ricostruire con la storia delle esecuzioni, che
  non si può. Scartato.

### Come fare l'OCR

- **L'OCR del sistema operativo (scelto).** Vision su Mac, `Windows.Media.Ocr` su Windows. Buona qualità, sul
  computer, nessuna libreria pesante. Lo stesso aiutante nativo trasforma le pagine dei PDF in immagini (PDFKit su
  Mac, `Windows.Data.Pdf` su Windows), quindi non serve una libreria per disegnare i PDF in Node. Costa un piccolo
  programma di supporto per ciascun sistema.
- **Tesseract** (tesseract.js). Uguale ovunque, ma decine di MB tra programma e dati delle lingue, più lento, e serve
  comunque qualcosa che disegni le pagine dei PDF. Scartato.
- **Un modello che vede le immagini.** I documenti uscirebbero dal computer, salvo modelli locali pesanti. Scartato.

## Cosa fanno gli altri (analisi del 2026-12-13)

Sono stati guardati il codice e la documentazione di tredici programmi. Per ognuno: cosa fa, che parte prendiamo, che
cosa evitiamo.

| Programma | Embedder | Indice | Parole + significato | OCR |
|---|---|---|---|---|
| AnythingLLM (desktop) | incluso, transformers.js; predefinito inglese, e5 multilingue a scelta | LanceDB per spazio di lavoro | no, solo significato; riordino inglese facoltativo | tesseract.js |
| GPT4All LocalDocs | incluso, nomic-embed (inglese) | un SQLite unico + usearch | **sì: FTS5 + vettori, RRF k=60** | no |
| Msty | locale (inglese) o OpenAI | non detto | sì, secondo il piano; riordino solo in rete | non detto |
| Jan | llama.cpp (inglese) | **sqlite-vec, un file per raccolta**, con ripiego senza | no | no |
| LM Studio | incluso, nomic-embed | per chat, non un archivio | no | no |
| Open WebUI | SentenceTransformers (inglese) o servizio | Chroma e altri | sì, ma rifà l'indice per parole a ogni domanda: lento | facoltativo, con aggiunte |
| Dify | da un servizio | scelto da chi lo installa | sì, pesato o con riordino in rete | solo con aggiunte |
| Flowise / n8n | da un servizio | a scelta | solo dove il database lo offre | no |
| Langflow | da un elenco fisso | **SQLite + sqlite-vec** | no | con Docling, facoltativo |
| Khoj | incluso, gte-small (inglese) | pgvector | no, solo filtri | no |
| Smart Connections | incluso, transformers.js (inglese) | file JSON | separate | no |
| Reor (archiviato) | incluso, transformers.js | LanceDB | no; riordino locale | no |

Che cosa ne viene fuori:

- **Nessuno mette insieme le tre cose** che questo progetto prevede: ricerca per parole e per significato, un
  embedder multilingue incluso, e OCR sul computer. Quasi tutti quelli con un modello incluso usano un modello inglese.
- **Le lamentele più frequenti** sono: «non trova la parola esatta» (chi cerca solo per significato), l'interfaccia che
  si blocca durante la lettura (Smart Connections), la lentezza su archivi grandi (Open WebUI), le scansioni lette
  vuote (Dify, GPT4All, Jan). Il progetto le evita tutte e quattro: ricerca ibrida, processo a parte, indice per parole
  salvato, OCR.
- **Dagli altri prendiamo**: la fusione di GPT4All, adattata all'italiano; il ripiego di Jan quando `sqlite-vec` non si
  carica; i brani su due livelli di Dify; il controllo della lettura di Msty (pausa, ripresa, errori per fonte); il
  modello registrato nell'archivio (GPT4All, Langflow, Khoj).
- **Riordino dei risultati con un modello** (come Reor, AnythingLLM, Dify). Aiuterebbe con le domande vaghe, ma quelli
  inclusi negli altri programmi sono inglesi, e uno multilingue (classe bge-reranker-v2-m3) pesa centinaia di MB. Per
  ora non si fa; si potrà aggiungere dopo, solo multilingue.

Fonti principali: il codice di GPT4All (`gpt4all-chat/src/database.cpp`), di AnythingLLM
(`server/utils/EmbeddingEngines/native`, `collector/utils/OCRLoader`), di Jan (`tauri-plugin-vector-db/src/db.rs`),
di Open WebUI (`backend/open_webui/retrieval/utils.py`), e la documentazione di Langflow (docs.langflow.org/knowledge),
Dify (docs.dify.ai, metodi di indicizzazione e divisione in brani) e Msty (docs.msty.ai, Knowledge Stacks).

## Le parti già decise

### La sezione Documenti

- Una nuova parte del progetto, accanto alle altre zone dell'editor, chiamata **Documenti**.
- Contiene un elenco di **fonti**: cartelle collegate (scelte con la finestra di sistema, autorizzate come le altre
  cartelle in [src/main/grants.ts](../../../src/main/grants.ts)) e una fonte **Caricati** per i file aggiunti uno a uno.
- I file caricati si **copiano** nei dati di Arnia per quel progetto (non nella cartella dei progetti: il file
  `.arnia.json` resta un file di testo leggibile). Togliere un file caricato lo cancella dalla copia, non dall'originale.
- Lo **stato** si mostra come riepilogo: «312 documenti pronti, 4 in lettura, 3 non letti». «Non letti» si apre in un
  elenco con nome e motivo: troppo grande, formato non letto, protetto da password, pagina illeggibile, file rovinato.
- Durante la lettura, lo screen reader sente **un annuncio all'inizio e uno alla fine**, più uno ogni tanto se la
  lettura dura molto; non uno per file. Il riepilogo resta consultabile in qualsiasi momento.
- Un pulsante **Rileggi tutto** ricostruisce l'archivio da zero.
- La lettura si può **mettere in pausa e riprendere** (come in Msty). Gli errori restano per fonte e per documento,
  finché il documento non si legge bene.

### I file caricati (deciso dalla persona: restano su questo computer)

- Stanno nei dati di Arnia, legati all'`id` del progetto. Non viaggiano con il file `.arnia.json`, che resta un
  semplice file di testo.
- **Duplicare** un progetto copia anche i suoi file caricati. **Importare** un progetto, che riceve un `id` nuovo,
  non porta file caricati.
- **Spostare nel cestino** un progetto tiene i suoi file caricati e il suo archivio finché il cestino non si svuota.
  Ripristinare il progetto li ritrova.
- **Su un altro computer** la sezione Documenti dice che i file caricati sono rimasti sul computer da cui viene il
  progetto. Le cartelle collegate che su questo computer non sono autorizzate compaiono come «da autorizzare», con un
  pulsante che apre la finestra di sistema.

### Consenso e limiti delle cartelle (scelta di chi ha scritto il progetto, da confermare)

- Le **cartelle collegate** ai Documenti fanno parte dell'impronta del progetto su cui si basa il permesso delle
  automazioni. Collegarne una nuova, o toglierne una, chiede di permettere di nuovo le automazioni: altrimenti
  un'automazione potrebbe leggere cartelle che la persona non ha approvato.
- I **file caricati** non fanno parte dell'impronta: li ha scelti la persona, a mano, uno per uno.
- Se `permissions.folders` non è vuoto, ogni cartella collegata ai Documenti deve stare dentro una di quelle cartelle.
  Se non ci sta, il progetto lo segnala come problema. È la stessa regola che oggi vale per la cartella di Conoscenza.

### Il formato del progetto

- Il file di progetto guadagna un campo facoltativo `documents` con le fonti: per le cartelle il percorso e se
  includere le sottocartelle; per i caricati nulla (stanno nei dati di Arnia, legati all'`id` del progetto).
- Poiché un campo sconosciuto fa rifiutare il file, il formato passa alla **versione 2**, con una migrazione dalla 1
  che non cambia nulla. Un Arnia vecchio che apre un progetto nuovo chiede di aggiornarsi, come già previsto.

### L'archivio dei documenti

- Un file SQLite per progetto nei dati di Arnia, separato dall'archivio del motore. Si può cancellare in qualsiasi
  momento: si ricostruisce rileggendo le fonti.
- Per ogni documento: fonte, percorso relativo, dimensione, data, impronta (sha256), esito della lettura, se c'è
  stato OCR e su quali pagine.
- Per ogni brano: documento, posizione (pagina, se c'è), testo, nome e versione del modello che ha prodotto il vettore.
- Un indice FTS5 sul testo dei brani, per la ricerca per parole.
- Una tabella `vec0` di `sqlite-vec` con un vettore per brano, per la ricerca per significato. La dimensione dei
  vettori dipende dal modello: se il modello cambia, la tabella si ricrea.
- Un documento si rilegge solo se cambia: prima si guardano dimensione e data, che costano poco, e se sono cambiate
  si confronta l'impronta. Solo la data non basta: molti programmi la cambiano senza cambiare il contenuto.
- L'archivio registra il **modello di embedding e la dimensione dei vettori** con cui è stato fatto. Se non coincidono
  con quelli di Arnia (per esempio dopo un aggiornamento che cambia modello), lo stato dice «da rifare» e si rifanno
  solo i vettori. Vettori di modelli diversi non si mescolano mai.
- Se `sqlite-vec` non si carica, la ricerca per significato confronta i vettori uno per uno, in memoria (come fa Jan).
  È più lenta ma funziona, e il Registro lo dice.

### La lettura

- PDF con testo: si estrae il testo pagina per pagina. Le pagine senza testo (o quasi) passano all'OCR.
- Word `.docx`: si estrae il testo.
- Immagini caricate come documenti: OCR.
- Formati di testo: come oggi (`decodeText`, e il testo delle pagine HTML).
- **Brani su due livelli** (come il «parent-child» di Dify). Si cerca su brani piccoli, di circa 1000–1500
  caratteri, con una piccola sovrapposizione, divisi su paragrafi e pagine, così da stare nei 512 token di e5. Ogni
  brano piccolo comincia con il nome del documento e, se c'è, il titolo della sezione. Al modello però si passa il
  brano **genitore**, cioè la sezione o la pagina intera, finché ci sta nel limite di caratteri. Con domande vaghe
  su archivi grandi il contesto attorno conta più della precisione del brano.
- Ogni brano tiene la pagina e il titolo della sezione, per dire da dove viene.
- Il testo che arriva dall'OCR è segnato come tale, nel brano e nello stato del documento.
- Il limite di 1 MB vale ancora per i file di testo; per PDF e Word il limite è più alto (vedi «lasciato a chi costruisce»).
- Il testo estratto resta un **dato non fidato**: dove arriva a un modello passa per `wrapUntrusted`, come oggi.

### La ricerca

- Ogni domanda cerca per parole (BM25 su FTS5) e per significato (i vicini più prossimi nella tabella `vec0`,
  distanza del coseno). I due elenchi si fondono per posizione (Reciprocal Rank Fusion, k = 60), poi si scelgono i
  brani genitore finché ci stanno nel limite di caratteri, come fa oggi `select`. Il modello è quello di GPT4All, il
  più vicino a questo progetto tra quelli analizzati.
- **Parole in italiano.** FTS5 usa il tokenizzatore `unicode61` con `remove_diacritics 2` (così «perché» e «perche»
  coincidono), non `porter`, che è fatto per l'inglese. Dalla domanda si tolgono le parole vuote italiane (il, di,
  che, per…). Si prova prima la frase esatta e, se non trova nulla, le parole in OR. Il peso delle parole nella
  fusione cresce quando la frase esatta trova qualcosa (nomi, codici, numeri di pratica).
- I brani trovati solo per parole ricevono anche il punteggio per significato prima della fusione, così non entrano
  solo perché contengono una parola.
- **Prefissi di e5**: i brani si trasformano in vettori con `passage: ` davanti, le domande con `query: `. Senza, e5
  rende molto peggio.
- Conoscenza mantiene la modalità «Tutti i documenti, finché ci stanno»: con pochi documenti è ancora la scelta
  migliore, come fanno LM Studio e Jan.
- Il Registro racconta, come oggi, quanti documenti, quanti brani, quali documenti sono stati usati e quanti non letti.

### Chi usa l'archivio

- **Conoscenza** ottiene una scelta di fonte: «I documenti del progetto» (nuova, e proposta come predefinita nei
  moduli nuovi) oppure «Una cartella» (il comportamento di oggi, invariato). I progetti esistenti restano su «Una
  cartella».
- **Gli strumenti file dell'Agente**: «leggi file» restituisce il testo di un PDF o di un Word invece di «non è un file
  di testo». Usano lo stesso estrattore, e l'archivio se il file fa parte dei Documenti.
- **L'automazione su cartella**: per un PDF o un Word che arriva, passa il testo estratto, nello stesso involucro di
  dati non fidati.

### L'embedder

- Un modello multilingue piccolo, quantizzato, che gira con onnxruntime tramite transformers.js
  (`@huggingface/transformers`, che porta con sé `onnxruntime-node`). Candidato: `multilingual-e5-small`.
- Il modello sta **dentro il pacchetto** di Arnia, non si scarica al primo uso. Va usata la versione quantizzata
  (int8): quella completa di `multilingual-e5-small` pesa circa 470 MB.
- Lettura, OCR ed embedding girano in un processo a parte (come il motore, con `utilityProcess`), uno alla volta per
  computer, a bassa priorità, così l'interfaccia e le esecuzioni non rallentano.

### Le dipendenze nuove

La persona ha chiesto l'embedder incluso; le librerie che comporta sono da confermare con lei prima di aggiungerle,
come vuole la regola del PIANO:

- `@huggingface/transformers` (con `onnxruntime-node`), per l'embedder;
- una libreria per il testo dei PDF (candidata `pdfjs-dist`, di Mozilla, solo JavaScript);
- una libreria per il testo dei `.docx` (candidata `mammoth`);
- `sqlite-vec`, l'estensione di SQLite per i vettori, con i suoi file nativi per Mac (arm64 e x64) e Windows (x64).

Gli aiutanti OCR sono programmi nostri, senza librerie esterne.

### Vincoli

- Mac e Windows, entrambi provati: Mac in locale, Windows su elitedesk. Nessuna CI remota: tutte le prove si fanno
  in locale.
- NVDA e Grillo devono leggere bene la sezione Documenti e il suo stato.
- `dataMayLeaveDevice` resta falso per Conoscenza: è una promessa scritta nella sua descrizione.

### Scelte fatte da chi ha scritto il progetto (da confermare leggendo)

- **Domande mentre l'archivio si sta leggendo.** Una domanda non aspetta la lettura: cerca in ciò che è già pronto, e
  il Registro dice «archivio in lettura: 120 documenti su 300». Nel processo dei documenti le domande passano davanti
  alla lettura, che si interrompe tra una pagina e l'altra (mai a metà di una pagina) e poi riprende. Trasformare
  una domanda in vettore richiede pochi millisecondi, quindi chi attende non se ne accorge.
- **Progetti inclusi** (Sotto-agente, Per ogni elemento). «I documenti del progetto» sono sempre quelli del progetto
  che si sta eseguendo, cioè quello esterno: è lì che la persona ha dato il consenso. Le fonti di un progetto incluso
  non si usano, e i problemi del progetto lo segnalano.
- **Immagini nelle cartelle collegate.** Si fa l'OCR anche delle immagini (JPEG, PNG, TIFF, HEIC) che stanno nelle
  cartelle collegate, non solo di quelle caricate: le foto o le scansioni fatte col telefono sono frequenti.
- **Strumenti file dell'Agente.** «Leggi file» su un file che fa parte dei Documenti prende il testo dall'archivio.
  Su un altro PDF o Word lo chiede al processo dei documenti: estrae il testo e fa l'OCR al massimo delle prime pagine
  (limite deciso da chi costruisce, e detto nella risposta). «Cerca nei file» cerca dentro PDF e Word solo se fanno
  parte dei Documenti, perché passano dall'archivio; fuori dai Documenti resta com'è oggi. Nel processo principale non
  si estrae mai nulla.

## Lasciato a chi costruisce

- Il modello esatto di embedding e la sua quantizzazione, purché multilingue, buono in italiano, e sotto i 150 MB.
  Va scelto con una piccola prova su testi italiani di esempio.
- Le librerie esatte per PDF e Word, se le candidate hanno problemi (licenza, dimensione, sicurezza).
- I limiti: dimensione massima di un PDF o Word, numero massimo di pagine con OCR per documento, numero massimo di
  documenti per progetto. Valori ragionevoli, detti nel Registro e nello stato quando si superano.
- La forma degli aiutanti OCR (eseguibile Swift su Mac; su Windows eseguibile .NET o altro che non richieda
  installazioni) e come si firmano e si includono con electron-builder.
- Come si segue una cartella collegata: riusare il più possibile la logica dell'automazione su cartella (attesa che il
  file sia stabile, impronte, ricontrollo all'avvio).
- Il disegno esatto della sezione Documenti, nello stile Tassello già in uso.
- L'ordine dei lavori, purché ogni passo lasci Arnia funzionante.

## Rischi noti

- **Lingue dell'OCR su Windows**: `Windows.Media.Ocr` usa le lingue installate in Windows. Su un Windows senza
  l'italiano l'OCR può peggiorare o mancare: lo stato deve dirlo, e il documento finisce tra i non letti con il motivo.
- **Dimensione del pacchetto**: modello e onnxruntime aggiungono decine di MB per piattaforma.
- **Caricare `sqlite-vec` dentro Electron**: va verificato subito, come primo passo, che il `node:sqlite` di Electron 45
  carichi l'estensione sia sul Mac (firma e notarizzazione) sia su Windows. Se non ci riesce, il piano si ferma e si
  torna dalla persona prima di scegliere un'altra strada.
- **PDF protetti o rovinati**: vanno tra i non letti, con il motivo, senza fermare la lettura degli altri.

## Dopo: il modulo Memoria

Il progetto successivo. La persona lo vuole come **un modulo da inserire nel progetto**, così da costruire agenti che
ricordano le proprie azioni da un'esecuzione all'altra, invece di partire ogni volta da zero. Note scritte e collegate
tra loro, in stile Obsidian. Userà lo stesso tipo di archivio, la stessa ricerca ibrida e lo stesso embedder di
questo progetto, ma **un archivio separato**: le memorie non si mescolano ai documenti. Dall'analisi: Langflow
tiene una memoria per flusso nello stesso tipo di archivio; Khoj ricava dei fatti dalle conversazioni e la persona
li può vedere, correggere e cancellare. Va progettato a parte, dopo che i Documenti funzionano.
