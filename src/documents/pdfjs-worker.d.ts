// Il gestore del worker di pdf.js non ha tipi: serve solo come modulo da mettere in globalThis.pdfjsWorker
// (extract.ts).
declare module 'pdfjs-dist/legacy/build/pdf.worker.mjs' {
  export const WorkerMessageHandler: unknown
}
