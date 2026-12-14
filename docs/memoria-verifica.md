# Memoria: la verifica

La Memoria (`docs/superpowers/specs/2026-12-14-memoria-design.md`, piano in
`docs/superpowers/plans/2026-12-14-memoria.md`) è provata in tre modi: le prove automatiche (vitest), la prova completa
sull'app vera (`e2e/memoria.spec.ts`) e l'intero giro delle prove sull'app vera, su Mac Intel e su Windows. Il Mac di
sviluppo (Apple) fa solo prove automatiche, controllo dei tipi e lint: l'app con la finestra si prova altrove.

## La prova completa

`e2e/memoria.spec.ts`: un progetto nella cartella dei progetti, Domanda → Ricordi (quaderno «principale») → Modello
(le istruzioni dai Ricordi) → Risposta. Nessun Salva nella memoria scrive nel quaderno, quindi Arnia salva da sé
richiesta e risposta alla fine di ogni esecuzione riuscita. Il modello è finto e ripete ciò che riceve; l'embedder è
quello vero (`build/modelli`).

1. Aperto il progetto, la sezione Memoria mostra «principale, usato dai moduli, ancora vuoto».
2. Prima esecuzione («Mi chiamo Anna e il mio colore preferito è il verde smeraldo.»): il Registro dice «Nessun
   ricordo dal quaderno principale.», senza «solo per parole»; il modello non riceve nessun involucro `<memory`.
3. Finita l'esecuzione la sezione si rilegge da sola: «principale, 1 ricordo, 1 di prova», e il ricordo è segnato
   «esecuzione dall'editor, prova».
