# Prove con gli screen reader: Grillo e NVDA

Arnia è stata ascoltata su Windows (elitedesk) con NVDA e con Grillo, una scena alla volta, premendo tasti veri.
Per ogni passo si è registrato che cosa ha detto il lettore e, dalla porta di debug di Chromium, dov'era davvero il
fuoco, quale finestra era aperta e che cosa c'era nelle regioni che parlano. Prima giro: 13 dicembre 2026.

Le scene: zone (F6), Struttura, modifiche (aggiungi, rinomina, duplica, elimina, annulla, sposta, collega), finestre
(Tutti i comandi, Impostazioni, Guida), Proprietà e campi, esecuzione, approvazione umana, progetto ricevuto,
pagina Progetti, configurazione guidata, pannello Automazioni, Esc nelle finestre.

## Difetti di Arnia trovati e corretti

| Che cosa si sentiva | Perché | Prova |
|---|---|---|
| Dopo «Aggiungi modulo» il fuoco tornava sul modulo di partenza, e il nome nuovo finiva al modulo sbagliato con F2 | Due ritorni del fuoco a finestra chiusa (quello della finestra e quello dell'editor) arrivavano dopo la richiesta di fuoco sul modulo nuovo | `e2e/lettori.spec.ts` |
| Grillo troncava «Modulo duplicato…», «…eliminato», «…spostato» | L'annuncio partiva prima che il fuoco si spostasse | `tests/lettori.test.tsx` |
| «Collega» senza scelte diceva solo «Annulla, pulsante» | La frase che spiega non era la descrizione della finestra | `tests/lettori.test.tsx` |
| Le scorciatoie del pannello Automazioni dicevano solo «Ho capito» | Come sopra | `tests/panel.test.tsx` |
| In «Tutti i comandi» si sentiva «33 risultati, 6 risultati, 2 risultati» | Il conteggio cambiava a ogni lettera | `tests/lettori.test.tsx` |
| In «Aggiungi modulo» NVDA non diceva mai il numero dei risultati | La riga spariva con `display: none` quando era vuota: non era una regione che parla | `tests/stile.test.ts` |
| Ctrl+Invio non approvava da un pulsante della finestra di approvazione | Il tasto era legato solo al campo di testo | `tests/approval.test.tsx` |
| Progetti chiesto sulla pagina Progetti: fuoco perso | La pagina si ridisegnava e nessuno rimetteva il fuoco | `tests/shell.test.tsx` |
| Sulla pagina Progetti, Ctrl+N e poi Esc: fuoco perso | La finestra non sapeva più da dove si era partiti | `tests/shell.test.tsx` |
| Il Registro si riempiva di «Zona Proprietà», «Zona Registro»… | Ogni F6 finiva nella cronologia degli annunci | `tests/lettori.test.tsx` |

Trovato nello stesso giro, nelle prove della finestra vera: un file arrivato subito dopo l'attivazione di
un'automazione su cartella poteva essere preso per uno già presente e ignorato (`tests/trigger-file.test.ts`).

## Come si comportano i lettori (non difetti di Arnia)

- **NVDA ed Esc.** In un campo, in un elenco o su una scheda NVDA è in modalità focus: il primo Esc lo riporta alla
  modalità navigazione (solo un suono) e non arriva ad Arnia; il secondo chiude la finestra. Provato anche con la
  finestra dentro `role="application"`, con `aria-modal` e come `alertdialog`: non cambia. Su un pulsante basta un Esc.
- **Grillo** non dice il nome delle regioni entrando con F6, né il titolo e la descrizione delle finestre di dialogo
  (NVDA sì), e con le frecce non legge un testo in `role="document"` (la finestra «Che cosa può fare»).

## Rifare le prove

Il banco di prova sta fuori dal progetto (è legato a elitedesk, a NVDA installato e alla copia di Grillo):
un'attività pianificata nella sessione grafica avvia il lettore e Arnia, preme i tasti e scrive un passo per riga.
Grillo e NVDA si provano uno alla volta, mai insieme.
