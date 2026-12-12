# Configurazione guidata e schermata Progetti — design

Data: 2026-12-12. Stato: in approvazione.

## Perché

Dopo il restyle sul modello di Tassello l'utente ha fatto i primi test: va molto meglio, ma manca l'accoglienza.
- Al primo avvio Arnia apre un progetto d'esempio e la configurazione (lingua, esperienza, aspetto, servizio AI) va cercata nei menu.
- Una volta dentro non c'è modo di vedere i propri progetti, crearne, rinominarli o eliminarli: i progetti sono file `.arnia.json` sparsi, e "Apri recente" mostra solo gli ultimi 8.

Chi apre Arnia la prima volta deve partire senza perdersi, e dopo deve ritrovare il proprio lavoro. Vale per chi guarda e per chi usa uno screen reader, allo stesso modo.

## Obiettivi

1. Una **configurazione guidata** al primo avvio, in 5 passi saltabili.
2. Una **schermata Progetti** che mostra tutti i progetti della cartella di Arnia e permette di crearli, aprirli, rinominarli, duplicarli ed eliminarli.
3. I progetti vivono in **una cartella di Arnia** (decisione dell'utente).

## Non obiettivi

- Nessuna sincronizzazione o condivisione dei progetti.
- Nessuna cartella dentro la cartella (niente sottocartelle o etichette): un elenco piatto.
- Nessun cambiamento all'editor, al motore o alle automazioni oltre a quanto serve qui.
- Nessuna nuova dipendenza.

## Anti-obiettivi (sarebbe un fallimento anche se funziona)

- Perdere un progetto: un file eliminato va nel cestino del sistema, mai cancellato per sempre; i progetti esistenti fuori dalla cartella non spariscono.
- Una configurazione guidata che blocca: deve sempre potersi saltare, passo per passo o tutta.
- Uno screen reader che al primo avvio si trova nell'esperienza visiva senza sapere come cambiarla.
- L'interfaccia che può scrivere in un percorso qualsiasi: oggi può scrivere solo nei file scelti in una finestra di sistema, e così resta (vedi Sicurezza).

## Vincoli

- Stile: DESIGN.md (riquadri sulla fuga, carattere di sistema, miele unico accento, pulsante principale pieno).
- Accessibilità: stessi standard del resto (WCAG 2.2 AA, axe senza violazioni, colori forzati, zoom 200%, nessun movimento nell'esperienza essenziale). Ogni pagina ha un titolo `h1` o `h2` che riceve il focus quando si arriva.
- Testi in italiano e in inglese in `i18n.ts`.
- Node 24; nessuna CI remota: tutto verificato in locale (unitarie, e2e Playwright con axe, schermate).
- Il lavoro tocca anche `src/main`, `src/preload` e `src/shared` (le sessioni che li possedevano sono archiviate).

## Approcci considerati

- **A. Schermate nella finestra (scelto dall'utente).** La finestra principale ha tre pagine: Benvenuto (configurazione guidata), Progetti, Editor. Più lavoro (passaggio tra pagine, prove per ognuna), ma è come si presentano le applicazioni vere ed è coerente con Tassello.
- **B. Finestre di dialogo.** Configurazione guidata come catena di finestre, Progetti come finestra grande sopra l'editor. Più veloce e riusa Dialog.tsx, ma sembra una serie di avvisi e la tabella è stretta.
- **C. Finestra separata di benvenuto.** Scartata: il focus che salta tra finestre confonde lo screen reader e serve più lavoro nel processo principale.

## Il design

### Le tre pagine

`App` decide quale pagina mostrare: `'welcome' | 'projects' | 'editor'`. È stato dell'interfaccia, non un'impostazione.

All'avvio:
1. Se la configurazione guidata non è mai stata completata né saltata (`settings.onboarded === false`) → **Benvenuto**.
2. Altrimenti, se c'è una bozza da recuperare → **Editor** con la bozza (come oggi).
3. Altrimenti, se l'ultimo progetto aperto esiste ancora nella cartella → **Editor** con quel progetto.
4. Altrimenti → **Progetti**.

Quando la pagina cambia, il focus va sul titolo della nuova pagina e un annuncio cortese dice dove si è ("Progetti", "Benvenuto in Arnia, passo 1 di 5").

Nell'Editor la barra in alto ha un pulsante nuovo **Progetti** (icona elenco) prima di "Tutti i comandi"; c'è anche il comando "Progetti" nell'elenco dei comandi, nel menu File e con la scorciatoia `Mod+Shift+K` *(decisione mia: `Mod+Shift+H` è già della Cronologia)*. Se il progetto ha modifiche non salvate, prima di lasciare l'editor vale la stessa domanda di oggi (Salva / Non salvare / Annulla).

### Pagina Benvenuto (configurazione guidata)

Un riquadro centrato, largo al massimo 40rem, sulla fuga. In alto "Passo N di 5" e il titolo del passo (`h1`). In basso: **Indietro** (piatto, assente al passo 1), **Salta questo passo** (piatto), **Avanti** (pieno in miele; all'ultimo passo diventa **Inizia**). Sotto, un collegamento discreto **Salta la configurazione**. Esc non chiude niente (non è una finestra di dialogo).

Ogni scelta si applica subito (la lingua cambia i testi, l'esperienza cambia la grafica, il tema cambia i colori), così chi sceglie vede o sente l'effetto. "Salta" lascia il valore attuale.

1. **Lingua.** Gruppo di scelte: Come il sistema, Italiano, English. → `settings.lang`.
2. **Esperienza.** Due scelte con una riga di spiegazione: Visiva (per chi guarda: diagramma animato) ed Essenziale (pensata per gli screen reader: niente movimento). Se il sistema dice che è attivo uno screen reader, la scelta proposta è Essenziale e una frase lo dice ("Ho visto che usi uno screen reader…"); altrimenti nessuna delle due è proposta e si sceglie. → `settings.ui`.
   *Decisione mia, dalla revisione:* Arnia forza il supporto all'accessibilità di Chromium all'avvio (`src/main/index.ts`), quindi `app.isAccessibilitySupportEnabled()` è sempre vero e non serve. Il rilevamento legge i segnali del sistema: su Mac l'impostazione di VoiceOver (`com.apple.universalaccess`, `voiceOverOnOffKey`), su Windows il flag di sistema `SPI_GETSCREENREADER` (che NVDA, JAWS e l'Assistente vocale impostano), letto senza dipendenze nuove. Se la lettura non riesce, si comporta come "non rilevato": nessuna proposta, la scelta resta libera. Il passo è il secondo, subito dopo la lingua, ed è accessibile in tutte e due le esperienze.
3. **Aspetto.** Tema (Come il sistema, Chiaro, Scuro) e dimensione del testo (Normale, Grande, Più grande). → `settings.theme`, `settings.textSize`.
4. **Servizio AI.** All'arrivo Arnia controlla se Ollama risponde sul computer (lo stesso controllo che fa oggi l'elenco dei modelli).
   - Se risponde: "Ollama è sul tuo computer, con N modelli" e la scelta proposta è usarlo.
   - Se no: due scelte, "Un servizio online con una chiave" (mostra i campi già esistenti del servizio: preset, chiave, prova) oppure "Lo faccio dopo". Un collegamento spiega come installare Ollama.
   - La prova della chiave usa la stessa funzione di oggi; il risultato si annuncia.
5. **Primo progetto.** Tre scelte: Apri l'esempio guidato ("Assistente", quello che Arnia apre oggi al primo avvio; proposta; se nella cartella c'è già un progetto nato dall'esempio si riapre quello invece di farne un'altra copia), Comincia da un progetto vuoto, Parti da un modello (apre la scelta dei modelli già esistente). **Inizia** crea il progetto nella cartella e apre l'Editor.

Completare o saltare tutto imposta `settings.onboarded = true`. La configurazione guidata si può riaprire dal menu Aiuto: **Configurazione guidata** (con `onboarded` già vero, l'ultimo passo diventa "Torna ai progetti").

### Pagina Progetti

Barra in alto come nell'editor ma ridotta: marchio, titolo "Progetti", e a destra **Nuovo progetto** (pieno in miele) e **Apri da un'altra posizione**. In basso la stessa barra di stato (Esperienza, Automazioni, Impostazioni).

Il centro è un riquadro con:
- un campo **Cerca un progetto** che filtra per nome;
- la tabella dei progetti, ordinata per ultima modifica: colonne **Nome**, **Ultima modifica** (data relativa: "oggi 18:40", "ieri", "3 dic"), **Moduli** (numero). Le frecce scorrono le righe, Invio apre, una riga scelta ha lo sfondo `--accent-soft` e il bordo. La stessa navigazione da tastiera della tabella delle automazioni;
- sotto la tabella, le azioni sulla riga scelta, pulsanti piatti in fila: **Apri**, **Rinomina** (F2), **Duplica**, **Elimina** (Canc). Elimina chiede conferma ("Spostare «X» nel cestino?") e sposta il file nel cestino del sistema.

Se la cartella è vuota: un riquadro "Ancora nessun progetto" con **Nuovo progetto** e **Apri l'esempio**.

**Nuovo progetto** chiede il nome (campo obbligatorio, proposta "Nuovo progetto", poi "Nuovo progetto 2"…) e come partire: Vuoto, Da un modello, Da una descrizione — gli stessi tre di oggi. Il file nasce subito nella cartella e si apre l'Editor.

**Apri da un'altra posizione** apre la finestra di sistema, **copia** il file nella cartella (se il nome c'è già, aggiunge " 2") e lo apre. L'originale non si tocca.

Il nome mostrato è il campo `name` del progetto; il nome del file deriva dal nome (minuscole, trattini, `.arnia.json`), e un rinomina cambia entrambi. Due progetti non possono avere lo stesso nome di file: si aggiunge un numero.

### La cartella dei progetti

- Predefinita: `Documenti/Arnia` (`app.getPath('documents')/Arnia`), creata quando serve.
- Si cambia nelle Impostazioni (**Cartella dei progetti**: Cambia…, con la finestra di sistema). Cambiare cartella non sposta i file: mostra quelli della nuova.
- **Migrazione una volta sola:** al primo avvio con questa versione, i file dell'elenco dei recenti che esistono e stanno fuori dalla cartella si **copiano** nella cartella (gli originali restano). Un annuncio nella pagina Progetti lo dice una volta ("Ho copiato qui 3 progetti che avevi aperto di recente"). *Decisione mia, dalla revisione:* dopo la copia l'elenco dei recenti punta alle copie, così non si continua a modificare l'originale mentre Progetti mostra una copia vecchia; da allora "Apri recente" elenca solo progetti della cartella (gli ultimi aperti).
- **Cambiare cartella con un progetto aperto** *(decisione mia)*: il progetto aperto continua a salvarsi dov'è finché non lo chiudi (il suo percorso resta autorizzato come oggi); la pagina Progetti mostra già la cartella nuova. Una bozza da recuperare di un progetto della cartella vecchia si recupera nello stesso modo.
- Il menu File cambia: **Nuovo progetto** e **Apri** portano alla pagina Progetti (Nuovo con il nome già chiesto); **Apri recente** resta come oggi; **Salva** salva nel file della cartella senza chiedere; **Salva con nome** diventa **Salva una copia…** (finestra di sistema, fuori dalla cartella, per esportare).

### Impostazioni nuove

In `Settings` (`src/shared/settings.ts`):
- `onboarded: boolean` — predefinito `false`. Le installazioni esistenti con un `settings.json` già presente partono con `true` *(decisione mia: chi usa già Arnia non deve rivedere il benvenuto)*.
- `projectsDir: string | null` — `null` vuol dire la predefinita.
- `lastProject: string | null` — nome del file dell'ultimo progetto aperto nella cartella.
- `migrated: boolean` — la migrazione dei recenti è già stata fatta.

### Il processo principale (nuove funzioni)

Nuovi gestori, in un file nuovo `src/main/projects.ts`, esposti dal preload come `window.arnia.projects.*`:
- `list()` → `{ file, name, modified, modules }[]` dei `.arnia.json` nella cartella (il nome e il numero di moduli letti dal file; un file illeggibile appare con il nome del file e "non leggibile").
- `create(name, text)` → `{ file }`; `open(file)` → `{ file, text }`; `save(file, text)`; `rename(file, newName)` → `{ file }`; `duplicate(file)` → `{ file }`; `trash(file)` (con `shell.trashItem`); `importFrom()` → finestra di sistema e copia; `dir()` e `chooseDir()`.
- `screenReader()` → `app.isAccessibilitySupportEnabled()` (vero su Mac con VoiceOver e su Windows quando c'è uno screen reader).

### Sicurezza

L'interfaccia non passa mai percorsi: passa solo **nomi di file** della cartella. Il processo principale rifiuta un nome con separatori, `..`, o che non finisca in `.arnia.json`, e risolve il percorso solo dentro la cartella. Le funzioni di oggi basate sulle finestre di sistema restano per "Apri da un'altra posizione" e "Salva una copia".

### Automazioni

Le automazioni conservano una propria copia del progetto (`snapshot`, `src/main/handlers/automations.ts`): rinominare o eliminare un file di progetto non le tocca e non serve avvisare.

### Identità e provenienza dei progetti *(decisioni mie, dalla revisione)*

- **Identificativo.** I permessi su cartelle e strumenti sono legati a `project.id` (`src/main/grants.ts`, `gate.ts`), e oggi ogni progetto vuoto nasce con lo stesso `id`. Da ora: un progetto **nuovo, duplicato o importato** riceve un `id` nuovo e unico, così non eredita i permessi di un altro; un progetto **migrato** tiene il suo, perché è lo stesso progetto spostato. Il legame tra un modello e la sua automazione suggerita, che oggi passa per `project.id` (`useEditorAutomations.tsx`), passa a un campo nuovo facoltativo del progetto, `template` (l'identificativo del modello da cui è nato); anche l'esempio guidato si riconosce da quel campo.
- **Provenienza.** Arnia ricorda, per ogni file, se l'ha salvato lei su questo computer o se è arrivato da fuori (`src/main/origins.ts`), e prima di eseguire un progetto arrivato da fuori chiede conferma. Una copia nella cartella (migrazione o "Apri da un'altra posizione") **eredita** la provenienza dell'originale: fidata solo se l'originale lo era. Un progetto creato o duplicato da Arnia è fidato.

## Prove

- Unitarie: la scelta della pagina all'avvio (i 4 casi); id nuovo per nuovo/duplicato/importato e id conservato per migrato; la provenienza ereditata dalla copia; il rilevamento dello screen reader che, se fallisce, non propone niente; il nome del file da un nome e i duplicati numerati; la validazione dei nomi di file nel processo principale (separatori, `..`, estensione); la migrazione dei recenti (copia, non sposta; una volta sola); ogni passo del benvenuto applica l'impostazione e "Salta" la lascia.
- e2e (Playwright, cartella temporanea via variabile d'ambiente di sviluppo): primo avvio → benvenuto → 5 passi → editor con l'esempio; Progetti: crea, rinomina, duplica, elimina (nel cestino finto in prova), apri; axe chiaro e scuro su Benvenuto e Progetti, nelle due esperienze; zoom 200% senza scorrimento orizzontale; il focus va sul titolo a ogni cambio di pagina; schermate in `test-results/schermate-onboarding/`.

## Lasciato a chi costruisce

- Le parole esatte dei testi (brevi, calde, il passo successivo negli errori, come il resto dell'app).
- L'icona del pulsante Progetti.
- Come mostrare la data relativa in inglese.
