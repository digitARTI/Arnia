// @vitest-environment node
import { detectScreenReader } from '../src/main/screen-reader'

describe('riconoscere lo screen reader', () => {
  it('sul Mac legge l’impostazione di VoiceOver', async () => {
    expect(await detectScreenReader('darwin', async () => '1\n')).toBe(true)
    expect(await detectScreenReader('darwin', async () => '0\n')).toBe(false)
    expect(await detectScreenReader('darwin', () => Promise.reject(new Error('chiave assente')))).toBeNull()
  })

  it('su Windows legge il segnale che gli screen reader lasciano al sistema', async () => {
    const calls: string[] = []
    expect(await detectScreenReader('win32', async (cmd) => (calls.push(cmd), 'True\r\n'))).toBe(true)
    expect(calls).toEqual(['powershell'])
    expect(await detectScreenReader('win32', async () => 'False')).toBe(false)
    expect(await detectScreenReader('win32', async () => 'boh')).toBeNull()
  })

  it('altrove non chiede niente e non sa', async () => {
    let asked = false
    expect(
      await detectScreenReader('linux', async () => {
        asked = true
        return '1'
      }),
    ).toBeNull()
    expect(asked).toBe(false)
  })
})
