# Verifiche della tappa 0

> **Esito.** Dopo queste verifiche si è deciso, il 9 dicembre 2026, di non usare gli abbonamenti: il progetto prevede solo chiavi API e AI in locale. Il resto del documento resta come motivazione della scelta. Le sezioni "Conseguenza per il progetto" e "Ancora da fare" non sono più valide.

Data delle verifiche: 9 dicembre 2026. Fatte su documentazione e termini ufficiali dei fornitori. Non è un parere legale: i giudizi "consentito" e "incerto" sono una lettura delle fonti, e solo Google nomina esplicitamente questo tipo di uso.

Lo schema verificato è questo: l'app avvia lo strumento ufficiale già installato e autenticato dall'utente, in modalità non interattiva, e ne legge l'uscita. L'app non vede e non conserva le credenziali.

## 0.1 Termini d'uso degli abbonamenti

| Fornitore | Uso personale | Distribuzione open source | Nota principale |
|---|---|---|---|
| Anthropic (Claude Code) | Consentito | Incerto | Chi sviluppa prodotti dovrebbe usare chiavi API; i terzi non possono offrire l'accesso con claude.ai nei propri prodotti senza approvazione |
| OpenAI (Codex CLI) | Consentito | Consentito per app open source e locali | Per le automazioni le chiavi API sono l'opzione raccomandata, non obbligatoria |
| Google (Gemini) | Incerto | Incerto | L'accesso con abbonamento è passato da Gemini CLI ad Antigravity CLI; vietato usarla come semplice tramite verso il modello per un ciclo di agente esterno |

### Anthropic

