// Il foglio di stile sul modello di Tassello (docs/superpowers/specs/2026-12-12-restyle-tassello-design.md):
// base neutra, il miele unico accento, carattere di sistema, focus evidente, colori forzati supportati.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const css = readFileSync(resolve(__dirname, '../src/renderer/src/style.css'), 'utf8')
const count = (needle: string) => css.split(needle).length - 1

describe('foglio di stile', () => {
  it('non usa più i vecchi gettoni', () => {
    expect(css.match(/--(honey|shell|pollen|wax|frame|ground|ink)\b[\w-]*/g)).toBeNull()
  })

  it('non carica font', () => {
    expect(css).not.toMatch(/@font-face/)
    expect(css).not.toMatch(/\.woff2/)
  })

  it('ha i gettoni nuovi in chiaro e in scuro', () => {
    for (const token of ['--grout:', '--surface:', '--accent:', '--accent-text:', '--focus:', '--text:', '--line-strong:']) {
      expect(count(token), token).toBeGreaterThanOrEqual(2)
    }
  })

  it('il focus è di 3px nel colore del focus', () => {
    expect(css).toContain('outline: 3px solid var(--focus)')
  })

  it('resta il supporto ai colori forzati', () => {
    expect(css).toContain('@media (forced-colors: active)')
  })

  it('la radice non fissa la dimensione del testo, la base sta su body', () => {
    const root = css.match(/:root\s*\{[^}]*\}/)?.[0] ?? ''
    expect(root).not.toMatch(/font-size:\s*13px/)
    expect(css).toMatch(/body\s*\{[^}]*font-size:\s*0\.8125rem/)
  })
})
