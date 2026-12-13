// I tipi di scripts/controllo-pacchetto.mjs, per le prove (tests/controllo-pacchetto.test.ts).
export function fileRichiesti(piattaforma: string, arch: string): { file: string[]; avvisi: string[] }
export function cartellaRisorse(appOutDir: string, piattaforma: string, nomeApp: string): string
export function controllaPacchetto(risorse: string, piattaforma: string, arch: string): { mancanti: string[]; avvisi: string[] }
