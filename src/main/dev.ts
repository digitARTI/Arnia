// Le variabili d'ambiente ARNIA_* servono solo alle prove in sviluppo. Nell'app installata non valgono:
// nessuno deve poter cambiare cartelle, file o risposte alle conferme con una variabile d'ambiente.
import { app } from 'electron'

/** Il valore di una variabile ARNIA_* in sviluppo; undefined nell'app installata. */
export function devEnv(name: `ARNIA_${string}`): string | undefined {
  return app.isPackaged ? undefined : process.env[name]
}

/** L'indirizzo del server di sviluppo dell'interfaccia: solo fuori dall'app installata. */
export function devServerUrl(): string | undefined {
  return app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL
}
