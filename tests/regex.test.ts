// @vitest-environment node
// Espressioni che non devono bloccare il programma con testi costruiti apposta (ReDoS).
import { pageText } from '../src/main/tools'
import { fill, references } from '../src/shared/variables'

const fast = (work: () => unknown, ms = 300): number => {
  const start = performance.now()
  work()
  return performance.now() - start
}

describe('espressioni lineari', () => {
  it('i richiami {{…}} non rallentano con molte graffe aperte', () => {
    const hostile = `{{${' '.repeat(20_000)}`
    expect(fast(() => references(hostile))).toBeLessThan(300)
    expect(fast(() => fill(hostile, () => 'x'))).toBeLessThan(300)
    expect(fast(() => references('{{a'.repeat(20_000)))).toBeLessThan(300)
  })

  it('i richiami funzionano come prima, spazi compresi', () => {
    expect(references('{{ nome }} e {{primo.campo }} e {{}} e {{ }}').map((r) => r.raw)).toEqual(['nome', 'primo.campo'])
    expect(fill('Ciao {{ nome }}! {{ }}', (ref) => (ref.name === 'nome' ? 'Ada' : undefined))).toBe('Ciao Ada! {{ }}')
  })

  it('il testo di una pagina con tag non chiusi si ricava in tempo lineare', () => {
    expect(fast(() => pageText('<script'.repeat(20_000)))).toBeLessThan(300)
    expect(fast(() => pageText('<!--'.repeat(40_000)))).toBeLessThan(300)
    expect(fast(() => pageText('<'.repeat(100_000) + 'a'))).toBeLessThan(300)
    expect(fast(() => pageText('<style>'.repeat(20_000)))).toBeLessThan(300)
  })

  it('il testo di una pagina resta lo stesso', () => {
    expect(pageText('<p>Uno</p><script>x<y</script><!-- nota --><div>Due &amp; tre</div><br>quattro')).toBe('Uno\nDue & tre\n\nquattro')
    expect(pageText('<SCRIPT type="a">x</SCRIPT>testo <b>forte</b>')).toBe('testo forte')
    expect(pageText('a < b e c > d')).toBe('a d')
    expect(pageText('fine <aperto')).toBe('fine <aperto')
  })
})

describe('stessi risultati di prima su tag ordinari', () => {
  it.each([
    ['<<a>b<>c', 'b<>c'],
    ['<script>a</script><script>b', 'b'],
    ['x<!-- a <!-- b -->y-->z', 'x y-->z'],
    ['<head><title>T</title></head><svg><g/></svg>ok', 'ok'],
    ['<scriptx>a</scriptx>', 'a'],
  ])('%s', (html, text) => expect(pageText(html)).toBe(text))
})