- La pagina legale di Claude Code dice che l'accesso con abbonamento è destinato all'uso ordinario di Claude Code e delle applicazioni Anthropic. Non impedisce a un utente di usare il programma non modificato con il proprio abbonamento.
- I terzi non possono offrire l'accesso con claude.ai, instradare richieste con le credenziali di un piano per conto degli utenti, né raccogliere i loro token.
- Con l'accesso tramite piano, `claude -p` e l'Agent SDK consumano le soglie dell'abbonamento (centro assistenza, 30 ottobre 2026).
- I termini per i consumatori (in vigore dall'8 ottobre 2025) vietano l'accesso automatizzato salvo chiave API o permesso esplicito. Le esecuzioni non presidiate a orario sono quindi una zona grigia.
- Deduzione: per la distribuzione è più prudente avviare il programma `claude` installato dall'utente e non incorporare l'Agent SDK con accesso tramite piano.
- Fonti: https://code.claude.com/docs/en/legal-and-compliance, https://code.claude.com/docs/en/agent-sdk/overview, https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan, https://www.anthropic.com/legal/consumer-terms

### OpenAI

- Codex CLI supporta l'accesso con ChatGPT; `codex exec` riusa l'accesso già salvato.
- Esiste un percorso ufficiale di uso del piano per applicazioni open source e locali; le applicazioni a pagamento o ospitate in remoto passano da un modulo di richiesta.
- I termini d'uso (aggiornati il 16 gennaio 2026) vietano di condividere le credenziali, di mettere il proprio account a disposizione di altri e di aggirare le soglie.
- Deduzione: nessuna pagina tratta esattamente il caso di un'app esterna che avvia `codex exec`; lo si ritiene accettabile perché è il funzionamento previsto.
- Fonti: https://learn.chatgpt.com/docs/auth, https://developers.openai.com/siwc/token-sharing-open-source, https://openai.com/policies/terms-of-use/

### Google

- Dal 18 giugno 2026, per gli utenti gratuiti e Google One, Gemini CLI è stata sostituita da Antigravity CLI (programma `agy`). Gemini CLI resta per le organizzazioni.
- I termini di Gemini CLI (aggiornati il 10 aprile 2026) vietano a software di terzi di accedere direttamente ai servizi dietro la CLI.
- Le domande frequenti e i termini di Antigravity consentono di eseguire la CLI non modificata in modalità non interattiva, anche come strumento o sotto-agente di un altro programma. Non consentono di usarla come semplice tramite verso il modello per un ciclo di agente esterno, né di condividere i diritti d'uso.
- Fonte in conflitto: una risposta sul forum di Google AI (19 ottobre 2026, autore di ruolo non verificato) sostiene che incorporare la CLI in un'app di terzi con accesso da abbonamento violi i termini. La domanda riguardava un'app a pagamento.
- Fonti: https://geminicli.com/docs/resources/tos-privacy/, https://antigravity.google/docs/faq, https://antigravity.google/terms

## Conseguenza per il progetto

Le tre fonti puntano nella stessa direzione: lo strumento ufficiale va usato **come agente intero a cui si affida un compito**, non come canale verso il modello pilotato passo per passo dall'app.

- **Modulo "Agente esterno"** (abbonamento): affida un compito completo a Claude Code, Codex o Antigravity, che lo svolge con il proprio ciclo e i propri strumenti. L'app passa istruzioni, cartella di lavoro e permessi, e riceve il risultato.
- **Modulo "Modello" e modulo "Agente" con ciclo gestito dall'app**: solo con connettore a chiave (HTTP compatibile OpenAI).
- **Automazioni non presidiate con abbonamento**: disattivate di default, attivabili dall'utente dopo un avviso che rimanda ai termini del fornitore; connettore a chiave proposto come scelta consigliata.
- **Connettori ad abbonamento separati e disattivabili**, così la versione distribuita può escluderne uno senza toccare il resto.

Proposta di decisione per connettore:

| Connettore | Uso personale | Versione distribuita |
|---|---|---|
| Codex CLI | Sì | Sì |
| Claude Code | Sì | Sì come "Agente esterno", con avviso; da riconsiderare prima della tappa 4, eventualmente chiedendo conferma ad Anthropic |
| Antigravity CLI | Sì come "Agente esterno" | Da decidere alla tappa 4; nel frattempo sperimentale |
| Gemini CLI | No (non più destinata agli abbonamenti dei consumatori) | No |

## 0.2 Strumenti ufficiali in modalità non interattiva

Legenda: V = verificato sulla documentazione ufficiale; I = incerto, da provare sul campo.

### Claude Code

- Programma `claude`; versione con `claude --version` (V).
- Stato dell'accesso: `claude auth status` restituisce JSON, codice di uscita 0 se l'accesso è attivo, 1 altrimenti; il campo `authMethod` distingue abbonamento e chiave (V). Se è presente la variabile `ANTHROPIC_API_KEY`, in modalità non interattiva ha la precedenza sull'abbonamento (V).
- Esecuzione: `claude -p "richiesta"` con `--system-prompt` o `--append-system-prompt`, `--model`, `--max-turns`, `--max-budget-usd` (V). Cartella di lavoro: quella del processo figlio (I per un'opzione dedicata).
- Uscita: `--output-format json` oppure `stream-json` (quest'ultima richiede `--verbose`). Eventi `system`, `assistant`, `user`, `result`. L'evento `result` riporta esito, testo finale, costo, utilizzo e identificativo di sessione (V).
- Permessi: `--tools` limita gli strumenti disponibili, `--disallowedTools` li nega, `--permission-mode` sceglie la modalità. In modalità non interattiva le azioni che richiedono approvazione vengono negate (V).
- Da non usare mai di default: `--dangerously-skip-permissions` e la modalità `bypassPermissions`.
- Attenzione: senza `--bare` vengono eseguiti gli agganci e i server MCP definiti nella cartella di lavoro, anche se non fidata; `--bare` però ignora l'accesso con abbonamento (V). L'app deve quindi scegliere con cura la cartella di lavoro.
- MCP per singola esecuzione: `--mcp-config` con `--strict-mcp-config` (V).
- Ripresa: `--resume <id sessione>` (V).
- Windows: nessun isolamento nativo; lo strumento Bash richiede Git per Windows (V).

### Codex CLI

- Programma `codex`. Su questo computer è installata la versione 0.174.0.
- Stato dell'accesso: `codex login status`, codice di uscita 0 se l'accesso è attivo (V); formato dell'uscita quando non c'è accesso (I).
- Esecuzione: `codex exec "richiesta"` con `-m` per il modello, `-C` per la cartella, `--skip-git-repo-check`, `-i` per le immagini, `--output-schema` per l'uscita strutturata (V). Nessuna opzione per le istruzioni di sistema; esistono chiavi di configurazione sovrascrivibili con `-c` (I). Limite di passi (I).
- Uscita: `--json` produce righe JSON con eventi `thread.started`, `turn.started`, `turn.completed` (con utilizzo), `turn.failed`, `item.started`, `item.completed`, `error`. Nessun campo di costo (V).
- Permessi: `--sandbox read-only|workspace-write|danger-full-access`; `exec` parte in sola lettura (V). Nessun elenco di strumenti consentiti per singolo strumento.
- Da non usare mai di default: `--dangerously-bypass-approvals-and-sandbox` e `--yolo`.
- MCP: nel file `config.toml` (V); per singola esecuzione (I).
- Ripresa: `codex exec resume <id sessione>` (V).
- Libreria ufficiale: `@openai/codex-sdk`, che avvia la CLI (V); uso con abbonamento (I).
- Windows: isolamento proprio; la modalità più restrittiva richiede una configurazione da amministratore (V).

### Antigravity CLI

- Programma `agy`. Esecuzione: `agy -p`, con `--output-format text|json|stream-json`, `--model`, `--json-schema`, `--continue` o `--conversation <id>` (V). Eventi `init`, `step_update`, `result` (V).
- Richiede un primo accesso interattivo (V).
- Da non usare mai di default: `--dangerously-skip-permissions`.
- Una segnalazione pubblica riferisce che l'uscita si perde quando non è collegata a un terminale; stato attuale (I).
- Permessi, MCP e rilevamento dell'accesso: non verificati (I).

### Gemini CLI

Verificata ma esclusa dal progetto per gli abbonamenti dei consumatori (vedi 0.1). Resta utilizzabile con chiave API, caso già coperto dal connettore HTTP.

### Tabella delle capacità

| Capacità | Claude Code | Codex CLI | Antigravity CLI |
|---|---|---|---|
| Uscita in streaming | Sì | Sì | Sì |
| Controllo degli strumenti | Per singolo strumento | Solo livello di isolamento | Incerto |
| Uscita strutturata | Sì | Sì | Sì |
| Immagini in ingresso | Incerto | Sì | Incerto |
| MCP per singola esecuzione | Sì | Incerto | Incerto |
| Ripresa della sessione | Sì | Sì | Sì |
| Costo riportato | Sì | No, solo utilizzo | Incerto |

## Ancora da fare per chiudere 0.2

- Provare `codex exec --json` su questo computer e salvare un esempio reale di uscita. Richiede il consenso dell'utente, perché consuma l'abbonamento.
- Claude Code e Antigravity CLI non sono installati su questo computer: la prova sul campo è rimandata a quando lo saranno.

## Prova di un modello locale (attività 0.2)

Fatta il 9 dicembre 2026 su questo computer con Ollama e il modello llama3.2 (3 miliardi di parametri, 2 GB), attraverso l'indirizzo compatibile OpenAI `http://localhost:11434/v1`. Lo script è [scripts/prova-modello.mjs](../scripts/prova-modello.mjs) e si può rieseguire su qualsiasi modello o servizio. La prova è stata eseguita una sola volta: i risultati sul comportamento del modello possono variare da un'esecuzione all'altra.

### Il protocollo

| Funzione | Esito |
|---|---|
| Elenco dei modelli installati | Funziona |
| Risposta a una richiesta, con utilizzo riportato | Funziona |
| Streaming | Funziona, 30 frammenti per una risposta breve |
| Uso degli strumenti (chiamata, risultato, risposta finale) | Funziona |
| Uscita strutturata secondo uno schema | Funziona |

Un solo connettore compatibile OpenAI basta quindi per l'AI in locale con Ollama. LM Studio e i servizi a chiave non sono stati provati.

### Il comportamento di questo modello

- **Non segue istruzioni semplici.** Alla richiesta di rispondere con una sola parola precisa ha risposto con un'altra. Con istruzioni di sistema che imponevano l'inglese ha risposto in italiano.
- **Usa lo strumento ma riporta male il risultato.** Ha chiamato lo strumento giusto con l'argomento giusto, poi ha trasformato "nebbia" in "nuvole".
- **Rispetta lo schema dell'uscita strutturata.**
- **Tempi.** La prima risposta ha richiesto circa 20 secondi, compreso il caricamento del modello in memoria; le successive da 2 a 5 secondi.

### Conseguenze per il progetto

- Il rischio "i modelli locali piccoli lavorano male" è confermato, e riguarda già le istruzioni, non solo gli strumenti.
- La tabella delle capacità deve distinguere ciò che il protocollo permette da ciò che il modello sa fare davvero. La seconda parte si misura solo con prove come questa.
- L'app dovrebbe offrire una "prova del modello" eseguibile dall'utente, che riusa questo script e dice in chiaro per quali template il modello è adatto.
- L'attesa del primo caricamento va annunciata allo screen reader, altrimenti sembrano venti secondi di silenzio.
- Per la creazione da descrizione (attività 2.16) serve un modello più capace di questo.

