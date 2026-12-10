// I criteri di sicurezza dei contenuti (CSP) dell'interfaccia. Nell'app installata nulla arriva da fuori
// e l'interfaccia non apre collegamenti; in sviluppo si aggiunge solo il server di sviluppo, per il ricaricamento.

/** La CSP per l'interfaccia. `devUrl` è l'indirizzo del server di sviluppo, solo fuori dall'app installata. */
export function contentSecurityPolicy(devUrl: string | undefined): string {
  if (!devUrl) {
    return "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'"
  }
  const origin = new URL(devUrl).origin
  const socket = origin.replace(/^http/, 'ws')
  // Il server di sviluppo inserisce un piccolo script nella pagina (il ricaricamento di React): serve 'unsafe-inline'.
  return `default-src 'self' ${origin}; script-src 'self' 'unsafe-inline' ${origin}; style-src 'self' 'unsafe-inline' ${origin}; img-src 'self' data: ${origin}; connect-src ${origin} ${socket}; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'`
}
