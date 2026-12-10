// Solo in sviluppo (ARNIA_PROVA=tasti): usa l'app come farebbe una persona, mandando alla
// finestra tasti veri attraverso il motore del browser, e stampa che cosa è successo a ogni passo.
// Le finestre di sistema per aprire e salvare sono sostituite dal percorso in ARNIA_FILE.
import { app, type BrowserWindow } from 'electron'
import { writeFileSync } from 'node:fs'
import { devEnv } from './dev'

type Modifier = 'control' | 'shift' | 'alt'

/** ARNIA_PROVA=arresto: modifica il progetto e termina di colpo. ARNIA_PROVA=recupero: dice com'è ripartita. */
export function runCrashTest(win: BrowserWindow, phase: 'arresto' | 'recupero'): void {
  const wc = win.webContents
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  wc.once('did-finish-load', () => {
    void (async () => {
      win.focus()
      wc.focus()
      await wait(1500)
      if (phase === 'arresto') {
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'D', modifiers: ['control'] })
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'D', modifiers: ['control'] })
        await wait(3500)
        // Resta in attesa: chi lancia la prova termina il processo dall'esterno, come in un arresto vero.
        console.log('[arnia-prova] pronto per l’arresto')
        return
      }
      const state = await wc.executeJavaScript(`({
        status: [...document.querySelectorAll('[role=status]')].at(-1).textContent.trim(),
        title: document.title,
        modules: document.querySelectorAll('[role=treeitem]').length,
      })`)
      console.log(`[arnia-prova] ${JSON.stringify(state)}`)
      // Salva e chiude bene: la bozza deve sparire.
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'S', modifiers: ['control'] })
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'S', modifiers: ['control'] })
      await wait(1500)
      win.close()
    })()
  })
}

