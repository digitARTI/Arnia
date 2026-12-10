# Note per l'interfaccia

Che cosa deve adottare l'interfaccia (`src/renderer/**`) dopo le correzioni di sicurezza e del motore del 10 dicembre 2026.
Il lavoro è sul ramo `claude/friendly-heisenberg-2352de`; questo file elenca i cambiamenti di contratto, nell'ordine in cui conviene adottarli.

Finché l'interfaccia non li adotta, **nell'app vera gli strumenti degli agenti non funzionano**: il processo principale rifiuta ogni `tool:run` senza un'esecuzione registrata. Le prove automatiche dell'interfaccia continuano a passare perché usano servizi finti.

## 1. Registrare ogni esecuzione (obbligatorio)

Prima di `runProject`, e prima di ogni giro della Conversazione e dei casi di prova:

```ts
const run = await window.arnia.beginRun(project, file.path) // file.path: il file da cui il progetto è stato aperto, oppure null
if (!run.ok) {
  // run.code === 'no-consent': la persona ha rifiutato nella finestra di sistema (progetto ricevuto). Non eseguire.
  // run.code === 'invalid': il progetto non è valido.
  return
}
// run.runId, run.projectId, run.dropped (chiavi scartate, vedi punto 5)
try {
  await runProject(project, host, signal)
} finally {
  window.arnia.endRun(run.runId)
}
```

Il processo principale usa **la copia del progetto ricevuta qui**, ripulita, per decidere che cosa ogni modulo può fare. Se il progetto cambia, serve una nuova esecuzione.

## 2. Passare la richiesta del motore così com'è, con `runId`

Il motore ora mette in ogni `ToolRequest` tre campi nuovi: `path` (il percorso dei codici dei moduli fino a quello che agisce davvero), `inner` (vero se sta in un progetto incluso) e `site` (identificativo deterministico, per la tappa 3). L'interfaccia deve aggiungere `runId` e `requestId` e passare il resto senza cambiarlo:

```ts
callTool: (moduleId, request, signal) => services.runTool({ ...request, runId: run.runId }, signal)
```

Per la Conoscenza `KnowledgeRequest` ha `path` e `site`. Oggi l'interfaccia compone `{ name: 'knowledge', args, folder }` mettendo tutto in `args`: va cambiato così:

```ts
knowledge: async (_moduleId, request, signal) => {
  const { folder, path, site, ...args } = request
  return JSON.parse(await services.runTool({ name: 'knowledge', args, folder, path, inner: (path?.length ?? 1) > 1, site, runId: run.runId }, signal))
}
```

Il processo principale rifiuta una richiesta in cui `inner` non corrisponde a `path` (`bad-request`).

Nuovi codici di errore di `tool:run`, oltre a quelli di prima:

| Codice | Significato | Che cosa fare |
|---|---|---|
| `unknown-run` | Esecuzione non registrata o già chiusa | Errore di programma: non deve succedere |
| `bad-request` | Richiesta malformata | Errore di programma |
| `unknown-module` | Il percorso non porta a un modulo del progetto registrato | Errore di programma |
| `not-allowed` | Lo strumento non è attivo in quel modulo, o la cartella non è quella del modulo | Mostrare come errore dello strumento (il modello lo riceve come testo) |
| `outside-limits` | `permissions.folders` o `permissions.tools` del progetto non lo consentono | Come sopra |
| `folder-not-approved` | Cartella non autorizzata **per questo progetto** | Come oggi: ferma l'esecuzione (`fatal`) |
| `refused` | La persona ha rifiutato nella finestra di sistema | Come un rifiuto di oggi: annunciarlo e passare al modello il messaggio |

## 3. Le conferme ora le chiede il processo principale

Il processo principale chiede con una **finestra di sistema** (accessibile con VoiceOver, NVDA, JAWS e Assistente vocale; Invio ed Esc scelgono "Rifiuta"):

