import { app, BrowserWindow, session } from 'electron'
import { join } from 'node:path'
import { runCrashTest, runKeyTest } from './prova-tasti'
import { registerServices } from './services'

const devUrl = process.env.ELECTRON_RENDERER_URL

// Solo in sviluppo: una cartella dei dati separata, per provare senza toccare quella vera.
if (!app.isPackaged && process.env.ARNIA_DATI) app.setPath('userData', process.env.ARNIA_DATI)

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    title: 'Arnia',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })
  registerServices(win)
  if (!app.isPackaged && process.env.ARNIA_PROVA === 'tasti') runKeyTest(win)
  if (!app.isPackaged && (process.env.ARNIA_PROVA === 'arresto' || process.env.ARNIA_PROVA === 'recupero')) {
    runCrashTest(win, process.env.ARNIA_PROVA)
  }
  // L'interfaccia non apre finestre e non naviga altrove.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  // Gli errori di caricamento finiscono nel registro del processo principale.
  win.webContents.on('did-fail-load', (_event, code, description, url) => {
    console.error(`[arnia] caricamento fallito ${code} ${description} ${url}`)
  })
  win.webContents.on('render-process-gone', (_event, details) => {
    console.error(`[arnia] interfaccia terminata: ${details.reason}`)
  })
  win.webContents.on('console-message', (event) => {
    if (event.level === 'error' || event.level === 'warning') console.error(`[arnia] interfaccia: ${event.message}`)
  })
  // Solo in sviluppo: apre la finestra "Collega a" sul secondo modulo, per ispezionare
  // l'albero di accessibilità con scripts/dump-uia.ps1 senza inviare tasti alla finestra.
  if (!app.isPackaged && process.env.ARNIA_PROVA === 'dialogo') {
    win.webContents.on('did-finish-load', () => {
      void win.webContents.executeJavaScript(`
        setTimeout(() => {
          document.querySelectorAll('[role=treeitem]')[1].focus()
          document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', ctrlKey: true, bubbles: true }))
        }, 1000)
      `)
    })
  }
  // Solo in sviluppo: esegue l'agente di esempio dall'interfaccia, come farebbe una persona,
  // e stampa l'esito. Verifica l'intera catena fino al modello senza inviare tasti alla finestra.
  if (!app.isPackaged && process.env.ARNIA_PROVA === 'esegui') {
    win.webContents.on('did-finish-load', () => {
      void win.webContents
        .executeJavaScript(`(async () => {
          const wait = (ms) => new Promise((r) => setTimeout(r, ms))
          const until = async (test, ms) => { for (let t = 0; t < ms; t += 200) { const v = test(); if (v) return v; await wait(200) } return null }
          await wait(1000)
          const models = await window.arnia.listModels('ollama')
          document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'F5', bubbles: true }))
          const input = await until(() => document.querySelector('[role=dialog] input'), 5000)
          if (!input) return { models, error: 'la domanda non è comparsa' }
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Di che colore è il cielo sereno di giorno? Rispondi in una frase.')
          input.dispatchEvent(new Event('input', { bubbles: true }))
          input.form.requestSubmit()
          const started = Date.now()
          const status = () => [...document.querySelectorAll('[role=status]')].at(-1).textContent
          await until(() => /^Esecuzione (terminata|interrotta|fermata)|^Run (finished|interrupted|stopped)/.test(status()), 180000)
          return {
            models,
            seconds: Math.round((Date.now() - started) / 1000),
            status: status(),
            result: document.querySelector('.result')?.textContent ?? null,
            log: [...document.querySelectorAll('section ol li')].map((li) => li.textContent),
          }
        })()`)
        .then((outcome) => console.log(`[arnia-prova] ${JSON.stringify(outcome)}`))
        .catch((error) => console.log(`[arnia-prova] errore ${error}`))
        .finally(() => app.quit())
    })
  }
  // Solo in sviluppo: apre il progetto in ARNIA_FILE, sceglie la cartella di lavoro (ARNIA_CARTELLA),
  // fa la domanda in ARNIA_DOMANDA all'agente e risponde alle richieste di scrittura (ARNIA_SCRITTURA=rifiuta per negarle).
  if (!app.isPackaged && process.env.ARNIA_PROVA === 'agente') {
    win.webContents.on('did-finish-load', () => {
      if (process.env.ARNIA_SERVER) setTimeout(() => win.webContents.send('menu:command', 'servers'), 1000)
      void win.webContents
        .executeJavaScript(`(async () => {
          const wait = (ms) => new Promise((r) => setTimeout(r, ms))
          const until = async (test, ms) => { for (let t = 0; t < ms; t += 200) { const v = test(); if (v) return v; await wait(200) } return null }
          const key = (k, more = {}) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...more }))
          const status = () => [...document.querySelectorAll('[role=status]')].at(-1).textContent.trim()
          await wait(1500)
          // Con ARNIA_SERVER ("Nome|comando") prima si aggiunge un server MCP dall'interfaccia.
          let server = null
          const wanted = ${JSON.stringify((process.env.ARNIA_SERVER ?? '').split('|'))}
          if (wanted.length === 2) {
            const dialog = (title) => until(() => [...document.querySelectorAll('[role=dialog]')].find((d) => d.querySelector('h2')?.textContent === title), 4000)
            const enter = async () => { await wait(200); document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) }
            const fill = (input, value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) }
            if (!(await dialog('Server MCP'))) return { error: 'la finestra dei server non si è aperta' }
            await enter()
            if (!(await dialog('Che tipo di server vuoi aggiungere?'))) return { error: 'manca la scelta del tipo di server' }
            await enter()
            const form = await until(() => document.querySelector('[role=dialog] form'), 4000)
            if (!form) return { error: 'manca il modulo del server' }
            const fields = form.querySelectorAll('input')
            fill(fields[0], wanted[0])
            fill(fields[1], wanted[1])
            await wait(200)
            form.requestSubmit()
            await until(() => /collegato|non si collega/.test(status()), 90000)
            server = status()
          }
          key('o', { ctrlKey: true })
          await until(() => /aperto/.test(status()), 5000)
          const item = [...document.querySelectorAll('[role=treeitem]')].find((e) => /^Agente/.test(e.getAttribute('aria-label')))
          let folder = null, problemsBefore = null, problemsAfter = null
          // Solo se il progetto ha un modulo Agente: gli si sceglie la cartella di lavoro.
          if (item) {
            item.focus()
            const pick = await until(() => document.querySelector('[data-pick=folder]'), 3000)
            if (!pick) return { error: 'manca il pulsante della cartella' }
            pick.click()
            await until(() => document.querySelector('[data-field=folder]').value, 3000)
            folder = document.querySelector('[data-field=folder]').value
          }
          let included = null
          if (${JSON.stringify(Boolean(process.env.ARNIA_SOTTO))}) {
            const holder = [...document.querySelectorAll('[role=treeitem]')].find((e) => /[.] Per ogni elemento[.]|[.] Sotto-agente[.]/.test(e.getAttribute('aria-label')))
            holder?.focus()
            const pickProject = await until(() => document.querySelector('[data-pick=project]'), 3000)
            if (!pickProject) return { error: 'manca il pulsante del progetto incluso' }
            pickProject.click()
            await until(() => /incluso/.test(status()), 3000)
            included = { status: status(), field: document.querySelector('[data-field=project]').value }
          }
          const tree = [...document.querySelectorAll('[role=treeitem]')].map((e) => e.getAttribute('aria-label'))
          key('F5')
          const input = await until(() => document.querySelector('[role=dialog] input'), 5000)
          if (!input) return { error: 'la domanda non è comparsa', status: status(), folder, problemsBefore, problemsAfter }
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(process.env.ARNIA_DOMANDA ?? '')})
          input.dispatchEvent(new Event('input', { bubbles: true }))
          input.form.requestSubmit()
          const started = Date.now()
          const approvals = []
          const done = () => /^Esecuzione (terminata|interrotta|fermata)/.test(status())
          while (!done() && Date.now() - started < 240000) {
            const dialog = document.querySelector('[role=dialog]')
            if (dialog && dialog.querySelector('pre.preview')) {
              approvals.push({ title: dialog.querySelector('h2')?.textContent, text: dialog.querySelector('p')?.textContent, content: dialog.querySelector('pre').textContent })
              const wanted = ${JSON.stringify(process.env.ARNIA_SCRITTURA === 'rifiuta' ? 'Rifiuta' : 'Consenti')}
              ;[...dialog.querySelectorAll('button')].find((b) => b.textContent === wanted).click()
            }
            await wait(300)
          }
          return {
            folder, tree, approvals, included, server,
            servers: [...document.querySelectorAll('[data-server]')].map((box) => box.parentElement.textContent.trim() + (box.checked ? ' (scelto)' : '')),
            seconds: Math.round((Date.now() - started) / 1000),
            status: status(),
            steps: [...document.querySelectorAll('ol.steps li')].map((li) => li.textContent.slice(0, 260)),
            log: [...document.querySelectorAll('ol.log li')].map((li) => li.textContent.slice(0, 200)),
          }
        })()`)
        .then((outcome) => console.log(`[arnia-prova] ${JSON.stringify(outcome)}`))
        .catch((error) => console.log(`[arnia-prova] errore ${error}`))
        // Il progetto risulta modificato: si esce senza passare dall'avviso.
        .finally(() => app.exit(0))
    })
  }
  // Solo in sviluppo: apre il progetto in ARNIA_FILE, risponde all'Ingresso con ARNIA_DOMANDA e, quando un modulo
  // Approvazione umana chiede, fa ciò che dice ARNIA_DECISIONE: approva, correggi, rifiuta o ferma.
  // Con ARNIA_SFONDO la finestra viene ridotta a icona prima della richiesta, per vedere la notifica.
  if (!app.isPackaged && process.env.ARNIA_PROVA === 'approvazione') {
    win.webContents.on('did-finish-load', () => {
      if (process.env.ARNIA_SFONDO) setTimeout(() => win.minimize(), 4000)
      void win.webContents
        .executeJavaScript(`(async () => {
          const wait = (ms) => new Promise((r) => setTimeout(r, ms))
          const until = async (test, ms) => { for (let t = 0; t < ms; t += 200) { const v = test(); if (v) return v; await wait(200) } return null }
          const key = (k, more = {}) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...more }))
          const status = () => [...document.querySelectorAll('[role=status]')].at(-1).textContent.trim()
          const where = () => { const a = document.activeElement; return a ? (a.getAttribute('aria-label') || a.tagName.toLowerCase() + (a.className ? '.' + a.className : '')) : null }
          await wait(1500)
          key('o', { ctrlKey: true })
          await until(() => /aperto/.test(status()), 5000)
          const tree = [...document.querySelectorAll('[role=treeitem]')].map((e) => e.getAttribute('aria-label'))
          const problems = document.querySelectorAll('section[aria-label=Problemi] li').length
          const focusBefore = where()
          key('F5')
          const input = await until(() => document.querySelector('[role=dialog] input'), 5000)
          if (!input) return { error: 'la domanda non è comparsa', status: status(), tree }
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(process.env.ARNIA_DOMANDA ?? '')})
          input.dispatchEvent(new Event('input', { bubbles: true }))
          input.form.requestSubmit()
          const started = Date.now()
          const box = await until(() => document.querySelector('[role=dialog] textarea.review'), 180000)
          if (!box) return { error: 'la richiesta di approvazione non è comparsa', status: status(), tree }
          await wait(400)
          const dialog = box.closest('[role=dialog]')
          const seen = {
            title: dialog.querySelector('h2').textContent,
            message: dialog.querySelector('p').textContent,
            focus: document.activeElement === box ? 'sul testo' : where(),
            shown: box.value,
            buttons: [...dialog.querySelectorAll('button')].map((b) => b.textContent),
          }
          const decision = ${JSON.stringify(process.env.ARNIA_DECISIONE ?? 'approva')}
          const press = (name) => [...dialog.querySelectorAll('button')].find((b) => b.textContent === name).click()
          if (decision === 'correggi') {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, box.value + ' A presto, Marta.')
            box.dispatchEvent(new Event('input', { bubbles: true }))
            await wait(200)
            box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }))
          } else if (decision === 'rifiuta') box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          else if (decision === 'ferma') press("Ferma l'esecuzione")
          else press('Approva')
          await until(() => /^Esecuzione (terminata|interrotta|fermata)/.test(status()), 20000)
          await wait(300)
          return {
            ...seen, tree, problems,
            seconds: Math.round((Date.now() - started) / 1000),
            status: status(),
            focusAfter: where(),
            dialogs: document.querySelectorAll('[role=dialog]').length,
            steps: [...document.querySelectorAll('ol.steps li')].map((li) => li.textContent.slice(0, 400)),
            log: [...document.querySelectorAll('ol.log li')].map((li) => li.textContent.slice(0, 300)),
          }
        })()`)
        .then((outcome) => console.log(`[arnia-prova] ${JSON.stringify(outcome)}`))
        .catch((error) => console.log(`[arnia-prova] errore ${error}`))
        .finally(() => app.exit(0))
    })
  }

  // Solo in sviluppo: apre il progetto in ARNIA_FILE e legge il riepilogo "Che cosa può fare il progetto".
  if (!app.isPackaged && process.env.ARNIA_PROVA === 'permessi') {
    win.webContents.on('did-finish-load', () => {
      setTimeout(() => win.webContents.send('menu:command', 'powers'), 4000)
      void win.webContents
        .executeJavaScript(`(async () => {
          const wait = (ms) => new Promise((r) => setTimeout(r, ms))
          const until = async (test, ms) => { for (let t = 0; t < ms; t += 200) { const v = test(); if (v) return v; await wait(200) } return null }
          await wait(1500)
          document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', ctrlKey: true, bubbles: true }))
          const dialog = await until(() => document.querySelector('[role=dialog]'), 8000)
          if (!dialog) return { error: 'il riepilogo non si è aperto' }
          await wait(300)
          const seen = {
            title: dialog.querySelector('h2').textContent,
            focus: document.activeElement === dialog.querySelector('.guide') ? 'sul testo' : document.activeElement.tagName,
            brief: dialog.querySelector('.brief').textContent,
            groups: [...dialog.querySelectorAll('[data-powers]')].map((g) => g.querySelector('h3').textContent + ': ' + [...g.querySelectorAll('li')].map((li) => li.textContent).join(' / ')),
          }
          dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          await wait(300)
          return { ...seen, closed: !document.querySelector('[role=dialog]'), focusAfter: document.activeElement.getAttribute('aria-label') }
        })()`)
        .then((outcome) => console.log(`[arnia-prova] ${JSON.stringify(outcome)}`))
        .catch((error) => console.log(`[arnia-prova] errore ${error}`))
        .finally(() => app.exit(0))
    })
  }

  // Solo in sviluppo: apre il progetto in ARNIA_FILE, sceglie la cartella dei documenti del modulo Conoscenza
  // (ARNIA_CARTELLA; senza, la lascia com'è) e fa la domanda in ARNIA_DOMANDA.
  if (!app.isPackaged && process.env.ARNIA_PROVA === 'conoscenza') {
    win.webContents.on('did-finish-load', () => {
      void win.webContents
        .executeJavaScript(`(async () => {
          const wait = (ms) => new Promise((r) => setTimeout(r, ms))
          const until = async (test, ms) => { for (let t = 0; t < ms; t += 200) { const v = test(); if (v) return v; await wait(200) } return null }
          const key = (k, more = {}) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...more }))
          const status = () => [...document.querySelectorAll('[role=status]')].at(-1).textContent.trim()
          const problems = () => document.querySelectorAll('section[aria-label=Problemi] li').length
          await wait(1500)
          key('o', { ctrlKey: true })
          await until(() => /aperto/.test(status()), 5000)
          const problemsBefore = problems()
          if (${JSON.stringify(Boolean(process.env.ARNIA_CARTELLA))}) {
            const item = [...document.querySelectorAll('[role=treeitem]')].find((e) => /Conoscenza/.test(e.getAttribute('aria-label')))
            if (!item) return { error: 'manca il modulo Conoscenza' }
            item.click()
            const pick = await until(() => document.querySelector('[data-pick=folder]'), 3000)
            if (!pick) return { error: 'manca il pulsante della cartella: ' + status() + ' | ' + (document.querySelector('[role=dialog] h2')?.textContent ?? 'nessuna finestra') + ' | ' + item.getAttribute('aria-label') + ' | ' + document.querySelector('section[aria-label=Proprietà]')?.textContent.slice(0, 200) }
            pick.click()
            await until(() => document.querySelector('[data-field=folder]').value, 3000)
          }
          await wait(300)
          const problemsAfter = problems()
          key('F5')
          const input = await until(() => document.querySelector('[role=dialog] input'), 5000)
          if (!input) return { error: 'la domanda non è comparsa', status: status(), problemsBefore, problemsAfter }
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(process.env.ARNIA_DOMANDA ?? '')})
          input.dispatchEvent(new Event('input', { bubbles: true }))
          input.form.requestSubmit()
          const started = Date.now()
          await until(() => /^Esecuzione (terminata|interrotta|fermata)/.test(status()), 200000)
          return {
            problemsBefore, problemsAfter,
            seconds: Math.round((Date.now() - started) / 1000),
            status: status(),
            steps: [...document.querySelectorAll('ol.steps li')].map((li) => li.textContent.slice(0, 900)),
            log: [...document.querySelectorAll('ol.log li')].map((li) => li.textContent.slice(0, 500)),
          }
        })()`)
        .then((outcome) => console.log(`[arnia-prova] ${JSON.stringify(outcome)}`))
        .catch((error) => console.log(`[arnia-prova] errore ${error}`))
        .finally(() => app.exit(0))
    })
  }

  // Solo in sviluppo: aggiunge un servizio che non risponde ("Spento"), apre il progetto in ARNIA_FILE
  // e fa la domanda in ARNIA_DOMANDA, per vedere tentativi e strada alternativa.
  if (!app.isPackaged && process.env.ARNIA_PROVA === 'errori') {
    win.webContents.on('did-finish-load', () => {
      void win.webContents
        .executeJavaScript(`(async () => {
          const wait = (ms) => new Promise((r) => setTimeout(r, ms))
          const until = async (test, ms) => { for (let t = 0; t < ms; t += 200) { const v = test(); if (v) return v; await wait(200) } return null }
          const key = (k, more = {}) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...more }))
          const status = () => [...document.querySelectorAll('[role=status]')].at(-1).textContent.trim()
          const saved = await window.arnia.saveProfile({ name: 'Spento', baseUrl: ${JSON.stringify(process.env.ARNIA_URL ?? 'http://localhost:9/v1')} })
          await wait(1500)
          key('o', { ctrlKey: true })
          await until(() => /aperto/.test(status()), 5000)
          const tree = [...document.querySelectorAll('[role=treeitem]')].map((e) => e.getAttribute('aria-label'))
          key('F5')
          const input = await until(() => document.querySelector('[role=dialog] input'), 5000)
          if (!input) return { error: 'la domanda non è comparsa: ' + status(), profile: JSON.stringify(saved), tree }
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(process.env.ARNIA_DOMANDA ?? '')})
          input.dispatchEvent(new Event('input', { bubbles: true }))
          input.form.requestSubmit()
          const started = Date.now()
          await until(() => /^Esecuzione (terminata|interrotta|fermata)/.test(status()), 200000)
          return {
            profile: JSON.stringify(saved), tree,
            seconds: Math.round((Date.now() - started) / 1000),
            status: status(),
            steps: [...document.querySelectorAll('ol.steps li')].map((li) => li.textContent.slice(0, 400)),
            log: [...document.querySelectorAll('ol.log li')].map((li) => li.textContent.slice(0, 400)),
          }
        })()`)
        .then((outcome) => console.log(`[arnia-prova] ${JSON.stringify(outcome)}`))
        .catch((error) => console.log(`[arnia-prova] errore ${error}`))
        .finally(() => app.exit(0))
    })
  }

  // Solo in sviluppo: crea un progetto dal template numero ARNIA_TEMPLATE (da 0), legge il riepilogo dei permessi,
  // lo esegue con la domanda in ARNIA_DOMANDA e approva se un modulo lo chiede.
  if (!app.isPackaged && process.env.ARNIA_PROVA === 'nuovi-template') {
    win.webContents.on('did-finish-load', () => {
      void win.webContents
        .executeJavaScript(`(async () => {
          const wait = (ms) => new Promise((r) => setTimeout(r, ms))
          const until = async (test, ms) => { for (let t = 0; t < ms; t += 200) { const v = test(); if (v) return v; await wait(200) } return null }
          const key = (k, more = {}) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...more }))
          const status = () => [...document.querySelectorAll('[role=status]')].at(-1).textContent.trim()
          await wait(1500)
          key('N', { ctrlKey: true, shiftKey: true })
          const list = await until(() => document.querySelector('[role=dialog] [role=listbox]'), 4000)
          if (!list) return { error: 'la scelta dei template non si è aperta' }
          const options = [...list.querySelectorAll('[role=option]')]
          options[${Number(process.env.ARNIA_TEMPLATE ?? 0)}].click()
          await until(() => /^Creato/.test(status()), 8000)
          const created = status()
          return { count: options.length, created }
        })()`)
        .then(async (first: { count?: number; created?: string; error?: string }) => {
          if (first.error) return first
          win.webContents.send('menu:command', 'powers')
          const rest = await win.webContents.executeJavaScript(`(async () => {
            const wait = (ms) => new Promise((r) => setTimeout(r, ms))
            const until = async (test, ms) => { for (let t = 0; t < ms; t += 200) { const v = test(); if (v) return v; await wait(200) } return null }
            const key = (k, more = {}) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...more }))
            const status = () => [...document.querySelectorAll('[role=status]')].at(-1).textContent.trim()
            const summary = await until(() => document.querySelector('[role=dialog] .brief'), 4000)
            const brief = summary ? summary.textContent : null
            if (summary) summary.closest('[role=dialog]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
            await wait(400)
            key('F5')
            const input = await until(() => document.querySelector('[role=dialog] input'), 5000)
            if (!input) return { brief, error: 'la domanda non è comparsa: ' + status() }
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(process.env.ARNIA_DOMANDA ?? '')})
            input.dispatchEvent(new Event('input', { bubbles: true }))
            input.form.requestSubmit()
            const started = Date.now()
            let review = null
            const done = () => /^Esecuzione (terminata|interrotta|fermata)/.test(status())
            while (!done() && Date.now() - started < 240000) {
              const box = document.querySelector('[role=dialog] textarea.review')
              if (box) {
                review = box.value
                ;[...box.closest('[role=dialog]').querySelectorAll('button')].find((b) => b.textContent === 'Approva').click()
              }
              await wait(300)
            }
            return {
              brief, review,
              seconds: Math.round((Date.now() - started) / 1000),
              status: status(),
              steps: [...document.querySelectorAll('ol.steps li')].map((li) => li.textContent.slice(0, 400)),
            }
          })()`)
          return { ...first, ...rest }
        })
        .then((outcome) => console.log(`[arnia-prova] ${JSON.stringify(outcome)}`))
        .catch((error) => console.log(`[arnia-prova] errore ${error}`))
        .finally(() => app.exit(0))
    })
  }

  // Solo in sviluppo: esegue ARNIA_FILE passo per passo, ferma con Esc prima del modulo "Secondo", poi riprende.
  if (!app.isPackaged && process.env.ARNIA_PROVA === 'passi') {
    win.webContents.on('did-finish-load', () => {
      void win.webContents
        .executeJavaScript(`(async () => {
          const wait = (ms) => new Promise((r) => setTimeout(r, ms))
          const until = async (test, ms) => { for (let t = 0; t < ms; t += 200) { const v = test(); if (v) return v; await wait(200) } return null }
          const key = (k, more = {}) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...more }))
          const status = () => [...document.querySelectorAll('[role=status]')].at(-1).textContent.trim()
          const steps = () => [...document.querySelectorAll('ol.steps li')].map((li) => li.textContent.slice(0, 260))
          await window.arnia.saveProfile({ name: 'Spento', baseUrl: ${JSON.stringify(process.env.ARNIA_URL ?? 'http://localhost:9/v1')} })
          await wait(1500)
          key('o', { ctrlKey: true })
          await until(() => /aperto/.test(status()), 5000)
          key('F10')
          const seen = []
          const started = Date.now()
          let stopped = null
          while (Date.now() - started < 120000) {
            const dialog = document.querySelector('[role=dialog]')
            const title = dialog && dialog.querySelector('h2') ? dialog.querySelector('h2').textContent : ''
            if (dialog && /^Passo per passo/.test(title)) {
              seen.push({ title, text: dialog.textContent.slice(0, 300), focus: document.activeElement ? document.activeElement.textContent : '' })
              if (/Secondo/.test(title)) {
                dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
                await until(() => /^Esecuzione fermata/.test(status()), 5000)
                stopped = { status: status(), steps: steps(), focus: document.activeElement ? document.activeElement.getAttribute('aria-label') : '' }
                break
              }
              ;[...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Esegui questo modulo').click()
              await until(() => document.querySelector('[role=dialog] h2')?.textContent !== title, 60000)
            } else if (dialog && dialog.querySelector('input')) {
              const input = dialog.querySelector('input')
              Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(process.env.ARNIA_DOMANDA ?? '')})
              input.dispatchEvent(new Event('input', { bubbles: true }))
              input.form.requestSubmit()
              await until(() => !document.querySelector('[role=dialog] input'), 5000)
            } else await wait(200)
          }
          if (!stopped) return { error: 'non è arrivato al modulo Secondo: ' + status(), seen }
          await wait(500)
          key('F5', { ctrlKey: true })
          const again = Date.now()
          await until(() => /^Esecuzione (terminata|interrotta)/.test(status()), 200000)
          return {
            seen, stopped,
            resumed: { seconds: Math.round((Date.now() - again) / 1000), status: status().slice(0, 300), steps: steps(), asked: !!document.querySelector('[role=dialog]') },
          }
        })()`)
        .then((outcome) => console.log(`[arnia-prova] ${JSON.stringify(outcome)}`))
        .catch((error) => console.log(`[arnia-prova] errore ${error}`))
        .finally(() => app.exit(0))
    })
  }

  // Solo in sviluppo: apre ARNIA_FILE, esegue i suoi casi di prova con Ctrl+Maiusc+T e legge l'esito.
  if (!app.isPackaged && process.env.ARNIA_PROVA === 'casi') {
    win.webContents.on('did-finish-load', () => {
      void win.webContents
        .executeJavaScript(`(async () => {
          const wait = (ms) => new Promise((r) => setTimeout(r, ms))
          const until = async (test, ms) => { for (let t = 0; t < ms; t += 200) { const v = test(); if (v) return v; await wait(200) } return null }
          const key = (k, more = {}) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...more }))
          const status = () => [...document.querySelectorAll('[role=status]')].at(-1).textContent.trim()
          await wait(1500)
          key('o', { ctrlKey: true })
          await until(() => /aperto/.test(status()), 5000)
          const started = Date.now()
          key('T', { ctrlKey: true, shiftKey: true })
          let asked = false
          const dialog = await until(() => {
            const d = document.querySelector('[role=dialog]')
            if (d && d.querySelector('input')) asked = true
            return d && /Esito/.test(d.querySelector('h2')?.textContent ?? '') ? d : null
          }, 300000)
          if (!dialog) return { error: 'il riepilogo non è comparso: ' + status(), asked }
          const out = {
            seconds: Math.round((Date.now() - started) / 1000),
            asked,
            status: status(),
            focusInDialog: dialog.contains(document.activeElement),
            results: [...dialog.querySelectorAll('li')].map((li) => li.textContent),
            log: [...document.querySelectorAll('ol.log li')].map((li) => li.textContent).filter((x) => /^Caso |^Eseguo|^Casi di prova/.test(x)),
          }
          dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          await wait(400)
          out.focusAfter = document.activeElement ? document.activeElement.getAttribute('aria-label') : ''
          return out
        })()`)
        .then((outcome) => console.log(`[arnia-prova] ${JSON.stringify(outcome)}`))
        .catch((error) => console.log(`[arnia-prova] errore ${error}`))
        .finally(() => app.exit(0))
    })
  }

  // Solo in sviluppo: crea un progetto dalla descrizione in ARNIA_DESCRIZIONE e dice che cosa ne è uscito.
  if (!app.isPackaged && process.env.ARNIA_PROVA === 'descrizione') {
    win.webContents.on('did-finish-load', () => {
      setTimeout(() => win.webContents.send('menu:command', 'describe'), 1500)
      void win.webContents
        .executeJavaScript(`(async () => {
          const wait = (ms) => new Promise((r) => setTimeout(r, ms))
          const until = async (test, ms) => { for (let t = 0; t < ms; t += 200) { const v = test(); if (v) return v; await wait(200) } return null }
          const status = () => [...document.querySelectorAll('[role=status]')].at(-1).textContent.trim()
          const box = await until(() => document.querySelector('[role=dialog] textarea'), 8000)
          if (!box) return { error: 'la finestra della descrizione non si è aperta: ' + status() }
          const help = box.closest('[role=dialog]').querySelector('.help').textContent
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, ${JSON.stringify(process.env.ARNIA_DESCRIZIONE ?? '')})
          box.dispatchEvent(new Event('input', { bubbles: true }))
          box.form.requestSubmit()
          const started = Date.now()
          await until(() => /^(Creato|Il modello non|Non sono)/.test(status()), 240000)
          return {
            help,
            seconds: Math.round((Date.now() - started) / 1000),
            status: status(),
            tree: [...document.querySelectorAll('[role=treeitem]')].map((e) => e.getAttribute('aria-label')),
            problems: [...document.querySelectorAll('section')].find((x) => x.querySelector('h2')?.textContent === 'Problemi')?.textContent.slice(0, 300),
            focus: document.activeElement ? document.activeElement.getAttribute('aria-label') : '',
          }
        })()`)
        .then((outcome) => console.log(`[arnia-prova] ${JSON.stringify(outcome)}`))
        .catch((error) => console.log(`[arnia-prova] errore ${error}`))
        .finally(() => app.exit(0))
    })
  }

  // Solo in sviluppo: apre la conversazione con l'agente di esempio e manda i messaggi in ARNIA_MESSAGGI (separati da |).
  if (!app.isPackaged && process.env.ARNIA_PROVA === 'conversazione') {
    win.webContents.on('did-finish-load', () => {
      void win.webContents
        .executeJavaScript(`(async () => {
          const wait = (ms) => new Promise((r) => setTimeout(r, ms))
          const until = async (test, ms) => { for (let t = 0; t < ms; t += 200) { const v = test(); if (v) return v; await wait(200) } return null }
          const lines = () => [...document.querySelectorAll('[role=dialog] [role=option]')].map((o) => o.textContent)
          await wait(1000)
          document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'C', ctrlKey: true, shiftKey: true, bubbles: true }))
          const field = await until(() => document.querySelector('[role=dialog] textarea'), 5000)
          if (!field) return { error: 'la finestra di conversazione non si è aperta', status: [...document.querySelectorAll('[role=status]')].at(-1).textContent }
          const title = document.querySelector('[role=dialog] h2').textContent
          const focusAtOpen = document.activeElement === field
          const seconds = []
          for (const message of ${JSON.stringify((process.env.ARNIA_MESSAGGI ?? '').split('|'))}) {
            const before = lines().length
            const box = document.querySelector('[role=dialog] textarea')
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, message)
            box.dispatchEvent(new Event('input', { bubbles: true }))
            await wait(100)
            const started = Date.now()
            box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
            await until(() => lines().length >= before + 2, 180000)
            seconds.push(Math.round((Date.now() - started) / 1000))
          }
          return {
            title, focusAtOpen, seconds, lines: lines(),
            focusAfter: document.activeElement?.tagName,
            status: [...document.querySelectorAll('[role=status]')].at(-1).textContent.trim(),
          }
        })()`)
        .then((outcome) => console.log(`[arnia-prova] ${JSON.stringify(outcome)}`))
        .catch((error) => console.log(`[arnia-prova] errore ${error}`))
        .finally(() => app.exit(0))
    })
  }
  // Solo in sviluppo: salva, prova e rimuove un servizio a chiave attraverso l'interfaccia.
  if (!app.isPackaged && process.env.ARNIA_PROVA === 'servizi') {
    win.webContents.on('did-finish-load', () => {
      void win.webContents
        .executeJavaScript(`(async () => {
          const saved = await window.arnia.saveProfile({ name: 'Prova Arnia', baseUrl: 'https://servizio.invalid/v1', key: 'chiave-di-prova-123' })
          const listed = await window.arnia.listProfiles()
          const bad = await window.arnia.saveProfile({ name: 'Insicuro', baseUrl: 'http://servizio.invalid/v1', key: 'x' })
          const models = saved.ok ? await window.arnia.listModels(saved.profile.id) : null
          return { saved, listed, bad, models }
        })()`)
        .then((outcome) => console.log(`[arnia-prova] ${JSON.stringify(outcome)}`))
        .catch((error) => console.log(`[arnia-prova] errore ${error}`))
        .finally(() => app.quit())
    })
  }
  // Solo in sviluppo: crea un agente da un template, lo esegue e fotografa la finestra.
  if (!app.isPackaged && process.env.ARNIA_PROVA === 'template') {
    win.webContents.on('did-finish-load', () => {
      void win.webContents
        .executeJavaScript(`(async () => {
          const wait = (ms) => new Promise((r) => setTimeout(r, ms))
          const until = async (test, ms) => { for (let t = 0; t < ms; t += 200) { const v = test(); if (v) return v; await wait(200) } return null }
          const key = (k, more) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...more }))
          const status = () => [...document.querySelectorAll('[role=status]')].at(-1).textContent
          await wait(1000)
          key('N', { ctrlKey: true, shiftKey: true })
          const options = await until(() => { const o = document.querySelectorAll('[role=dialog] [role=option]'); return o.length ? o : null }, 5000)
          if (!options) return { error: 'la finestra dei template non è comparsa' }
          const offered = [...options].map((o) => o.textContent)
          key('ArrowDown'); await wait(200); key('Enter')
          await until(() => /^Creato/.test(status()), 15000)
          const created = status()
          key('F5')
          const input = await until(() => document.querySelector('[role=dialog] input'), 5000)
          if (!input) return { offered, created, error: 'la domanda non è comparsa', status: status() }
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Le api vivono in colonie. Ogni colonia ha una regina, molte operaie e alcuni fuchi. Le operaie raccolgono nettare e polline, costruiscono i favi e difendono l’alveare.')
          input.dispatchEvent(new Event('input', { bubbles: true }))
          input.form.requestSubmit()
          await until(() => /^Esecuzione (terminata|interrotta|fermata)/.test(status()), 180000)
          return { offered, created, status: status(), caption: document.querySelector('figcaption')?.textContent, nodes: document.querySelectorAll('[data-module]').length }
        })()`)
        .then(async (outcome) => {
          console.log(`[arnia-prova] ${JSON.stringify(outcome)}`)
          if (process.env.ARNIA_FOTO) {
            const { writeFileSync } = await import('node:fs')
            writeFileSync(process.env.ARNIA_FOTO, (await win.webContents.capturePage()).toPNG())
          }
        })
        .catch((error) => console.log(`[arnia-prova] errore ${error}`))
        .finally(() => app.quit())
    })
  }
  // Solo in sviluppo: legge le impostazioni con cui l'app è partita, poi passa all'inglese avanzato.
  if (!app.isPackaged && process.env.ARNIA_PROVA === 'impostazioni') {
    win.webContents.on('did-finish-load', () => {
      void win.webContents
        .executeJavaScript(`(async () => {
          await new Promise((r) => setTimeout(r, 1000))
          const atStart = await window.arnia.getSettings()
          const zones = [...document.querySelectorAll('h2')].map((h) => h.textContent)
          const after = await window.arnia.setSettings({ lang: 'en', mode: 'advanced' })
          return { atStart, zones, htmlLang: document.documentElement.lang, after }
        })()`)
        .then(async (outcome) => {
          const { Menu } = await import('electron')
          const menus = Menu.getApplicationMenu()?.items.map((i) => i.label)
          console.log(`[arnia-prova] ${JSON.stringify({ ...outcome, menus })}`)
        })
        .catch((error) => console.log(`[arnia-prova] errore ${error}`))
        .finally(() => app.quit())
    })
  }
  // Solo in sviluppo: riapre i file dell'elenco dei recenti e prova un percorso che non ne fa parte.
  if (!app.isPackaged && process.env.ARNIA_PROVA === 'recenti') {
    win.webContents.on('did-finish-load', () => {
      void win.webContents
        .executeJavaScript(`(async () => {
          const before = await window.arnia.recentProjects()
          const opened = []
          for (const path of before) {
            const r = await window.arnia.openRecent(path)
            opened.push(r && { missing: !!r.missing, chars: r.text ? r.text.length : 0 })
          }
          const outside = await window.arnia.openRecent(${JSON.stringify(process.env.ARNIA_FUORI ?? '')})
          return { before: before.length, opened, outside, after: (await window.arnia.recentProjects()).length }
        })()`)
        .then((outcome) => console.log(`[arnia-prova] ${JSON.stringify(outcome)}`))
        .catch((error) => console.log(`[arnia-prova] errore ${error}`))
        .finally(() => app.quit())
    })
  }
  if (devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

void app.whenReady().then(() => {
  // Chromium attiva l'albero di accessibilità solo quando riconosce uno screen reader.
  // Arnia lo attiva sempre, così funziona anche con screen reader che Chromium non conosce.
  app.setAccessibilitySupportEnabled(true)

  if (!devUrl) {
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'",
          ],
        },
      })
    })
  }

  createWindow()
})

// Arnia ha una sola finestra: chiuderla chiude l'app, anche su Mac.
app.on('window-all-closed', () => app.quit())