4. Seconda esecuzione («Qual è il mio colore preferito?»): il modello riceve `<memory` con «verde smeraldo»; il
   Registro dice «1 ricordo dal quaderno principale.» e non dice «solo per parole» (la ricerca per significato c'era).
5. «principale, 2 ricordi, 2 di prova»; «Cancella i ricordi delle prove» chiede conferma («Si cancellano per sempre 2
   ricordi di prova.»), annuncia «2 ricordi di prova cancellati da principale.» e la sezione dice «Nessun ricordo in
   questo quaderno.».

## Esiti (14 dicembre 2026)

I commit del Task 8, in ordine: e91fc46 (Registro, documenti, prova completa), 9280a27 (ricordi e pagine web, conferma
dell'archivio, motori chiusi nelle prove), 2bb5b0f (ripresa dopo un arresto, testo «solo per parole»). Dopo vengono il
Task 9 e le correzioni della revisione finale (sotto), che cambiano anche il codice.

**Task 9, prove con i lettori (c4ecd37, 3955bd3, 8b59200, b6b3b20).** Cambiano `src/renderer/src/zones/Memory.tsx`
(i ricordi in una griglia, il fuoco spostato nello stesso disegno che toglie la voce, la riga attiva scelta, il
conteggio dei caratteri fuori dalla descrizione del campo), i testi, lo stile, `tests/memory-zone.test.tsx` e
`e2e/memoria.spec.ts` (cerca la griglia e le righe). Su 8b59200: vitest sul Mac di sviluppo (2078 passate, 1
saltata), tipi e lint puliti; `e2e/memoria.spec.ts` su elitedesk passata; NVDA 2026.3.2 e Grillo su elitedesk, uno
alla volta ([prove-lettori.md](prove-lettori.md), «La sezione Memoria»). b6b3b20 cambia solo i documenti.
VoiceOver: vedi sotto (Task 9, parte 2).

**Correzioni della revisione finale (99a97f3..3fea1f1, poi solo documenti).** I ricordi non contano nel tetto dei 500 MB della
cronologia (`src/engine/retention.ts`, `Store.memoryBytes`); la pulizia tiene i ricordi dei progetti inclusi (Sotto-agente,
ciclo) in un progetto della cartella, in una copia approvata di un'automazione o in un file registrato, e quelli dei
progetti con moduli della memoria aperti o salvati fuori dalla cartella dei progetti (`src/main/memory-sweep.ts`,
`documents-files.ts`, `project-store.ts`, `handlers/automations.ts`); un nome di quaderno che non si può usare si dice
a parole nel Registro e nei Problemi; una prova con un Sotto-agente dentro un Sotto-agente; nella griglia dei ricordi
destra e sinistra passano dal testo ai pulsanti della riga, il limite dei caratteri si annuncia, e se i quaderni non si
rileggono dopo una cancellazione il fuoco va al titolo dei quaderni. Prove su 3fea1f1: vitest sul Mac di sviluppo (2094: 2093 passate, 1 saltata), tipi e lint puliti; su elitedesk, con `npx electron-vite build` di 3fea1f1, `e2e/memoria.spec.ts` e `e2e/tasti.spec.ts` passate tutte e 3 (memoria 4,7 s). Non rifatti: vitest su Windows e oldshark, l'intero giro e2e. Con i lettori non sono
state riprovate le frecce destra e sinistra né l'annuncio del limite.

**Task 9, parte 2: VoiceOver (39850fc, e7527c4, acdb2a1).** Le scene di NVDA e Grillo con VoiceOver sul Mac di prova
(oldshark), più destra e sinistra, il limite dei caratteri e il Registro dopo un'esecuzione
([prove-lettori.md](prove-lettori.md), «VoiceOver»). Due correzioni in `Memory.tsx` (e `Dialog.tsx`, la proprietà
`returnFocus`): confermata un'eliminazione il fuoco va dritto al ricordo vicino, senza passare dalla riga che sparisce
(VoiceOver diceva «vuoto»); una frase uguale alla precedente cambia con uno spazio indivisibile in fondo (VoiceOver
taceva il secondo «Ricordo eliminato.»). e7527c4 svuotava la regione per 30 ms: con VoiceOver non bastava, acdb2a1 lo
sostituisce. Prove su acdb2a1: vitest sul Mac di sviluppo (2096: 2095 passate, 1 saltata), tipi e lint puliti; su
oldshark `npx electron-vite build` e VoiceOver sulle scene toccate (le eliminazioni, la stessa ricerca rifatta) e su
tutte le altre. Non rifatti dopo queste correzioni: `e2e/memoria.spec.ts`, NVDA e Grillo.

**Sull'ultimo commit di codice del Task 8 (2bb5b0f):**

| Dove | Che cosa | Esito |
| --- | --- | --- |
| Mac Apple arm64 (sviluppo), macOS 26 | `npx vitest run`, `npm run -s typecheck`, `npm run -s lint` | 2076: 2075 passate, 1 saltata; tipi e lint puliti |
| Windows 10 x64 (elitedesk), Node 24.21 | `npm run build`, `npx vitest run` | 2076: 2069 passate, 7 saltate; 3 file segnati falliti per il tempo scaduto nella pulizia finale, già noto (vedi sotto) |
| Windows 10 x64 (elitedesk) | `e2e/memoria.spec.ts` e `e2e/tasti.spec.ts` | passate tutte e 3 (memoria 4,9 s), in `npm run build` di 2bb5b0f |

**Sul primo commit (e91fc46), non rifatto dopo:**

| Dove | vitest | `e2e/memoria.spec.ts` | Tutte le prove e2e |
| --- | --- | --- | --- |
| Mac Intel x64 (oldshark), macOS 15.8, Node 24.21 | 2071: 2069 passate, 1 saltata, 1 fallita una volta e passata rieseguita 3 volte (vedi sotto) | passata (9,7 s) | 79: 75 passate, 3 saltate, 1 fallita (`tasti.spec.ts`), corretta e rieseguita: passa |
| Windows 10 x64 (elitedesk) | 2071: 2064 passate, 7 saltate; 4 file con il tempo scaduto nella pulizia finale | passata (9,0 s) | 79: 76 passate, 3 saltate, nessuna fallita (con `tasti.spec.ts` corretto) |

**Non eseguito sugli ultimi commit:** l'intero giro e2e (né su oldshark né su elitedesk) e vitest su oldshark. I due
commit dopo e91fc46 toccano il motore (`run.readLocal`, ripresa), il cancello del principale, il testo di una conferma
e un testo del Registro: coperti dalle prove automatiche, non dalle prove con la finestra, che non li attraversano.
Sul Mac di sviluppo l'app non si avvia mai (regola del progetto).

## Che cosa è venuto fuori

- **F6 e la sezione Memoria**: `e2e/tasti.spec.ts` girava le zone con F6 senza la Memoria, aggiunta dal Task 7
  (`ZONES` in `src/renderer/src/zones/ZoneSection.tsx`: Documenti, poi Memoria). Corretta la prova; rieseguita su
  oldshark, passa.
- **La sezione non si rileggeva dopo un'esecuzione**: i ricordi salvati da un'esecuzione dall'editor comparivano solo
  riaprendo il progetto. Ora la sezione rilegge quaderni e ricordi quando un'esecuzione finisce (`running` in
  `Memory.tsx`, prova in `tests/memory-zone.test.tsx`).
- **«Solo per parole» con un quaderno vuoto**: senza ricordi da richiamare il motore diceva `vectors: 'assenti'`, e il
  Registro avrebbe detto «Cercati solo per parole» anche se la ricerca per significato non serviva. Ora in quel caso
  `vectors` manca, come con la domanda vuota.
- **oldshark, vitest**: `tests/shell.test.tsx` («dal menu Aiuto la configurazione guidata si riapre…») è fallito una
  volta nel giro completo (il titolo non è arrivato in tempo) e passa rieseguito da solo tre volte su tre. Non tocca la
  Memoria: un'attesa troppo corta su un computer più lento.
- **elitedesk, vitest**: `tests/automations-r.test.ts`, `tests/collegamenti.test.ts`, `tests/recovery.test.ts` (e, fino
  a 9280a27, `tests/engine-memory.test.ts`) finiscono con `HookTimeoutError` nella pulizia delle cartelle temporanee
  (`afterAll` di `tests/fixtures/cartelle.ts`, 10 s): su Windows cancellare le cartelle dell'archivio del motore
  appena chiuso è lento. Tutte le prove dentro i file passano. I primi tre falliscono allo stesso modo anche nei giri
  dei rami precedenti su elitedesk (`_prove/vf-vitest.txt`, `_prove/vf3-vitest.txt`). `engine-memory` lasciava
  aperti i suoi motori: ora li chiude dopo ogni prova (`shutdown`), e su elitedesk passa senza tempo scaduto (20
  prove più una nuova, 3,6 s).
- **Ricordi e pagine web**: un richiamo con almeno un ricordo ora conta come lettura di dati del computer
  (`run.readLocal` dal motore al cancello): prima di un sito nuovo l'Agente chiede, come dopo la Conoscenza.
- **Ripresa dopo un arresto**: un'automazione ripresa dopo un arresto riparte nel cancello come «ha letto dati del
  computer» se prima dell'arresto un Ricordi aveva richiamato almeno un ricordo (lo dice il passo salvato nel registro).
  Una ripresa a mano (Ctrl+F5) che tiene un passo di Conoscenza o di Ricordi invece riparte con un cancello nuovo:
  limite scritto in PIANO.md (2.20).
- **«Cancella l'archivio»**: la conferma in «Togli automazioni e avvio all'accesso» ora dice che si cancellano anche i
  ricordi degli agenti.
- Il fallimento noto di `e2e/automazioni.spec.ts:135` (tra mezzanotte e l'una) non si è visto: i giri erano di
  pomeriggio.

## Limiti di questa verifica

- La prova completa usa un modello finto: dice che i ricordi arrivano al modello, non che un modello vero li usi bene.
- NVDA e Grillo sono stati provati con la sezione Memoria su 8b59200 (Task 9, [prove-lettori.md](prove-lettori.md));
  VoiceOver su acdb2a1, compresi destra e sinistra nella griglia, il limite dei caratteri e le note della Memoria nel
  Registro. Queste tre non con NVDA e Grillo, né le ultime correzioni. Aperti: VoiceOver non dice a che riga della
  griglia si è; un annuncio della ricerca a volte si perde sotto il suggerimento di VoiceOver.
- Il pacchetto installato non è stato provato con la Memoria; la prova gira sull'app compilata in `out/`.
