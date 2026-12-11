# Tappa 3: le rifiniture del motore e del principale

Che cosa chiude le voci di codice rimaste aperte nei resoconti dei pacchetti della tappa 3 (C, F, O, HT, W, P e i due giri di collegamenti), nel motore e nel processo principale. Ramo `claude/clever-euclid-0897c4`, da `main` 0a1e904.

## Per l'interfaccia (sessione "rifiniture dell'interfaccia")

Due voci portano dati nuovi che l'interfaccia deve mostrare. Il protocollo è già in `src/shared/protocol.ts`; il principale e il motore li mandano.

### Rischio di ciclo (voce 2)

- **Dove arriva.** Ogni automazione su cartella in `automations:list` ha `cycleRisk: string[]`: le cartelle in cui il progetto scrive o sposta file (Agente con "Scrive file", Salva file, Sposta file, anche nei progetti inclusi) e che si sovrappongono alla cartella osservata, perché ci stanno dentro oppure la contengono. Vuoto: nessun rischio. Manca per gli altri inneschi.
- **Che cosa mostrare.** Tra i Problemi dell'automazione, una riga per l'insieme, per esempio: "Questa automazione scrive o sposta file nella cartella che osserva (…): ogni file nuovo può farla ripartire. Arnia ignora i file che scrive lei, e si ferma dopo il numero massimo di esecuzioni al giorno." Le cartelle si leggono per intero. Non è un errore: l'automazione resta accesa.
- **La finestra di sistema** dell'attivazione lo dice già da sé (principale), con la stessa informazione: l'interfaccia non deve fare altro lì.

### Sospensioni e risvegli (voce 15)

- **Dove arriva.** Nuovo canale del principale **`history:system`**, con `{ from?: number, to?: number, limit?: number }` (ms; `limit` da 1 a 500, predefinito 100). Risponde `{ ok: true, items: { at, event, detail }[] }`, dal più recente, oppure `{ ok: false, code: 'invalid' | 'engine-stopped' | 'timeout' }`. Nel preload va aggiunto, per esempio, `systemEvents(filter)`.
- **Gli eventi.** `suspend` (il computer va in sospensione), `resume` (si risveglia), `timezone` (`detail`: il fuso nuovo, per esempio `Asia/Tokyo`), `start` (il motore è partito: Arnia aperta, o motore riavviato), `stop` (`detail`: il motivo, per esempio `quit`). Lo sblocco dello schermo non lascia righe.
- **Che cosa mostrare.** Nella Cronologia, tra le esecuzioni dello stesso periodo, righe di sistema in parole: "Computer in sospensione", "Computer di nuovo attivo", "Fuso orario cambiato in Asia/Tokyo", "Arnia avviata", "Arnia chiusa". Spiegano un orario saltato o un recupero. Le righe non sono esecuzioni: non si aprono e non hanno "Esegui di nuovo". Un filtro per automazione le nasconde.
