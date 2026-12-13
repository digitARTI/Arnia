# Formato del file di progetto

Un progetto di Arnia è un file di testo JSON con estensione `.arnia.json`. È pensato per essere letto anche da una persona e confrontato riga per riga tra due versioni.

La definizione eseguibile è in [src/shared/project.ts](../src/shared/project.ts). Tre esempi validi sono nella cartella [examples](../examples).

## Campi

| Campo | Contenuto |
|---|---|
| `format` | Sempre `arnia.project`. Serve a riconoscere il file |
| `version` | Versione del formato. Ora è 2 |
| `id` | Identificativo del progetto: lettere minuscole, cifre e trattini |
| `name` | Nome letto dall'interfaccia |
| `description` | Descrizione di una riga |
| `modules` | Elenco dei moduli |
| `connections` | Elenco dei collegamenti tra moduli |
| `permissions` | Permessi e limiti dell'agente |
| `tests` | Facoltativo. Casi di prova: per ognuno `name`, `inputs` (il testo per ogni modulo Ingresso), `contains` ed `excludes` (parole separate da virgola) |
| `documents` | Facoltativo. Le cartelle collegate ai Documenti: `folders`, un elenco di `{"path": "...", "recursive": true}`. I file caricati non stanno nel progetto: si trovano per `id` |
| `variables` | Facoltativo. Testi con un nome (`{"negozio": "Ferramenta Rossi"}`), richiamati nei moduli come `{{negozio}}`. I valori sono testi |

Ogni modulo ha `id`, `type` (il tipo definito nel contratto dei moduli), `name` e `config` (i valori dei suoi campi).

Ogni collegamento ha `from` e `to`, ciascuno con `module` (identificativo del modulo) e `port` (identificativo della porta).

I permessi sono `folders` (cartelle accessibili), `tools` (strumenti consentiti), `maxSteps` (limite di passi), `maxCostUsd` (limite di spesa, oppure `null`) e `maxMinutes` (durata massima).

## Regole

- **Nessuna posizione sul diagramma.** La disposizione la calcola l'app. Un file che contiene coordinate viene rifiutato.
- **Nessun campo sconosciuto.** Un campo non previsto fa rifiutare il file, così gli errori di battitura non passano inosservati.
- **Nessuna chiave o segreto.** Le chiavi sono cifrate dal sistema operativo nella cartella dei dati dell'app; il file di progetto contiene solo l'identificativo del servizio. Su un altro computer il servizio va scelto di nuovo.
- **Scrittura stabile.** L'app scrive sempre i campi nello stesso ordine, con rientro di due spazi e una riga vuota finale. Un file aperto e salvato senza modifiche resta identico.

## Caricamento e validazione

Il caricamento avviene in due tempi distinti.

1. **Forma del file** (`loadProject`). Controlla formato, versione e campi. Gli esiti negativi sono tre: non è un progetto, è di una versione più recente dell'app, oppure non è valido.
2. **Senso del progetto** (`validate` in [src/shared/graph.ts](../src/shared/graph.ts)). Controlla identificativi doppi, tipi di modulo sconosciuti, campi obbligatori vuoti, ingressi obbligatori non collegati, troppi collegamenti sullo stesso ingresso, collegamenti rotti, tipi incompatibili e cicli. Ogni problema ha un codice e indica modulo e campo, così l'elenco Problemi può portare il focus nel punto da correggere.

Un progetto con problemi di senso si apre comunque: è normale durante la costruzione. Non si può però eseguire.

## Migrazione tra versioni

- Quando il formato cambia, `version` aumenta di uno e si aggiunge una funzione di migrazione dalla versione precedente.
- All'apertura l'app applica in sequenza tutte le migrazioni necessarie e poi valida il risultato.
- Un file di versione più recente dell'app non viene aperto: l'app chiede di aggiornarsi e non tocca il file.
- Il file originale non viene mai riscritto all'apertura. La versione nuova viene scritta solo al primo salvataggio.