- prima di ogni scrittura di file, quando `needsApproval` lo vuole (vedi punto 4);
- prima di ogni strumento di un server MCP con "Chiedi ogni volta";
- prima di aprire un sito nuovo con `fetch_url`, se nella stessa esecuzione sono stati letti file, documenti della Conoscenza o risposte di un server (punto 5 dell'audit: un indirizzo può portare fuori i dati letti);
- prima di aggiungere un server che è un programma (`mcp:save` con `kind: 'stdio'`), mostrando il comando;
- prima di "Consenti sempre" per uno strumento di un server, mostrando server e comando o indirizzo;
- prima della prima esecuzione di un progetto ricevuto (punto 6 qui sotto).

**L'interfaccia deve togliere la sua finestra di approvazione per scritture e strumenti dei server** (`setApproval`, oggi in `App.tsx` intorno alle righe 918-950), altrimenti la persona risponde due volte. Restano dell'interfaccia: l'annuncio dopo la scrittura ("file scritto"), l'annuncio del rifiuto (codice `refused`), la notifica quando la finestra non è in primo piano (il processo principale fa già lampeggiare la finestra).

Se si preferisce tenere la finestra dell'interfaccia, perché mostra tutto il contenuto e non solo l'inizio, la strada è un'altra: il processo principale manda la domanda all'interfaccia e aspetta la risposta. Ma così uno script nell'interfaccia può rispondere da sé: è il problema che l'audit ha trovato. Va deciso con l'autore.

In sviluppo, `ARNIA_CONFERME=si` o `=no` risponde da sé a tutte queste finestre: serve alle prove `ARNIA_PROVA` (in `src/main/prove.ts`), che vanno aggiornate perché oggi cliccano la finestra dell'interfaccia.

## 4. Il riepilogo dei permessi e la regola unica

`src/shared/policy.ts` contiene la regola che il processo principale applica. L'interfaccia deve usare la stessa, mai la configurazione del modulo esterno:

- `needsApproval({ name, server, inner, config, serverAlways })`: se uno strumento chiede. `config` è quella del modulo che agisce (`moduleAt(project, request.path)`).
- `moduleAt(project, path)`: il modulo indicato da un percorso, anche dentro i progetti inclusi.
- `allowedUse(project, module, use)`: se il modulo può usare lo strumento su quella cartella.
- `unpricedModels(project, isLocal)`: moduli che interrogano un servizio in rete senza prezzo in un progetto con limite di spesa. **Da mostrare nell'elenco Problemi**: il motore li ferma prima della richiesta con `code: 'max-cost'` e `cause: 'no-price'`. Serve un testo apposito al posto di `run.error.max-cost` quando `cause === 'no-price'`, per esempio: "{module}: il progetto ha un limite di spesa, ma questo modulo usa un servizio in rete senza prezzo. Scrivi il prezzo nelle proprietà avanzate, oppure togli il limite."

`powersOf` usa già `needsApproval`, quindi il riepilogo "Che cosa può fare" dice il vero anche per i progetti inclusi. `powerLines(project, lang)` dà lo stesso riepilogo in righe di testo semplice (lo usa la finestra di consenso).

## 5. All'apertura: chiavi non dichiarate

`sanitizeProject(project)` toglie dalla configurazione di ogni modulo (anche nei progetti inclusi) le chiavi che il suo tipo non dichiara, e dice quali ha tolto. Va chiamata dopo `loadProject` all'apertura di un file e alla scelta di un progetto da includere. Se `dropped` non è vuoto, conviene dirlo, per esempio: "Ignorate impostazioni sconosciute in: Per ogni › Agente (confirmWrites)". Il processo principale la applica comunque a ogni `beginRun`.

## 6. Progetti ricevuti (prima esecuzione)

`project:open` e `project:open-recent` ora restituiscono anche `origin`: `'this-computer'` se il file è stato salvato da Arnia su questo computer (Arnia ricorda l'impronta di ogni file che salva), `'received'` se no (scaricato, copiato, cambiato da un altro programma).

Che cosa deve fare l'interfaccia:

1. Con `origin === 'received'`, subito dopo l'apertura, mostrare da sola la finestra "Che cosa può fare {nome}" (la stessa del comando del menu Agente), con in cima una frase come: "Questo progetto non è stato creato su questo computer. Prima di eseguirlo, leggi che cosa può fare." Il focus va sul titolo della finestra, come oggi.
2. Alla prima esecuzione `beginRun` mostra comunque la finestra di sistema con il riepilogo in testo semplice e "Consenti" / "Rifiuta". Se la persona rifiuta, `beginRun` dà `no-consent`: annunciare "Esecuzione annullata: il progetto non è stato confermato." Se consente, il file diventa "di questo computer" e non lo chiede più.
3. Un progetto ricevuto salvato con Arnia prima di essere confermato resta "ricevuto".

La regola è in `needsConsent(origin, consented)` (`src/shared/policy.ts`).

## 7. Cartelle e server: autorizzazioni per progetto

- `chooseFolder(projectId)`: la cartella scelta vale **solo per quel progetto** (il suo `project.id`). Senza codice il processo principale non apre la finestra e restituisce `null`. Le cartelle scelte prima di questo cambiamento (in `folders.json`) non valgono più: ogni progetto la sceglie una volta.
- `listServers(projectId)` e `discoverServer(id, fresh, projectId)`: la scelta di ogni strumento come vale per quel progetto. "Consenti sempre" vale solo per il progetto per cui è stato scelto; un "Consenti sempre" di prima, che valeva per tutti, ora compare come "Chiedi ogni volta".
- `setToolPolicy(id, tool, 'always', projectId)`: senza `projectId` è rifiutato (`null`). Il processo principale chiede conferma con una finestra di sistema; se la persona rifiuta, il risultato è `null` e l'interfaccia deve annunciare che nulla è cambiato.
- `saveServer` per un programma chiede conferma mostrando il comando; se la persona rifiuta, il risultato è `{ ok: false, code: 'refused' }`: serve un testo, per esempio "Server non aggiunto."

## 8. Motore: cambiamenti visibili

- **Per ogni elemento in parallelo**: il primo elemento che non riesce ferma gli altri; il limite di spesa ferma tutto.
- **Limite di richieste**: conta anche le richieste dei progetti inclusi.
- **Strada "Se fallisce"**: il modulo non manda più l'evento `values` (alla ripresa si rifà, con ciò che ne dipende).
- **Ripresa**: cambiare il valore di una variabile citata, o l'ordine dei collegamenti a Unisci, rifà i moduli interessati.
- **Annulla/Ripeti**: dopo un Annulla o un Ripeti la modifica seguente non si unisce più a quella precedente. Nessun cambiamento richiesto all'interfaccia.
- **`ModelCall.site`**: le richieste ai modelli hanno un campo `site` in più; `llm:chat` lo ignora.
