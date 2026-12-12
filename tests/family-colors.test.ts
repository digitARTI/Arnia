// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { FAMILIES } from '../src/shared/families'

const css = readFileSync(join(__dirname, '../src/renderer/src/style.css'), 'utf8')

/** Le proprietà di un blocco che comincia con `selector {`. */
function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`manca ${selector}`)
  const body = css.slice(start, css.indexOf('}', start))
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2].toLowerCase()]))
}
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

const themes = { giorno: block(':root'), sera: block("  :root:not([data-theme='light'])"), 'sera scelta': block(":root[data-theme='dark']") }

describe('i colori delle famiglie', () => {
  for (const [name, tokens] of Object.entries(themes)) {
    it(`di ${name}: ogni segno si distingue dal suo fondo e dalla superficie`, () => {
      for (const { id } of FAMILIES) {
        const sign = tokens[`--fam-${id}`]
        const soft = tokens[`--fam-${id}-soft`]
        expect(sign, `--fam-${id}`).toBeDefined()
        expect(soft, `--fam-${id}-soft`).toBeDefined()
        expect(contrast(sign, soft), `${id} sul fondo`).toBeGreaterThanOrEqual(3)
        expect(contrast(sign, tokens['--surface']), `${id} sulla superficie`).toBeGreaterThanOrEqual(3)
      }
    })
  }
  it('la sera scelta e la sera del sistema hanno gli stessi colori', () => {
    const pick = (t: Record<string, string>) => Object.fromEntries(Object.entries(t).filter(([k]) => k.startsWith('--fam-')))
    expect(pick(themes['sera scelta'])).toEqual(pick(themes.sera))
  })
})

describe('il filetto della riga scelta', () => {
  // WCAG 1.4.11: la riga scelta si riconosce anche senza fuoco, quindi il filetto regge 3:1 sul suo fondo.
  const rules = [...css.matchAll(/\[aria-selected='true'\][^{]*\{[^}]*inset 3px 0 0 var\((--[\w-]+)\)/g)].map((m) => m[1])
  it('c’è in elenchi e albero', () => {
    expect(rules.length).toBeGreaterThanOrEqual(3)
  })
  for (const [name, tokens] of Object.entries(themes)) {
    it(`di ${name}: il filetto regge 3:1 sul fondo della riga`, () => {
      for (const token of rules) expect(contrast(tokens[token] ?? themes.giorno[token], tokens['--surface-2'] ?? themes.giorno['--surface-2']), token).toBeGreaterThanOrEqual(3)
    })
  }
})
