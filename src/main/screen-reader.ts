// Se sul computer è acceso uno screen reader, dalle impostazioni del sistema. Serve alla configurazione guidata
// per proporre l'esperienza essenziale. Non si usa app.isAccessibilitySupportEnabled(): Arnia attiva sempre
// l'accessibilità di Chromium (index.ts), quindi direbbe sempre sì.
import { execFile } from 'node:child_process'

/** Esegue un comando e restituisce ciò che stampa. */
export type Runner = (cmd: string, args: string[]) => Promise<string>

// SPI_GETSCREENREADER (0x0046): NVDA, JAWS e l'Assistente vocale lo impostano mentre sono accesi.
const WINDOWS_SCRIPT = [
  "Add-Type -Namespace A -Name S -MemberDefinition '[DllImport(\"user32.dll\")] public static extern bool SystemParametersInfo(uint a, uint b, ref bool c, uint d);'",
  '$on = $false',
  '[void][A.S]::SystemParametersInfo(0x0046, 0, [ref]$on, 0)',
  '$on',
].join('; ')

/** true o false se il sistema lo dice; null se non si sa (altro sistema, comando fallito, risposta strana). */
export async function detectScreenReader(platform: NodeJS.Platform, run: Runner): Promise<boolean | null> {
  try {
    if (platform === 'darwin') {
      const out = (await run('defaults', ['read', 'com.apple.universalaccess', 'voiceOverOnOffKey'])).trim()
      return out === '1' ? true : out === '0' ? false : null
    }
    if (platform === 'win32') {
      const out = (await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_SCRIPT])).trim()
      return out === 'True' ? true : out === 'False' ? false : null
    }
  } catch {
    return null
  }
  return null
}

/** Il comando vero, con un limite di 3 secondi. */
export const runCommand: Runner = (cmd, args) =>
  new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 3000, windowsHide: true }, (error, stdout) => (error ? reject(error) : resolve(String(stdout))))
  })