export function runKeyTest(win: BrowserWindow): void {
  const wc = win.webContents
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  const read = <T>(js: string): Promise<T> => wc.executeJavaScript(js) as Promise<T>
  const state = () =>
    read<{ status: string; focus: string; dialog: string; title: string }>(`({
      status: [...document.querySelectorAll('[role=status]')].at(-1).textContent.trim(),
      focus: (() => { const e = document.activeElement; return e ? (e.getAttribute('aria-label') || e.id && document.querySelector('label[for="' + e.id + '"]')?.textContent || e.tagName) : '' })(),
      dialog: document.querySelector('[role=dialog] h2')?.textContent ?? '',
      title: document.title,
    })`)

  const press = async (keyCode: string, modifiers: Modifier[] = []) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
    const plain = !modifiers.includes('control') && !modifiers.includes('alt')
    // Anche Invio genera un carattere: è quello che fa partire l'invio di un modulo.
    if (plain && (keyCode.length === 1 || keyCode === 'Enter')) wc.sendInputEvent({ type: 'char', keyCode, modifiers })
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
    await wait(250)
  }
  const type = async (text: string) => {
    for (const ch of text) await press(ch)
  }
  const until = async (test: string, ms: number) => {
    for (let waited = 0; waited < ms; waited += 250) {
      if (await read<boolean>(`!!(${test})`)) return true
      await wait(250)
    }
    return false
  }

  const log: unknown[] = []
  const step = async (name: string, action: () => Promise<void>) => {
    await action()
    log.push({ passo: name, ...(await state()) })
  }
  const C: Modifier[] = ['control']
  const CS: Modifier[] = ['control', 'shift']

  const run = async () => {
    win.focus()
    wc.focus()
    await wait(1500)
    await step('avvio', async () => {})
    await step('template: Ctrl+Maiusc+N', () => press('N', CS))
    await step('template: Giù, Invio', async () => {
      await press('Down')
      await press('Enter')
      await until(`/^Creato/.test([...document.querySelectorAll('[role=status]')].at(-1).textContent)`, 15000)
    })
    await step('struttura: Giù', () => press('Down'))
    await step('rinomina: F2', () => press('F2'))
    await step('rinomina: Ctrl+A, testo, Invio', async () => {
      await press('A', C)
      await type('Cervello')
      await press('Enter')
    })
    await step('aggiungi: Ctrl+Maiusc+A', () => press('A', CS))
    await step('aggiungi: "usc", Invio', async () => {
      await type('usc')
      await press('Enter')
    })
    await step('annulla: Ctrl+Z', () => press('Z', C))
    await step('duplica: Ctrl+D', () => press('D', C))
    await step('elimina: Canc', () => press('Delete'))
    await step('sposta: Alt+Giù', () => press('Down', ['alt']))
    await step('zona: F6 (Proprietà)', () => press('F6'))
    await step('campo: Tab, scrive nel campo', async () => {
      await press('End')
      await type(' ok')
    })
    await step('salva: Ctrl+S', async () => {
      await press('S', C)
      await wait(800)
    })
    await step('nuovo: Ctrl+N', async () => {
      await press('N', C)
      await wait(500)
    })
    await step('apri: Ctrl+O', async () => {
      await press('O', C)
      await wait(800)
    })
    await step('recenti: Ctrl+Maiusc+O', async () => {
      await press('O', CS)
      await wait(500)
    })
    await step('recenti: Esc', () => press('Escape'))
    await step('esegui: F5', async () => {
      await press('F5')
      await wait(500)
    })
    await step('esegui: testo, Invio, attesa', async () => {
      await type('Le api vivono in colonie con una regina.')
      await press('Enter')
      await until(
        `/^Esecuzione (terminata|interrotta|fermata)/.test([...document.querySelectorAll('[role=status]')].at(-1).textContent)`,
        180000,
      )
    })
    await step('impostazioni: Ctrl+Virgola', () => press(',', C))
    await step('impostazioni: Esc', () => press('Escape'))
    await step('comandi: Ctrl+Maiusc+P, "diag", Invio', async () => {
      await press('P', CS)
      await type('diag')
      await press('Enter')
    })
    await step('diagramma: Ctrl+Maiusc+D', () => press('D', CS))
    const statusIs = (pattern: string) =>
      `/${pattern}/.test([...document.querySelectorAll('[role=status]')].at(-1).textContent)`
    await step('prova del modello: dai comandi', async () => {
      await press('P', CS)
      await type('prova')
      await press('Enter')
      await until(statusIs('^Prova (di|interrotta|del)'), 180000)
    })
    await step('scorciatoie: elenco', async () => {
      await press('P', CS)
      await type('scorciatoie')
      await press('Enter')
    })
    await step('scorciatoie: "esegui", Giù, Invio', async () => {
      await type('esegui')
      await press('Down')
      await press('Enter')
    })
    await step('scorciatoie: Ctrl+S (già usata)', () => press('S', C))
    await step('scorciatoie: F9', () => press('F9'))
    await step('scorciatoie: Esc', () => press('Escape'))
    await step('F5 non esegue più', () => press('F5'))
    await step('F9 esegue', async () => {
      await press('F9')
      await wait(400)
    })
    await step('Esc alla domanda', async () => {
      await press('Escape')
      await wait(400)
    })
    await step('guida: F1', () => press('F1'))
    await step('guida: Esc', () => press('Escape'))
    const steps = await read<string[]>(`[...document.querySelectorAll('ol.steps li')].map((li) => li.textContent.slice(0, 90))`)
    log.push({ passo: 'passi nel Registro', zones: steps })
    const zones: string[] = []
    for (let i = 0; i < 7; i++) {
      await press('F6')
      zones.push(await read<string>(`document.activeElement?.closest('section')?.querySelector('h2')?.textContent ?? '?'`))
    }
    log.push({ passo: 'zone con F6', zones })
    const pdf = devEnv('ARNIA_PDF')
    if (pdf) {
      writeFileSync(pdf, await wc.printToPDF({ landscape: true, printBackground: true }))
    }
  }

  wc.once('did-finish-load', () => {
    void run()
      .catch((error) => log.push({ errore: String(error) }))
      .finally(() => {
        console.log(`[arnia-prova] ${JSON.stringify(log)}`)
        app.exit(0)
      })
  })
}
