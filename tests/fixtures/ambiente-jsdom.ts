// L'ambiente jsdom delle prove, senza canvas. pdfjs-dist (i Documenti) installa @napi-rs/canvas come dipendenza
// facoltativa, e jsdom lo carica da solo se lo trova: con un canvas vero axe misura i testi in un altro modo
// (label-content-name-mismatch sulle opzioni del catalogo dei moduli) e le prove si allontanano dal browser che
// simulano. Qui jsdom non lo trova, come prima dei Documenti. Vale solo per le prove: l'app non usa jsdom.
import Module from 'node:module'
import { builtinEnvironments, type Environment } from 'vitest/runtime'

type Load = (request: string, ...rest: unknown[]) => unknown
const loader = Module as unknown as { _load: Load }

const ambiente: Environment = {
  ...builtinEnvironments.jsdom,
  name: 'jsdom-senza-canvas',
  async setup(global, options) {
    const original = loader._load
    loader._load = function (this: unknown, request: string, ...rest: unknown[]) {
      if (request === '@napi-rs/canvas') throw Object.assign(new Error("Cannot find module '@napi-rs/canvas'"), { code: 'MODULE_NOT_FOUND' })
      return original.call(this, request, ...rest)
    }
    try {
      return await builtinEnvironments.jsdom.setup(global, options)
    } finally {
      // jsdom ha già deciso (utils.Canvas resta null): il caricamento torna quello di Node.
      loader._load = original
    }
  },
}

export default ambiente
