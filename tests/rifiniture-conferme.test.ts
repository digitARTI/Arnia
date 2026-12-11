// @vitest-environment node
// La finestra di sistema dell'attivazione dice il rischio di ciclo (docs/tappa-3-rifiniture-motore.md, voce 2).
const shown: { message: string; detail: string }[] = []
vi.mock('electron', () => ({
  app: { isPackaged: true, getLocale: () => 'it' },
  Notification: class {},
  dialog: { showMessageBox: async (...args: unknown[]) => (shown.push(args.at(-1) as { message: string; detail: string }), { response: 1 }) },
}))
import { createConfirm } from '../src/main/confirm'
import { texts } from '../src/main/texts'

describe('finestra di attivazione con il rischio di ciclo', () => {
  beforeEach(() => void (shown.length = 0))
  const base = { kind: 'automation' as const, name: 'Smistamento', trigger: ['Su file o cartella'], lines: ['Agente: scrive file nella cartella /dati.'], effects: true }

  it('con cartelle a rischio aggiunge l’avviso con le cartelle, in italiano e in inglese', async () => {
    for (const lang of ['it', 'en'] as const) {
      shown.length = 0
      await createConfirm(() => texts[lang], () => null)({ ...base, cycle: ['/dati', '/dati/uscita'] })
      expect(shown[0].detail).toContain(lang === 'it' ? 'Attenzione: scrive o sposta file' : 'Warning: it writes or moves files')
      expect(shown[0].detail).toContain('- /dati\n- /dati/uscita')
    }
  })

  it('senza rischio la finestra resta com’era', async () => {
    await createConfirm(() => texts.it, () => null)(base)
    await createConfirm(() => texts.it, () => null)({ ...base, cycle: [] })
    for (const s of shown) expect(s.detail).not.toContain('Attenzione')
  })
})
