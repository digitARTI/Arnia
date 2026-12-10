// I testi del processo principale (menu, finestre di sistema), in italiano e inglese.
import { app } from 'electron'
import type { Lang } from '../shared/modules'

export const texts = {
  it: {
    file: 'File',
    edit: 'Modifica',
    agent: 'Agente',
    view: 'Vista',
    help: 'Aiuto',
    quit: 'Esci',
    cut: 'Taglia',
    copy: 'Copia',
    paste: 'Incolla',
    selectAll: 'Seleziona tutto',
    zoomIn: 'Ingrandisci',
    zoomOut: 'Riduci',
    zoomReset: 'Dimensione normale',
    devTools: 'Strumenti di sviluppo',
    filter: 'Progetti di Arnia',
    unsaved: 'Salvare le modifiche a {name}?',
    unsavedDetail: 'Se non salvi, le modifiche andranno perse.',
    save: 'Salva',
    discard: 'Non salvare',
    cancel: 'Annulla',
    allow: 'Consenti',
    refuse: 'Rifiuta',
    write: '{module} vuole scrivere il file {path}.',
    writeDetail: 'Inizio del contenuto:\n\n{content}',
    serverTool: '{module} vuole usare lo strumento {tool} del server {server}.',
    serverToolDetail: 'Arnia non può sapere che cosa farà lo strumento. Consenti solo se ti fidi del server.\n\nDati inviati:\n{args}',
    site: '{module} vuole aprire il sito {site}.',
    siteDetail: 'In questa esecuzione sono stati letti file o documenti di questo computer: l’indirizzo potrebbe contenerne una parte e mandarla al sito.\n\nIndirizzo completo:\n{url}',
    serverCommand: 'Aggiungere il server {name}?',
    serverCommandDetail: 'Arnia eseguirà su questo computer il comando qui sotto, con i tuoi permessi. Aggiungilo solo se sai che cosa fa.\n\n{command}',
    serverAlways: 'Consentire sempre lo strumento {tool} del server {server} nel progetto {project}?',
    serverAlwaysDetail: 'Nel progetto {project} lo strumento partirà senza chiedere. Negli altri progetti continuerà a chiedere.\n\nServer: {target}',
    consent: 'Eseguire il progetto {project}?',
    consentDetail: 'Questo progetto non è stato creato né salvato con Arnia su questo computer. Ecco che cosa può fare:\n\n{lines}',
    askNotify: 'Arnia: {module} ti chiede un permesso',
  },
  en: {
    file: 'File',
    edit: 'Edit',
    agent: 'Agent',
    view: 'View',
    help: 'Help',
    quit: 'Quit',
    cut: 'Cut',
    copy: 'Copy',
    paste: 'Paste',
    selectAll: 'Select all',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    zoomReset: 'Actual size',
    devTools: 'Developer tools',
    filter: 'Arnia projects',
    unsaved: 'Save the changes to {name}?',
    unsavedDetail: 'If you don’t save, your changes will be lost.',
    save: 'Save',
    discard: 'Don’t save',
    cancel: 'Cancel',
    allow: 'Allow',
    refuse: 'Refuse',
    write: '{module} wants to write the file {path}.',
    writeDetail: 'Beginning of the content:\n\n{content}',
    serverTool: '{module} wants to use the tool {tool} of the server {server}.',
    serverToolDetail: 'Arnia cannot know what the tool will do. Allow only if you trust the server.\n\nData sent:\n{args}',
    site: '{module} wants to open the site {site}.',
    siteDetail: 'This run has read files or documents of this computer: the address could contain part of them and send it to the site.\n\nFull address:\n{url}',
    serverCommand: 'Add the server {name}?',
    serverCommandDetail: 'Arnia will run the command below on this computer, with your permissions. Add it only if you know what it does.\n\n{command}',
    serverAlways: 'Always allow the tool {tool} of the server {server} in the project {project}?',
    serverAlwaysDetail: 'In the project {project} the tool will run without asking. In other projects it will keep asking.\n\nServer: {target}',
    consent: 'Run the project {project}?',
    consentDetail: 'This project was not created or saved with Arnia on this computer. This is what it can do:\n\n{lines}',
    askNotify: 'Arnia: {module} is asking your permission',
  },
} as const

export type Texts = (typeof texts)[Lang]

/** La lingua del sistema, quando le impostazioni dicono "come il sistema". */
export function appLang(): Lang {
  return app.getLocale().toLowerCase().startsWith('it') ? 'it' : 'en'
}

/** Sostituisce {chiave} con i valori dati; le chiavi mancanti diventano vuote. */
export const fill = (text: string, values: Record<string, unknown>): string =>
  text.replace(/\{(\w+)\}/g, (_, key: string) => (typeof values[key] === 'string' ? (values[key] as string) : ''))
