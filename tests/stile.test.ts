// Il foglio di stile sul modello di Tassello (docs/superpowers/specs/2026-12-12-restyle-tassello-design.md):
// base neutra, il miele unico accento, carattere di sistema, focus evidente, colori forzati supportati.
import { readFileSync } from 'node:fs'
import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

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

  it('gli indicatori in miele reggono 3:1 anche di giorno: zona corrente e cella scelta usano il miele scuro', () => {
    expect(css).toMatch(/section\[data-current\]\s*\{[^}]*var\(--accent-text\)/)
    expect(css).toMatch(/\.telaino-cell\.is-selected \.cell-rim\s*\{[^}]*stroke:\s*var\(--accent-text\)/)
  })

  it('i pulsanti dei Problemi sono allineati a sinistra e non cambiano misura sotto il mouse', () => {
    expect(css).toMatch(/\.problems button\s*\{[^}]*justify-content:\s*flex-start/)
    expect(css).not.toMatch(/\.problems button:hover\s*\{[^}]*padding/)
  })

  it('il gruppo dei comandi in alto non eredita il rientro dei gruppi dell’albero', () => {
    expect(css).toMatch(/\[role='group'\]\.bar-actions/)
  })

  it('una regione che parla non sparisce con display: none quando è vuota: lo screen reader non la sentirebbe più', () => {
    // Le classi degli elementi con role="status", role="alert" o aria-live, lette dai componenti.
    const dir = resolve(__dirname, '../src/renderer/src')
    const files = (readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith('.tsx'))
    const classes = new Set<string>()
    for (const f of files) {
      const source = readFileSync(join(dir, f), 'utf8')
      for (const tag of source.match(/<\w+[^>]*(role="(status|alert)"|aria-live=)[^>]*>/g) ?? []) {
        for (const c of tag.match(/className="([^"]*)"/)?.[1].split(/\s+/) ?? []) classes.add(c)
      }
    }
    expect(classes.size).toBeGreaterThan(0)
    const hiding = [...css.matchAll(/([^{}]+)\{[^}]*display:\s*none[^}]*\}/g)].map((m) => m[1].trim())
    for (const c of classes) {
      expect(hiding.filter((selector) => new RegExp(`\\.${c}(?![\\w-])`).test(selector)), c).toEqual([])
    }
  })
})
