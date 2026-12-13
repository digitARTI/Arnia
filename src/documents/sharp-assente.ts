// Al posto di `sharp` (che transformers.js importa per le immagini): i Documenti leggono solo testo, e così il
// pacchetto non porta libvips. Se qualcosa provasse a usare le immagini, l'errore lo dice.
const assente = (): never => {
  throw new Error('sharp non è incluso in Arnia: i Documenti non elaborano immagini con transformers.js')
}
export default new Proxy(assente, { get: () => assente, apply: () => assente() })
