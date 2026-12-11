// @vitest-environment node
// Avvio all'accesso (docs/tappa-3.md, 6.3): su Windows una voce in Run con --background, sul Mac un LaunchAgent
// incluso nel pacchetto, perché da macOS 13 SMAppService non passa argomenti all'app principale.
import { BACKGROUND_ARG, createLogin, MAC_AGENT, startedInBackground, type LoginApp } from '../src/main/login'

function fakeApp(over: Partial<ReturnType<LoginApp['getLoginItemSettings']>> = {}) {
  const calls: { set: unknown[]; get: unknown[] } = { set: [], get: [] }
  const app: LoginApp = {
    setLoginItemSettings: (s) => void calls.set.push(s),
    getLoginItemSettings: (o) => {
      calls.get.push(o)
      return { openAtLogin: false, wasOpenedAtLogin: false, status: 'not-registered', executableWillLaunchAtLogin: false, ...over }
    },
  }
  return { app, calls }
}

describe('avvio all’accesso', () => {
  it('su Windows scrive la voce Arnia con --background, e la toglie', () => {
    const { app, calls } = fakeApp()
    const login = createLogin({ app, platform: 'win32', execPath: 'C:\\Arnia\\Arnia.exe' })
    expect(login.set(true)).toEqual({ ok: true })
    login.set(false)
    expect(calls.set).toEqual([
      { openAtLogin: true, name: 'Arnia', path: 'C:\\Arnia\\Arnia.exe', args: [BACKGROUND_ARG], enabled: true },
      { openAtLogin: false, name: 'Arnia', path: 'C:\\Arnia\\Arnia.exe', args: [BACKGROUND_ARG], enabled: true },
    ])
  })

  it('su Windows è acceso solo se la voce parte davvero con --background', () => {
    const acceso = fakeApp({ openAtLogin: true, executableWillLaunchAtLogin: true })
    const login = createLogin({ app: acceso.app, platform: 'win32', execPath: 'A.exe' })
    expect(login.get()).toEqual({ on: true, status: 'enabled' })
    expect(acceso.calls.get).toEqual([{ path: 'A.exe', args: [BACKGROUND_ARG] }])
    // Disattivata da Gestione attività: la voce c'è ma non parte.
    const spento = fakeApp({ openAtLogin: true, executableWillLaunchAtLogin: false })
    expect(createLogin({ app: spento.app, platform: 'win32', execPath: 'A.exe' }).get()).toEqual({ on: false, status: 'disabled-by-system' })
  })

  it('sul Mac usa il LaunchAgent del pacchetto, che passa --background', () => {
    const { app, calls } = fakeApp({ status: 'enabled', openAtLogin: true })
    const login = createLogin({ app, platform: 'darwin', execPath: '/Applications/Arnia.app/Contents/MacOS/Arnia' })
    expect(login.set(true)).toEqual({ ok: true })
    expect(calls.set).toEqual([{ openAtLogin: true, type: 'agentService', serviceName: MAC_AGENT }])
    expect(login.get()).toEqual({ on: true, status: 'enabled' })
    expect(calls.get).toEqual([{ type: 'agentService', serviceName: MAC_AGENT }])
  })

  it('sul Mac dice quando serve l’approvazione nelle Impostazioni di Sistema', () => {
    expect(createLogin({ app: fakeApp({ status: 'requires-approval' }).app, platform: 'darwin', execPath: 'x' }).get()).toEqual({ on: false, status: 'requires-approval' })
  })

  it('sul Mac un LaunchAgent mai registrato risulta "not-found": vale spento', () => {
    expect(createLogin({ app: fakeApp({ status: 'not-found' }).app, platform: 'darwin', execPath: 'x' }).get()).toEqual({ on: false, status: 'off' })
    expect(createLogin({ app: fakeApp({ status: 'not-registered' }).app, platform: 'darwin', execPath: 'x' }).get()).toEqual({ on: false, status: 'off' })
  })

  it('un errore del sistema non ferma Arnia: si dice che non è riuscito', () => {
    const app: LoginApp = {
      setLoginItemSettings: () => {
        throw new Error('SMAppService: Operation not permitted')
      },
      getLoginItemSettings: () => {
        throw new Error('no')
      },
    }
    const login = createLogin({ app, platform: 'darwin', execPath: 'x' })
    expect(login.set(true)).toEqual({ ok: false, code: 'failed' })
    expect(login.get()).toEqual({ on: false, status: 'unavailable' })
  })

  it('su Linux non c’è', () => {
    const { app, calls } = fakeApp()
    const login = createLogin({ app, platform: 'linux', execPath: 'x' })
    expect(login.set(true)).toEqual({ ok: false, code: 'unsupported' })
    expect(login.get()).toEqual({ on: false, status: 'unsupported' })
    expect(calls.set).toEqual([])
  })
})

describe('partenza senza finestra', () => {
  it('con --background tra gli argomenti, su ogni sistema', () => {
    expect(startedInBackground(['Arnia.exe', BACKGROUND_ARG], 'win32')).toBe(true)
    expect(startedInBackground(['/A/Arnia', BACKGROUND_ARG], 'darwin')).toBe(true)
    expect(startedInBackground(['Arnia.exe'], 'win32')).toBe(false)
  })

  it('sul Mac anche quando il sistema dice che l’ha aperta all’accesso', () => {
    expect(startedInBackground(['/A/Arnia'], 'darwin', { wasOpenedAtLogin: true })).toBe(true)
    expect(startedInBackground(['/A/Arnia'], 'darwin', { wasOpenedAtLogin: false })).toBe(false)
    // Su Windows quel valore non esiste: conta solo l'argomento.
    expect(startedInBackground(['Arnia.exe'], 'win32', { wasOpenedAtLogin: true })).toBe(false)
  })

  it('un argomento simile non basta', () => {
    expect(startedInBackground(['Arnia', '--background=no'], 'win32')).toBe(false)
    expect(startedInBackground(['Arnia', 'progetto--background.arnia.json'], 'darwin')).toBe(false)
  })
})
